import type {
  AccountStatementResponse,
  AccountStatus,
  AccountSummary,
  CreateAccountRequest,
  CreateTransactionRequest,
  CreateTransactionResponse,
  CreateTransferRequest,
  CreateTransferResponse,
  CurrencyCode,
  EntryType,
  IntegrityReport,
  OutboxEvent,
  OverviewMetrics,
  PaginatedTransactionsResponse,
  ProblemDetails,
  RepoDoc,
  ReverseTransactionResponse,
} from '../types/ledger.ts';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string;
  public readonly problem: ProblemDetails;

  constructor(problem: ProblemDetails) {
    super(problem.detail);
    this.name = 'ApiClientError';
    this.status = problem.status;
    this.code = problem.code;
    this.requestId = problem.requestId;
    this.problem = problem;
  }
}

export interface RawApiResult {
  status: number;
  ok: boolean;
  contentType: string;
  requestId: string;
  correlationId: string;
  apiVersion: string;
  rateLimitRemaining: string;
  idempotencyReplayed: boolean;
  durationMs: number;
  rawText: string;
  parsedJson: unknown | null;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const body = (await response.json()) as T | ProblemDetails;
  if (!response.ok) {
    if (body && typeof body === 'object' && 'code' in body && 'detail' in body) {
      throw new ApiClientError(body as ProblemDetails);
    }
    throw new ApiClientError({
      type: 'https://api.northbridge.financial/errors/http-error',
      title: 'Erro na requisição HTTP',
      status: response.status,
      code: 'HTTP_ERROR',
      detail: `A requisição falhou com código HTTP ${response.status}.`,
      instance: url,
      requestId: response.headers.get('x-request-id') ?? 'desconhecido',
      correlationId: response.headers.get('x-correlation-id') ?? 'desconhecido',
      timestamp: new Date().toISOString(),
    });
  }

  return body as T;
}

export async function executeRawApiRequest(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options?: { body?: unknown; idempotencyKey?: string; correlationId?: string }
): Promise<RawApiResult> {
  const start = performance.now();
  const headers: Record<string, string> = {};
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = options.idempotencyKey.trim();
  }
  if (options?.correlationId?.trim()) {
    headers['X-Correlation-Id'] = options.correlationId.trim();
  }

  const response = await fetch(path, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(options?.body ?? {}),
  });

  const durationMs = Math.round(performance.now() - start);
  const contentType = response.headers.get('content-type') ?? '';
  const rawText = await response.text();
  let parsedJson: unknown | null = null;
  if (contentType.includes('json')) {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      parsedJson = null;
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    contentType,
    requestId: response.headers.get('x-request-id') ?? '—',
    correlationId: response.headers.get('x-correlation-id') ?? '—',
    apiVersion: response.headers.get('api-version') ?? '—',
    rateLimitRemaining: response.headers.get('ratelimit-remaining') ?? '—',
    idempotencyReplayed: response.headers.get('idempotency-replayed') === 'true',
    durationMs,
    rawText,
    parsedJson,
  };
}

export const ledgerApi = {
  getOverview: () => requestJson<OverviewMetrics>('/api/v1/overview'),

  listAccounts: (params?: { status?: string; type?: string; currency?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.type) qs.set('type', params.type);
    if (params?.currency) qs.set('currency', params.currency);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ accounts: AccountSummary[] }>(`/api/v1/accounts${suffix}`);
  },

  createAccount: (payload: CreateAccountRequest) =>
    requestJson<{ account: AccountSummary }>('/api/v1/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAccountStatus: (accountId: string, status: AccountStatus) =>
    requestJson<{ account: AccountSummary }>(`/api/v1/accounts/${encodeURIComponent(accountId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getAccountStatement: (accountId: string, params?: { type?: EntryType | ''; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set('type', params.type);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AccountStatementResponse>(
      `/api/v1/accounts/${encodeURIComponent(accountId)}/statement${suffix}`
    );
  },

  listTransactions: (params?: {
    accountId?: string;
    type?: EntryType | '';
    currency?: CurrencyCode | '';
    search?: string;
    cursor?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.accountId) qs.set('accountId', params.accountId);
    if (params?.type) qs.set('type', params.type);
    if (params?.currency) qs.set('currency', params.currency);
    if (params?.search) qs.set('search', params.search);
    if (params?.cursor) qs.set('cursor', params.cursor);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PaginatedTransactionsResponse>(`/api/v1/transactions${suffix}`);
  },

  postTransaction: (payload: CreateTransactionRequest, idempotencyKey: string) =>
    requestJson<CreateTransactionResponse>('/api/v1/transactions', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    }),

  postTransfer: (payload: CreateTransferRequest, idempotencyKey: string) =>
    requestJson<CreateTransferResponse>('/api/v1/transfers', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    }),

  reverseTransaction: (transactionId: string, reason: string, idempotencyKey: string) =>
    requestJson<ReverseTransactionResponse>(
      `/api/v1/transactions/${encodeURIComponent(transactionId)}/reverse`,
      {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({ reason }),
      }
    ),

  verifyIntegrity: () => requestJson<IntegrityReport>('/api/v1/audit/verify'),

  listOutboxEvents: (limit = 40) =>
    requestJson<{ events: OutboxEvent[]; count: number }>(`/api/v1/audit/events?limit=${limit}`),

  getOpenApiSpec: () => requestJson<Record<string, unknown>>('/api/v1/openapi.json'),

  getPrometheusMetrics: async (): Promise<string> => {
    const res = await fetch('/api/v1/metrics');
    return res.text();
  },

  getDocs: () => requestJson<{ docs: RepoDoc[] }>('/api/v1/docs'),

  resetDemoData: () =>
    requestJson<{ ok: boolean; overview: OverviewMetrics }>('/api/v1/admin/reset', {
      method: 'POST',
    }),
};
