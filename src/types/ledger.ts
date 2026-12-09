export type AccountType = 'OPERATING' | 'SETTLEMENT' | 'ESCROW' | 'FEE_REVENUE';

export type AccountStatus = 'ACTIVE' | 'FROZEN';

export type EntryType = 'CREDIT' | 'DEBIT';

export type CurrencyCode = 'USD';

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
  accountId: string;
  accountName: string;
  type: EntryType;
  amountCents: number;
  currency: CurrencyCode;
  balanceAfterCents: number;
  description: string;
  reference: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface CreateAccountRequest {
  holderName: string;
  externalReference: string;
  type: AccountType;
  currency?: CurrencyCode;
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

export interface AccountStatementResponse {
  account: AccountSummary;
  entries: LedgerTransaction[];
  openingBalanceCents: number;
  closingBalanceCents: number;
  periodCreditsCents: number;
  periodDebitsCents: number;
  generatedAt: string;
}

export interface OverviewMetrics {
  totalLedgerBalanceCents: number;
  totalCreditsCents: number;
  totalDebitsCents: number;
  accountCount: number;
  activeAccountCount: number;
  frozenAccountCount: number;
  transactionCount: number;
  idempotencyKeysRecorded: number;
  accounts: AccountSummary[];
  recentTransactions: LedgerTransaction[];
}

export interface FieldError {
  field: string;
  message: string;
}

export interface StandardApiError {
  error: {
    code: string;
    message: string;
    status: number;
    fieldErrors?: FieldError[];
    details?: Record<string, unknown>;
    timestamp: string;
    requestId: string;
  };
}

export interface RepoDoc {
  id: string;
  title: string;
  path: string;
  category: string;
  content: string;
}
