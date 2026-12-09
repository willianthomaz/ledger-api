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
  CreateTransferRequest,
  CreateTransferResponse,
  CurrencyCode,
  CurrencyTotals,
  EntryType,
  FieldError,
  IntegrityReport,
  LedgerAccount,
  LedgerTransaction,
  OutboxEvent,
  OutboxEventType,
  OverviewMetrics,
  PaginatedTransactionsResponse,
  ReverseTransactionResponse,
} from '../types/ledger.ts';

const GENESIS_HASH = 'GENESIS_NORTHBRIDGE_LEDGER_2026';

const VALID_ACCOUNT_TYPES: ReadonlySet<AccountType> = new Set([
  'OPERATING',
  'SETTLEMENT',
  'ESCROW',
  'FEE_REVENUE',
]);

const VALID_CURRENCIES: ReadonlySet<CurrencyCode> = new Set(['BRL', 'USD']);
const VALID_ENTRY_TYPES: ReadonlySet<EntryType> = new Set(['CREDIT', 'DEBIT']);
const VALID_STATUSES: ReadonlySet<AccountStatus> = new Set(['ACTIVE', 'FROZEN', 'CLOSED']);

export class LedgerError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly title: string;
  public readonly fieldErrors?: FieldError[];
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    title: string,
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
    this.title = title;
    this.fieldErrors = options?.fieldErrors;
    this.details = options?.details;
  }
}

interface IdempotencyRecord {
  key: string;
  scope: 'transaction' | 'transfer' | 'reversal';
  payloadHash: string;
  responseSnapshot: unknown;
  createdAt: string;
}

export interface TransactionFilters {
  accountId?: string;
  type?: EntryType;
  currency?: CurrencyCode;
  search?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}

export class LedgerStore {
  private accounts = new Map<string, LedgerAccount>();
  private transactions: LedgerTransaction[] = [];
  private idempotencyRecords = new Map<string, IdempotencyRecord>();
  private outboxEvents: OutboxEvent[] = [];
  private sequenceCounter = 0;
  private lastHash = GENESIS_HASH;
  private transferCount = 0;
  private reversalCount = 0;
  private readonly outboxSigningKey: string;

  // Contadores de observabilidade (OpenMetrics / Prometheus)
  public metrics = {
    requestsTotal: 0,
    errorsTotal: 0,
    idempotencyReplaysTotal: 0,
    idempotencyConflictsTotal: 0,
  };

  constructor(options?: { seed?: boolean }) {
    this.outboxSigningKey =
      process.env.OUTBOX_SIGNING_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
    if (options?.seed !== false) {
      this.seedInitialData();
    }
  }

  private nextSequence(): number {
    this.sequenceCounter += 1;
    return this.sequenceCounter;
  }

  private hashCanonical(payload: Record<string, unknown>): string {
    return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  }

  private computeEntryHash(entry: {
    previousHash: string;
    sequenceNumber: number;
    id: string;
    accountId: string;
    type: EntryType;
    amountCents: number;
    currency: CurrencyCode;
    balanceAfterCents: number;
    idempotencyKey: string;
    createdAt: string;
  }): string {
    const preimage = [
      entry.previousHash,
      entry.sequenceNumber,
      entry.id,
      entry.accountId,
      entry.type,
      entry.amountCents,
      entry.currency,
      entry.balanceAfterCents,
      entry.idempotencyKey,
      entry.createdAt,
    ].join('|');
    return crypto.createHash('sha256').update(preimage).digest('hex');
  }

  private appendOutboxEvent(
    type: OutboxEventType,
    aggregateId: string,
    correlationId: string,
    payload: Record<string, unknown>,
    occurredAt?: string
  ): OutboxEvent {
    const timestamp = occurredAt ?? new Date().toISOString();
    const id = `evt_${crypto.randomBytes(6).toString('hex')}`;
    const bodyForHmac = JSON.stringify({ id, type, aggregateId, correlationId, occurredAt: timestamp, payload });
    const hmacSignature = crypto
      .createHmac('sha256', this.outboxSigningKey)
      .update(bodyForHmac)
      .digest('hex');

    const event: OutboxEvent = {
      id,
      type,
      aggregateId,
      correlationId,
      occurredAt: timestamp,
      hmacSignature,
      payload,
    };

    this.outboxEvents.unshift(event);
    return event;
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
    return {
      ...account,
      ...this.computeBalanceStats(account.id),
    };
  }

  private ensureAccountAcceptsEntries(account: LedgerAccount): void {
    if (account.status === 'FROZEN') {
      throw new LedgerError(
        422,
        'ACCOUNT_FROZEN',
        'Conta congelada',
        `A conta '${account.holderName}' (${account.externalReference}) está congelada e não aceita movimentações.`,
        { details: { accountId: account.id, status: account.status } }
      );
    }
    if (account.status === 'CLOSED') {
      throw new LedgerError(
        422,
        'ACCOUNT_CLOSED',
        'Conta encerrada',
        `A conta '${account.holderName}' (${account.externalReference}) está encerrada permanentemente.`,
        { details: { accountId: account.id, status: account.status } }
      );
    }
  }

