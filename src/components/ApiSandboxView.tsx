import { useState } from 'react';
import { Play } from 'lucide-react';
import { executeRawApiRequest, type RawApiResult } from '../lib/api.ts';
import type { AccountSummary } from '../types/ledger.ts';

interface ApiSandboxViewProps {
  accounts: AccountSummary[];
  onRefreshAll: () => Promise<void>;
}

interface PresetScenario {
  id: string;
  label: string;
  summary: string;
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  idempotencyKey?: string;
  body?: Record<string, unknown>;
}

export function ApiSandboxView({ accounts, onRefreshAll }: ApiSandboxViewProps) {
  const defaultAccountId = accounts[0]?.id ?? 'acc_nb_operating_01';

  const presets: PresetScenario[] = [
    {
      id: 'idempotent-credit',
      label: 'Idempotent Credit (201 → 200 Replay)',
      summary: 'Send twice with the same Idempotency-Key to verify safe deduplication.',
      method: 'POST',
      path: '/api/transactions',
      idempotencyKey: 'idem-sandbox-replay-demo',
      body: {
        accountId: defaultAccountId,
        type: 'CREDIT',
        amountCents: 150000,
        description: 'Sandbox idempotent settlement credit',
        reference: 'SBX-REPLAY-01',
      },
    },
    {
      id: 'idempotency-conflict',
      label: 'Idempotency Conflict (409)',
      summary: 'Reuses the same key with a mutated amount to trigger 409 IDEMPOTENCY_KEY_CONFLICT.',
      method: 'POST',
      path: '/api/transactions',
      idempotencyKey: 'idem-sandbox-replay-demo',
      body: {
        accountId: defaultAccountId,
        type: 'CREDIT',
        amountCents: 999900,
        description: 'Sandbox mutated payload with reused key',
        reference: 'SBX-CONFLICT-01',
      },
    },
    {
      id: 'insufficient-funds',
      label: 'Overdraft Rejection (422)',
      summary: 'Attempts to debit $9,999,999.00 to verify standardized INSUFFICIENT_FUNDS error.',
      method: 'POST',
      path: '/api/transactions',
      idempotencyKey: `idem-overdraft-${Date.now()}`,
      body: {
        accountId: defaultAccountId,
        type: 'DEBIT',
        amountCents: 999999900,
        description: 'Oversized debit verification',
        reference: 'SBX-OVERDRAFT',
      },
    },
    {
      id: 'float-rejection',
      label: 'Floating-Point Rejection (400)',
      summary: 'Sends a non-integer amount (12.34) to confirm strict integer-cent enforcement.',
      method: 'POST',
      path: '/api/transactions',
      idempotencyKey: `idem-float-check-${Date.now()}`,
      body: {
        accountId: defaultAccountId,
        type: 'CREDIT',
        amountCents: 12.34,
        description: 'Invalid floating-point amount test',
        reference: 'SBX-FLOAT',
      },
    },
    {
      id: 'account-balance',
      label: 'Query Deterministic Balance (200)',
      summary: 'Calculates account balance directly from immutable ledger entries.',
      method: 'GET',
      path: `/api/accounts/${defaultAccountId}/balance`,
    },
    {
      id: 'health',
      label: 'Service Health Check (200)',
      summary: 'Inspects runtime availability and service metadata.',
      method: 'GET',
      path: '/api/health',
    },
  ];

  const [method, setMethod] = useState<'GET' | 'POST' | 'PATCH'>(presets[0].method);
  const [path, setPath] = useState(presets[0].path);
  const [idempotencyKey, setIdempotencyKey] = useState(presets[0].idempotencyKey ?? '');
  const [bodyText, setBodyText] = useState(JSON.stringify(presets[0].body, null, 2));
  const [running, setRunning] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<RawApiResult<unknown> | null>(null);

  function applyPreset(preset: PresetScenario) {
    setMethod(preset.method);
    setPath(preset.path);
    setIdempotencyKey(preset.idempotencyKey ?? '');
    setBodyText(preset.body ? JSON.stringify(preset.body, null, 2) : '');
    setParseError(null);
  }

  async function handleExecute() {
    setParseError(null);
    let parsedBody: unknown = undefined;

    if (method !== 'GET' && bodyText.trim()) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        setParseError('Request body must be valid JSON.');
        return;
      }
    }

    setRunning(true);
    try {
      const response = await executeRawApiRequest(method, path, {
        body: parsedBody,
        idempotencyKey: idempotencyKey || undefined,
      });
      setResult(response);
      if (method !== 'GET' && response.ok) {
        await onRefreshAll();
      }
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Preset Scenarios */}
        <section className="rounded-lg border border-slate-200 bg-white xl:col-span-4">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Verification Scenarios</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Test idempotency, integer-cent validation, overdraft protection, and standardized errors.
            </p>
          </div>
          <ul className="divide-y divide-slate-100">
            {presets.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="w-full px-5 py-3.5 text-left transition-colors hover:bg-slate-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{preset.label}</span>
                    <span className="font-mono text-xs text-slate-500">{preset.method}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">{preset.summary}</p>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {/* Request & Response Workbench */}
        <section className="rounded-lg border border-slate-200 bg-white xl:col-span-8">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Live REST Endpoint Console</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Requests execute directly against the Express ledger service running on port 3000.
            </p>
          </div>

          <div className="space-y-4 p-5">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="HTTP method"
                value={method}
                onChange={(e) => setMethod(e.target.value as 'GET' | 'POST' | 'PATCH')}
                className="h-10 rounded-md border border-slate-300 bg-white px-3 font-mono text-xs font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="GET">GET</option>
                <option value="POST">POST</option>
                <option value="PATCH">PATCH</option>
              </select>

              <input
                type="text"
                aria-label="Endpoint path"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />

              <button
                type="button"
                onClick={handleExecute}
                disabled={running}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {running ? 'Sending...' : 'Send Request'}
              </button>
            </div>

            {method !== 'GET' && (
              <>
                <div>
                  <label htmlFor="sandbox-idem" className="block text-xs font-medium text-slate-700">
                    Idempotency-Key Header (optional for non-transaction routes)
                  </label>
                  <input
                    id="sandbox-idem"
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    placeholder="idem-key-001"
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="sandbox-body" className="block text-xs font-medium text-slate-700">
                    JSON Request Body
                  </label>
                  <textarea
                    id="sandbox-body"
                    rows={8}
                    value={bodyText}
                    onChange={(e) => setBodyText(e.target.value)}
                    className="mt-1.5 w-full rounded-md border border-slate-300 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                  />
                </div>
              </>
            )}

            {parseError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {parseError}
              </div>
            )}

            {/* Response Output */}
            <div className="border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-700">HTTP Response</h3>
                {result && (
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 tabular-nums">
                    <span className={result.ok ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                      HTTP {result.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{result.durationMs}ms</span>
                    <span aria-hidden="true">·</span>
                    <span>Request ID: {result.requestId}</span>
                    {result.idempotencyReplayed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-700">Idempotency-Replayed: true</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {result ? (
                <pre className="mt-3 max-h-96 overflow-auto rounded-md border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                  {JSON.stringify(result.data, null, 2)}
                </pre>
              ) : (
                <div className="mt-3 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-xs text-slate-500">
                  Select a verification scenario or edit the request above and click Send Request.
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
