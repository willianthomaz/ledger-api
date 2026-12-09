import { useState } from 'react';
import { Download, Play } from 'lucide-react';
import { executeRawApiRequest, ledgerApi, type RawApiResult } from '../lib/api.ts';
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
  const brlAccounts = accounts.filter((a) => a.currency === 'BRL');
  const defaultSource = brlAccounts[0]?.id ?? accounts[0]?.id ?? 'acc_nb_brl_ops_01';
  const defaultDest = brlAccounts[1]?.id ?? accounts[1]?.id ?? 'acc_nb_brl_stl_02';

  const presets: PresetScenario[] = [
    {
      id: 'idempotent-credit',
      label: 'Crédito Idempotente (201 → 200 Replay)',
      summary: 'Envie duas vezes com a mesma Idempotency-Key para verificar deduplicação segura.',
      method: 'POST',
      path: '/api/v1/transactions',
      idempotencyKey: 'idem-sandbox-replay-2026',
      body: {
        accountId: defaultSource,
        type: 'CREDIT',
        amountCents: 250000,
        description: 'Crédito idempotente de teste via sandbox',
        reference: 'SBX-REPLAY-01',
      },
    },
    {
      id: 'idempotency-conflict',
      label: 'Conflito de Idempotência (409 RFC 9457)',
      summary: 'Reutiliza a mesma chave com valor diferente para disparar 409 IDEMPOTENCY_KEY_CONFLICT.',
      method: 'POST',
      path: '/api/v1/transactions',
      idempotencyKey: 'idem-sandbox-replay-2026',
      body: {
        accountId: defaultSource,
        type: 'CREDIT',
        amountCents: 999900,
        description: 'Tentativa com payload adulterado na mesma chave',
        reference: 'SBX-CONFLICT-01',
      },
    },
    {
      id: 'double-entry-transfer',
      label: 'Transferência Partidas Dobradas (201)',
      summary: 'Executa débito atômico na origem e crédito no destino sob um único journalId.',
      method: 'POST',
      path: '/api/v1/transfers',
      idempotencyKey: `idem-transfer-sbx-${Date.now()}`,
      body: {
        sourceAccountId: defaultSource,
        destinationAccountId: defaultDest,
        amountCents: 125000,
        description: 'Transferência atômica via API v1',
        reference: 'TRF-SBX-2026',
      },
    },
    {
      id: 'insufficient-funds',
      label: 'Rejeição por Saldo Insuficiente (422)',
      summary: 'Tenta debitar R$ 99.999.999,00 para inspecionar o erro RFC 9457 INSUFFICIENT_FUNDS.',
      method: 'POST',
      path: '/api/v1/transactions',
      idempotencyKey: `idem-overdraft-${Date.now()}`,
      body: {
        accountId: defaultSource,
        type: 'DEBIT',
        amountCents: 999999900,
        description: 'Teste de proteção contra saldo negativo',
        reference: 'SBX-SALDO',
      },
    },
    {
      id: 'float-rejection',
      label: 'Rejeição de Ponto Flutuante (400 Zod)',
      summary: 'Envia 12.34 (float) para confirmar bloqueio estrito de tipos não-inteiros.',
      method: 'POST',
      path: '/api/v1/transactions',
      idempotencyKey: `idem-float-${Date.now()}`,
      body: {
        accountId: defaultSource,
        type: 'CREDIT',
        amountCents: 12.34,
        description: 'Teste de rejeição de ponto flutuante',
        reference: 'SBX-FLOAT',
      },
    },
    {
      id: 'verify-audit',
      label: 'Auditoria da Cadeia SHA-256 (200)',
      summary: 'Recalcula hashes e verifica todas as invariantes contábeis do livro-razão.',
      method: 'GET',
      path: '/api/v1/audit/verify',
    },
    {
      id: 'openapi',
      label: 'Especificação OpenAPI 3.1.0 (200)',
      summary: 'Inspeciona o contrato completo OpenAPI 3.1 gerado dinamicamente pela API.',
      method: 'GET',
      path: '/api/v1/openapi.json',
    },
    {
      id: 'metrics',
      label: 'Métricas OpenMetrics / Prometheus (200)',
      summary: 'Lê os contadores em tempo real compatíveis com Prometheus e Grafana.',
      method: 'GET',
      path: '/api/v1/metrics',
    },
  ];

  const [method, setMethod] = useState<'GET' | 'POST' | 'PATCH'>(presets[0].method);
  const [path, setPath] = useState(presets[0].path);
  const [idempotencyKey, setIdempotencyKey] = useState(presets[0].idempotencyKey ?? '');
  const [bodyText, setBodyText] = useState(JSON.stringify(presets[0].body, null, 2));
  const [running, setRunning] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<RawApiResult | null>(null);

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
        setParseError('O corpo da requisição precisa ser um JSON válido.');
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

  async function handleDownloadOpenApi() {
    const spec = await ledgerApi.getOpenApiSpec();
    const blob = new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'northbridge-ledger-openapi-3.1.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            API REST v1 — Padrões 2026 (OpenAPI 3.1 · RFC 9457 · W3C Trace · RateLimit)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Execute requisições reais contra o servidor Express em /api/v1/* e baixe o contrato OpenAPI 3.1.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleDownloadOpenApi()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Baixar OpenAPI 3.1 JSON
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Cenários Prontos */}
        <section className="rounded-lg border border-slate-200 bg-white xl:col-span-4">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Cenários de Validação</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Clique em um cenário para preencher o console e testar o comportamento da API.
            </p>
          </div>
          <ul className="divide-y divide-slate-100">
            {presets.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className="w-full px-5 py-3 text-left transition-colors hover:bg-slate-50"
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

        {/* Console de Requisição e Resposta */}
        <section className="rounded-lg border border-slate-200 bg-white xl:col-span-8">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="text-sm font-semibold text-slate-900">Console Interativo de Endpoints</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Inspecione cabeçalhos de observabilidade, controle de taxa e respostas RFC 9457.
            </p>
          </div>

          <div className="space-y-4 p-5">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Método HTTP"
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
                aria-label="Caminho do endpoint"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />

              <button
                type="button"
                onClick={() => void handleExecute()}
                disabled={running}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {running ? 'Enviando...' : 'Enviar Requisição'}
              </button>
            </div>

            {method !== 'GET' && (
              <>
                <div>
                  <label htmlFor="sandbox-idem" className="block text-xs font-medium text-slate-700">
                    Cabeçalho Idempotency-Key
                  </label>
                  <input
                    id="sandbox-idem"
                    type="text"
                    value={idempotencyKey}
                    onChange={(e) => setIdempotencyKey(e.target.value)}
                    placeholder="idem-chave-001"
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="sandbox-body" className="block text-xs font-medium text-slate-700">
                    Corpo da Requisição (JSON)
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

            {/* Saída da Resposta */}
            <div className="border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-700">Resposta HTTP</h4>
                {result && (
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 tabular-nums">
                    <span className={result.ok ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                      HTTP {result.status}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{result.durationMs}ms</span>
                    <span aria-hidden="true">·</span>
                    <span>API {result.apiVersion}</span>
                    <span aria-hidden="true">·</span>
                    <span>RateLimit: {result.rateLimitRemaining}</span>
                    {result.idempotencyReplayed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-amber-700">Idempotency-Replayed: true</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {result && (
                <p className="mt-1.5 font-mono text-xs text-slate-500">
                  Content-Type: {result.contentType || '—'} · Request ID: {result.requestId} · Correlation:{' '}
                  {result.correlationId}
                </p>
              )}

              {result ? (
                <pre className="mt-3 max-h-[420px] overflow-auto rounded-md border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                  {result.parsedJson !== null
                    ? JSON.stringify(result.parsedJson, null, 2)
                    : result.rawText}
                </pre>
              ) : (
                <div className="mt-3 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center text-xs text-slate-500">
                  Selecione um cenário à esquerda ou edite a requisição acima e clique em Enviar Requisição.
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
