import { ArrowDownLeft, ArrowUpRight, ChevronRight } from 'lucide-react';
import { formatAccountType, formatCents, formatTimestamp } from '../lib/money.ts';
import type { OverviewMetrics } from '../types/ledger.ts';

interface OverviewViewProps {
  overview: OverviewMetrics | null;
  loading: boolean;
  onSelectAccount: (accountId: string) => void;
  onNavigateTransactions: () => void;
  onOpenNewAccount: () => void;
  onOpenNewTransaction: (accountId?: string) => void;
}

export function OverviewView({
  overview,
  loading,
  onSelectAccount,
  onNavigateTransactions,
  onOpenNewAccount,
  onOpenNewTransaction,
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

  return (
    <div className="space-y-8">
      {/* KPI strip: single-elevation flat grid with hairline dividers */}
      <section aria-label="Ledger summary metrics">
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 sm:grid-cols-2 lg:grid-cols-4">
          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Total Ledger Balance</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCents(overview.totalLedgerBalanceCents)}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.activeAccountCount} active · {overview.frozenAccountCount} frozen
            </p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Cumulative Credits</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-emerald-700 tabular-nums">
              {formatCents(overview.totalCreditsCents, { signed: true })}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Settled inflow in USD cents</p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Cumulative Debits</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCents(overview.totalDebitsCents)}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">Verified payouts and fees</p>
          </div>

          <div className="bg-white p-5">
            <p className="text-xs font-medium text-slate-500">Immutable Ledger Entries</p>
            <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {overview.transactionCount.toLocaleString('en-US')}
            </p>
            <p className="mt-1.5 text-xs text-slate-500">
              {overview.idempotencyKeysRecorded} idempotency keys tracked
            </p>
          </div>
        </div>
      </section>

      {/* Account Balances Table */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Account Balances</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Calculated deterministically from immutable credit and debit entries in integer minor units.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenNewAccount}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 whitespace-nowrap shrink-0"
          >
            Register Account
          </button>
        </div>

        {overview.accounts.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">No ledger accounts registered</p>
            <p className="mt-1 text-xs text-slate-500">
              Create your first USD account to begin posting auditable credit and debit transactions.
            </p>
            <button
              type="button"
              onClick={onOpenNewAccount}
              className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
            >
              Register First Account
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="px-5 py-2.5">Account Holder</th>
                  <th className="px-4 py-2.5">Reference</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Entries</th>
                  <th className="px-5 py-2.5 text-right">Current Balance</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.accounts.map((account) => (
                  <tr
                    key={account.id}
                    className="group transition-colors hover:bg-slate-50/80"
                  >
                    <td className="px-5 py-3">
                      <button
                        type="button"
                        onClick={() => onSelectAccount(account.id)}
                        className="text-left font-medium text-slate-900 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
                      >
                        {account.holderName}
                      </button>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                      {account.externalReference}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {formatAccountType(account.type)}
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">
                      <span
                        className={
                          account.status === 'ACTIVE' ? 'text-emerald-700' : 'text-amber-700'
                        }
                      >
                        {account.status === 'ACTIVE' ? 'Active' : 'Frozen'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {account.transactionCount}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-sm font-medium text-slate-900 tabular-nums">
                      {formatCents(account.balanceCents)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-3">
                        <button
                          type="button"
                          onClick={() => onOpenNewTransaction(account.id)}
                          disabled={account.status === 'FROZEN'}
                          className="text-xs font-medium text-blue-700 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 disabled:no-underline whitespace-nowrap"
                        >
                          Post Entry
                        </button>
                        <button
                          type="button"
                          onClick={() => onSelectAccount(account.id)}
                          className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          Statement
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent Ledger Activity */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Recent Ledger Entries</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Latest append-only financial movements ordered by monotonic sequence number.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateTransactions}
            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
          >
            View full journal
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="px-5 py-2.5">Seq</th>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">Account</th>
                <th className="px-4 py-2.5">Description</th>
                <th className="px-4 py-2.5">Entry</th>
                <th className="px-4 py-2.5 text-right">Amount</th>
                <th className="px-5 py-2.5 text-right">Balance After</th>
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
                  </td>
                  <td className="px-4 py-2.5 text-xs font-medium whitespace-nowrap">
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
                    className={`px-4 py-2.5 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                      tx.type === 'CREDIT' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {tx.type === 'CREDIT'
                      ? formatCents(tx.amountCents, { signed: true })
                      : `-${formatCents(tx.amountCents)}`}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-xs text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCents(tx.balanceAfterCents)}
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
