import fs from 'node:fs/promises';
import { db, newId } from '../db.js';
import { env } from '../env.js';
import { embedTexts, providerInfo } from '../llm/provider.js';
import { chunkPage } from './chunk.js';
import { extractPdfPages } from './pdf.js';

type VersionRow = {
  id: string;
  document_id: string;
  user_id: string;
  stored_path: string;
  status: string;
};

const setStatus = (versionId: string, status: string, error: string | null = null) =>
  db.prepare('UPDATE document_versions SET status = ?, error = ? WHERE id = ?').run(status, error, versionId);

/**
 * Turn one uploaded version into searchable chunks: extract per page, chunk per
 * page (never across a page boundary, so a citation can always name one page),
 * index into FTS5, and embed if the provider offers embeddings.
 */
export async function ingestVersion(versionId: string): Promise<void> {
  const version = db
    .prepare('SELECT id, document_id, user_id, stored_path, status FROM document_versions WHERE id = ?')
    .get(versionId) as VersionRow | undefined;
  if (!version) return;

  setStatus(versionId, 'processing');

  try {
    const buffer = await fs.readFile(version.stored_path);
    const { pages, truncated } = await extractPdfPages(buffer, env.ingest.maxPages);
    const withText = pages.filter((p) => p.text.trim().length > 0);
    if (withText.length === 0) {
      setStatus(versionId, 'failed', 'No extractable text. Scanned PDFs need OCR, which this build does not do.');
      return;
    }

    const insertPage = db.prepare('INSERT INTO pages (id, version_id, user_id, page_number, text) VALUES (?, ?, ?, ?, ?)');
    const insertChunk = db.prepare(
      'INSERT INTO chunks (id, document_id, version_id, user_id, page_number, chunk_index, text, suspicious, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const insertFts = db.prepare('INSERT INTO chunk_fts (rowid, text, chunk_id, user_id, version_id) VALUES (?, ?, ?, ?, ?)');

    const chunkRows: { id: string; text: string }[] = [];

    const writeAll = db.transaction(() => {
      for (const page of pages) {
        insertPage.run(newId(), versionId, version.user_id, page.pageNumber, page.text);
        for (const chunk of chunkPage(page.pageNumber, page.text)) {
          const chunkId = newId();
          const info = insertChunk.run(
            chunkId,
            version.document_id,
            versionId,
            version.user_id,
            chunk.pageNumber,
            chunk.chunkIndex,
            chunk.text,
            chunk.suspicious ? 1 : 0,
            null,
          );
          // FTS5 rowids are integers, so the index borrows the chunks table's
          // implicit rowid rather than the UUID.
          insertFts.run(info.lastInsertRowid, chunk.text, chunkId, version.user_id, versionId);
          chunkRows.push({ id: chunkId, text: chunk.text });
        }
      }
    });
    writeAll();

    let note: string | null = truncated
      ? `Only the first ${env.ingest.maxPages} pages were indexed.`
      : null;

    if (providerInfo().embeddings && chunkRows.length > 0) {
      try {
        const vectors = await embedTexts(chunkRows.map((c) => c.text));
        if (vectors) {
          const setEmbedding = db.prepare('UPDATE chunks SET embedding = ? WHERE id = ?');
          const save = db.transaction(() => {
            chunkRows.forEach((row, i) => {
              const vec = vectors[i];
              if (vec) setEmbedding.run(Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength), row.id);
            });
          });
          save();
        }
      } catch (err) {
        note = `Embedding failed, keyword search still works: ${(err as Error).message}`;
      }
    }

    db.prepare('UPDATE document_versions SET page_count = ?, chunk_count = ? WHERE id = ?').run(
      pages.length,
      chunkRows.length,
      versionId,
    );
    db.prepare('UPDATE documents SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), version.document_id);
    setStatus(versionId, 'ready', note);
  } catch (err) {
    setStatus(versionId, 'failed', (err as Error).message.slice(0, 500));
  }
}

/** Remove every derived artefact of a set of versions: chunks, FTS rows, pages, files. */
export function purgeVersionData(versionIds: string[]): void {
  if (versionIds.length === 0) return;
  const placeholders = versionIds.map(() => '?').join(',');
  const chunkIds = db
    .prepare(`SELECT rowid AS rowId FROM chunks WHERE version_id IN (${placeholders})`)
    .all(...versionIds) as { rowId: number }[];

  const purge = db.transaction(() => {
    const delFts = db.prepare('DELETE FROM chunk_fts WHERE rowid = ?');
    for (const c of chunkIds) delFts.run(c.rowId);
    db.prepare(`DELETE FROM chunks WHERE version_id IN (${placeholders})`).run(...versionIds);
    db.prepare(`DELETE FROM pages WHERE version_id IN (${placeholders})`).run(...versionIds);
  });
  purge();

  const files = db
    .prepare(`SELECT stored_path FROM document_versions WHERE id IN (${placeholders})`)
    .all(...versionIds) as { stored_path: string }[];
  for (const f of files) fs.rm(f.stored_path, { force: true }).catch(() => {});
}
