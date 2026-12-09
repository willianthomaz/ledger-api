import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import { formatOutboxEventType, formatTimestamp } from '../lib/money.ts';
import type { IntegrityReport, OutboxEvent } from '../types/ledger.ts';

interface AuditViewProps {
  refreshToken: number;
}

export function AuditView({ refreshToken }: AuditViewProps) {
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [events, setEvents] = useState<OutboxEvent[]>([]);
  const [metricsText, setMetricsText] = useState('');
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAuditData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [intRes, evRes, promRes] = await Promise.all([
        ledgerApi.verifyIntegrity(),
        ledgerApi.listOutboxEvents(40),
        ledgerApi.getPrometheusMetrics(),
      ]);
      setIntegrity(intRes);
      setEvents(evRes.events);
      setMetricsText(promRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Não foi possível carregar os dados de auditoria.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAuditData();
  }, [loadAuditData, refreshToken]);

  async function handleRunVerify() {
    setVerifying(true);
    setError(null);
    try {
      const [intRes, promRes] = await Promise.all([
        ledgerApi.verifyIntegrity(),
        ledgerApi.getPrometheusMetrics(),
      ]);
      setIntegrity(intRes);
      setMetricsText(promRes);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Falha ao executar a auditoria da cadeia SHA-256.'
      );
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Relatório de Integridade Criptográfica */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Auditoria da Cadeia Criptográfica (SHA-256) e Invariantes
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Recalcula o encadeamento de hashes e reconcilia os saldos acumulados de cada lançamento imutável.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRunVerify()}
            disabled={verifying}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} aria-hidden="true" />
            {verifying ? 'Verificando...' : 'Revalidar Cadeia Agora'}
          </button>
        </div>

        {loading && !integrity ? (
          <div className="p-6">
            <div className="h-20 animate-pulse rounded bg-slate-100" />
          </div>
        ) : integrity ? (
          <div className="grid grid-cols-1 gap-px bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-white p-5">
              <p className="text-xs text-slate-500">Estado da Cadeia</p>
              <div className="mt-2 flex items-center gap-2">
                {integrity.valid ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                    <span className="text-base font-semibold text-emerald-700">100% Íntegra</span>
                  </>
                ) : (
                  <>
                    <ShieldAlert className="h-5 w-5 text-red-700" aria-hidden="true" />
                    <span className="text-base font-semibold text-red-700">Inconsistência</span>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {integrity.discrepancies.length} divergências detectadas
              </p>
            </div>

            <div className="bg-white p-5">
              <p className="text-xs text-slate-500">Escopo Verificado</p>
              <p className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {integrity.checkedEntries} lançamentos
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {integrity.checkedAccounts} contas reconciliadas
              </p>
            </div>

            <div className="bg-white p-5">
              <p className="text-xs text-slate-500">Último Hash (Head SHA-256)</p>
              <p className="mt-2 break-all font-mono text-xs font-medium text-slate-900">
                {integrity.lastHash.slice(0, 28)}…
              </p>
              <p className="mt-1 text-xs text-slate-500">Encadeado desde o bloco gênese</p>
            </div>

            <div className="bg-white p-5">
              <p className="text-xs text-slate-500">Última Auditoria</p>
              <p className="mt-2 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                {formatTimestamp(integrity.verifiedAt)}
              </p>
              <p className="mt-1 font-mono text-xs text-slate-500">GET /api/v1/audit/verify</p>
            </div>
          </div>
        ) : null}
      </section>

      {/* Outbox de Eventos Assinados + Métricas Prometheus */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-7">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Transactional Outbox ({events.length} eventos assinados)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Eventos de domínio prontos para consumo assíncrono (RabbitMQ/Webhooks) com assinatura HMAC-SHA256.
            </p>
          </div>

          <div className="max-h-[440px] overflow-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="border-b border-slate-200 font-medium text-slate-500">
                  <th className="px-5 py-2.5">Evento</th>
                  <th className="px-4 py-2.5">Agregado / Correlação</th>
                  <th className="px-4 py-2.5">Assinatura HMAC-SHA256</th>
                  <th className="px-5 py-2.5 text-right">Data / Hora</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((evt) => (
                  <tr key={evt.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-2.5">
                      <p className="font-medium text-slate-900">{formatOutboxEventType(evt.type)}</p>
                      <p className="font-mono text-slate-500">{evt.type}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      <p>{evt.aggregateId}</p>
                      <p className="text-slate-400">{evt.correlationId}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600">
                      {evt.hmacSignature.slice(0, 18)}…
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {formatTimestamp(evt.occurredAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Métricas OpenMetrics / Prometheus</h2>
              <p className="mt-0.5 font-mono text-xs text-slate-500">GET /api/v1/metrics</p>
            </div>
            <button
              type="button"
              onClick={() => void handleRunVerify()}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              Atualizar
            </button>
          </div>
          <pre className="max-h-[440px] overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
            {metricsText || 'Carregando métricas...'}
          </pre>
        </section>
      </div>
    </div>
  );
}