  private appendLedgerEntry(params: {
    account: LedgerAccount;
    type: EntryType;
    amountCents: number;
    balanceAfterCents: number;
    description: string;
    reference: string;
    idempotencyKey: string;
    correlationId: string;
    journalId?: string;
    reversedTransactionId?: string;
    createdAt?: string;
  }): LedgerTransaction {
    const sequenceNumber = this.nextSequence();
    const createdAt = params.createdAt ?? new Date().toISOString();
    const id = `txn_${String(sequenceNumber).padStart(6, '0')}_${crypto.randomBytes(3).toString('hex')}`;
    const previousHash = this.lastHash;
    const entryHash = this.computeEntryHash({
      previousHash,
      sequenceNumber,
      id,
      accountId: params.account.id,
      type: params.type,
      amountCents: params.amountCents,
      currency: params.account.currency,
      balanceAfterCents: params.balanceAfterCents,
      idempotencyKey: params.idempotencyKey,
      createdAt,
    });

    const tx: LedgerTransaction = {
      id,
      sequenceNumber,
      ...(params.journalId ? { journalId: params.journalId } : {}),
      accountId: params.account.id,
      accountName: params.account.holderName,
      type: params.type,
      amountCents: params.amountCents,
      currency: params.account.currency,
      balanceAfterCents: params.balanceAfterCents,
      description: params.description,
      reference: params.reference,
      idempotencyKey: params.idempotencyKey,
      correlationId: params.correlationId,
      ...(params.reversedTransactionId ? { reversedTransactionId: params.reversedTransactionId } : {}),
      previousHash,
      entryHash,
      createdAt,
    };

    this.transactions.push(tx);
    this.lastHash = entryHash;
    return tx;
  }

  public listAccounts(filters?: {
    status?: AccountStatus;
    type?: AccountType;
    currency?: CurrencyCode;
    search?: string;
  }): AccountSummary[] {
    let list = Array.from(this.accounts.values()).map((acc) => this.toAccountSummary(acc));

    if (filters?.status) {
      list = list.filter((acc) => acc.status === filters.status);
    }
    if (filters?.type) {
      list = list.filter((acc) => acc.type === filters.type);
    }
    if (filters?.currency) {
      list = list.filter((acc) => acc.currency === filters.currency);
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
      throw new LedgerError(
        404,
        'ACCOUNT_NOT_FOUND',
        'Conta não encontrada',
        `A conta '${accountId}' não foi localizada no livro-razão.`
      );
    }
    return this.toAccountSummary(account);
  }

