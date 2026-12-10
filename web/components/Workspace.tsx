'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AnswerText from '@/components/AnswerText';
import CitationDrawer from '@/components/CitationDrawer';
import {
  api,
  formatBytes,
  type Answer,
  type Citation,
  type DocumentRow,
  type Provider,
  type VersionRow,
} from '@/lib/api';

type Turn = { id: string; role: 'user' | 'assistant'; content: string; citations?: Citation[]; warnings?: string[]; mode?: string };

const SAMPLE_QUESTIONS = [
  'What are the payment terms?',
  'What is the Tier 2 price for the cable harness?',
  'How many days notice ends the agreement?',
];

export default function Workspace({ email }: { email: string }) {
  const [docs, setDocs] = useState<DocumentRow[]>([]);
  const [provider, setProvider] = useState<Provider | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openCitation, setOpenCitation] = useState<Citation | null>(null);
  const [expandedDoc, setExpandedDoc] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<string, VersionRow[]>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const { documents } = await api.documents();
    setDocs(documents);
    return documents;
  }, []);

  useEffect(() => {
    refresh().catch((err) => setError((err as Error).message));
    api.provider().then(setProvider).catch(() => {});
  }, [refresh]);

  // Ingestion runs in the background on the server, so poll only while it does.
  useEffect(() => {
    if (!docs.some((d) => d.status === 'processing')) return;
    const timer = setInterval(() => {
      refresh().catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [docs, refresh]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, asking]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    const target = versionTarget.current;
    versionTarget.current = null;
    setUploading(target ?? 'new');
    try {
      await api.upload(file, target ?? undefined);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function removeDoc(doc: DocumentRow) {
    if (!window.confirm(`Delete "${doc.title}" and every version of it? This cannot be undone.`)) return;
    try {
      await api.remove(doc.id);
      await refresh();
      if (expandedDoc === doc.id) setExpandedDoc(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function toggleVersions(doc: DocumentRow) {
    if (expandedDoc === doc.id) {
      setExpandedDoc(null);
      return;
    }
    setExpandedDoc(doc.id);
    try {
      const { versions: rows } = await api.versions(doc.id);
      setVersions((prev) => ({ ...prev, [doc.id]: rows }));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function ask(text: string) {
    const trimmed = text.trim();
    if (!trimmed || asking) return;
    setError(null);
    setQuestion('');
    setTurns((prev) => [...prev, { id: `local-${Date.now()}`, role: 'user', content: trimmed }]);
    setAsking(true);
    try {
      const { conversationId: convId, message } = await api.ask(trimmed, conversationId);
      setConversationId(convId);
      setTurns((prev) => [
        ...prev,
        {
          id: message.id,
          role: 'assistant',
          content: message.content,
          citations: message.citations,
          warnings: message.warnings,
          mode: message.mode,
        },
      ]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAsking(false);
    }
  }

  const ready = useMemo(() => docs.filter((d) => d.status === 'ready'), [docs]);
  const indexing = docs.filter((d) => d.status === 'processing').length;

  return (
    <div className="flex h-screen overflow-hidden">
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />

      {/* ------------------------------------------------------- sidebar */}
      <aside className="flex w-[19rem] shrink-0 flex-col border-r border-line bg-white">
        <div className="border-b border-line px-4 py-4">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink text-[11px] font-semibold text-white">VL</div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">Your documents</p>
              <p className="truncate text-[11px] text-ink/50">{email}</p>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-3 scroll-thin">
          <button
            className="btn-ghost mb-3 w-full justify-start text-[13px]"
            onClick={() => {
              versionTarget.current = null;
              fileInput.current?.click();
            }}
            disabled={uploading !== null}
          >
            <span className="text-base leading-none">+</span>
            {uploading === 'new' ? 'Uploading...' : 'Upload PDF'}
          </button>

          {docs.length === 0 && (
            <p className="px-1 text-xs leading-relaxed text-ink/50">
              Nothing here yet. Upload a PDF and ask it a question.
            </p>
          )}

          <ul className="space-y-2">
            {docs.map((doc) => (
              <li key={doc.id} className="rounded-lg border border-line p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug">{doc.title}</p>
                  <button
                    onClick={() => removeDoc(doc)}
                    title="Delete document and all its versions"
                    className="shrink-0 rounded px-1 text-xs text-ink/35 hover:bg-red-50 hover:text-red-600"
                  >
                    ✕
                  </button>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="pill border-line bg-black/[0.03] text-ink/60">v{doc.version ?? 1}</span>
                  {doc.status === 'ready' && (
                    <span className="pill border-accent/25 bg-accent/[0.07] text-accent">
                      {doc.page_count}p · {doc.chunk_count} chunks
                    </span>
                  )}
                  {doc.status === 'processing' && (
                    <span className="pill border-amber-300 bg-amber-50 text-warn">indexing</span>
                  )}
                  {doc.status === 'failed' && (
                    <span className="pill border-red-200 bg-red-50 text-red-700" title={doc.error ?? ''}>
                      failed
                    </span>
                  )}
                  {doc.version_count > 1 && (
                    <span className="pill border-line text-ink/50">{doc.version_count} versions</span>
                  )}
                </div>

                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-ink/45">
                  <span>{formatBytes(doc.byte_size)}</span>
                  <button className="underline decoration-dotted hover:text-ink" onClick={() => toggleVersions(doc)}>
                    {expandedDoc === doc.id ? 'hide versions' : 'versions'}
                  </button>
                  <button
                    className="underline decoration-dotted hover:text-ink"
                    onClick={() => {
                      versionTarget.current = doc.id;
                      fileInput.current?.click();
                    }}
                    disabled={uploading !== null}
                  >
                    {uploading === doc.id ? 'uploading...' : 'new version'}
                  </button>
                </div>

                {doc.status === 'failed' && doc.error && (
                  <p className="mt-1.5 rounded bg-red-50 px-2 py-1 text-[11px] leading-snug text-red-700">{doc.error}</p>
                )}

                {expandedDoc === doc.id && (
                  <ul className="mt-2 space-y-1 border-t border-line pt-2">
                    {(versions[doc.id] ?? []).map((v) => (
                      <li key={v.id} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className={v.is_active ? 'font-medium text-ink' : 'text-ink/45'}>
                          v{v.version} · {v.page_count}p {v.is_active ? '· active' : '· superseded'}
                        </span>
                        <span className="text-ink/35">{new Date(v.created_at).toLocaleDateString()}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>

        <div className="border-t border-line px-3 py-3">
          <div className="mb-2 rounded-lg bg-black/[0.03] px-2.5 py-2 text-[11px] leading-snug text-ink/55">
            <span className="font-medium text-ink/70">{provider?.mode === 'model' ? 'Model' : 'No model'}</span>
            {' · '}
            {provider?.description ?? 'checking provider...'}
          </div>
          <button
            className="btn-ghost w-full text-[12px]"
            onClick={async () => {
              await api.logout().catch(() => {});
              window.location.href = '/login';
            }}
          >
            Sign out
          </button>
        </div>
      </aside>

      {/* ---------------------------------------------------------- chat */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-line px-6 py-3">
          <div>
            <h1 className="text-sm font-semibold">Ask your documents</h1>
            <p className="text-[11px] text-ink/50">
              Answers cite the document, version and page. Old versions are never searched.
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-ink/50">
            {indexing > 0 && <span className="pill border-amber-300 bg-amber-50 text-warn">indexing {indexing}</span>}
            <span className="pill border-line">{ready.length} ready</span>
          </div>
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto px-6 py-6 scroll-thin">
          <div className="mx-auto max-w-2xl space-y-5">
            {turns.length === 0 && (
              <div className="card p-5">
                <p className="text-sm font-medium">Ask a question about anything you uploaded.</p>
                <p className="mt-1 text-xs text-ink/55">
                  Every answer names the document, the version and the page it came from. If the documents do not
                  contain the answer, it says so instead of guessing.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {SAMPLE_QUESTIONS.map((q) => (
                    <button key={q} onClick={() => ask(q)} className="btn-ghost px-2.5 py-1 text-[12px]">
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((turn) =>
              turn.role === 'user' ? (
                <div key={turn.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-2.5 text-[13.5px] text-white">
                    {turn.content}
                  </div>
                </div>
              ) : (
                <div key={turn.id} className="space-y-2">
                  {turn.warnings?.map((w) => (
                    <p key={w} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] leading-snug text-warn">
                      {w}
                    </p>
                  ))}
                  <div className="card p-4">
                    <AnswerText
                      text={turn.content}
                      citations={turn.citations ?? []}
                      onOpen={setOpenCitation}
                    />
                    {(turn.citations?.length ?? 0) > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
                        {turn.citations!.map((c, i) => (
                          <button
                            key={c.chunkId}
                            onClick={() => setOpenCitation(c)}
                            className="pill border-line bg-white text-ink/70 hover:border-accent/40 hover:text-accent"
                          >
                            <span className="font-semibold text-accent">{i + 1}</span>
                            {c.documentTitle} · p{c.pageNumber}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  {turn.mode && (
                    <p className="text-[11px] text-ink/40">
                      {turn.mode === 'model'
                        ? `Answered by ${provider?.model ?? 'model'} over retrieved passages`
                        : turn.mode === 'extractive'
                          ? 'Retrieval only (no model key configured): passages quoted, not paraphrased'
                          : 'No matching passage in your documents'}
                    </p>
                  )}
                </div>
              ),
            )}

            {asking && <p className="text-[12px] text-ink/45">Searching your documents...</p>}
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-700">{error}</p>}
          </div>
        </div>

        <div className="border-t border-line px-6 py-4">
          <form
            className="mx-auto flex max-w-2xl items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              ask(question);
            }}
          >
            <textarea
              className="input min-h-[44px] resize-none"
              rows={1}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  ask(question);
                }
              }}
              placeholder={ready.length === 0 ? 'Upload a PDF first...' : 'Ask about your documents...'}
            />
            <button className="btn-primary h-[44px]" disabled={asking || question.trim().length < 2}>
              Ask
            </button>
          </form>
        </div>
      </main>

      <CitationDrawer citation={openCitation} onClose={() => setOpenCitation(null)} />
    </div>
  );
}
