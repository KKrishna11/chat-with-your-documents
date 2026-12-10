'use client';

import type { Citation } from '@/lib/api';

/**
 * Renders an answer and turns [1] [2] markers into buttons that open the source
 * page. Markers the model invented (no matching citation) are left as plain text
 * so a hallucinated reference cannot look like a real one.
 */
export default function AnswerText({
  text,
  citations,
  onOpen,
}: {
  text: string;
  citations: Citation[];
  onOpen: (citation: Citation) => void;
}) {
  const parts = text.split(/(\[\d{1,2}\])/g);

  return (
    <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed">
      {parts.map((part, i) => {
        const match = /^\[(\d{1,2})\]$/.exec(part);
        if (!match) return <span key={i}>{part}</span>;
        const index = Number(match[1]) - 1;
        const citation = citations[index];
        if (!citation) {
          return (
            <span key={i} className="text-ink/35">
              {part}
            </span>
          );
        }
        return (
          <button
            key={i}
            onClick={() => onOpen(citation)}
            title={`${citation.documentTitle}, page ${citation.pageNumber}`}
            className="mx-0.5 inline-flex items-center rounded border border-accent/30 bg-accent/[0.07] px-1 py-0 align-baseline text-[11px] font-semibold text-accent hover:bg-accent/15"
          >
            {match[1]}
          </button>
        );
      })}
    </div>
  );
}