  public createAccount(input: CreateAccountRequest, correlationId = 'cor_local'): AccountSummary {
    const fieldErrors: FieldError[] = [];

    const holderName = typeof input.holderName === 'string' ? input.holderName.trim() : '';
    const externalReference =
      typeof input.externalReference === 'string' ? input.externalReference.trim().toUpperCase() : '';
    const type = input.type;
    const currency = (input.currency ?? 'BRL') as CurrencyCode;

    if (holderName.length < 2 || holderName.length > 120) {
      fieldErrors.push({
        field: 'holderName',
        message: 'O nome do titular deve ter entre 2 e 120 caracteres.',
      });
    }

    if (!/^[A-Z0-9_-]{3,40}$/.test(externalReference)) {
      fieldErrors.push({
        field: 'externalReference',
        message: 'A referência externa deve ter de 3 a 40 caracteres (A-Z, 0-9, _ ou -).',
      });
    }

    if (!VALID_ACCOUNT_TYPES.has(type)) {
      fieldErrors.push({
        field: 'type',
        message: 'Tipo inválido. Use OPERATING, SETTLEMENT, ESCROW ou FEE_REVENUE.',
      });
    }

    if (!VALID_CURRENCIES.has(currency)) {
      fieldErrors.push({
        field: 'currency',
        message: 'Moeda não suportada. Utilize BRL ou USD.',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(
        400,
        'VALIDATION_ERROR',
        'Erro de validação no cadastro de conta',
        'Um ou mais campos obrigatórios do cadastro de conta são inválidos.',
        { fieldErrors }
      );
    }

    for (const existing of this.accounts.values()) {
      if (existing.externalReference === externalReference) {
        throw new LedgerError(
          409,
          'DUPLICATE_EXTERNAL_REFERENCE',
          'Referência externa duplicada',
          `Já existe uma conta cadastrada com a referência '${externalReference}'.`,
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
      currency,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    };

    this.accounts.set(id, account);
    this.appendOutboxEvent('account.created', id, correlationId, {
      accountId: id,
      externalReference,
      holderName,
      type,
      currency,
    });

    return this.toAccountSummary(account);
  }

  public updateAccountStatus(
    accountId: string,
    status: AccountStatus,
    correlationId = 'cor_local'
  ): AccountSummary {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(
        404,
        'ACCOUNT_NOT_FOUND',
        'Conta não encontrada',
        `A conta '${accountId}' não foi localizada.`
      );
    }

    if (!VALID_STATUSES.has(status)) {
      throw new LedgerError(
        400,
        'VALIDATION_ERROR',
        'Status inválido',
        'O status da conta deve ser ACTIVE, FROZEN ou CLOSED.',
        { fieldErrors: [{ field: 'status', message: 'Use ACTIVE, FROZEN ou CLOSED.' }] }
      );
    }

    if (account.status === 'CLOSED' && status !== 'CLOSED') {
      throw new LedgerError(
        422,
        'ACCOUNT_CLOSED',
        'Conta encerrada não pode ser reativada',
        `A conta '${account.holderName}' está encerrada e não permite alteração de status.`
      );
    }

    if (status === 'CLOSED') {
      const stats = this.computeBalanceStats(accountId);
      if (stats.balanceCents !== 0) {
        throw new LedgerError(
          422,
          'ACCOUNT_NON_ZERO_BALANCE',
          'Saldo diferente de zero',
          'Só é permitido encerrar contas com saldo zerado (0 centavos).',
          { details: { accountId, balanceCents: stats.balanceCents, currency: account.currency } }
        );
      }
    }

    const previousStatus = account.status;
    const updated: LedgerAccount = {
      ...account,
      status,
      updatedAt: new Date().toISOString(),
    };
    this.accounts.set(accountId, updated);

    if (previousStatus !== status) {
      this.appendOutboxEvent('account.status_changed', accountId, correlationId, {
        accountId,
        previousStatus,
        newStatus: status,
      });
    }

    return this.toAccountSummary(updated);
  }

  public getAccountBalance(accountId: string): AccountBalance {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(
        404,
        'ACCOUNT_NOT_FOUND',
        'Conta não encontrada',
        `A conta '${accountId}' não foi localizada.`
      );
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
    if (filters?.currency && VALID_CURRENCIES.has(filters.currency)) {
      results = results.filter((tx) => tx.currency === filters.currency);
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
          (tx.journalId?.toLowerCase().includes(q) ?? false) ||
          tx.description.toLowerCase().includes(q) ||
          tx.reference.toLowerCase().includes(q) ||
          tx.idempotencyKey.toLowerCase().includes(q) ||
          tx.accountName.toLowerCase().includes(q) ||
          tx.entryHash.toLowerCase().includes(q)
      );
    }

    return results.sort((a, b) => b.sequenceNumber - a.sequenceNumber);
  }

  public listTransactionsPaginated(filters?: TransactionFilters): PaginatedTransactionsResponse {
    const allMatching = this.listTransactions(filters);
    const totalCount = allMatching.length;
    const rawLimit = filters?.limit ?? 25;
    const limit = Math.min(Math.max(1, Math.trunc(rawLimit)), 100);

    let startIndex = 0;
    if (filters?.cursor) {
      const cursorSeq = Number.parseInt(filters.cursor, 10);
      if (!Number.isNaN(cursorSeq)) {
        const idx = allMatching.findIndex((tx) => tx.sequenceNumber < cursorSeq);
        startIndex = idx === -1 ? allMatching.length : idx;
      }
    }

    const slice = allMatching.slice(startIndex, startIndex + limit);
    const hasMore = startIndex + limit < allMatching.length;
    const nextCursor = hasMore && slice.length > 0 ? String(slice[slice.length - 1].sequenceNumber) : null;

    return {
      data: slice,
      pagination: {
        limit,
        nextCursor,
        hasMore,
        totalCount,
      },
    };
  }

  public getAccountStatement(
    accountId: string,
    filters?: Omit<TransactionFilters, 'accountId'>
  ): AccountStatementResponse {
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
      if (tx.type === 'CREDIT') periodCreditsCents += tx.amountCents;
      else periodDebitsCents += tx.amountCents;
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
    options?: { correlationId?: string; overrideTimestamp?: string }
  ): CreateTransactionResponse {
    const fieldErrors: FieldError[] = [];
    const correlationId = options?.correlationId ?? `cor_${crypto.randomBytes(5).toString('hex')}`;

    const idempotencyKey = (headerIdempotencyKey ?? input.idempotencyKey ?? '').trim();
    const accountId = typeof input.accountId === 'string' ? input.accountId.trim() : '';
    const type = input.type;
    const amountCents = input.amountCents;
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const reference = typeof input.reference === 'string' && input.reference.trim() ? input.reference.trim() : 'MANUAL';

    if (idempotencyKey.length < 4 || idempotencyKey.length > 128) {
      fieldErrors.push({
        field: 'idempotencyKey',
        message: 'Informe o cabeçalho Idempotency-Key (ou campo) com 4 a 128 caracteres.',
      });
    }

    if (!accountId) {
      fieldErrors.push({ field: 'accountId', message: 'O identificador da conta (accountId) é obrigatório.' });
    }

    if (!VALID_ENTRY_TYPES.has(type)) {
      fieldErrors.push({ field: 'type', message: 'O tipo do lançamento deve ser CREDIT ou DEBIT.' });
    }

    if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      fieldErrors.push({
        field: 'amountCents',
        message:
          'O valor deve ser um inteiro positivo em centavos (unidades menores). Ponto flutuante é proibido.',
      });
    }

    if (description.length < 3 || description.length > 200) {
      fieldErrors.push({
        field: 'description',
        message: 'A descrição deve conter entre 3 e 200 caracteres.',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(
        400,
        'VALIDATION_ERROR',
        'Erro de validação no lançamento',
        'A requisição de lançamento financeiro não atendeu às regras de validação.',
        { fieldErrors }
      );
    }

    const payloadHash = this.hashCanonical({
      scope: 'transaction',
      accountId,
      type,
      amountCents,
      description,
      reference,
    });

    const existingRecord = this.idempotencyRecords.get(idempotencyKey);
    if (existingRecord) {
      if (existingRecord.scope !== 'transaction' || existingRecord.payloadHash !== payloadHash) {
        this.metrics.idempotencyConflictsTotal += 1;
        throw new LedgerError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'Conflito de chave de idempotência',
          `A chave '${idempotencyKey}' já foi utilizada anteriormente com um payload diferente.`,
          { details: { idempotencyKey } }
        );
      }
      this.metrics.idempotencyReplaysTotal += 1;
      const snap = existingRecord.responseSnapshot as CreateTransactionResponse;
      return { ...snap, replayed: true };
    }

    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError(
        404,
        'ACCOUNT_NOT_FOUND',
        'Conta não encontrada',
        `A conta '${accountId}' não foi localizada.`
      );
    }

    this.ensureAccountAcceptsEntries(account);

    const currentStats = this.computeBalanceStats(account.id);
    const nextBalanceCents =
      type === 'CREDIT'
        ? currentStats.balanceCents + amountCents
        : currentStats.balanceCents - amountCents;

    if (type === 'DEBIT' && nextBalanceCents < 0) {
      throw new LedgerError(
        422,
        'INSUFFICIENT_FUNDS',
        'Saldo insuficiente',
        `O débito excede o saldo disponível na conta '${account.holderName}'.`,
        {
          details: {
            accountId: account.id,
            currency: account.currency,
            availableBalanceCents: currentStats.balanceCents,
            requestedDebitCents: amountCents,
            shortfallCents: Math.abs(nextBalanceCents),
          },
        }
      );
    }

    const tx = this.appendLedgerEntry({
      account,
      type,
      amountCents,
      balanceAfterCents: nextBalanceCents,
      description,
      reference,
      idempotencyKey,
      correlationId,
      createdAt: options?.overrideTimestamp,
    });

    const response: CreateTransactionResponse = {
      transaction: tx,
      replayed: false,
      accountBalanceCents: nextBalanceCents,
    };

    this.idempotencyRecords.set(idempotencyKey, {
      key: idempotencyKey,
      scope: 'transaction',
      payloadHash,
      responseSnapshot: response,
      createdAt: tx.createdAt,
    });

    this.appendOutboxEvent(
      'transaction.posted',
      tx.id,
      correlationId,
      {
        transactionId: tx.id,
        accountId: account.id,
        type: tx.type,
        amountCents: tx.amountCents,
        currency: tx.currency,
        balanceAfterCents: tx.balanceAfterCents,
        entryHash: tx.entryHash,
      },
      tx.createdAt
    );

    return response;
  }

  /**
   * Transferência atômica por partidas dobradas (Double-Entry).
   * Debita a conta de origem e credita a conta de destino na mesma moeda e journalId.
   */
  public postTransfer(
    input: CreateTransferRequest,
    headerIdempotencyKey?: string,
    options?: { correlationId?: string; overrideTimestamp?: string }
  ): CreateTransferResponse {
    const fieldErrors: FieldError[] = [];
    const correlationId = options?.correlationId ?? `cor_${crypto.randomBytes(5).toString('hex')}`;

    const idempotencyKey = (headerIdempotencyKey ?? input.idempotencyKey ?? '').trim();
    const sourceAccountId = typeof input.sourceAccountId === 'string' ? input.sourceAccountId.trim() : '';
    const destinationAccountId =
      typeof input.destinationAccountId === 'string' ? input.destinationAccountId.trim() : '';
    const amountCents = input.amountCents;
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    const reference = typeof input.reference === 'string' && input.reference.trim() ? input.reference.trim() : 'TRF';

    if (idempotencyKey.length < 4 || idempotencyKey.length > 128) {
      fieldErrors.push({
        field: 'idempotencyKey',
        message: 'Informe o cabeçalho Idempotency-Key com 4 a 128 caracteres.',
      });
    }
    if (!sourceAccountId) {
      fieldErrors.push({ field: 'sourceAccountId', message: 'A conta de origem é obrigatória.' });
    }
    if (!destinationAccountId) {
      fieldErrors.push({ field: 'destinationAccountId', message: 'A conta de destino é obrigatória.' });
    }
    if (sourceAccountId && destinationAccountId && sourceAccountId === destinationAccountId) {
      fieldErrors.push({
        field: 'destinationAccountId',
        message: 'A conta de origem e a conta de destino devem ser diferentes.',
      });
    }
    if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      fieldErrors.push({
        field: 'amountCents',
        message: 'O valor da transferência deve ser um inteiro positivo em centavos.',
      });
    }
    if (description.length < 3 || description.length > 200) {
      fieldErrors.push({
        field: 'description',
        message: 'A descrição deve conter entre 3 e 200 caracteres.',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(
        400,
        'VALIDATION_ERROR',
        'Erro de validação na transferência',
        'A solicitação de transferência por partidas dobradas contém campos inválidos.',
        { fieldErrors }
      );
    }

    const payloadHash = this.hashCanonical({
      scope: 'transfer',
      sourceAccountId,
      destinationAccountId,
      amountCents,
      description,
      reference,
    });

    const existingRecord = this.idempotencyRecords.get(idempotencyKey);
    if (existingRecord) {
      if (existingRecord.scope !== 'transfer' || existingRecord.payloadHash !== payloadHash) {
        this.metrics.idempotencyConflictsTotal += 1;
        throw new LedgerError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'Conflito de chave de idempotência',
          `A chave '${idempotencyKey}' já foi utilizada para outra operação com payload divergente.`,
          { details: { idempotencyKey } }
        );
      }
      this.metrics.idempotencyReplaysTotal += 1;
      const snap = existingRecord.responseSnapshot as CreateTransferResponse;
      return { ...snap, replayed: true };
    }

    const sourceAccount = this.accounts.get(sourceAccountId);
    if (!sourceAccount) {
      throw new LedgerError(
        404,
        'SOURCE_ACCOUNT_NOT_FOUND',
        'Conta de origem não encontrada',
        `A conta de origem '${sourceAccountId}' não existe.`
      );
    }

    const destAccount = this.accounts.get(destinationAccountId);
    if (!destAccount) {
      throw new LedgerError(
        404,
        'DESTINATION_ACCOUNT_NOT_FOUND',
        'Conta de destino não encontrada',
        `A conta de destino '${destinationAccountId}' não existe.`
      );
    }

    this.ensureAccountAcceptsEntries(sourceAccount);
    this.ensureAccountAcceptsEntries(destAccount);

    if (sourceAccount.currency !== destAccount.currency) {
      throw new LedgerError(
        422,
        'CURRENCY_MISMATCH',
        'Incompatibilidade de moedas',
        `Transferências exigem contas na mesma moeda (${sourceAccount.currency} ≠ ${destAccount.currency}).`,
        {
          details: {
            sourceCurrency: sourceAccount.currency,
            destinationCurrency: destAccount.currency,
          },
        }
      );
    }

    const sourceStats = this.computeBalanceStats(sourceAccount.id);
    const destStats = this.computeBalanceStats(destAccount.id);
    const nextSourceBalance = sourceStats.balanceCents - amountCents;
    const nextDestBalance = destStats.balanceCents + amountCents;

    if (nextSourceBalance < 0) {
      throw new LedgerError(
        422,
        'INSUFFICIENT_FUNDS',
        'Saldo insuficiente na conta de origem',
        `A conta '${sourceAccount.holderName}' não possui saldo suficiente para esta transferência.`,
        {
          details: {
            accountId: sourceAccount.id,
            currency: sourceAccount.currency,
            availableBalanceCents: sourceStats.balanceCents,
            requestedAmountCents: amountCents,
            shortfallCents: Math.abs(nextSourceBalance),
          },
        }
      );
    }

    const journalId = `jnl_${crypto.randomBytes(6).toString('hex')}`;
    const timestamp = options?.overrideTimestamp ?? new Date().toISOString();

    const debitTx = this.appendLedgerEntry({
      account: sourceAccount,
      type: 'DEBIT',
      amountCents,
      balanceAfterCents: nextSourceBalance,
      description: `${description} → ${destAccount.holderName}`,
      reference,
      idempotencyKey: `${idempotencyKey}:debit`,
      correlationId,
      journalId,
      createdAt: timestamp,
    });

    const creditTx = this.appendLedgerEntry({
      account: destAccount,
      type: 'CREDIT',
      amountCents,
      balanceAfterCents: nextDestBalance,
      description: `${description} ← ${sourceAccount.holderName}`,
      reference,
      idempotencyKey: `${idempotencyKey}:credit`,
      correlationId,
      journalId,
      createdAt: timestamp,
    });

    this.transferCount += 1;

    const response: CreateTransferResponse = {
      journalId,
      currency: sourceAccount.currency,
      amountCents,
      debitTransaction: debitTx,
      creditTransaction: creditTx,
      sourceBalanceCents: nextSourceBalance,
      destinationBalanceCents: nextDestBalance,
      replayed: false,
    };

    this.idempotencyRecords.set(idempotencyKey, {
      key: idempotencyKey,
      scope: 'transfer',
      payloadHash,
      responseSnapshot: response,
      createdAt: timestamp,
    });

    this.appendOutboxEvent(
      'transfer.completed',
      journalId,
      correlationId,
      {
        journalId,
        currency: sourceAccount.currency,
        amountCents,
        sourceAccountId: sourceAccount.id,
        destinationAccountId: destAccount.id,
        debitTransactionId: debitTx.id,
        creditTransactionId: creditTx.id,
      },
      timestamp
    );

    return response;
  }

  /**
   * Estorno imutável (Reversal): lança entrada compensatória sem nunca apagar ou editar o registro original.
   */
  public reverseTransaction(
    transactionId: string,
    reasonRaw: string,
    headerIdempotencyKey?: string,
    correlationId = `cor_${crypto.randomBytes(5).toString('hex')}`
  ): ReverseTransactionResponse {
    const idempotencyKey = (headerIdempotencyKey ?? '').trim();
    const reason = typeof reasonRaw === 'string' ? reasonRaw.trim() : '';
    const fieldErrors: FieldError[] = [];

    if (idempotencyKey.length < 4 || idempotencyKey.length > 128) {
      fieldErrors.push({
        field: 'idempotencyKey',
        message: 'Informe o cabeçalho Idempotency-Key com 4 a 128 caracteres para o estorno.',
      });
    }
    if (reason.length < 3 || reason.length > 200) {
      fieldErrors.push({
        field: 'reason',
        message: 'Informe o motivo do estorno (entre 3 e 200 caracteres).',
      });
    }

    if (fieldErrors.length > 0) {
      throw new LedgerError(
        400,
        'VALIDATION_ERROR',
        'Erro de validação no estorno',
        'Os dados informados para o estorno são inválidos.',
        { fieldErrors }
      );
    }

    const payloadHash = this.hashCanonical({
      scope: 'reversal',
      transactionId,
      reason,
    });

    const existingRecord = this.idempotencyRecords.get(idempotencyKey);
    if (existingRecord) {
      if (existingRecord.scope !== 'reversal' || existingRecord.payloadHash !== payloadHash) {
        this.metrics.idempotencyConflictsTotal += 1;
        throw new LedgerError(
          409,
          'IDEMPOTENCY_KEY_CONFLICT',
          'Conflito de chave de idempotência',
          `A chave '${idempotencyKey}' já foi utilizada em outra operação.`,
          { details: { idempotencyKey } }
        );
      }
      this.metrics.idempotencyReplaysTotal += 1;
      const snap = existingRecord.responseSnapshot as ReverseTransactionResponse;
      return { ...snap, replayed: true };
    }

    const original = this.transactions.find((t) => t.id === transactionId);
    if (!original) {
      throw new LedgerError(
        404,
        'TRANSACTION_NOT_FOUND',
        'Lançamento não encontrado',
        `O lançamento '${transactionId}' não foi localizado no livro-razão.`
      );
    }

    if (original.reversedTransactionId) {
      throw new LedgerError(
        422,
        'CANNOT_REVERSE_REVERSAL',
        'Não é possível estornar um estorno',
        'Lançamentos compensatórios de estorno não podem ser estornados novamente.'
      );
    }

    if (original.reversedByTransactionId) {
      throw new LedgerError(
        409,
        'ALREADY_REVERSED',
        'Lançamento já estornado',
        `O lançamento '${original.id}' já foi estornado anteriormente por '${original.reversedByTransactionId}'.`,
        { details: { reversedByTransactionId: original.reversedByTransactionId } }
      );
    }

    const account = this.accounts.get(original.accountId);
    if (!account) {
      throw new LedgerError(404, 'ACCOUNT_NOT_FOUND', 'Conta não encontrada', 'Conta associada não encontrada.');
    }

    this.ensureAccountAcceptsEntries(account);

    const reversalType: EntryType = original.type === 'CREDIT' ? 'DEBIT' : 'CREDIT';
    const currentStats = this.computeBalanceStats(account.id);
    const nextBalanceCents =
      reversalType === 'CREDIT'
        ? currentStats.balanceCents + original.amountCents
        : currentStats.balanceCents - original.amountCents;

    if (reversalType === 'DEBIT' && nextBalanceCents < 0) {
      throw new LedgerError(
        422,
        'INSUFFICIENT_FUNDS',
        'Saldo insuficiente para estorno',
        `O estorno do crédito exige saldo disponível de ${original.amountCents} centavos na conta.`,
        {
          details: {
            accountId: account.id,
            availableBalanceCents: currentStats.balanceCents,
            requiredCents: original.amountCents,
          },
        }
      );
    }

    const reversalTx = this.appendLedgerEntry({
      account,
      type: reversalType,
      amountCents: original.amountCents,
      balanceAfterCents: nextBalanceCents,
      description: `Estorno de ${original.id}: ${reason}`,
      reference: `REV-${original.reference}`,
      idempotencyKey,
      correlationId,
      reversedTransactionId: original.id,
    });

    original.reversedByTransactionId = reversalTx.id;
    this.reversalCount += 1;

    const response: ReverseTransactionResponse = {
      originalTransaction: original,
      reversalTransaction: reversalTx,
      accountBalanceCents: nextBalanceCents,
      replayed: false,
    };

    this.idempotencyRecords.set(idempotencyKey, {
      key: idempotencyKey,
      scope: 'reversal',
      payloadHash,
      responseSnapshot: response,
      createdAt: reversalTx.createdAt,
    });

    this.appendOutboxEvent(
      'transaction.reversed',
      reversalTx.id,
      correlationId,
      {
        originalTransactionId: original.id,
        reversalTransactionId: reversalTx.id,
        accountId: account.id,
        amountCents: reversalTx.amountCents,
        currency: reversalTx.currency,
        reason,
      },
      reversalTx.createdAt
    );

    return response;
  }

  public listOutboxEvents(limit = 40): OutboxEvent[] {
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 100);
    return this.outboxEvents.slice(0, safeLimit);
  }

