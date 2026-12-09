import { type FormEvent, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { ApiClientError, ledgerApi } from '../lib/api.ts';
import { formatCents, parseDecimalToCents } from '../lib/money.ts';
import type {
  AccountSummary,
  AccountType,
  CreateTransactionResponse,
  CreateTransferResponse,
  CurrencyCode,
  EntryType,
  LedgerTransaction,
  ProblemDetails,
  ReverseTransactionResponse,
} from '../types/ledger.ts';

function generateIdempotencyKey(prefix = 'idem'): string {
  const randomHex = Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}-${Date.now()}-${randomHex}`;
}

function ProblemBanner({ problem }: { problem: ProblemDetails }) {
  return (
    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
      <p className="font-mono font-semibold">
        HTTP {problem.status} · {problem.code} — {problem.title}
      </p>
      <p className="mt-0.5">{problem.detail}</p>
      {problem.errors && problem.errors.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-4">
          {problem.errors.map((fe, idx) => (
            <li key={`${fe.field}-${idx}`}>
              <span className="font-mono">{fe.field}</span>: {fe.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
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
  const [currency, setCurrency] = useState<CurrencyCode>('BRL');
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    if (open) {
      setHolderName('');
      setExternalReference('');
      setType('OPERATING');
      setCurrency('BRL');
      setProblem(null);
    }
  }, [open]);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setProblem(null);

    try {
      const res = await ledgerApi.createAccount({
        holderName,
        externalReference: externalReference.toUpperCase(),
        type,
        currency,
      });
      await onCreated(res.account);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setProblem(err.problem);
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
              Cadastrar Conta Financeira
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Contas operam em centavos inteiros com isolamento estrito por moeda (BRL ou USD).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {problem && <ProblemBanner problem={problem} />}

          <div>
            <label htmlFor="holder-name" className="block text-xs font-medium text-slate-700">
              Nome do Titular / Conta
            </label>
            <input
              id="holder-name"
              type="text"
              required
              value={holderName}
              onChange={(e) => setHolderName(e.target.value)}
              placeholder="Ex.: Aurora Logística — Conta Operacional"
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="ext-ref" className="block text-xs font-medium text-slate-700">
              Referência Externa Única
            </label>
            <input
              id="ext-ref"
              type="text"
              required
              value={externalReference}
              onChange={(e) => setExternalReference(e.target.value.toUpperCase())}
              placeholder="NB-AURORA-OPS"
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
            />
            <p className="mt-1 text-xs text-slate-500">3 a 40 caracteres: A-Z, 0-9, hífen ou underscore.</p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="account-type" className="block text-xs font-medium text-slate-700">
                Classificação da Conta
              </label>
              <select
                id="account-type"
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="OPERATING">Operacional</option>
                <option value="SETTLEMENT">Liquidação</option>
                <option value="ESCROW">Custódia (Escrow)</option>
                <option value="FEE_REVENUE">Receita de Tarifas</option>
              </select>
            </div>

            <div>
              <label htmlFor="account-currency" className="block text-xs font-medium text-slate-700">
                Moeda (ISO 4217)
              </label>
              <select
                id="account-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="BRL">BRL — Real Brasileiro (R$)</option>
                <option value="USD">USD — Dólar Americano (US$)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Cadastrando...' : 'Cadastrar Conta'}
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
  const [problem, setProblem] = useState<ProblemDetails | null>(null);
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
      setIdempotencyKey(generateIdempotencyKey('idem-tx'));
      setProblem(null);
      setLastResult(null);
    }
  }, [open, initialAccountId, accounts]);

  if (!open) return null;

  const parsedCents = parseDecimalToCents(amountInput);
  const selectedAccount = accounts.find((a) => a.id === accountId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    setLastResult(null);

    if (parsedCents === null) {
      setProblem({
        type: 'https://api.northbridge.financial/errors/invalid-amount',
        title: 'Valor monetário inválido',
        status: 400,
        code: 'INVALID_AMOUNT',
        detail: 'Informe um valor positivo com até duas casas decimais (ex.: 1.250,00 ou 1250,50).',
        instance: '/api/v1/transactions',
        requestId: 'validacao-cliente',
        correlationId: 'local',
        timestamp: new Date().toISOString(),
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
        setProblem(err.problem);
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
              Novo Lançamento Financeiro
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Crédito ou débito idempotente convertido estritamente em centavos inteiros.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {problem && <ProblemBanner problem={problem} />}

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
                  ? 'Replay idempotente retornado (HTTP 200 — nenhum lançamento duplicado)'
                  : `Lançamento confirmado (HTTP 201 — ${lastResult.transaction.id})`}
              </p>
              <p className="mt-1 font-mono tabular-nums">
                Novo saldo:{' '}
                {formatCents(lastResult.accountBalanceCents, lastResult.transaction.currency, {
                  showCurrencyCode: true,
                })}
              </p>
              <p className="mt-1 text-slate-600">
                Envie novamente com a mesma chave para testar o replay 200, ou altere o valor para provocar o conflito 409.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="tx-account" className="block text-xs font-medium text-slate-700">
              Conta de Destino
            </label>
            <select
              id="tx-account"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  [{acc.currency}] {acc.holderName} — {formatCents(acc.balanceCents, acc.currency)}
                  {acc.status !== 'ACTIVE' ? ` [${acc.status}]` : ''}
                </option>
              ))}
            </select>
            {selectedAccount && (
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                Saldo disponível:{' '}
                {formatCents(selectedAccount.balanceCents, selectedAccount.currency, {
                  showCurrencyCode: true,
                })}{' '}
                ({selectedAccount.balanceCents.toLocaleString('pt-BR')} centavos)
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-medium text-slate-700">Natureza</span>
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
                    {entryType === 'CREDIT' ? 'Crédito (+)' : 'Débito (-)'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="tx-amount" className="block text-xs font-medium text-slate-700">
                Valor ({selectedAccount?.currency ?? 'BRL'})
              </label>
              <input
                id="tx-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="1.250,00"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none tabular-nums"
              />
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                {parsedCents !== null
                  ? `Centavos exatos: ${parsedCents.toLocaleString('pt-BR')}`
                  : 'Conversão sem ponto flutuante'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="tx-description" className="block text-xs font-medium text-slate-700">
                Descrição
              </label>
              <input
                id="tx-description"
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Liquidação de recebíveis Pix"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="tx-reference" className="block text-xs font-medium text-slate-700">
                Referência Externa
              </label>
              <input
                id="tx-reference"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="PIX-2026-9941"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="tx-idem-key" className="block text-xs font-medium text-slate-700">
                Cabeçalho Idempotency-Key
              </label>
              <button
                type="button"
                onClick={() => setIdempotencyKey(generateIdempotencyKey('idem-tx'))}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Gerar nova chave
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
              Fechar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Registrando...' : 'Registrar Lançamento'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface TransferModalProps {
  open: boolean;
  accounts: AccountSummary[];
  onClose: () => void;
  onTransferred: (result: CreateTransferResponse) => Promise<void>;
}

export function TransferModal({ open, accounts, onClose, onTransferred }: TransferModalProps) {
  const [sourceId, setSourceId] = useState('');
  const [destId, setDestId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);
  const [lastResult, setLastResult] = useState<CreateTransferResponse | null>(null);

  useEffect(() => {
    if (open) {
      const brlAccounts = accounts.filter((a) => a.status === 'ACTIVE' && a.currency === 'BRL');
      setSourceId(brlAccounts[0]?.id ?? accounts[0]?.id ?? '');
      setDestId(brlAccounts[1]?.id ?? accounts[1]?.id ?? '');
      setAmountInput('');
      setDescription('');
      setReference('');
      setIdempotencyKey(generateIdempotencyKey('idem-trf'));
      setProblem(null);
      setLastResult(null);
    }
  }, [open, accounts]);

  if (!open) return null;

  const parsedCents = parseDecimalToCents(amountInput);
  const sourceAccount = accounts.find((a) => a.id === sourceId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    setLastResult(null);

    if (parsedCents === null) {
      setProblem({
        type: 'https://api.northbridge.financial/errors/invalid-amount',
        title: 'Valor monetário inválido',
        status: 400,
        code: 'INVALID_AMOUNT',
        detail: 'Informe um valor positivo com até duas casas decimais (ex.: 2.500,00).',
        instance: '/api/v1/transfers',
        requestId: 'validacao-cliente',
        correlationId: 'local',
        timestamp: new Date().toISOString(),
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await ledgerApi.postTransfer(
        {
          sourceAccountId: sourceId,
          destinationAccountId: destId,
          amountCents: parsedCents,
          description,
          reference: reference.trim() || undefined,
        },
        idempotencyKey
      );
      setLastResult(res);
      await onTransferred(res);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setProblem(err.problem);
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
      aria-labelledby="transfer-title"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="transfer-title" className="text-base font-semibold text-slate-900">
              Transferência por Partidas Dobradas
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Executa débito na origem e crédito no destino de forma atômica sob o mesmo journalId.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {problem && <ProblemBanner problem={problem} />}

          {lastResult && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <p className="font-semibold">
                {lastResult.replayed
                  ? `Replay idempotente (HTTP 200 — ${lastResult.journalId})`
                  : `Transferência confirmada (HTTP 201 — ${lastResult.journalId})`}
              </p>
              <p className="mt-1 font-mono tabular-nums">
                Origem: {formatCents(lastResult.sourceBalanceCents, lastResult.currency)} · Destino:{' '}
                {formatCents(lastResult.destinationBalanceCents, lastResult.currency)}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="trf-source" className="block text-xs font-medium text-slate-700">
                Conta de Origem (Débito)
              </label>
              <select
                id="trf-source"
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    [{acc.currency}] {acc.holderName} ({formatCents(acc.balanceCents, acc.currency)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="trf-dest" className="block text-xs font-medium text-slate-700">
                Conta de Destino (Crédito)
              </label>
              <select
                id="trf-dest"
                value={destId}
                onChange={(e) => setDestId(e.target.value)}
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    [{acc.currency}] {acc.holderName} ({formatCents(acc.balanceCents, acc.currency)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="trf-amount" className="block text-xs font-medium text-slate-700">
                Valor ({sourceAccount?.currency ?? 'BRL'})
              </label>
              <input
                id="trf-amount"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder="5.000,00"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none tabular-nums"
              />
              <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                {parsedCents !== null
                  ? `Centavos exatos: ${parsedCents.toLocaleString('pt-BR')}`
                  : 'Moedas das contas devem coincidir'}
              </p>
            </div>

            <div>
              <label htmlFor="trf-ref" className="block text-xs font-medium text-slate-700">
                Referência
              </label>
              <input
                id="trf-ref"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="TRF-2026-01"
                className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="trf-desc" className="block text-xs font-medium text-slate-700">
              Descrição da Operação
            </label>
            <input
              id="trf-desc"
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Repasse de tarifa de liquidação"
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="trf-idem" className="block text-xs font-medium text-slate-700">
                Cabeçalho Idempotency-Key
              </label>
              <button
                type="button"
                onClick={() => setIdempotencyKey(generateIdempotencyKey('idem-trf'))}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Gerar nova chave
              </button>
            </div>
            <input
              id="trf-idem"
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
              Fechar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Transferindo...' : 'Executar Transferência'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ReverseTransactionModalProps {
  transaction: LedgerTransaction | null;
  onClose: () => void;
  onReversed: (res: ReverseTransactionResponse) => Promise<void>;
}

export function ReverseTransactionModal({
  transaction,
  onClose,
  onReversed,
}: ReverseTransactionModalProps) {
  const [reason, setReason] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [problem, setProblem] = useState<ProblemDetails | null>(null);

  useEffect(() => {
    if (transaction) {
      setReason('');
      setIdempotencyKey(generateIdempotencyKey('idem-rev'));
      setProblem(null);
    }
  }, [transaction]);

  if (!transaction) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!transaction) return;
    setSubmitting(true);
    setProblem(null);

    try {
      const res = await ledgerApi.reverseTransaction(transaction.id, reason, idempotencyKey);
      await onReversed(res);
      onClose();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setProblem(err.problem);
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
      aria-labelledby="reverse-tx-title"
    >
      <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="reverse-tx-title" className="text-base font-semibold text-slate-900">
              Estorno Imutável de Lançamento
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Cria um lançamento compensatório sem apagar nem alterar o registro original.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela"
            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {problem && <ProblemBanner problem={problem} />}

          <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
            <p className="font-mono font-medium text-slate-900">{transaction.id}</p>
            <p className="mt-1 text-slate-600">{transaction.description}</p>
            <p className="mt-1 font-mono text-slate-700 tabular-nums">
              Original: {transaction.type === 'CREDIT' ? 'Crédito' : 'Débito'} de{' '}
              {formatCents(transaction.amountCents, transaction.currency)} → Compensatório:{' '}
              {transaction.type === 'CREDIT' ? 'Débito' : 'Crédito'}
            </p>
          </div>

          <div>
            <label htmlFor="rev-reason" className="block text-xs font-medium text-slate-700">
              Motivo do Estorno (obrigatório para auditoria)
            </label>
            <input
              id="rev-reason"
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: Contestação confirmada pelo arranjo de pagamento"
              className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="rev-idem" className="block text-xs font-medium text-slate-700">
              Cabeçalho Idempotency-Key
            </label>
            <input
              id="rev-idem"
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
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-red-700 px-4 py-2 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
            >
              {submitting ? 'Estornando...' : 'Confirmar Estorno'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
