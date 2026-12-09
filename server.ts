import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { LedgerError, ledgerStore } from './src/server/ledgerStore.ts';
import { buildOpenApiSpec } from './src/server/openapi.ts';
import {
  createAccountSchema,
  createTransactionSchema,
  createTransferSchema,
  parseOrThrow,
  reverseTransactionSchema,
  updateAccountStatusSchema,
} from './src/server/validation.ts';
import type {
  AccountStatus,
  AccountType,
  CurrencyCode,
  EntryType,
  ProblemDetails,
  RepoDoc,
} from './src/types/ledger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const API_VERSION = '2026-01-01';
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = Math.max(20, Number(process.env.RATE_LIMIT_MAX) || 180);

interface RequestContext extends Request {
  requestId?: string;
  correlationId?: string;
  traceparent?: string;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function problemTypeUri(code: string): string {
  const slug = code.toLowerCase().replace(/_/g, '-');
  return `https://api.northbridge.financial/errors/${slug}`;
}

function sendProblem(
  req: RequestContext,
  res: Response,
  status: number,
  code: string,
  title: string,
  detail: string,
  extra?: { errors?: Array<{ field: string; message: string }>; details?: Record<string, unknown> }
): void {
  ledgerStore.metrics.errorsTotal += 1;
  const payload: ProblemDetails = {
    type: problemTypeUri(code),
    title,
    status,
    code,
    detail,
    instance: req.originalUrl,
    requestId: req.requestId ?? 'req_unknown',
    correlationId: req.correlationId ?? 'cor_unknown',
    timestamp: new Date().toISOString(),
    ...(extra?.errors && extra.errors.length > 0 ? { errors: extra.errors } : {}),
    ...(extra?.details ? { details: extra.details } : {}),
  };

  res.status(status).setHeader('Content-Type', 'application/problem+json; charset=utf-8').json(payload);
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

async function loadRepositoryDocs(): Promise<RepoDoc[]> {
  const docSpecs: Array<{ id: string; title: string; relPath: string; category: string }> = [
    {
      id: 'readme',
      title: 'README — Visão Geral do Repositório',
      relPath: 'README.md',
      category: 'Repositório',
    },
    {
      id: 'project-bible',
      title: 'Documento Mestre — Escopo e Princípios',
      relPath: 'docs/project-bible.md',
      category: 'Especificação',
    },
    {
      id: 'adr-001',
      title: 'ADR-001 — Decisão Java 21',
      relPath: 'docs/adr/ADR-001-use-java-21.md',
      category: 'ADR',
    },
  ];

  const baseDir = path.resolve(__dirname);
  const loaded: RepoDoc[] = [];

  for (const spec of docSpecs) {
    const absPath = path.resolve(baseDir, spec.relPath);
    if (!absPath.startsWith(baseDir + path.sep)) {
      continue;
    }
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
      // Ignora arquivo opcional ausente
    }
  }
  return loaded;
}

const paramId = (req: Request): string =>
  Array.isArray(req.params.id) ? req.params.id[0] ?? '' : req.params.id ?? '';

function createApiV1Router(): express.Router {
  const router = express.Router();

  // Observabilidade + cabeçalhos padrão 2026 em todas as rotas /api/v1/*
  router.use((req: RequestContext, res: Response, next: NextFunction) => {
    ledgerStore.metrics.requestsTotal += 1;

    const incomingReqId = req.header('x-request-id')?.trim();
    const incomingCorId = req.header('x-correlation-id')?.trim();
    const incomingTrace = req.header('traceparent')?.trim();

    const requestId = incomingReqId || `req_${crypto.randomBytes(6).toString('hex')}`;
    const correlationId = incomingCorId || `cor_${crypto.randomBytes(6).toString('hex')}`;
    const traceparent =
      incomingTrace ||
      `00-${crypto.randomBytes(16).toString('hex')}-${crypto.randomBytes(8).toString('hex')}-01`;

    req.requestId = requestId;
    req.correlationId = correlationId;
    req.traceparent = traceparent;

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Correlation-Id', correlationId);
    res.setHeader('Traceparent', traceparent);
    res.setHeader('API-Version', API_VERSION);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Rate limiting com cabeçalhos padrão IETF RateLimit
  router.use((req: RequestContext, res: Response, next: NextFunction) => {
    const clientKey = req.ip || 'local';
    const now = Date.now();
    let bucket = rateBuckets.get(clientKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
      rateBuckets.set(clientKey, bucket);
    }
    bucket.count += 1;

    const remaining = Math.max(0, RATE_LIMIT_MAX - bucket.count);
    const resetSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(RATE_LIMIT_MAX));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (bucket.count > RATE_LIMIT_MAX) {
      res.setHeader('Retry-After', String(resetSeconds));
      sendProblem(
        req,
        res,
        429,
        'RATE_LIMIT_EXCEEDED',
        'Limite de requisições excedido',
        `Você atingiu o limite de ${RATE_LIMIT_MAX} requisições por minuto. Tente novamente em ${resetSeconds}s.`
      );
      return;
    }

    next();
  });

  // Proteção Bearer opcional quando LEDGER_API_KEY estiver configurada em produção
  router.use((req: RequestContext, res: Response, next: NextFunction) => {
    const configuredKey = process.env.LEDGER_API_KEY?.trim();
    if (!configuredKey) {
      next();
      return;
    }

    if (req.path === '/health' || req.path === '/openapi.json') {
      next();
      return;
    }

    const authHeader = req.header('authorization') ?? '';
    const bearerPrefix = 'Bearer ';
    if (!authHeader.startsWith(bearerPrefix)) {
      sendProblem(
        req,
        res,
        401,
        'UNAUTHORIZED',
        'Autenticação obrigatória',
        'Informe o cabeçalho Authorization: Bearer <token> válido para acessar este recurso.'
      );
      return;
    }

    const providedToken = authHeader.slice(bearerPrefix.length).trim();
    if (!constantTimeTokenMatch(providedToken, configuredKey)) {
      sendProblem(
        req,
        res,
        403,
        'FORBIDDEN',
        'Credencial inválida',
        'O token Bearer informado não tem permissão para acessar a API.'
      );
      return;
    }

    next();
  });

  // Saúde e prontidão com verificação de invariantes
  router.get('/health', (_req: Request, res: Response) => {
    const integrity = ledgerStore.verifyIntegrity();
    res.status(integrity.valid ? 200 : 503).json({
      status: integrity.valid ? 'UP' : 'DEGRADED',
      service: 'northbridge-ledger-service',
      apiVersion: API_VERSION,
      supportedCurrencies: ['BRL', 'USD'],
      integrity: {
        valid: integrity.valid,
        checkedEntries: integrity.checkedEntries,
        checkedAccounts: integrity.checkedAccounts,
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Especificação OpenAPI 3.1.0
  router.get('/openapi.json', (req: Request, res: Response) => {
    const proto = req.header('x-forwarded-proto') || req.protocol || 'http';
    const host = req.header('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
    res.json(buildOpenApiSpec(`${proto}://${host}`));
  });

  // Métricas OpenMetrics / Prometheus
  router.get('/metrics', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(ledgerStore.renderPrometheusMetrics());
  });

  // Visão geral consolidada
  router.get('/overview', (_req: Request, res: Response) => {
    res.json(ledgerStore.getOverview());
  });

  // Contas
  router.get('/accounts', (req: Request, res: Response) => {
    const status =
      typeof req.query.status === 'string' && req.query.status
        ? (req.query.status as AccountStatus)
        : undefined;
    const type =
      typeof req.query.type === 'string' && req.query.type
        ? (req.query.type as AccountType)
        : undefined;
    const currency =
      typeof req.query.currency === 'string' && req.query.currency
        ? (req.query.currency as CurrencyCode)
        : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    res.json({ accounts: ledgerStore.listAccounts({ status, type, currency, search }) });
  });

  router.post('/accounts', (req: RequestContext, res: Response) => {
    const parsed = parseOrThrow(
      createAccountSchema,
      req.body ?? {},
      'Erro de validação no cadastro de conta'
    );
    const created = ledgerStore.createAccount(parsed, req.correlationId);
    res.status(201).json({ account: created });
  });

  router.get('/accounts/:id', (req: Request, res: Response) => {
    const account = ledgerStore.getAccountById(paramId(req));
    res.json({ account });
  });

  router.patch('/accounts/:id/status', (req: RequestContext, res: Response) => {
    const parsed = parseOrThrow(
      updateAccountStatusSchema,
      req.body ?? {},
      'Erro de validação na atualização de status'
    );
    const account = ledgerStore.updateAccountStatus(paramId(req), parsed.status, req.correlationId);
    res.json({ account });
  });

  router.get('/accounts/:id/balance', (req: Request, res: Response) => {
    const balance = ledgerStore.getAccountBalance(paramId(req));
    res.json(balance);
  });

  router.get('/accounts/:id/statement', (req: Request, res: Response) => {
    const type =
      typeof req.query.type === 'string' && req.query.type
        ? (req.query.type as EntryType)
        : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;

    const statement = ledgerStore.getAccountStatement(paramId(req), { type, search, from, to });
    res.json(statement);
  });

  // Lançamentos com paginação por cursor
  router.get('/transactions', (req: Request, res: Response) => {
    const accountId =
      typeof req.query.accountId === 'string' && req.query.accountId ? req.query.accountId : undefined;
    const type =
      typeof req.query.type === 'string' && req.query.type ? (req.query.type as EntryType) : undefined;
    const currency =
      typeof req.query.currency === 'string' && req.query.currency
        ? (req.query.currency as CurrencyCode)
        : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
    const limit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 25;

    const page = ledgerStore.listTransactionsPaginated({
      accountId,
      type,
      currency,
      search,
      from,
      to,
      cursor,
      limit: Number.isNaN(limit) ? 25 : limit,
    });
    res.json(page);
  });

  router.post('/transactions', (req: RequestContext, res: Response) => {
    const parsed = parseOrThrow(
      createTransactionSchema,
      req.body ?? {},
      'Erro de validação no lançamento financeiro'
    );
    const headerKey = req.header('idempotency-key');
    const result = ledgerStore.postTransaction(parsed, headerKey, {
      correlationId: req.correlationId,
    });

    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
      res.status(200).json(result);
      return;
    }

    res.status(201).json(result);
  });

  // Estorno imutável (Reversal)
  router.post('/transactions/:id/reverse', (req: RequestContext, res: Response) => {
    const parsed = parseOrThrow(
      reverseTransactionSchema,
      req.body ?? {},
      'Erro de validação na solicitação de estorno'
    );
    const headerKey = req.header('idempotency-key') ?? parsed.idempotencyKey;
    const result = ledgerStore.reverseTransaction(
      paramId(req),
      parsed.reason,
      headerKey,
      req.correlationId
    );

    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
      res.status(200).json(result);
      return;
    }

    res.status(201).json(result);
  });

  // Transferências atômicas por partidas dobradas
  router.post('/transfers', (req: RequestContext, res: Response) => {
    const parsed = parseOrThrow(
      createTransferSchema,
      req.body ?? {},
      'Erro de validação na transferência por partidas dobradas'
    );
    const headerKey = req.header('idempotency-key');
    const result = ledgerStore.postTransfer(parsed, headerKey, {
      correlationId: req.correlationId,
    });

    if (result.replayed) {
      res.setHeader('Idempotency-Replayed', 'true');
      res.status(200).json(result);
      return;
    }

    res.status(201).json(result);
  });

  // Auditoria criptográfica e Transactional Outbox
  router.get('/audit/verify', (_req: Request, res: Response) => {
    res.json(ledgerStore.verifyIntegrity());
  });

  router.get('/audit/events', (req: Request, res: Response) => {
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 40;
    const events = ledgerStore.listOutboxEvents(Number.isNaN(rawLimit) ? 40 : rawLimit);
    res.json({ events, count: events.length });
  });

  // Documentação do repositório
  router.get('/docs', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const docs = await loadRepositoryDocs();
      res.json({ docs });
    } catch (err) {
      next(err);
    }
  });

  // Reiniciar dados de demonstração
  router.post('/admin/reset', (_req: Request, res: Response) => {
    ledgerStore.resetDemoData();
    res.json({ ok: true, overview: ledgerStore.getOverview() });
  });

  // Rota não encontrada em /api/v1/* -> RFC 9457 404
  router.use((req: RequestContext, res: Response) => {
    sendProblem(
      req,
      res,
      404,
      'ROUTE_NOT_FOUND',
      'Endpoint não encontrado',
      `A rota ${req.method} ${req.originalUrl} não existe na API v1.`
    );
  });

  return router;
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  const v1Router = createApiV1Router();
  app.use('/api/v1', v1Router);
  // Compatibilidade retroativa opcional com /api/health
  app.get('/api/health', (_req: Request, res: Response) => {
    res.redirect(307, '/api/v1/health');
  });

  // Tratamento centralizado de erros em RFC 9457 (application/problem+json)
  app.use((err: unknown, req: RequestContext, res: Response, _next: NextFunction) => {
    if (err instanceof LedgerError) {
      sendProblem(req, res, err.status, err.code, err.title, err.message, {
        errors: err.fieldErrors,
        details: err.details,
      });
      return;
    }

    if (err instanceof SyntaxError && 'body' in err) {
      sendProblem(
        req,
        res,
        400,
        'MALFORMED_JSON',
        'JSON malformado',
        'O corpo da requisição contém JSON inválido.'
      );
      return;
    }

    console.error('[NorthBridge Ledger] Erro interno não tratado:', err);
    sendProblem(
      req,
      res,
      500,
      'INTERNAL_SERVER_ERROR',
      'Erro interno do servidor',
      'Ocorreu uma falha inesperada ao processar a solicitação.'
    );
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
    console.log(`NorthBridge Ledger Service v1 ativo em http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Falha ao iniciar o NorthBridge Ledger Service:', err);
  process.exit(1);
});
