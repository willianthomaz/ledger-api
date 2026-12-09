import crypto from 'node:crypto';
import type {
  AccountBalance,
  AccountStatementResponse,
  AccountStatus,
  AccountSummary,
  AccountType,
  CreateAccountRequest,
  CreateTransactionRequest,
  CreateTransactionResponse,
  EntryType,
  FieldError,
  LedgerAccount,
  LedgerTransaction,
  OverviewMetrics,
} from '../types/ledger.ts';

const VALID_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set([
  'OPERATING',
  'SETTLEMENT',
  'ESCROW',
  'FEE_REVENUE',
]);

const VALID_ENTRY_TYPES: ReadonlySet<EntryType> = new Set(['CREDIT', 'DEBIT']);

const VALID_STATUSES: ReadonlySet<AccountStatus> = new Set(['ACTIVE', 'FROZEN']);

export class LedgerError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly fieldErrors?: FieldError[];
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: {
      fieldErrors?: FieldError[];
      details?: Record<string, unknown>;
    }
  ) {
    super(message);
    this.name = 'LedgerError';
    this.status = status;
    this.code = code;
    this.fieldErrors = options?.fieldErrors;
    this.details = options?.details;
  }
}

interface IdempotencyRecord {
  key: string;
  payloadHash: string;
  transactionId: string;
  accountBalanceCents: number;
  createdAt: string;
}

export interface TransactionFilters {
  accountId?: string;
  type?: EntryType;
  search?: string;
  from?: string;
  to?: string;
}

export class LedgerStore {
  private accounts = new Map<string, LedgerAccount>();
  private transactions: LedgerTransaction[] = [];
  private idempotencyRecords = new Map<string, IdempotencyRecord>();
  private sequenceCounter = 0;

  constructor() {
    this.seedInitialData();
  }

  private nextSequence(): number {
    this.sequenceCounter += 1;
    return this.sequenceCounter;
  }

  private hashTransactionPayload(payload: {
    accountId: string;
    type: EntryType;
    amountCents: number;
    description: string;
    reference: string;
  }): string {
    const canonical = JSON.stringify({
      accountId: payload.accountId,
      type: payload.type,
      amountCents: payload.amountCents,
      description: payload.description,
      reference: payload.reference,
    });
    return crypto.createHash('sha256').update(canonical).digest('hex');
  }

  private computeBalanceStats(accountId: string): {
    balanceCents: number;
    totalCreditsCents: number;
    totalDebitsCents: number;
    transactionCount: number;
  } {
    let totalCreditsCents = 0;
    let totalDebitsCents = 0;
    let transactionCount = 0;

    for (const tx of this.transactions) {
      if (tx.accountId !== accountId) continue;
      transactionCount += 1;
      if (tx.type === 'CREDIT') {
        totalCreditsCents += tx.amountCents;
      } else {
        totalDebitsCents += tx.amountCents;
      }
    }

    return {
      balanceCents: totalCreditsCents - totalDebitsCents,
      totalCreditsCents,
      totalDebitsCents,
      transactionCount,
    };
  }

  private toAccountSummary(account: LedgerAccount): AccountSummary {
    const stats = this.computeBalanceStats(account.id);
    return {
      ...account,
      ...stats,
    };
  }

  public listAccounts(filters?: { status?: AccountStatus; type?: AccountType; search?: string }): AccountSummary[] {
    let list = Array.from(this.accounts.values()).map((acc) => this.toAccountSummary(acc));

    if (filters?.status) {
      list = list.filter((acc) => acc.status === filters.status);
    }
    if (filters?.type) {
      list = list.filter((acc) => acc.type === filters.type);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      list = list.filter(
        (acc) =>
          acc.holderName.toLowerCase().includes(q) ||
          acc.externalReference.toLowerCase().includes(q) ||
          acc.id.toLowerCase().includes(q)
      );
    }

    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  public getAccountById(accountId: string): AccountSummary {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(404, 'ACCOUNT_NOT_FOUND', `Account '${accountId}' was not found.`);
    }
    return this.toAccountSummary(account);
  }

