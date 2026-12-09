import { ArrowDownLeft, ArrowUpRight, ChevronRight, ShieldCheck } from 'lucide-react';
import { formatAccountStatus, formatAccountType, formatCents, formatTimestamp } from '../lib/money.ts';
import type { OverviewMetrics } from '../types/ledger.ts';

interface OverviewViewProps {
  overview: OverviewMetrics | null;
  loading: boolean;
  onSelectAccount: (accountId: string) => void;
  onNavigateTransactions: () => void;
  onNavigateAudit: () => void;
  onOpenNewAccount: () => void;
  onOpenNewTransaction: (accountId?: string) => void;
  onOpenTransfer: () => void;
}

export function OverviewView({
  overview,
  loading,
  onSelectAccount,
  onNavigateTransactions,
  onNavigateAudit,
  onOpenNewAccount,
  onOpenNewTransaction,
  onOpenTransfer,
}: OverviewViewProps) {
  if (loading && !overview) {
    return (
      <div className="space-y-8">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="bg-white p-5">
              <div className="h-3.5 w-28 animate-pulse rounded bg-slate-200" />
              <div className="mt-3 h-7 w-40 animate-pulse rounded bg-slate-200" />
              <div className="mt-2 h-3 w-24 animate-pulse rounded bg-slate-100" />
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-6">
          <div className="h-5 w-44 animate-pulse rounded bg-slate-200" />
          <div className="mt-4 space-y-3">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="h-10 w-full animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!overview) {
    return null;
  }

  const brlTotals = overview.currencyTotals.find((c) => c.currency === 'BRL');
  const usdTotals = overview.currencyTotals.find((c) => c.currency === 'USD');

  return (
    <div className="space-y-8">
      {/* Faixa de indicadores financeiros consolidados por moeda (sem misturar moedas) */}
      <section aria-label="Resumo financeiro do livro-razão">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Saldo Consolidado (BRL)</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCents(brlTotals?.totalBalanceCents ?? 0, 'BRL')}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {brlTotals?.accountCount ?? 0} contas · Créditos{' '}
              <span className="font-mono tabular-nums">
                {formatCents(brlTotals?.totalCreditsCents ?? 0, 'BRL')}
              </span>
            </p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Saldo Consolidado (USD)</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCents(usdTotals?.totalBalanceCents ?? 0, 'USD')}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {usdTotals?.accountCount ?? 0} conta(s) · Débitos{' '}
              <span className="font-mono tabular-nums">
                {formatCents(usdTotals?.totalDebitsCents ?? 0, 'USD')}
              </span>
            </p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Lançamentos Imutáveis</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {overview.transactionCount.toLocaleString('pt-BR')}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.transferCount} partidas dobradas · {overview.reversalCount} estornos
            </p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Integridade Criptográfica</p>
            <div className="mt-2 flex items-center gap-2">
              <ShieldCheck
                className={`h-5 w-5 shrink-0 ${
                  overview.integrity.valid ? 'text-emerald-700' : 'text-red-700'
                }`}
                aria-hidden="true"
              />
              <span
                className={`text-lg font-semibold ${
                  overview.integrity.valid ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {overview.integrity.valid ? 'Cadeia Íntegra' : 'Divergência'}
              </span>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              <button
                type="button"
                onClick={onNavigateAudit}
                className="font-medium text-blue-700 hover:underline"
              >
                {overview.outboxEventCount} eventos na Outbox · Auditar
              </button>
            </p>
          </div>
        </div>
      </section>

      {/* Tabela de Saldos por Conta */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Saldos das Contas</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Calculados de forma determinística a partir dos créditos e débitos em centavos inteiros.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenTransfer}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              Transferir (Partidas Dobradas)
            </button>
            <button
              type="button"
              onClick={onOpenNewAccount}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              Cadastrar Conta
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-2.5">Titular / Conta</th>
                <th className="px-4 py-2.5">Referência</th>
                <th className="px-4 py-2.5">Tipo</th>
                <th className="px-4 py-2.5">Moeda</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Lançamentos</th>
                <th className="px-5 py-2.5 text-right">Saldo Atual</th>
                <th className="px-4 py-2.5 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.accounts.map((account) => (
                <tr key={account.id} className="transition-colors hover:bg-slate-50/80">
                  <td className="px-5 py-3">
                    <button
                      type="button"
                      onClick={() => onSelectAccount(account.id)}
                      className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline"
                    >
                      {account.holderName}
                    </button>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                    {account.externalReference}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{formatAccountType(account.type)}</td>
                  <td className="px-4 py-3 font-mono text-xs font-medium text-slate-700">
                    {account.currency}
                  </td>
                  <td className="px-4 py-3 text-xs font-medium">
                    <span
                      className={
                        account.status === 'ACTIVE'
                          ? 'text-emerald-700'
                          : account.status === 'FROZEN'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                      }
                    >
                      {formatAccountStatus(account.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {account.transactionCount}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-sm font-medium text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCents(account.balanceCents, account.currency)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenNewTransaction(account.id)}
                        disabled={account.status !== 'ACTIVE'}
                        className="text-xs font-medium text-blue-700 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline whitespace-nowrap"
                      >
                        Lançar
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectAccount(account.id)}
                        className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                      >
                        Extrato
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Últimos Lançamentos */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Últimos Lançamentos do Livro-Razão</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Entradas somente-adição ordenadas por sequência monotônica e protegidas por hash SHA-256.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateTransactions}
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
          >
            Abrir livro-razão completo
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-2.5">Seq</th>
                <th className="px-4 py-2.5">Data / Hora</th>
                <th className="px-4 py-2.5">Conta</th>
                <th className="px-4 py-2.5">Descrição</th>
                <th className="px-4 py-2.5">Natureza</th>
                <th className="px-4 py-2.5 text-right">Valor</th>
                <th className="px-5 py-2.5 text-right">Saldo Após</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview.recentTransactions.map((tx) => (
                <tr key={tx.id} className="transition-colors hover:bg-slate-50/80">
                  <td className="px-5 py-2.5 font-mono text-xs text-slate-500 tabular-nums">
                    #{String(tx.sequenceNumber).padStart(4, '0')}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {formatTimestamp(tx.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium text-slate-900">
                    <button
                      type="button"
                      onClick={() => onSelectAccount(tx.accountId)}
                      className="text-left hover:text-blue-700 hover:underline"
                    >
                      {tx.accountName}
                    </button>
                  </td>
                  <td className="max-w-xs truncate px-4 py-2.5 text-xs text-slate-700" title={tx.description}>
                    {tx.description}
                    {tx.journalId && (
                      <span className="ml-2 font-mono text-slate-400">· {tx.journalId}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium whitespace-nowrap">
                    {tx.type === 'CREDIT' ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700">
                        <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        Crédito
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-red-700">
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        Débito
                      </span>
                    )}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                      tx.type === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {tx.type === 'CREDIT'
                      ? formatCents(tx.amountCents, tx.currency, { signed: true })
                      : `-${formatCents(tx.amountCents, tx.currency)}`}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCents(tx.balanceAfterCents, tx.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
