import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { LedgerError, ledgerStore } from './src/server/ledgerStore.ts';
import type { AccountStatus, AccountType, EntryType, RepoDoc, StandardApiError } from './src/types/ledger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface RequestWithId extends Request {
  requestId?: string;
}

function sendStandardError(
  res: Response,
  requestId: string,
  status: number,
  code: string,
  message: string,
  extra?: { fieldErrors?: Array<{ field: string; message: string }>; details?: Record<string, unknown> }
): void {
  const payload: StandardApiError = {
    error: {
      code,
      message,
      status,
      ...(extra?.fieldErrors ? { fieldErrors: extra.fieldErrors } : {}),
      ...(extra?.details ? { details: extra.details } : {}),
      timestamp: new Date().toISOString(),
      requestId,
    },
  };
  res.status(status).json(payload);
}

async function loadRepositoryDocs(): Promise<RepoDoc[]> {
  const docSpecs: Array<{ id: string; title: string; relPath: string; category: string }> = [
    {
      id: 'readme',
      title: 'README — Project Overview',
      relPath: 'README.md',
      category: 'Repository',
    },
    {
      id: 'project-bible',
      title: 'Project Bible — Scope & Principles',
      relPath: 'docs/project-bible.md',
      category: 'Product Spec',
    },
    {
      id: 'adr-001',
      title: 'ADR-001 — Use Java 21',
      relPath: 'docs/adr/ADR-001-use-java-21.md',
      category: 'ADR',
    },
  ];

  const loaded: RepoDoc[] = [];
  for (const spec of docSpecs) {
    const absPath = path.resolve(__dirname, spec.relPath);
    try {
      const content = await fs.readFile(absPath, 'utf-8');
      loaded.push({
        id: spec.id,
        title: spec.title,
        path: `/${spec.relPath}`,
        category: spec.category,
        content,
      });
    } catch {
      // Skip missing optional docs gracefully
    }
  }
  return loaded;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((req: RequestWithId, res: Response, next: NextFunction) => {
    const incomingId = req.header('x-request-id');
    const requestId = incomingId && incomingId.trim() ? incomingId.trim() : `req_${crypto.randomBytes(6).toString('hex')}`;
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  });

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'UP',
      service: 'northbridge-ledger-service',
      currency: 'USD',
      timestamp: new Date().toISOString(),
    });
  });

  // Overview metrics
  app.get('/api/overview', (_req: Request, res: Response) => {
    res.json(ledgerStore.getOverview());
  });

  // Accounts endpoints
  app.get('/api/accounts', (req: Request, res: Response) => {
    const status = typeof req.query.status === 'string' && req.query.status ? (req.query.status as AccountStatus) : undefined;
    const type = typeof req.query.type === 'string' && req.query.type ? (req.query.type as AccountType) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json({ accounts: ledgerStore.listAccounts({ status, type, search }) });
  });

  app.post('/api/accounts', (req: Request, res: Response) => {
    const created = ledgerStore.createAccount(req.body ?? {});
    res.status(201).json({ account: created });
  });

  const paramId = (req: Request): string =>
    Array.isArray(req.params.id) ? req.params.id[0] ?? '' : req.params.id ?? '';

  app.get('/api/accounts/:id', (req: Request, res: Response) => {
    const account = ledgerStore.getAccountById(paramId(req));
    res.json({ account });
  });

  app.patch('/api/accounts/:id/status', (req: Request, res: Response) => {
    const status = req.body?.status as AccountStatus;
    const account = ledgerStore.updateAccountStatus(paramId(req), status);
    res.json({ account });
  });

  app.get('/api/accounts/:id/balance', (req: Request, res: Response) => {
    const balance = ledgerStore.getAccountBalance(paramId(req));
    res.json(balance);
  });

  app.get('/api/accounts/:id/statement', (req: Request, res: Response) => {
    const type = typeof req.query.type === 'string' && req.query.type ? (req.query.type as EntryType) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const statement = ledgerStore.getAccountStatement(paramId(req), { type, search, from, to });
    res.json(statement);
  });

  // Transactions endpoints
  app.get('/api/transactions', (req: Request, res: Response) => {
    const accountId = typeof req.query.accountId === 'string' && req.query.accountId ? req.query.accountId : undefined;
    const type = typeof req.query.type === 'string' && req.query.type ? (req.query.type as EntryType) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const transactions = ledgerStore.listTransactions({ accountId, type, search, from, to });
    res.json({ transactions, count: transactions.length });
  });

  app.post('/api/transactions', (req: Request, res: Response) => {
    const headerKey = req.header('idempotency-key');
    const result = ledgerStore.postTransaction(req.body ?? {}, headerKey);

    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
      res.status(200).json(result);
      return;
    }

    res.status(201).json(result);
  });

  // Repository documentation & ADRs
  app.get('/api/docs', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const docs = await loadRepositoryDocs();
      res.json({ docs });
    } catch (err) {
      next(err);
    }
  });

  // Reset demo data
  app.post('/api/admin/reset', (_req: Request, res: Response) => {
    ledgerStore.resetDemoData();
    res.json({ ok: true, overview: ledgerStore.getOverview() });
  });

  // Unknown API routes -> standardized 404
  app.use('/api', (req: RequestWithId, res: Response) => {
    sendStandardError(
      res,
      req.requestId ?? 'req_unknown',
      404,
      'ROUTE_NOT_FOUND',
      `Endpoint ${req.method} ${req.originalUrl} does not exist.`
    );
  });

  // Centralized standardized error handler
  app.use((err: unknown, req: RequestWithId, res: Response, _next: NextFunction) => {
    const requestId = req.requestId ?? 'req_unknown';

    if (err instanceof LedgerError) {
      sendStandardError(res, requestId, err.status, err.code, err.message, {
        fieldErrors: err.fieldErrors,
        details: err.details,
      });
      return;
    }

    if (err instanceof SyntaxError && 'body' in err) {
      sendStandardError(res, requestId, 400, 'MALFORMED_JSON', 'Request body contains invalid JSON.');
      return;
    }

    console.error('[NorthBridge Ledger] Unhandled error:', err);
    sendStandardError(res, requestId, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected internal error occurred.');
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NorthBridge Ledger Service listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NorthBridge Ledger Service:', err);
  process.exit(1);
});
