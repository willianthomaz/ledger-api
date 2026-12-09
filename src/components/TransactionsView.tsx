import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, RotateCcw, Search } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import { formatCents, formatTimestamp } from '../lib/money.ts';
import type {
  AccountSummary,
  CurrencyCode,
  EntryType,
  LedgerTransaction,
} from '../types/ledger.ts';

interface TransactionsViewProps {
  accounts: AccountSummary[];
  refreshToken: number;
  onSelectAccount: (accountId: string) => void;
  onOpenNewTransaction: (accountId?: string) => void;
  onOpenTransfer: () => void;
  onRequestReverse: (tx: LedgerTransaction) => void;
}

export function TransactionsView({
  accounts,
  refreshToken,
  onSelectAccount,
  onOpenNewTransaction,
  onOpenTransfer,
  onRequestReverse,
}: TransactionsViewProps) {
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [accountFilter, setAccountFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<EntryType | ''>('');
  const [currencyFilter, setCurrencyFilter] = useState<CurrencyCode | ''>('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    ledgerApi
      .listTransactions({
        accountId: accountFilter || undefined,
        type: typeFilter,
        currency: currencyFilter,
        search: search || undefined,
        limit: 20,
      })
      .then((res) => {
        if (!cancelled) {
          setTransactions(res.data);
          setTotalCount(res.pagination.totalCount);
          setNextCursor(res.pagination.nextCursor);
          setHasMore(res.pagination.hasMore);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiClientError ? err.message : 'Não foi possível carregar o livro-razão.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accountFilter, typeFilter, currencyFilter, search, refreshToken]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await ledgerApi.listTransactions({
        accountId: accountFilter || undefined,
        type: typeFilter,
        currency: currencyFilter,
        search: search || undefined,
        cursor: nextCursor,
        limit: 20,
      });
      setTransactions((prev) => [...prev, ...res.data]);
      setNextCursor(res.pagination.nextCursor);
      setHasMore(res.pagination.hasMore);
      setTotalCount(res.pagination.totalCount);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Não foi possível carregar mais registros.'
      );
    } finally {
      setLoadingMore(false);
    }
  }

  function handleExportJournalCsv() {
    const headers = [
      'Sequencia',
      'ID Transacao',
      'Journal ID',
      'DataHora',
      'Conta',
      'Moeda',
      'Natureza',
      'Valor (Centavos)',
      'Saldo Apos (Centavos)',
      'Referencia',
      'Chave Idempotencia',
      'Hash SHA256',
      'Descricao',
    ];
    const rows = transactions.map((tx) => [
      String(tx.sequenceNumber),
      tx.id,
      tx.journalId ?? '',
      tx.createdAt,
      `"${tx.accountName.replace(/"/g, '""')}"`,
      tx.currency,
      tx.type,
      String(tx.amountCents),
      String(tx.balanceAfterCents),
      tx.reference,
      tx.idempotencyKey,
      tx.entryHash,
      `"${tx.description.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'northbridge-livro-razao.csv';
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
              placeholder="Buscar ID, journal, hash, idempotência..."
              className="h-10 w-72 rounded-md border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filtrar por conta"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className="h-10 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">Todas as Contas</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                [{acc.currency}] {acc.holderName}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por moeda"
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value as CurrencyCode | '')}
            className="h-10 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">Moedas (Todas)</option>
            <option value="BRL">BRL</option>
            <option value="USD">USD</option>
          </select>

          <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1">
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
                onClick={() => setTypeFilter(opt.value)}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  typeFilter === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportJournalCsv}
            disabled={transactions.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={onOpenTransfer}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            Transferir
          </button>
          <button
            type="button"
            onClick={() => onOpenNewTransaction(accountFilter || undefined)}
            className="rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            Novo Lançamento
          </button>
        </div>
      </div>

      {/* Resumo de Paginação */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 py-3 text-xs text-slate-600">
        <span>
          Exibindo <strong className="font-mono text-slate-900 tabular-nums">{transactions.length}</strong> de{' '}
          <strong className="font-mono text-slate-900 tabular-nums">{totalCount}</strong> lançamentos
          (paginação por cursor)
        </span>
        <span className="text-slate-500">
          Entradas são imutáveis — correções devem ser feitas via estorno compensatório.
        </span>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Tabela do Livro-Razão */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {loading && transactions.length === 0 ? (
          <div className="space-y-3 p-6">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-10 w-full animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900">Nenhum lançamento encontrado</p>
            <p className="mt-1 text-xs text-slate-500">
              Ajuste os filtros aplicados ou registre um novo lançamento ou transferência.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="px-5 py-2.5">Seq</th>
                  <th className="px-4 py-2.5">Data / Hora</th>
                  <th className="px-4 py-2.5">Conta</th>
                  <th className="px-4 py-2.5">Descrição e Rastreabilidade</th>
                  <th className="px-4 py-2.5">Natureza</th>
                  <th className="px-4 py-2.5 text-right">Valor</th>
                  <th className="px-4 py-2.5 text-right">Saldo Após</th>
                  <th className="px-5 py-2.5 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => {
                  const canReverse = !tx.reversedByTransactionId && !tx.reversedTransactionId;
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3 font-mono text-xs text-slate-500 tabular-nums">
                        #{String(tx.sequenceNumber).padStart(4, '0')}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {formatTimestamp(tx.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-900">
                        <button
                          type="button"
                          onClick={() => onSelectAccount(tx.accountId)}
                          className="text-left hover:text-blue-700 hover:underline"
                        >
                          {tx.accountName}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <p className="max-w-sm truncate text-xs font-medium text-slate-800" title={tx.description}>
                          {tx.description}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-slate-500">
                          {tx.id}
                          {tx.journalId ? ` · ${tx.journalId}` : ''}
                          {' · '}sha256:{tx.entryHash.slice(0, 10)}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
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
                        className={`px-4 py-3 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                          tx.type === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {tx.type === 'CREDIT'
                          ? formatCents(tx.amountCents, tx.currency, { signed: true })
                          : `-${formatCents(tx.amountCents, tx.currency)}`}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCents(tx.balanceAfterCents, tx.currency)}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        {canReverse ? (
                          <button
                            type="button"
                            onClick={() => onRequestReverse(tx)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-red-700"
                          >
                            <RotateCcw className="h-3 w-3" aria-hidden="true" />
                            Estornar
                          </button>
                        ) : tx.reversedByTransactionId ? (
                          <span className="text-xs text-amber-700">Estornado</span>
                        ) : (
                          <span className="text-xs text-slate-500">Compensatório</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {hasMore && (
          <div className="border-t border-slate-200 px-5 py-3 text-center">
            <button
              type="button"
              onClick={() => void handleLoadMore()}
              disabled={loadingMore}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              {loadingMore ? 'Carregando próxima página...' : 'Carregar mais lançamentos (cursor)'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
