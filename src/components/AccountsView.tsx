import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Ban, Download, Lock, Search, Unlock } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import {
  formatAccountStatus,
  formatAccountType,
  formatCents,
  formatTimestamp,
} from '../lib/money.ts';
import type {
  AccountStatementResponse,
  AccountStatus,
  AccountSummary,
  AccountType,
  CurrencyCode,
  EntryType,
} from '../types/ledger.ts';

interface AccountsViewProps {
  accounts: AccountSummary[];
  selectedAccountId: string | null;
  onSelectAccount: (accountId: string) => void;
  onOpenNewAccount: () => void;
  onOpenNewTransaction: (accountId: string) => void;
  onRefreshAll: () => Promise<void>;
  refreshToken: number;
}

const TYPE_FILTERS: Array<{ value: AccountType | 'ALL'; label: string }> = [
  { value: 'ALL', label: 'Todos os Tipos' },
  { value: 'OPERATING', label: 'Operacional' },
  { value: 'SETTLEMENT', label: 'Liquidação' },
  { value: 'ESCROW', label: 'Custódia' },
  { value: 'FEE_REVENUE', label: 'Tarifas' },
];

export function AccountsView({
  accounts,
  selectedAccountId,
  onSelectAccount,
  onOpenNewAccount,
  onOpenNewTransaction,
  onRefreshAll,
  refreshToken,
}: AccountsViewProps) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<AccountType | 'ALL'>('ALL');
  const [currencyFilter, setCurrencyFilter] = useState<CurrencyCode | 'ALL'>('ALL');
  const [statementTypeFilter, setStatementTypeFilter] = useState<EntryType | ''>('');
  const [statement, setStatement] = useState<AccountStatementResponse | null>(null);
  const [loadingStatement, setLoadingStatement] = useState(false);
  const [statementError, setStatementError] = useState<string | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const filteredAccounts = accounts.filter((acc) => {
    if (typeFilter !== 'ALL' && acc.type !== typeFilter) return false;
    if (currencyFilter !== 'ALL' && acc.currency !== currencyFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        acc.holderName.toLowerCase().includes(q) ||
        acc.externalReference.toLowerCase().includes(q) ||
        acc.id.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeAccountId =
    selectedAccountId && accounts.some((a) => a.id === selectedAccountId)
      ? selectedAccountId
      : filteredAccounts[0]?.id ?? accounts[0]?.id ?? null;

  useEffect(() => {
    if (!activeAccountId) {
      setStatement(null);
      return;
    }

    let cancelled = false;
    setLoadingStatement(true);
    setStatementError(null);

    ledgerApi
      .getAccountStatement(activeAccountId, { type: statementTypeFilter })
      .then((res) => {
        if (!cancelled) setStatement(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setStatementError(
            err instanceof ApiClientError ? err.message : 'Não foi possível carregar o extrato da conta.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingStatement(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeAccountId, statementTypeFilter, refreshToken]);

  async function handleStatusChange(nextStatus: AccountStatus) {
    if (!statement) return;
    setUpdatingStatus(true);
    setStatementError(null);
    try {
      await ledgerApi.updateAccountStatus(statement.account.id, nextStatus);
      await onRefreshAll();
    } catch (err) {
      setStatementError(
        err instanceof ApiClientError
          ? `${err.status} ${err.code}: ${err.message}`
          : 'Não foi possível atualizar o status da conta.'
      );
    } finally {
      setUpdatingStatus(false);
    }
  }

  function handleExportCsv() {
    if (!statement) return;
    const headers = [
      'Sequencia',
      'ID Transacao',
      'DataHora',
      'Natureza',
      'Moeda',
      'Valor (Centavos)',
      'Valor Formatado',
      'Saldo Apos (Centavos)',
      'Referencia',
      'Chave Idempotencia',
      'Hash SHA256',
      'Descricao',
    ];
    const rows = statement.entries.map((entry) => [
      String(entry.sequenceNumber),
      entry.id,
      entry.createdAt,
      entry.type,
      entry.currency,
      String(entry.amountCents),
      `"${formatCents(entry.amountCents, entry.currency)}"`,
      String(entry.balanceAfterCents),
      entry.reference,
      entry.idempotencyKey,
      entry.entryHash,
      `"${entry.description.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `extrato-${statement.account.externalReference.toLowerCase()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {/* Barra de Filtros */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar conta ou referência..."
              className="h-10 w-64 rounded-md border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div
            role="tablist"
            aria-label="Filtrar contas por tipo"
            className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1"
          >
            {TYPE_FILTERS.map((item) => (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={typeFilter === item.value}
                onClick={() => setTypeFilter(item.value)}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  typeFilter === item.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filtrar por moeda"
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value as CurrencyCode | 'ALL')}
            className="h-10 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="ALL">Todas as Moedas</option>
            <option value="BRL">BRL (Real)</option>
            <option value="USD">USD (Dólar)</option>
          </select>
        </div>

        <button
          type="button"
          onClick={onOpenNewAccount}
          className="rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
        >
          Cadastrar Conta
        </button>
      </div>

      {/* Divisão Mestre-Detalhe */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
        <section className="overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-4">
          <div className="border-b border-slate-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Contas Cadastradas ({filteredAccounts.length})
            </h2>
          </div>

          {filteredAccounts.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-slate-500">
              Nenhuma conta encontrada para os filtros atuais.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {filteredAccounts.map((acc) => {
                const isSelected = acc.id === activeAccountId;
                return (
                  <li key={acc.id}>
                    <button
                      type="button"
                      onClick={() => onSelectAccount(acc.id)}
                      className={`w-full px-4 py-3.5 text-left transition-colors ${
                        isSelected ? 'bg-slate-900 text-white' : 'bg-white text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-medium leading-snug">{acc.holderName}</span>
                        <span className="font-mono text-sm font-semibold tabular-nums whitespace-nowrap">
                          {formatCents(acc.balanceCents, acc.currency)}
                        </span>
                      </div>
                      <div
                        className={`mt-1 flex flex-wrap items-center gap-1.5 text-xs ${
                          isSelected ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        <span className="font-mono">{acc.externalReference}</span>
                        <span aria-hidden="true">·</span>
                        <span>{acc.currency}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatAccountType(acc.type)}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            acc.status === 'ACTIVE'
                              ? isSelected
                                ? 'text-emerald-300'
                                : 'text-emerald-700'
                              : acc.status === 'FROZEN'
                                ? isSelected
                                  ? 'text-amber-300'
                                  : 'text-amber-700'
                                : isSelected
                                  ? 'text-slate-400'
                                  : 'text-slate-500'
                          }
                        >
                          {formatAccountStatus(acc.status)}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Detalhe e Extrato Auditável */}
        <section className="rounded-lg border border-slate-200 bg-white xl:col-span-8">
          {statementError && (
            <div className="border-b border-red-200 bg-red-50 px-5 py-3 text-xs text-red-800">
              {statementError}
            </div>
          )}

          {loadingStatement && !statement ? (
            <div className="space-y-4 p-6">
              <div className="h-6 w-64 animate-pulse rounded bg-slate-200" />
              <div className="h-20 w-full animate-pulse rounded bg-slate-100" />
              <div className="h-44 w-full animate-pulse rounded bg-slate-100" />
            </div>
          ) : statement ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {statement.account.holderName}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    <span className="font-mono text-slate-700">{statement.account.id}</span>
                    {' · '}
                    <span className="font-mono">{statement.account.externalReference}</span>
                    {' · '}
                    {statement.account.currency}
                    {' · '}
                    {formatAccountType(statement.account.type)}
                    {' · '}
                    <span
                      className={
                        statement.account.status === 'ACTIVE'
                          ? 'font-medium text-emerald-700'
                          : statement.account.status === 'FROZEN'
                            ? 'font-medium text-amber-700'
                            : 'font-medium text-slate-500'
                      }
                    >
                      {formatAccountStatus(statement.account.status)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {statement.account.status !== 'CLOSED' && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          void handleStatusChange(
                            statement.account.status === 'ACTIVE' ? 'FROZEN' : 'ACTIVE'
                          )
                        }
                        disabled={updatingStatus}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        {statement.account.status === 'ACTIVE' ? (
                          <>
                            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                            Congelar
                          </>
                        ) : (
                          <>
                            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                            Reativar
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleStatusChange('CLOSED')}
                        disabled={updatingStatus}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                        Encerrar
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Exportar CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenNewTransaction(statement.account.id)}
                    disabled={statement.account.status !== 'ACTIVE'}
                    className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 whitespace-nowrap"
                  >
                    Novo Lançamento
                  </button>
                </div>
              </div>

              {/* Faixa de Auditoria de Saldo */}
              <div className="grid grid-cols-1 gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-3">
                <div className="bg-slate-50/60 px-5 py-3.5">
                  <p className="text-xs text-slate-500">Saldo Atual</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                    {formatCents(statement.account.balanceCents, statement.account.currency, {
                      showCurrencyCode: true,
                    })}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                    {statement.account.balanceCents.toLocaleString('pt-BR')} centavos exatos
                  </p>
                </div>
                <div className="bg-slate-50/60 px-5 py-3.5">
                  <p className="text-xs text-slate-500">Total de Créditos</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
                    {formatCents(statement.account.totalCreditsCents, statement.account.currency, {
                      signed: true,
                    })}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">Entradas acumuladas</p>
                </div>
                <div className="bg-slate-50/60 px-5 py-3.5">
                  <p className="text-xs text-slate-500">Total de Débitos</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                    {formatCents(statement.account.totalDebitsCents, statement.account.currency)}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">Saídas e tarifas acumuladas</p>
                </div>
              </div>

              {/* Filtro do Extrato */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3">
                <h3 className="text-xs font-semibold text-slate-700">
                  Extrato da Conta ({statement.entries.length} lançamentos)
                </h3>
                <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-0.5">
                  {(
                    [
                      { value: '', label: 'Todos' },
                      { value: 'CREDIT', label: 'Créditos' },
                      { value: 'DEBIT', label: 'Débitos' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setStatementTypeFilter(opt.value)}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        statementTypeFilter === opt.value
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tabela de Extrato */}
              {statement.entries.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <p className="text-sm font-medium text-slate-900">
                    Nenhum lançamento registrado nesta conta
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Registre um crédito inicial para iniciar a movimentação e o extrato auditável.
                  </p>
                  {statement.account.status === 'ACTIVE' && (
                    <button
                      type="button"
                      onClick={() => onOpenNewTransaction(statement.account.id)}
                      className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      Registrar Primeiro Lançamento
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                        <th className="px-5 py-2.5">Seq</th>
                        <th className="px-4 py-2.5">Data / Hora</th>
                        <th className="px-4 py-2.5">Descrição e Auditoria</th>
                        <th className="px-4 py-2.5">Natureza</th>
                        <th className="px-4 py-2.5 text-right">Valor</th>
                        <th className="px-5 py-2.5 text-right">Saldo Corrente</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {statement.entries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-slate-50/80">
                          <td className="px-5 py-2.5 font-mono text-xs text-slate-500 tabular-nums">
                            #{String(entry.sequenceNumber).padStart(4, '0')}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {formatTimestamp(entry.createdAt)}
                          </td>
                          <td className="px-4 py-2.5">
                            <p className="text-xs font-medium text-slate-900">{entry.description}</p>
                            <p className="mt-0.5 font-mono text-xs text-slate-500">
                              {entry.reference} · {entry.idempotencyKey}
                              {entry.reversedByTransactionId ? ' · Estornado' : ''}
                            </p>
                          </td>
                          <td className="px-4 py-2.5 text-xs font-medium whitespace-nowrap">
                            {entry.type === 'CREDIT' ? (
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
                              entry.type === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {entry.type === 'CREDIT'
                              ? formatCents(entry.amountCents, entry.currency, { signed: true })
                              : `-${formatCents(entry.amountCents, entry.currency)}`}
                          </td>
                          <td className="px-5 py-2.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                            {formatCents(entry.balanceAfterCents, entry.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <div className="px-6 py-16 text-center text-sm text-slate-500">
              Selecione uma conta para consultar o saldo auditado e o extrato.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
