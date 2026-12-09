import { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Download, Search } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import { formatCents, formatTimestamp } from '../lib/money.ts';
import type { AccountSummary, EntryType, LedgerTransaction } from '../types/ledger.ts';

interface TransactionsViewProps {
  accounts: AccountSummary[];
  refreshToken: number;
  onSelectAccount: (accountId: string) => void;
  onOpenNewTransaction: (accountId?: string) => void;
}

export function TransactionsView({
  accounts,
  refreshToken,
  onSelectAccount,
  onOpenNewTransaction,
}: TransactionsViewProps) {
  const [transactions, setTransactions] = useState<LedgerTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accountFilter, setAccountFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<EntryType | ''>('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    ledgerApi
      .listTransactions({
        accountId: accountFilter || undefined,
        type: typeFilter,
        search: search || undefined,
      })
      .then((res) => {
        if (!cancelled) setTransactions(res.transactions);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiClientError ? err.message : 'Unable to fetch ledger journal.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [accountFilter, typeFilter, search, refreshToken]);

  function handleExportJournalCsv() {
    const headers = [
      'Sequence',
      'Transaction ID',
      'Timestamp',
      'Account',
      'Type',
      'Amount (Cents)',
      'Amount (USD)',
      'Balance After (USD)',
      'Reference',
      'Idempotency Key',
      'Description',
    ];
    const rows = transactions.map((tx) => [
      String(tx.sequenceNumber),
      tx.id,
      tx.createdAt,
      `"${tx.accountName.replace(/"/g, '""')}"`,
      tx.type,
      String(tx.amountCents),
      formatCents(tx.amountCents),
      formatCents(tx.balanceAfterCents),
      tx.reference,
      tx.idempotencyKey,
      `"${tx.description.replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'northbridge-ledger-journal.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  let filteredCreditsCents = 0;
  let filteredDebitsCents = 0;
  for (const tx of transactions) {
    if (tx.type === 'CREDIT') filteredCreditsCents += tx.amountCents;
    else filteredDebitsCents += tx.amountCents;
  }

  return (
    <div className="space-y-6">
      {/* Filter Controls */}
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
              placeholder="Search ID, reference, idempotency key..."
              className="h-10 w-72 rounded-md border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by account"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className="h-10 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">All Accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.holderName}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1">
            {(
              [
                { value: '', label: 'All Entries' },
                { value: 'CREDIT', label: 'Credits' },
                { value: 'DEBIT', label: 'Debits' },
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

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportJournalCsv}
            disabled={transactions.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => onOpenNewTransaction(accountFilter || undefined)}
            className="rounded-md bg-slate-900 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            Post Entry
          </button>
        </div>
      </div>

      {/* Filtered Totals Line */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-slate-200 py-3 text-xs text-slate-600">
        <span>
          Showing <strong className="font-mono text-slate-900 tabular-nums">{transactions.length}</strong> entries
        </span>
        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>
        <span>
          Filtered Credits:{' '}
          <strong className="font-mono text-emerald-700 tabular-nums">
            {formatCents(filteredCreditsCents, { signed: true })}
          </strong>
        </span>
        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>
        <span>
          Filtered Debits:{' '}
          <strong className="font-mono text-red-700 tabular-nums">
            -{formatCents(filteredDebitsCents)}
          </strong>
        </span>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Journal Table */}
      <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        {loading && transactions.length === 0 ? (
          <div className="space-y-3 p-6">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-10 w-full animate-pulse rounded bg-slate-100" />
            ))}
          </div>
        ) : transactions.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-900">No ledger transactions found</p>
            <p className="mt-1 text-xs text-slate-500">
              Adjust your search or filters, or post a new credit or debit entry.
            </p>
            <button
              type="button"
              onClick={() => onOpenNewTransaction(accountFilter || undefined)}
              className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Post Ledger Entry
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="px-5 py-2.5">Seq</th>
                  <th className="px-4 py-2.5">Timestamp</th>
                  <th className="px-4 py-2.5">Account</th>
                  <th className="px-4 py-2.5">Description</th>
                  <th className="px-4 py-2.5">Idempotency Key</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                  <th className="px-5 py-2.5 text-right">Balance After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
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
                      <p className="max-w-xs truncate text-xs font-medium text-slate-800" title={tx.description}>
                        {tx.description}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-slate-500">
                        {tx.id} · {tx.reference}
                      </p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">{tx.idempotencyKey}</td>
                    <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">
                      {tx.type === 'CREDIT' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <ArrowDownLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          Credit
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          Debit
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                        tx.type === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {tx.type === 'CREDIT'
                        ? formatCents(tx.amountCents, { signed: true })
                        : `-${formatCents(tx.amountCents)}`}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCents(tx.balanceAfterCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
