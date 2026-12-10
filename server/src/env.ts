import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root, whether we run from src/ (tsx) or dist/ (node). */
const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const resolveDataDir = (raw: string) =>
  path.isAbsolute(raw) ? raw : path.join(repoRoot, raw);

const provider = (process.env.LLM_PROVIDER || 'local').toLowerCase();

export const env = {
  repoRoot,
  port: Number(process.env.PORT || 4000),
  dataDir: resolveDataDir(process.env.DATA_DIR || 'data'),
  sessionDays: Number(process.env.SESSION_DAYS || 30),
  nodeEnv: process.env.NODE_ENV || 'development',

  // LLM provider. "local" needs no key at all; "openai" works with any
  // OpenAI-compatible endpoint (OpenAI, Groq, Together, Ollama, LM Studio).
  llm: {
    provider: provider === 'openai' ? 'openai' : 'local',
    baseUrl: (process.env.LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
    apiKey: process.env.LLM_API_KEY || '',
    chatModel: process.env.LLM_CHAT_MODEL || 'gpt-4o-mini',
    embedModel: process.env.LLM_EMBED_MODEL || 'text-embedding-3-small',
    // Embeddings are optional: a chat-only endpoint can still run BM25 retrieval.
    embeddings: (process.env.LLM_EMBEDDINGS || (provider === 'openai' ? 'on' : 'off')) !== 'off',
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 60000),
  },

  ingest: {
    maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
    chunkChars: Number(process.env.CHUNK_CHARS || 1400),
    chunkOverlapChars: Number(process.env.CHUNK_OVERLAP_CHARS || 200),
    maxPages: Number(process.env.MAX_PAGES || 400),
  },

  retrieval: {
    topK: Number(process.env.RETRIEVAL_TOP_K || 8),
    candidateK: Number(process.env.RETRIEVAL_CANDIDATE_K || 40),
  },
} as const;

export type Env = typeof env;