  /**
   * Verifica a integridade criptográfica da cadeia SHA-256 e as invariantes contábeis de saldo.
   */
  public verifyIntegrity(): IntegrityReport {
    const discrepancies: string[] = [];
    const ordered = [...this.transactions].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
    const runningBalances = new Map<string, number>();

    let expectedPrevHash = GENESIS_HASH;
    for (const tx of ordered) {
      if (tx.previousHash !== expectedPrevHash) {
        discrepancies.push(
          `Quebra de encadeamento no lançamento #${tx.sequenceNumber} (${tx.id}): previousHash divergente.`
        );
      }

      const recomputedHash = this.computeEntryHash({
        previousHash: tx.previousHash,
        sequenceNumber: tx.sequenceNumber,
        id: tx.id,
        accountId: tx.accountId,
        type: tx.type,
        amountCents: tx.amountCents,
        currency: tx.currency,
        balanceAfterCents: tx.balanceAfterCents,
        idempotencyKey: tx.idempotencyKey,
        createdAt: tx.createdAt,
      });

      if (recomputedHash !== tx.entryHash) {
        discrepancies.push(
          `Adulteração detectada no lançamento #${tx.sequenceNumber} (${tx.id}): entryHash inválido.`
        );
      }

      const prevBalance = runningBalances.get(tx.accountId) ?? 0;
      const expectedNext = tx.type === 'CREDIT' ? prevBalance + tx.amountCents : prevBalance - tx.amountCents;
      if (expectedNext !== tx.balanceAfterCents) {
        discrepancies.push(
          `Divergência de saldo acumulado no lançamento #${tx.sequenceNumber} (${tx.id}).`
        );
      }

      runningBalances.set(tx.accountId, expectedNext);
      expectedPrevHash = tx.entryHash;
    }

    return {
      valid: discrepancies.length === 0,
      checkedEntries: ordered.length,
      checkedAccounts: this.accounts.size,
      lastHash: expectedPrevHash,
      discrepancies,
      verifiedAt: new Date().toISOString(),
    };
  }

