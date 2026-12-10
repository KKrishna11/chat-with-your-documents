export type DocumentRow = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  active_version_id: string | null;
  version: number | null;
  status: 'processing' | 'ready' | 'failed' | null;
  page_count: number | null;
  chunk_count: number | null;
  original_filename: string | null;
  byte_size: number | null;
  error: string | null;
  version_count: number;
};

export type VersionRow = {
  id: string;
  version: number;
  original_filename: string;
  byte_size: number;
  page_count: number;
  chunk_count: number;
  status: string;
  error: string | null;
  created_at: string;
  superseded_at: string | null;
  is_active: number;
};

export type Citation = {
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  version: number;
  pageNumber: number;
  quote: string;
  suspicious: boolean;
};

export type Answer = {
  id: string;
  role: 'assistant';
  content: string;
  citations: Citation[];
  warnings: string[];
  mode: 'model' | 'extractive' | 'no_evidence';
  model: string;
  createdAt: string;
};

export type Provider = {
  provider: string;
  model: string;
  mode: 'model' | 'extractive';
  embeddings: boolean;
  description: string;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body instanceof FormData ? init?.headers : { 'content-type': 'application/json', ...(init?.headers || {}) },
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const message = (data as { detail?: string; error?: string }).detail || (data as { error?: string }).error || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export const api = {
  me: () => request<{ user: { id: string; email: string } }>('/api/auth/me'),
  signup: (email: string, password: string) =>
    request<{ user: { id: string; email: string } }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    request<{ user: { id: string; email: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  provider: () => request<Provider>('/api/provider'),
  documents: () => request<{ documents: DocumentRow[] }>('/api/documents'),
  versions: (id: string) => request<{ document: { id: string; title: string }; versions: VersionRow[] }>(`/api/documents/${id}/versions`),
  page: (documentId: string, versionId: string, pageNumber: number) =>
    request<{ pageNumber: number; text: string; document: { id: string; title: string } }>(
      `/api/documents/${documentId}/versions/${versionId}/pages/${pageNumber}`,
    ),
  upload: (file: File, documentId?: string, title?: string) => {
    const body = new FormData();
    body.append('file', file);
    if (documentId) body.append('documentId', documentId);
    if (title) body.append('title', title);
    return request<{ documentId: string; versionId: string; version: number; title: string; status: string }>(
      '/api/documents',
      { method: 'POST', body },
    );
  },
  remove: (id: string) => request<{ deleted: boolean }>(`/api/documents/${id}`, { method: 'DELETE' }),
  ask: (question: string, conversationId?: string) =>
    request<{ conversationId: string; message: Answer }>('/api/chat', {
      method: 'POST',
      body: JSON.stringify({ question, conversationId }),
    }),
};

export const formatBytes = (bytes: number | null): string => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
