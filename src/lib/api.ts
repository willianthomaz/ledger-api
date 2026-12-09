import type {
  AccountStatementResponse,
  AccountStatus,
  AccountSummary,
  CreateAccountRequest,
  CreateTransactionRequest,
  CreateTransactionResponse,
  EntryType,
  LedgerTransaction,
  OverviewMetrics,
  RepoDoc,
  StandardApiError,
} from '../types/ledger.ts';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId: string;
  public readonly payload: StandardApiError;

  constructor(payload: StandardApiError) {
    super(payload.error.message);
    this.name = 'ApiClientError';
    this.status = payload.error.status;
    this.code = payload.error.code;
    this.requestId = payload.error.requestId;
    this.payload = payload;
  }
}

export interface RawApiResult<T> {
  status: number;
  ok: boolean;
  requestId: string;
  idempotencyReplayed: boolean;
  durationMs: number;
  data: T | StandardApiError;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const body = (await response.json()) as T | StandardApiError;
  if (!response.ok) {
    if (body && typeof body === 'object' && 'error' in body) {
      throw new ApiClientError(body as StandardApiError);
    }
    throw new ApiClientError({
      error: {
        code: 'HTTP_ERROR',
        message: `Request failed with status ${response.status}`,
        status: response.status,
        timestamp: new Date().toISOString(),
        requestId: response.headers.get('x-request-id') ?? 'unknown',
      },
    });
  }

  return body as T;
}

export async function executeRawApiRequest(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  options?: { body?: unknown; idempotencyKey?: string }
): Promise<RawApiResult<unknown>> {
  const start = performance.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options?.idempotencyKey?.trim()) {
    headers['Idempotency-Key'] = options.idempotencyKey.trim();
  }

  const response = await fetch(path, {
    method,
    headers,
    body: method === 'GET' ? undefined : JSON.stringify(options?.body ?? {}),
  });

  const durationMs = Math.round(performance.now() - start);
  const data = (await response.json()) as unknown;

  return {
    status: response.status,
    ok: response.ok,
    requestId: response.headers.get('x-request-id') ?? '—',
    idempotencyReplayed: response.headers.get('idempotency-replayed') === 'true',
    durationMs,
    data,
  };
}

export const ledgerApi = {
  getOverview: () => requestJson<OverviewMetrics>('/api/overview'),

  listAccounts: (params?: { status?: string; type?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.type) qs.set('type', params.type);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ accounts: AccountSummary[] }>(`/api/accounts${suffix}`);
  },

  createAccount: (payload: CreateAccountRequest) =>
    requestJson<{ account: AccountSummary }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAccountStatus: (accountId: string, status: AccountStatus) =>
    requestJson<{ account: AccountSummary }>(`/api/accounts/${encodeURIComponent(accountId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getAccountStatement: (accountId: string, params?: { type?: EntryType | ''; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set('type', params.type);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AccountStatementResponse>(
      `/api/accounts/${encodeURIComponent(accountId)}/statement${suffix}`
    );
  },

  listTransactions: (params?: { accountId?: string; type?: EntryType | ''; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.accountId) qs.set('accountId', params.accountId);
    if (params?.type) qs.set('type', params.type);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ transactions: LedgerTransaction[]; count: number }>(`/api/transactions${suffix}`);
  },

  postTransaction: (payload: CreateTransactionRequest, idempotencyKey: string) =>
    requestJson<CreateTransactionResponse>('/api/transactions', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(payload),
    }),

  getDocs: () => requestJson<{ docs: RepoDoc[] }>('/api/docs'),

  resetDemoData: () =>
    requestJson<{ ok: boolean; overview: OverviewMetrics }>('/api/admin/reset', {
      method: 'POST',
    }),
};
