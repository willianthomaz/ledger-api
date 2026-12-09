import { type FormEvent, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import { formatCents, parseDecimalToCents } from '../lib/money.ts';
import type {
  AccountSummary,
  AccountType,
  CreateTransactionResponse,
  EntryType,
  StandardApiError,
} from '../types/ledger.ts';

function generateIdempotencyKey(): string {
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `idem-${Date.now()}-${randomHex}`;
}

interface RegisterAccountModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (account: AccountSummary) => Promise<void>;
}

export function RegisterAccountModal({ open, onClose, onCreated }: RegisterAccountModalProps) {
  const [holderName, setHolderName] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [type, setType] = useState<AccountType>('OPERATING');
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<StandardApiError | null>(null);

  useEffect(() => {
    if (open) {
      setHolderName('');
      setExternalReference('');
      setType('OPERATING');
      setApiError(null);
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setApiError(null);

    try {
      const res = await ledgerApi.createAccount({
        holderName,
        externalReference: externalReference.toUpperCase(),
        type,
        currency: 'USD',
      });
      await onCreated(res.account);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setApiError(err.payload);
      } else {
        setApiError({
          error: {
            code: 'CLIENT_ERROR',
            message: 'Unable to register account.',
            status: 500,
            timestamp: new Date().toISOString(),
            requestId: 'local',
          },
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="register-account-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="register-account-title" className="text-base font-semibold text-slate-900">
              Register Ledger Account
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              All Phase 1 ledger accounts are denominated in USD integer minor units.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {apiError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <p className="font-mono font-semibold">
                {apiError.error.status} {apiError.error.code}
              </p>
              <p className="mt-0.5">{apiError.error.message}</p>
              {apiError.error.fieldErrors && apiError.error.fieldErrors.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4">
                  {apiError.error.fieldErrors.map((fe) => (
                    <li key={fe.field}>
                      <span className="font-mono">{fe.field}</span>: {fe.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div>
            <label htmlFor="holder-name" className="block text-xs font-medium text-slate-700">
              Account Holder Name
            </label>
            <input
              id="holder-name"
              type="text"
              required
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              placeholder="e.g. Summit Logistics — Operating"
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ext-ref" className="block text-xs font-medium text-slate-700">
                External Reference
              </label>
              <input
                id="ext-ref"
                type="text"
                required
                value={externalReference}
                onChange={(e) => setExternalReference(e.target.value.toUpperCase())}
                placeholder="NB-SUMMIT-OPS"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">Unique uppercase ID (A-Z, 0-9, -, _).</p>
            </div>

            <div>
              <label htmlFor="account-type" className="block text-xs font-medium text-slate-700">
                Account Classification
              </label>
              <select
                id="account-type"
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="OPERATING">Operating</option>
                <option value="SETTLEMENT">Settlement</option>
                <option value="ESCROW">Escrow</option>
                <option value="FEE_REVENUE">Fee Revenue</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Registering...' : 'Register Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PostTransactionModalProps {
  open: boolean;
  accounts: AccountSummary[];
  initialAccountId?: string;
  onClose: () => void;
  onPosted: (result: CreateTransactionResponse) => Promise<void>;
}

export function PostTransactionModal({
  open,
  accounts,
  initialAccountId,
  onClose,
  onPosted,
}: PostTransactionModalProps) {
  const [accountId, setAccountId] = useState('');
  const [type, setType] = useState<EntryType>('CREDIT');
  const [amountInput, setAmountInput] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<StandardApiError | null>(null);
  const [lastResult, setLastResult] = useState<CreateTransactionResponse | null>(null);

  useEffect(() => {
    if (open) {
      const defaultAcc =
        initialAccountId && accounts.some((a) => a.id === initialAccountId)
          ? initialAccountId
          : accounts.find((a) => a.status === 'ACTIVE')?.id ?? accounts[0]?.id ?? '';
      setAccountId(defaultAcc);
      setType('CREDIT');
      setAmountInput('');
      setDescription('');
      setReference('');
      setIdempotencyKey(generateIdempotencyKey());
      setApiError(null);
      setLastResult(null);
    }
  }, [open, initialAccountId, accounts]);

  if (!open) return null;

  const parsedCents = parseDecimalToCents(amountInput);
  const selectedAccount = accounts.find((a) => a.id === accountId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setApiError(null);
    setLastResult(null);

    if (parsedCents === null) {
      setApiError({
        error: {
          code: 'INVALID_AMOUNT',
          message: 'Enter a valid positive USD amount with up to two decimal places (e.g. 1250.00).',
          status: 400,
          timestamp: new Date().toISOString(),
          requestId: 'client-validation',
        },
      });
      return;
    }

    setSubmitting(true);
    try {
      const result = await ledgerApi.postTransaction(
        {
          accountId,
          type,
          amountCents: parsedCents,
          description,
          reference: reference.trim() || undefined,
        },
        idempotencyKey
      );
      setLastResult(result);
      await onPosted(result);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setApiError(err.payload);
      } else {
        setApiError({
          error: {
            code: 'CLIENT_ERROR',
            message: 'Unable to submit ledger transaction.',
            status: 500,
            timestamp: new Date().toISOString(),
            requestId: 'local',
          },
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="post-transaction-title"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="post-transaction-title" className="text-base font-semibold text-slate-900">
              Post Ledger Transaction
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Idempotent credit or debit entry parsed strictly to integer cents.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {apiError && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <p className="font-mono font-semibold">
                {apiError.error.status} {apiError.error.code}
              </p>
              <p className="mt-0.5">{apiError.error.message}</p>
              {apiError.error.fieldErrors && apiError.error.fieldErrors.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-4">
                  {apiError.error.fieldErrors.map((fe) => (
                    <li key={fe.field}>
                      <span className="font-mono">{fe.field}</span>: {fe.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {lastResult && (
            <div
              className={`rounded-md border p-3 text-xs ${
                lastResult.replayed
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <p className="font-semibold">
                {lastResult.replayed
                  ? 'Idempotent replay returned (200 OK — no duplicate entry created)'
                  : `Entry committed (201 Created — ${lastResult.transaction.id})`}
              </p>
              <p className="mt-1 font-mono tabular-nums">
                New balance: {formatCents(lastResult.accountBalanceCents, { showCurrencyCode: true })}
              </p>
              <p className="mt-1 text-slate-600">
                Submit again with the same key to verify idempotent replay, or change the amount to trigger a 409 conflict.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="tx-account" className="block text-xs font-medium text-slate-700">
              Target Account
            </label>
            <select
              id="tx-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.holderName} ({acc.externalReference}) — {formatCents(acc.balanceCents)}
                  {acc.status === 'FROZEN' ? ' [FROZEN]' : ''}
                </option>
              ))}
            </select>
            {selectedAccount && (
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                Available balance: {formatCents(selectedAccount.balanceCents, { showCurrencyCode: true })} (
                {selectedAccount.balanceCents.toLocaleString('en-US')} cents)
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium text-slate-700">Entry Type</span>
              <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-100 p-1">
                {(['CREDIT', 'DEBIT'] as const).map((entryType) => (
                  <button
                    key={entryType}
                    type="button"
                    onClick={() => setType(entryType)}
                    className={`rounded py-1.5 text-xs font-medium transition-colors ${
                      type === entryType
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {entryType === 'CREDIT' ? 'Credit (+)' : 'Debit (-)'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="tx-amount" className="block text-xs font-medium text-slate-700">
                Amount (USD)
              </label>
              <input
                id="tx-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="1250.00"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none tabular-nums"
              />
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                {parsedCents !== null
                  ? `Exact minor units: ${parsedCents.toLocaleString('en-US')} cents`
                  : 'Parsed as integer cents (no floats)'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-description" className="block text-xs font-medium text-slate-700">
                Description
              </label>
              <input
                id="tx-description"
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Merchant settlement disbursement"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="tx-reference" className="block text-xs font-medium text-slate-700">
                External Reference
              </label>
              <input
                id="tx-reference"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="WIRE-2026-9941"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="tx-idem-key" className="block text-xs font-medium text-slate-700">
                Idempotency-Key Header
              </label>
              <button
                type="button"
                onClick={() => setIdempotencyKey(generateIdempotencyKey())}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Generate new key
              </button>
            </div>
            <input
              id="tx-idem-key"
              type="text"
              required
              value={idempotencyKey}
              onChange={(e) => setIdempotencyKey(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Posting...' : 'Submit Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