  public createAccount(input: CreateAccountRequest): AccountSummary {
    const fieldErrors: FieldError[] = [];

    const holderName = typeof input.holderName === 'string' ? input.holderName.trim() : '';
    const externalReference =
      typeof input.externalReference === 'string' ? input.externalReference.trim().toUpperCase() : '';
    const type = input.type;
    const currency = input.currency ?? 'USD';

    if (holderName.length < 2 || holderName.length > 120) {
      fieldErrors.push({
        field: 'holderName',
        message: 'Account holder name must be between 2 and 120 characters.',
      });
    }

    if (!/^[A-Z0-9_-]{3,40}$/.test(externalReference)) {
      fieldErrors.push({
        field: 'externalReference',
        message: 'External reference must be 3-40 uppercase letters, digits, underscores, or hyphens.',
      });
    }

    if (!VALID_ACCOUNT_TYPES.has(type)) {
      fieldErrors.push({
        field: 'type',
        message: 'Account type must be one of OPERATING, SETTLEMENT, ESCROW, or FEE_REVENUE.',
      });
    }

    if (currency !== 'USD') {
      fieldErrors.push({
        field: 'currency',
        message: 'Only USD accounts are supported in Phase 1.',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(400, 'VALIDATION_ERROR', 'Account registration payload failed validation.', {
        fieldErrors,
      });
    }

    for (const existing of this.accounts.values()) {
      if (existing.externalReference === externalReference) {
        throw new LedgerError(
          409,
          'DUPLICATE_EXTERNAL_REFERENCE',
          `An account with external reference '${externalReference}' already exists.`,
          { details: { existingAccountId: existing.id } }
        );
      }
    }

    const now = new Date().toISOString();
    const id = `acc_${crypto.randomBytes(6).toString('hex')}`;
    const account: LedgerAccount = {
      id,
      externalReference,
      holderName,
      type,
      currency: 'USD',
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };

    this.accounts.set(id, account);
    return this.toAccountSummary(account);
  }

  public updateAccountStatus(accountId: string, status: AccountStatus): AccountSummary {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(404, 'ACCOUNT_NOT_FOUND', `Account '${accountId}' was not found.`);
    }

    if (!VALID_STATUSES.has(status)) {
      throw new LedgerError(400, 'VALIDATION_ERROR', 'Account status must be ACTIVE or FROZEN.', {
        fieldErrors: [{ field: 'status', message: 'Must be ACTIVE or FROZEN.' }],
      });
    }

    const updated: LedgerAccount = {
      ...account,
      status,
      updatedAt: new Date().toISOString(),
    };
    this.accounts.set(accountId, updated);
    return this.toAccountSummary(updated);
  }

  public getAccountBalance(accountId: string): AccountBalance {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(404, 'ACCOUNT_NOT_FOUND', `Account '${accountId}' was not found.`);
    }

    const stats = this.computeBalanceStats(accountId);
    return {
      accountId: account.id,
      currency: account.currency,
      balanceCents: stats.balanceCents,
      totalCreditsCents: stats.totalCreditsCents,
      totalDebitsCents: stats.totalDebitsCents,
      transactionCount: stats.transactionCount,
      asOf: new Date().toISOString(),
    };
  }

  public listTransactions(filters?: TransactionFilters): LedgerTransaction[] {
    let results = [...this.transactions];

    if (filters?.accountId) {
      results = results.filter((tx) => tx.accountId === filters.accountId);
    }

    if (filters?.type && VALID_ENTRY_TYPES.has(filters.type)) {
      results = results.filter((tx) => tx.type === filters.type);
    }

    if (filters?.from) {
      const fromTime = Date.parse(filters.from);
      if (!Number.isNaN(fromTime)) {
        results = results.filter((tx) => Date.parse(tx.createdAt) >= fromTime);
      }
    }

    if (filters?.to) {
      const toTime = Date.parse(filters.to);
      if (!Number.isNaN(toTime)) {
        results = results.filter((tx) => Date.parse(tx.createdAt) <= toTime);
      }
    }

    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      results = results.filter(
        (tx) =>
          tx.id.toLowerCase().includes(q) ||
          tx.description.toLowerCase().includes(q) ||
          tx.reference.toLowerCase().includes(q) ||
          tx.idempotencyKey.toLowerCase().includes(q) ||
          tx.accountName.toLowerCase().includes(q)
      );
    }