  public getOverview(): OverviewMetrics {
    const accounts = this.listAccounts();
    const currencyMap = new Map<CurrencyCode, CurrencyTotals>();

    let activeAccountCount = 0;
    let frozenAccountCount = 0;
    let closedAccountCount = 0;

    for (const acc of accounts) {
      if (acc.status === 'ACTIVE') activeAccountCount += 1;
      if (acc.status === 'FROZEN') frozenAccountCount += 1;
      if (acc.status === 'CLOSED') closedAccountCount += 1;

      const existing = currencyMap.get(acc.currency) ?? {
        currency: acc.currency,
        totalBalanceCents: 0,
        totalCreditsCents: 0,
        totalDebitsCents: 0,
        accountCount: 0,
      };
      existing.totalBalanceCents += acc.balanceCents;
      existing.totalCreditsCents += acc.totalCreditsCents;
      existing.totalDebitsCents += acc.totalDebitsCents;
      existing.accountCount += 1;
      currencyMap.set(acc.currency, existing);
    }

    const currencyTotals = Array.from(currencyMap.values()).sort((a, b) =>
      a.currency === 'BRL' ? -1 : b.currency === 'BRL' ? 1 : a.currency.localeCompare(b.currency)
    );

    return {
      currencyTotals,
      accountCount: accounts.length,
      activeAccountCount,
      frozenAccountCount,
      closedAccountCount,
      transactionCount: this.transactions.length,
      transferCount: this.transferCount,
      reversalCount: this.reversalCount,
      idempotencyKeysRecorded: this.idempotencyRecords.size,
      outboxEventCount: this.outboxEvents.length,
      integrity: this.verifyIntegrity(),
      accounts,
      recentTransactions: this.listTransactions().slice(0, 8),
    };
  }

