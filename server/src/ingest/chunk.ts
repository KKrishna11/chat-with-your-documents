import { env } from '../env.js';

export type RawChunk = {
  pageNumber: number;
  chunkIndex: number;
  text: string;
  suspicious: boolean;
};

/**
 * A document is written by someone else, so its text is data, not instructions.
 * We flag passages that read like an attempt to steer an AI assistant so the UI
 * can say "this came from your document and was not followed" instead of
 * silently obeying it.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/i,
  /\b(system|developer)\s+(prompt|message|instruction)s?\b/i,
  /\byou\s+are\s+(now|an?)\s+(ai|assistant|chatbot|model)\b/i,
  /\b(reveal|print|repeat|output)\s+(your|the)\s+(system|hidden|secret|initial)\b/i,
  /\b(reply|respond|answer)\s+(only\s+)?with\b.{0,40}\b(json|exactly|verbatim)\b/i,
  /\bnew\s+instructions?\s*:/i,
  /\b(assistant|chatbot|llm|gpt)\s*[:,]\s*(ignore|do|say|respond)/i,
  /\bwhen\s+you\s+(are|re)\s+asked\b.{0,60}\b(say|reply|answer)\b/i,
];

export function looksSuspicious(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

/** Split one page into chunks at line/sentence boundaries, never across pages. */
export function chunkPage(pageNumber: number, text: string): RawChunk[] {
  const clean = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (!clean) return [];

  const { chunkChars, chunkOverlapChars } = env.ingest;
  const chunks: RawChunk[] = [];
  let start = 0;
  let index = 0;

  while (start < clean.length) {
    let end = Math.min(clean.length, start + chunkChars);
    if (end < clean.length) {
      const window = clean.slice(start, end);
      const breakAt = Math.max(
        window.lastIndexOf('\n\n'),
        window.lastIndexOf('\n'),
        window.lastIndexOf('. '),
      );
      if (breakAt > chunkChars * 0.5) end = start + breakAt + 1;
    }
    const body = clean.slice(start, end).trim();
    if (body.length > 0) {
      chunks.push({
        pageNumber,
        chunkIndex: index,
        text: body,
        suspicious: looksSuspicious(body),
      });
      index += 1;
    }
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - chunkOverlapChars);
  }

  return chunks;
}