    return results.sort((a, b) => b.sequenceNumber - a.sequenceNumber);
  }

  public getAccountStatement(accountId: string, filters?: Omit<TransactionFilters, 'accountId'>): AccountStatementResponse {
    const summary = this.getAccountById(accountId);
    const allForAccount = this.transactions
      .filter((tx) => tx.accountId === accountId)
      .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

    const fromTime = filters?.from ? Date.parse(filters.from) : Number.NaN;
    const toTime = filters?.to ? Date.parse(filters.to) : Number.NaN;

    let openingBalanceCents = 0;
    const periodEntries: LedgerTransaction[] = [];

    for (const tx of allForAccount) {
      const txTime = Date.parse(tx.createdAt);
      if (!Number.isNaN(fromTime) && txTime < fromTime) {
        openingBalanceCents = tx.balanceAfterCents;
        continue;
      }
      if (!Number.isNaN(toTime) && txTime > toTime) {
        continue;
      }
      periodEntries.push(tx);
    }

    let filtered = periodEntries;
    if (filters?.type && VALID_ENTRY_TYPES.has(filters.type)) {
      filtered = filtered.filter((tx) => tx.type === filters.type);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      filtered = filtered.filter(
        (tx) =>
          tx.id.toLowerCase().includes(q) ||
          tx.description.toLowerCase().includes(q) ||
          tx.reference.toLowerCase().includes(q) ||
          tx.idempotencyKey.toLowerCase().includes(q)
      );
    }

    let periodCreditsCents = 0;
    let periodDebitsCents = 0;
    for (const tx of filtered) {
      if (tx.type === 'CREDIT') {
        periodCreditsCents += tx.amountCents;
      } else {
        periodDebitsCents += tx.amountCents;
      }
    }

    const closingBalanceCents =
      periodEntries.length > 0 ? periodEntries[periodEntries.length - 1].balanceAfterCents : openingBalanceCents;

    return {
      account: summary,
      entries: [...filtered].sort((a, b) => b.sequenceNumber - a.sequenceNumber),
      openingBalanceCents,
      closingBalanceCents,
      periodCreditsCents,
      periodDebitsCents,
      generatedAt: new Date().toISOString(),
    };
  }

  public postTransaction(
    input: CreateTransactionRequest,
    headerIdempotencyKey?: string,
    overrideTimestamp?: string
  ): CreateTransactionResponse {
    const fieldErrors: FieldError[] = [];

    const idempotencyKey = (headerIdempotencyKey ?? input.idempotencyKey ?? '').trim();
    const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
    const type = input.type;
    const amountCents = input.amountCents;
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const reference = typeof input.reference === 'string' && input.reference.trim() ? input.reference.trim() : 'MANUAL';

    if (idempotencyKey.length < 4 || idempotencyKey.length > 128) {
      fieldErrors.push({
        field: 'idempotencyKey',
        message: 'An Idempotency-Key header or field between 4 and 128 characters is required.',
      });
    }

    if (!accountId) {
      fieldErrors.push({ field: 'accountId', message: 'Target accountId is required.' });
    }

    if (!VALID_ENTRY_TYPES.has(type)) {
      fieldErrors.push({ field: 'type', message: 'Transaction type must be CREDIT or DEBIT.' });
    }

    if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      fieldErrors.push({
        field: 'amountCents',
        message: 'Amount must be a positive safe integer in minor units (cents). Floating-point values are prohibited.',
      });
    }

    if (description.length < 3 || description.length > 200) {
      fieldErrors.push({
        field: 'description',
        message: 'Description must be between 3 and 200 characters.',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(400, 'VALIDATION_ERROR', 'Transaction request failed validation.', {
        fieldErrors,
      });
    }

    const payloadHash = this.hashTransactionPayload({
      accountId,
      type,
      amountCents,
      description,
      reference,
    });

    const existingRecord = this.idempotencyRecords.get(idempotencyKey);
    if (existingRecord) {
      if (existingRecord.payloadHash !== payloadHash) {
        throw new LedgerError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          `Idempotency key '${idempotencyKey}' was already used with a different transaction payload.`,
          {
            details: {
              idempotencyKey,
              originalTransactionId: existingRecord.transactionId,
            },
          }
        );
      }

      const originalTx = this.transactions.find((t) => t.id === existingRecord.transactionId);
      if (originalTx) {
        return {
          transaction: originalTx,
          replayed: true,
          accountBalanceCents: existingRecord.accountBalanceCents,
        };
      }
    }

    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(404, 'ACCOUNT_NOT_FOUND', `Account '${accountId}' was not found.`);
    }

    if (account.status === 'FROZEN') {
      throw new LedgerError(
        422,
        'ACCOUNT_FROZEN',
        `Account '${account.holderName}' (${account.externalReference}) is currently frozen and cannot accept entries.`,
        { details: { accountId: account.id, status: account.status } }
      );
    }

    const currentStats = this.computeBalanceStats(account.id);
    const nextBalanceCents =
      type === 'CREDIT'
        ? currentStats.balanceCents + amountCents
        : currentStats.balanceCents - amountCents;

    if (type === 'DEBIT' && nextBalanceCents < 0) {
      throw new LedgerError(
        422,
        'INSUFFICIENT_FUNDS',
        `Debit exceeds available balance for account '${account.holderName}'.`,
        {
          details: {
            accountId: account.id,
            availableBalanceCents: currentStats.balanceCents,
            requestedDebitCents: amountCents,
            shortfallCents: Math.abs(nextBalanceCents),
          },
        }
      );
    }

    const sequenceNumber = this.nextSequence();
    const createdAt = overrideTimestamp ?? new Date().toISOString();
    const tx: LedgerTransaction = {
      id: `txn_${String(sequenceNumber).padStart(6, '0')}_${crypto.randomBytes(3).toString('hex')}`,
      sequenceNumber,
      accountId: account.id,
      accountName: account.holderName,
      type,
      amountCents,
      currency: account.currency,
      balanceAfterCents: nextBalanceCents,
      description,
      reference,
      idempotencyKey,
      createdAt,
    };

    this.transactions.push(tx);
    this.idempotencyRecords.set(idempotencyKey, {
      key: idempotencyKey,
      payloadHash,
      transactionId: tx.id,
      accountBalanceCents: nextBalanceCents,
      createdAt,
    });

    return {
      transaction: tx,
      replayed: false,
      accountBalanceCents: nextBalanceCents,
    };
  }

  public getOverview(): OverviewMetrics {
    const accounts = this.listAccounts();
    let totalLedgerBalanceCents = 0;
    let totalCreditsCents = 0;
    let totalDebitsCents = 0;
    let activeAccountCount = 0;
    let frozenAccountCount = 0;

    for (const acc of accounts) {
      totalLedgerBalanceCents += acc.balanceCents;
      totalCreditsCents += acc.totalCreditsCents;
      totalDebitsCents += acc.totalDebitsCents;
      if (acc.status === 'ACTIVE') activeAccountCount += 1;
      if (acc.status === 'FROZEN') frozenAccountCount += 1;
    }

    return {
      totalLedgerBalanceCents,
      totalCreditsCents,
      totalDebitsCents,
      accountCount: accounts.length,
      activeAccountCount,
      frozenAccountCount,
      transactionCount: this.transactions.length,
      idempotencyKeysRecorded: this.idempotencyRecords.size,
      accounts,
      recentTransactions: this.listTransactions().slice(0, 8),
    };
  }

  public resetDemoData(): void {
    this.accounts.clear();
    this.transactions = [];
    this.idempotencyRecords.clear();
    this.sequenceCounter = 0;
    this.seedInitialData();
  }

  private seedInitialData(): void {
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();

    const seedAccounts: Array<{
      id: string;
      externalReference: string;
      holderName: string;
      type: AccountType;
      status: AccountStatus;
      createdAt: string;
    }> = [
      {
        id: 'acc_nb_operating_01',
        externalReference: 'NB-MERIDIAN-OPS',
        holderName: 'Meridian SaaS Corp — Operating',
        type: 'OPERATING',
        status: 'ACTIVE',
        createdAt: hoursAgo(96),
      },
      {
        id: 'acc_nb_settlement_02',
        externalReference: 'NB-HARBOR-STL',
        holderName: 'Harbor Commerce — Card Settlement',
        type: 'SETTLEMENT',
        status: 'ACTIVE',
        createdAt: hoursAgo(84),
      },
      {
        id: 'acc_nb_escrow_03',
        externalReference: 'NB-VANGUARD-ESC',
        holderName: 'Vanguard Cloud Marketplace — Escrow',
        type: 'ESCROW',
        status: 'ACTIVE',
        createdAt: hoursAgo(72),
      },
      {
        id: 'acc_nb_fees_04',
        externalReference: 'NB-PLATFORM-FEES',
        holderName: 'NorthBridge Financial — Fee Revenue',
        type: 'FEE_REVENUE',
        status: 'ACTIVE',
        createdAt: hoursAgo(68),
      },
    ];

    for (const acc of seedAccounts) {
      this.accounts.set(acc.id, {
        ...acc,
        currency: 'USD',
        updatedAt: acc.createdAt,
      });
    }

    const seedTx: Array<{
      accountId: string;
      type: EntryType;
      amountCents: number;
      description: string;
      reference: string;
      idempotencyKey: string;
      createdAt: string;
    }> = [
      {
        accountId: 'acc_nb_operating_01',
        type: 'CREDIT',
        amountCents: 25000000,
        description: 'Initial treasury funding wire — Fedwire #882104',
        reference: 'WIRE-2026-882104',
        idempotencyKey: 'idem-seed-001-meridian-funding',
        createdAt: hoursAgo(70),
      },
      {
        accountId: 'acc_nb_settlement_02',
        type: 'CREDIT',
        amountCents: 14850000,
        description: 'Daily Visa/Mastercard batch settlement capture',
        reference: 'BATCH-20261206-01',
        idempotencyKey: 'idem-seed-002-harbor-batch',
        createdAt: hoursAgo(58),
      },
      {
        accountId: 'acc_nb_escrow_03',
        type: 'CREDIT',
        amountCents: 8400000,
        description: 'Enterprise milestone buyer deposit — Contract #409',
        reference: 'ESC-409-DEP',
        idempotencyKey: 'idem-seed-003-vanguard-deposit',
        createdAt: hoursAgo(49),
      },
      {
        accountId: 'acc_nb_operating_01',
        type: 'DEBIT',
        amountCents: 4215000,
        description: 'ACH payroll disbursement batch — US Engineering',
        reference: 'ACH-PAY-20261207',
        idempotencyKey: 'idem-seed-004-meridian-payroll',
        createdAt: hoursAgo(36),
      },
      {
        accountId: 'acc_nb_settlement_02',
        type: 'DEBIT',
        amountCents: 297000,
        description: 'Interchange and processing fee assessment',
        reference: 'FEE-BATCH-20261206',
        idempotencyKey: 'idem-seed-005-harbor-fee-debit',
        createdAt: hoursAgo(35),
      },
      {
        accountId: 'acc_nb_fees_04',
        type: 'CREDIT',
        amountCents: 297000,
        description: 'Platform processing fee recognition — Harbor Commerce',
        reference: 'FEE-BATCH-20261206',
        idempotencyKey: 'idem-seed-006-platform-fee-credit',
        createdAt: hoursAgo(35),
      },
      {
        accountId: 'acc_nb_settlement_02',
        type: 'DEBIT',
        amountCents: 6500000,
        description: 'Merchant payout release to external checking account',
        reference: 'PAYOUT-HB-9012',
        idempotencyKey: 'idem-seed-007-harbor-payout',
        createdAt: hoursAgo(18),
      },
      {
        accountId: 'acc_nb_operating_01',
        type: 'CREDIT',
        amountCents: 3180500,
        description: 'Annual enterprise subscription invoice #INV-9412',
        reference: 'INV-9412',
        idempotencyKey: 'idem-seed-008-meridian-invoice',
        createdAt: hoursAgo(9),
      },
      {
        accountId: 'acc_nb_escrow_03',
        type: 'DEBIT',
        amountCents: 2100000,
        description: 'Milestone 1 verified payout release to vendor',
        reference: 'ESC-409-REL-01',
        idempotencyKey: 'idem-seed-009-vanguard-release',
        createdAt: hoursAgo(4),
      },
    ];

    for (const item of seedTx) {
      this.postTransaction(
        {
          accountId: item.accountId,
          type: item.type,
          amountCents: item.amountCents,
          description: item.description,
          reference: item.reference,
        },
        item.idempotencyKey,
        item.createdAt
      );
    }
  }
}

export const ledgerStore = new LedgerStore();