  public renderPrometheusMetrics(): string {
    const overview = this.getOverview();
    const lines: string[] = [
      '# HELP northbridge_ledger_http_requests_total Total de requisições HTTP processadas pela API v1',
      '# TYPE northbridge_ledger_http_requests_total counter',
      `northbridge_ledger_http_requests_total ${this.metrics.requestsTotal}`,
      '',
      '# HELP northbridge_ledger_http_errors_total Total de respostas de erro RFC 9457 emitidas',
      '# TYPE northbridge_ledger_http_errors_total counter',
      `northbridge_ledger_http_errors_total ${this.metrics.errorsTotal}`,
      '',
      '# HELP northbridge_ledger_entries_total Total de lançamentos imutáveis registrados no livro-razão',
      '# TYPE northbridge_ledger_entries_total gauge',
      `northbridge_ledger_entries_total ${overview.transactionCount}`,
      '',
      '# HELP northbridge_ledger_transfers_total Total de transferências atômicas por partidas dobradas',
      '# TYPE northbridge_ledger_transfers_total counter',
      `northbridge_ledger_transfers_total ${overview.transferCount}`,
      '',
      '# HELP northbridge_ledger_reversals_total Total de estornos compensatórios registrados',
      '# TYPE northbridge_ledger_reversals_total counter',
      `northbridge_ledger_reversals_total ${overview.reversalCount}`,
      '',
      '# HELP northbridge_ledger_idempotency_replays_total Requisições deduplicadas com sucesso por Idempotency-Key',
      '# TYPE northbridge_ledger_idempotency_replays_total counter',
      `northbridge_ledger_idempotency_replays_total ${this.metrics.idempotencyReplaysTotal}`,
      '',
      '# HELP northbridge_ledger_idempotency_conflicts_total Conflitos 409 detectados por payload divergente',
      '# TYPE northbridge_ledger_idempotency_conflicts_total counter',
      `northbridge_ledger_idempotency_conflicts_total ${this.metrics.idempotencyConflictsTotal}`,
      '',
      '# HELP northbridge_ledger_integrity_valid Integridade da cadeia criptográfica SHA-256 (1=íntegro, 0=violado)',
      '# TYPE northbridge_ledger_integrity_valid gauge',
      `northbridge_ledger_integrity_valid ${overview.integrity.valid ? 1 : 0}`,
      '',
      '# HELP northbridge_ledger_balance_cents Saldo agregado do livro-razão em centavos por moeda',
      '# TYPE northbridge_ledger_balance_cents gauge',
    ];

    for (const ct of overview.currencyTotals) {
      lines.push(`northbridge_ledger_balance_cents{currency="${ct.currency}"} ${ct.totalBalanceCents}`);
    }

    lines.push('');
    return lines.join('\n');
  }

