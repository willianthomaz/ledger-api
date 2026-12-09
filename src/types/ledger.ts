export type AccountType = 'OPERATING' | 'SETTLEMENT' | 'ESCROW' | 'FEE_REVENUE';

export type AccountStatus = 'ACTIVE' | 'FROZEN' | 'CLOSED';

export type EntryType = 'CREDIT' | 'DEBIT';

export type CurrencyCode = 'BRL' | 'USD';

export type OutboxEventType =
  | 'account.created'
  | 'account.status_changed'
  | 'transaction.posted'
  | 'transfer.completed'
  | 'transaction.reversed';

export interface LedgerAccount {
  id: string;
  externalReference: string;
  holderName: string;
  type: AccountType;
  currency: CurrencyCode;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AccountBalance {
  accountId: string;
  currency: CurrencyCode;
  balanceCents: number;
  totalCreditsCents: number;
  totalDebitsCents: number;
  transactionCount: number;
  asOf: string;
}

export interface AccountSummary extends LedgerAccount {
  balanceCents: number;
  totalCreditsCents: number;
  totalDebitsCents: number;
  transactionCount: number;
}

export interface LedgerTransaction {
  id: string;
  sequenceNumber: number;
  journalId?: string;
  accountId: string;
  accountName: string;
  type: EntryType;
  amountCents: number;
  currency: CurrencyCode;
  balanceAfterCents: number;
  description: string;
  reference: string;
  idempotencyKey: string;
  correlationId: string;
  reversedTransactionId?: string;
  reversedByTransactionId?: string;
  previousHash: string;
  entryHash: string;
  createdAt: string;
}

export interface CreateAccountRequest {
  holderName: string;
  externalReference: string;
  type: AccountType;
  currency: CurrencyCode;
}

export interface CreateTransactionRequest {
  accountId: string;
  type: EntryType;
  amountCents: number;
  description: string;
  reference?: string;
  idempotencyKey?: string;
}

export interface CreateTransactionResponse {
  transaction: LedgerTransaction;
  replayed: boolean;
  accountBalanceCents: number;
}

export interface CreateTransferRequest {
  sourceAccountId: string;
  destinationAccountId: string;
  amountCents: number;
  description: string;
  reference?: string;
  idempotencyKey?: string;
}

export interface CreateTransferResponse {
  journalId: string;
  currency: CurrencyCode;
  amountCents: number;
  debitTransaction: LedgerTransaction;
  creditTransaction: LedgerTransaction;
  sourceBalanceCents: number;
  destinationBalanceCents: number;
  replayed: boolean;
}

export interface ReverseTransactionRequest {
  reason: string;
  idempotencyKey?: string;
}

export interface ReverseTransactionResponse {
  originalTransaction: LedgerTransaction;
  reversalTransaction: LedgerTransaction;
  accountBalanceCents: number;
  replayed: boolean;
}

export interface PaginatedTransactionsResponse {
  data: LedgerTransaction[];
  pagination: {
    limit: number;
    nextCursor: string | null;
    hasMore: boolean;
    totalCount: number;
  };
}

export interface AccountStatementResponse {
  account: AccountSummary;
  entries: LedgerTransaction[];
  openingBalanceCents: number;
  closingBalanceCents: number;
  periodCreditsCents: number;
  periodDebitsCents: number;
  generatedAt: string;
}

export interface CurrencyTotals {
  currency: CurrencyCode;
  totalBalanceCents: number;
  totalCreditsCents: number;
  totalDebitsCents: number;
  accountCount: number;
}

export interface IntegrityReport {
  valid: boolean;
  checkedEntries: number;
  checkedAccounts: number;
  lastHash: string;
  discrepancies: string[];
  verifiedAt: string;
}

export interface OutboxEvent {
  id: string;
  type: OutboxEventType;
  aggregateId: string;
  correlationId: string;
  occurredAt: string;
  hmacSignature: string;
  payload: Record<string, unknown>;
}

export interface OverviewMetrics {
  currencyTotals: CurrencyTotals[];
  accountCount: number;
  activeAccountCount: number;
  frozenAccountCount: number;
  closedAccountCount: number;
  transactionCount: number;
  transferCount: number;
  reversalCount: number;
  idempotencyKeysRecorded: number;
  outboxEventCount: number;
  integrity: IntegrityReport;
  accounts: AccountSummary[];
  recentTransactions: LedgerTransaction[];
}

export interface FieldError {
  field: string;
  message: string;
}

/**
 * RFC 9457 Problem Details for HTTP APIs (application/problem+json)
 */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
  instance: string;
  requestId: string;
  correlationId: string;
  timestamp: string;
  errors?: FieldError[];
  details?: Record<string, unknown>;
}

export interface RepoDoc {
  id: string;
  title: string;
  path: string;
  category: string;
  content: string;
}
