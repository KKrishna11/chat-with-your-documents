import { db } from './db.js';
import { env } from './env.js';
import { embedTexts } from './llm/provider.js';

export type Hit = {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  version: number;
  pageNumber: number;
  text: string;
  suspicious: boolean;
  score: number;
  keywordRank: number | null;
  vectorScore: number | null;
};

type ChunkRow = {
  id: string;
  document_id: string;
  version_id: string;
  page_number: number;
  text: string;
  suspicious: number;
  embedding: Buffer | null;
  title: string;
  version: number;
};

const STOPWORDS = new Set([
  'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how', 'does', 'do', 'did',
  'the', 'and', 'for', 'are', 'was', 'were', 'with', 'from', 'into', 'that', 'this', 'these',
  'those', 'there', 'their', 'them', 'they', 'have', 'has', 'had', 'can', 'could', 'should',
  'would', 'will', 'shall', 'about', 'tell', 'give', 'show', 'list', 'please', 'according',
  'document', 'documents', 'say', 'says', 'said', 'any', 'all', 'our', 'your', 'its', 'it',
  'much', 'many', 'more', 'most', 'than', 'then', 'also', 'but', 'not', 'you', 'me', 'my',
]);

/** Substantive words from a question: identifiers and numbers count double later. */
export function queryTerms(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .split(/\s+/)
        .map((t) => t.replace(/^-+|-+$/g, ''))
        .filter((t) => t.length > 2 && !STOPWORDS.has(t)),
    ),
  ];
}

const isDistinctive = (term: string) => /[0-9]/.test(term) || term.includes('-');

/**
 * A hit only counts if the question's own words actually appear in it. Without
 * this, FTS prefix matching happily returns a page that shares one common word,
 * and "the documents do not cover this" turns into a confident-looking citation.
 */
function isRelevant(text: string, terms: string[], vectorScore: number | null): boolean {
  if (terms.length === 0) return true;
  const haystack = text.toLowerCase();
  const matched = terms.filter((t) => haystack.includes(t.slice(0, Math.min(6, t.length))));
  if (matched.length === 0) return false;
  const distinctive = terms.filter(isDistinctive);
  if (distinctive.length > 0 && !distinctive.some((t) => haystack.includes(t))) {
    // The question named a specific code or number that is not on this page.
    return false;
  }
  return true;
}

/** FTS5 keyword search, always restricted to the signed-in user and live versions. */
function keywordSearch(userId: string, query: string, limit: number): { id: string; rank: number }[] {
  const terms = queryTerms(query).slice(0, 24);
  if (terms.length === 0) return [];
  const match = terms.map((t) => `"${t}"*`).join(' OR ');

  try {
    return db
      .prepare(
        `SELECT f.chunk_id AS id, bm25(chunk_fts) AS rank
           FROM chunk_fts f
           JOIN documents d ON d.active_version_id = f.version_id
          WHERE chunk_fts MATCH ?
            AND f.user_id = ?
            AND d.user_id = ?
            AND d.active_version_id IS NOT NULL
          ORDER BY rank
          LIMIT ?`,
      )
      .all(match, userId, userId, limit) as { id: string; rank: number }[];
  } catch {
    // A malformed FTS expression must never take the chat endpoint down.
    return [];
  }
}

const toVector = (blob: Buffer | null): Float32Array | null =>
  blob ? new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength)) : null;

const cosine = (a: Float32Array, b: Float32Array): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
};