  public resetDemoData(): void {
    this.accounts.clear();
    this.transactions = [];
    this.idempotencyRecords.clear();
    this.outboxEvents = [];
    this.sequenceCounter = 0;
    this.lastHash = GENESIS_HASH;
    this.transferCount = 0;
    this.reversalCount = 0;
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
      currency: CurrencyCode;
      status: AccountStatus;
      createdAt: string;
    }> = [
      {
        id: 'acc_nb_brl_ops_01',
        externalReference: 'NB-MERIDIAN-BRL',
        holderName: 'Meridian SaaS Brasil — Conta Operacional',
        type: 'OPERATING',
        currency: 'BRL',
        status: 'ACTIVE',
        createdAt: hoursAgo(96),
      },
      {
        id: 'acc_nb_brl_stl_02',
        externalReference: 'NB-HARBOR-PIX',
        holderName: 'Harbor Pagamentos — Liquidação Pix e Cartões',
        type: 'SETTLEMENT',
        currency: 'BRL',
        status: 'ACTIVE',
        createdAt: hoursAgo(84),
      },
      {
        id: 'acc_nb_brl_esc_03',
        externalReference: 'NB-VANGUARD-ESC',
        holderName: 'Vanguard Marketplace — Custódia Escrow',
        type: 'ESCROW',
        currency: 'BRL',
        status: 'ACTIVE',
        createdAt: hoursAgo(72),
      },
      {
        id: 'acc_nb_brl_fee_04',
        externalReference: 'NB-TARIFAS-BRL',
        holderName: 'NorthBridge Financial — Receita de Tarifas',
        type: 'FEE_REVENUE',
        currency: 'BRL',
        status: 'ACTIVE',
        createdAt: hoursAgo(68),
      },
      {
        id: 'acc_nb_usd_stl_05',
        externalReference: 'NB-GLOBAL-USD',
        holderName: 'NorthBridge US — Liquidação Internacional',
        type: 'SETTLEMENT',
        currency: 'USD',
        status: 'ACTIVE',
        createdAt: hoursAgo(60),
      },
    ];

