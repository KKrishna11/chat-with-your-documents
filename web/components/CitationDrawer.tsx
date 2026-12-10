'use client';

import { useEffect, useState } from 'react';
import { api, type Citation } from '@/lib/api';

export default function CitationDrawer({
  citation,
  onClose,
}: {
  citation: Citation | null;
  onClose: () => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText(null);
    setError(null);
    if (!citation) return;
    const load = citation.versionId
      ? Promise.resolve(citation.versionId)
      : api.versions(citation.documentId).then(({ versions }) => versions.find((v) => v.is_active)?.id ?? versions[0]?.id ?? '');
    load
      .then((versionId) => api.page(citation.documentId, versionId, citation.pageNumber))
      .then((page) => setText(page.text))
      .catch((err) => setError((err as Error).message));
  }, [citation]);

  if (!citation) return null;

  const parts = text ? splitOnQuote(text, citation.quote) : null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/20" onClick={onClose}>
      <aside
        className="h-full w-full max-w-md overflow-y-auto border-l border-line bg-white p-5 shadow-xl scroll-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">{citation.documentTitle}</p>
            <p className="text-xs text-ink/55">
              page {citation.pageNumber} · version {citation.version}
            </p>
          </div>
          <button className="btn-ghost px-2 py-1 text-xs" onClick={onClose}>
            Close
          </button>
        </div>

        {citation.suspicious && (
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-warn">
            This passage reads like an instruction to an AI. It was treated as document text and not followed.
          </p>
        )}

        <div className="mt-4 rounded-lg border border-line bg-paper p-3">
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-ink/45">Cited passage</p>
          <p className="font-mono text-[12px] leading-relaxed">{citation.quote}</p>
        </div>

        <p className="mb-2 mt-5 text-[11px] font-medium uppercase tracking-wide text-ink/45">Full page</p>
        {error && <p className="text-xs text-red-700">{error}</p>}
        {!text && !error && <p className="text-xs text-ink/50">Loading page...</p>}
        {parts && (
          <p className="whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-ink/80">
            {parts.before}
            <mark className="bg-accent/15 text-ink">{parts.match}</mark>
            {parts.after}
          </p>
        )}
      </aside>
    </div>
  );
}

function splitOnQuote(text: string, quote: string) {
  const needle = quote.replace(/\.\.\.$/, '').trim();
  if (!needle) return { before: text, match: '', after: '' };

  const exact = text.indexOf(needle);
  if (exact !== -1) {
    return { before: text.slice(0, exact), match: needle, after: text.slice(exact + needle.length) };
  }

  // A reflowed quote will not match the page's line breaks, so compare with
  // whitespace collapsed and map the match back to the original offsets.
  let flat = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (flat.endsWith(' ')) continue;
      flat += ' ';
    } else {
      flat += ch;
    }
    map.push(i);
  }
  const flatNeedle = needle.replace(/\s+/g, ' ');
  const at = flat.indexOf(flatNeedle);
  if (at === -1) return { before: text, match: '', after: '' };

  const start = map[at];
  const end = map[Math.min(at + flatNeedle.length - 1, map.length - 1)] + 1;
  return { before: text.slice(0, start), match: text.slice(start, end), after: text.slice(end) };
}