function liveChunks(userId: string, ids?: string[]): ChunkRow[] {
  const base = `
    SELECT c.id, c.document_id, c.version_id, c.page_number, c.text, c.suspicious, c.embedding,
           d.title, v.version
      FROM chunks c
      JOIN documents d ON d.id = c.document_id
      JOIN document_versions v ON v.id = c.version_id
     WHERE c.user_id = ?
       AND d.user_id = ?
       AND d.active_version_id = c.version_id`;
  const params: unknown[] = [userId, userId];
  let sql = base;
  if (ids && ids.length > 0) {
    sql += ` AND c.id IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  }
  return db.prepare(sql).all(...params) as ChunkRow[];
}

/**
 * Hybrid retrieval: FTS5 keyword hits and (when a provider supplies embeddings)
 * cosine similarity, fused with reciprocal rank fusion. Only the active version
 * of each document is searched, which is what stops answers coming from a
 * document the user has since replaced.
 */
export async function retrieve(userId: string, query: string): Promise<Hit[]> {
  const { topK, candidateK } = env.retrieval;

  const keyword = keywordSearch(userId, query, candidateK);
  const keywordIds = keyword.map((k) => k.id);
  const keywordRankById = new Map(keyword.map((k, i) => [k.id, i + 1]));

  let vectorScores = new Map<string, number>();
  const queryEmbedding = await embedTexts([query]).catch(() => null);
  if (queryEmbedding && queryEmbedding[0]) {
    const candidates = liveChunks(userId, keywordIds.length > 0 ? keywordIds : undefined);
    for (const row of candidates) {
      const vec = toVector(row.embedding);
      if (!vec) continue;
      const score = cosine(queryEmbedding[0], vec);
      if (score > 0.05) vectorScores.set(row.id, score);
    }
  }

  const orderedVector = [...vectorScores.entries()].sort((a, b) => b[1] - a[1]).slice(0, candidateK);
  const vectorRankById = new Map(orderedVector.map(([id], i) => [id, i + 1]));

  const fused = new Map<string, number>();
  const ids = new Set<string>([...keywordIds, ...orderedVector.map(([id]) => id)]);

  for (const id of ids) {
    const kRank = keywordRankById.get(id);
    const vRank = vectorRankById.get(id);
    let score = 0;
    if (kRank) score += 1 / (60 + kRank);
    if (vRank) score += 1 / (60 + vRank);
    fused.set(id, score);
  }

  const ranked = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, topK);
  if (ranked.length === 0) return [];

  const rows = liveChunks(userId, ranked.map(([id]) => id));
  const byId = new Map(rows.map((r) => [r.id, r]));

  const terms = queryTerms(query);
  const matchedCount = (text: string) => {
    const haystack = text.toLowerCase();
    return terms.filter((t) => haystack.includes(t.slice(0, Math.min(6, t.length)))).length;
  };

  const hits: Hit[] = [];
  ranked.forEach(([id, score], rank) => {
    const row = byId.get(id);
    if (!row) return;
    const vectorScore = vectorScores.get(id) ?? null;
    if (!isRelevant(row.text, terms, vectorScore)) return;

    // Every hit has to earn its place, including the top one: sharing one common
    // word ("days") with the question is how an unrelated page ends up in the
    // citation list next to the right answer.
    if (rank > 0 && terms.length > 0) {
      const matched = matchedCount(row.text);
      const distinctive = terms.filter(isDistinctive).some((t) => row.text.toLowerCase().includes(t));
      if (matched < 2 || matched / terms.length < 0.6) {
        if (!distinctive) return;
      }
    }
    hits.push({
      chunkId: row.id,
      documentId: row.document_id,
      documentTitle: row.title,
      versionId: row.version_id,
      version: row.version,
      pageNumber: row.page_number,
      text: row.text,
      suspicious: row.suspicious === 1,
      score,
      keywordRank: keywordRankById.get(id) ?? null,
      vectorScore,
    });
  });

  // Never return nothing just because everything was weak: if the filter removed
  // every hit, fall back to the best-ranked relevant one so the user still sees
  // what the search found.
  if (hits.length === 0) {
    const [id] = ranked[0] ?? [];
    const row = id ? byId.get(id) : undefined;
    if (row && isRelevant(row.text, terms, vectorScores.get(row.id) ?? null)) {
      hits.push({
        chunkId: row.id,
        documentId: row.document_id,
        documentTitle: row.title,
        versionId: row.version_id,
        version: row.version,
        pageNumber: row.page_number,
        text: row.text,
        suspicious: row.suspicious === 1,
        score: ranked[0][1],
        keywordRank: keywordRankById.get(row.id) ?? null,
        vectorScore: vectorScores.get(row.id) ?? null,
      });
    }
  }

  return hits;
}