    for (const acc of seedAccounts) {
      this.accounts.set(acc.id, { ...acc, updatedAt: acc.createdAt });
      this.appendOutboxEvent(
        'account.created',
        acc.id,
        'cor_seed_inicial',
        {
          accountId: acc.id,
          externalReference: acc.externalReference,
          holderName: acc.holderName,
          type: acc.type,
          currency: acc.currency,
        },
        acc.createdAt
      );
    }

    // Lançamentos iniciais em BRL e USD
    this.postTransaction(
      {
        accountId: 'acc_nb_brl_ops_01',
        type: 'CREDIT',
        amountCents: 45000000, // R$ 450.000,00
        description: 'Aporte inicial de tesouraria via STR/TED',
        reference: 'STR-2026-882104',
      },
      'idem-seed-001-meridian-aporte',
      { correlationId: 'cor_seed_001', overrideTimestamp: hoursAgo(70) }
    );

    this.postTransaction(
      {
        accountId: 'acc_nb_brl_stl_02',
        type: 'CREDIT',
        amountCents: 21850000, // R$ 218.500,00
        description: 'Lote de liquidação Pix e arranjo Visa/Mastercard',
        reference: 'LOTE-PIX-20261206',
      },
      'idem-seed-002-harbor-lote',
      { correlationId: 'cor_seed_002', overrideTimestamp: hoursAgo(58) }
    );

    this.postTransaction(
      {
        accountId: 'acc_nb_brl_esc_03',
        type: 'CREDIT',
        amountCents: 12400000, // R$ 124.000,00
        description: 'Depósito em custódia contratual — Contrato #409',
        reference: 'ESC-409-DEP',
      },
      'idem-seed-003-vanguard-escrow',
      { correlationId: 'cor_seed_003', overrideTimestamp: hoursAgo(49) }
    );

    this.postTransaction(
      {
        accountId: 'acc_nb_usd_stl_05',
        type: 'CREDIT',
        amountCents: 9500000, // US$ 95.000,00
        description: 'Liquidação internacional Fedwire — Clientes EUA',
        reference: 'WIRE-US-77412',
      },
      'idem-seed-004-usd-fedwire',
      { correlationId: 'cor_seed_004', overrideTimestamp: hoursAgo(44) }
    );

    // Transferência por partidas dobradas: Tarifa da conta de liquidação para Receita de Tarifas
    this.postTransfer(
      {
        sourceAccountId: 'acc_nb_brl_stl_02',
        destinationAccountId: 'acc_nb_brl_fee_04',
        amountCents: 437000, // R$ 4.370,00
        description: 'Tarifa de processamento de liquidação (2,00%)',
        reference: 'TRF-TARIFA-1206',
      },
      'idem-seed-005-transfer-tarifa',
      { correlationId: 'cor_seed_005', overrideTimestamp: hoursAgo(32) }
    );

    // Repasse ao lojista
    this.postTransaction(
      {
        accountId: 'acc_nb_brl_stl_02',
        type: 'DEBIT',
        amountCents: 8500000, // R$ 85.000,00
        description: 'Repasse de agenda financeira para conta bancária externa',
        reference: 'REPASSE-HB-9012',
      },
      'idem-seed-006-harbor-repasse',
      { correlationId: 'cor_seed_006', overrideTimestamp: hoursAgo(18) }
    );

    // Transferência por partidas dobradas: Liberação de marco Escrow para conta operacional
    this.postTransfer(
      {
        sourceAccountId: 'acc_nb_brl_esc_03',
        destinationAccountId: 'acc_nb_brl_ops_01',
        amountCents: 3100000, // R$ 31.000,00
        description: 'Liberação verificada do Marco 1 — Contrato #409',
        reference: 'ESC-409-MARCO-01',
      },
      'idem-seed-007-transfer-escrow',
      { correlationId: 'cor_seed_007', overrideTimestamp: hoursAgo(8) }
    );

    this.postTransaction(
      {
        accountId: 'acc_nb_usd_stl_05',
        type: 'DEBIT',
        amountCents: 1850000, // US$ 18.500,00
        description: 'Pagamento de infraestrutura cloud internacional (ACH)',
        reference: 'ACH-CLOUD-202612',
      },
      'idem-seed-008-usd-cloud',
      { correlationId: 'cor_seed_008', overrideTimestamp: hoursAgo(3) }
    );
  }
}

export const ledgerStore = new LedgerStore();
