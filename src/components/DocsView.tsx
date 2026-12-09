import { type ReactNode, useEffect, useState } from 'react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import type { RepoDoc } from '../types/ledger.ts';

function renderInlineFormatting(text: string): ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith('**') && token.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith('`') && token.endsWith('`')) {
      return (
        <code key={idx} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('*') && token.endsWith('*')) {
      return (
        <em key={idx} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    return <span key={idx}>{token}</span>;
  });
}

function MarkdownDocument({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Code block
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-md border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100"
        >
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    // Markdown table
    if (line.trim().startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const headerCells = line
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(
          lines[i]
            .split('|')
            .map((c) => c.trim())
            .filter(Boolean)
        );
        i += 1;
      }
      blocks.push(
        <div key={`table-${i}`} className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                {headerCells.map((cell, ci) => (
                  <th key={ci} className="px-4 py-2.5">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-4 py-2 text-slate-700">
                      {renderInlineFormatting(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="pt-2 text-sm font-semibold text-slate-900">
          {renderInlineFormatting(line.slice(4))}
        </h3>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(
        <h2 key={`h2-${i}`} className="border-b border-slate-200 pt-4 pb-1.5 text-base font-semibold text-slate-900">
          {renderInlineFormatting(line.slice(3))}
        </h2>
      );
      i += 1;
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push(
        <h1 key={`h1-${i}`} className="text-xl font-bold tracking-tight text-slate-900">
          {renderInlineFormatting(line.slice(2))}
        </h1>
      );
      i += 1;
      continue;
    }

    // Unordered list
    if (line.trim().startsWith('- ')) {
      const items: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineFormatting(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line.trim())) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-700">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineFormatting(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    blocks.push(
      <p key={`p-${i}`} className="max-w-[72ch] text-sm leading-relaxed text-slate-700">
        {renderInlineFormatting(line)}
      </p>
    );
    i += 1;
  }

  return <div className="space-y-4">{blocks}</div>;
}

export function DocsView() {
  const [docs, setDocs] = useState<RepoDoc[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    ledgerApi
      .getDocs()
      .then((res) => {
        if (!cancelled) {
          setDocs(res.docs);
          if (res.docs.length > 0) setSelectedId(res.docs[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiClientError ? err.message : 'Unable to load repository documents.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const activeDoc = docs.find((d) => d.id === selectedId) ?? docs[0] ?? null;

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-4">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Repository Documentation</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Served live from the project&apos;s Markdown specifications and ADRs.
          </p>
        </div>

        {loading ? (
          <div className="space-y-3 p-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {docs.map((doc) => {
              const isSelected = doc.id === activeDoc?.id;
              return (
                <li key={doc.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(doc.id)}
                    className={`w-full px-5 py-3.5 text-left transition-colors ${
                      isSelected ? 'bg-slate-900 text-white' : 'bg-white text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-sm font-medium">{doc.title}</p>
                    <p
                      className={`mt-1 font-mono text-xs ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {doc.category} · {doc.path}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white xl:col-span-8">
        {error && (
          <div className="border-b border-red-200 bg-red-50 px-5 py-3 text-xs text-red-800">{error}</div>
        )}
        {activeDoc ? (
          <div>
            <div className="border-b border-slate-200 px-6 py-4">
              <p className="font-mono text-xs text-slate-500">
                {activeDoc.category} · {activeDoc.path}
              </p>
            </div>
            <div className="p-6">
              <MarkdownDocument content={activeDoc.content} />
            </div>
          </div>
        ) : (
          <div className="px-6 py-14 text-center text-sm text-slate-500">
            No documentation files found in the workspace.
          </div>
        )}
      </section>
    </div>
  );
}
