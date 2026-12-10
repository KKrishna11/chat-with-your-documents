import { env } from '../env.js';

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

export type ProviderInfo = {
  name: 'local' | 'openai';
  model: string;
  chat: boolean;
  embeddings: boolean;
  embedModel: string | null;
  /** Shown in the UI so nobody has to guess which brain answered. */
  description: string;
};

export function providerInfo(): ProviderInfo {
  if (env.llm.provider === 'openai') {
    return {
      name: 'openai',
      model: env.llm.chatModel,
      chat: true,
      embeddings: env.llm.embeddings,
      embedModel: env.llm.embeddings ? env.llm.embedModel : null,
      description: `Hosted model ${env.llm.chatModel} at ${env.llm.baseUrl}${
        env.llm.embeddings ? ` with ${env.llm.embedModel} embeddings` : ' (no embeddings: keyword retrieval only)'
      }`,
    };
  }
  return {
    name: 'local',
    model: 'extractive',
    chat: false,
    embeddings: false,
    embedModel: null,
    description:
      'No API key configured: retrieval runs on SQLite FTS5 keyword search and answers are extractive (the best passages, quoted with citations).',
  };
}

async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.llm.timeoutMs);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function embedTexts(texts: string[]): Promise<Float32Array[] | null> {
  if (env.llm.provider !== 'openai' || !env.llm.embeddings || texts.length === 0) return null;
  const out: Float32Array[] = [];
  const batchSize = 64;
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const res = await withTimeout((signal) =>
      fetch(`${env.llm.baseUrl}/embeddings`, {
        method: 'POST',
        signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.llm.apiKey}`,
        },
        body: JSON.stringify({ model: env.llm.embedModel, input: batch }),
      }),
    );
    if (!res.ok) {
      throw new Error(`embeddings failed: ${res.status} ${await res.text().catch(() => '')}`.trim());
    }
    const json = (await res.json()) as { data?: { embedding: number[] }[] };
    for (const row of json.data ?? []) out.push(Float32Array.from(row.embedding));
  }
  return out.length === texts.length ? out : null;
}

export async function chatComplete(messages: ChatMessage[]): Promise<string | null> {
  if (env.llm.provider !== 'openai') return null;
  const res = await withTimeout((signal) =>
    fetch(`${env.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.llm.apiKey}`,
      },
      body: JSON.stringify({
        model: env.llm.chatModel,
        temperature: 0,
        messages,
      }),
    }),
  );
  if (!res.ok) {
    throw new Error(`chat failed: ${res.status} ${await res.text().catch(() => '')}`.trim());
  }
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return json.choices?.[0]?.message?.content?.trim() ?? null;
}
