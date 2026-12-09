export function buildOpenApiSpec(serverOrigin = 'http://localhost:3000'): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'NorthBridge Ledger Service API',
      version: '2026.1.0',
      summary: 'API REST de livro-razão financeiro com partidas dobradas, idempotência SHA-256 e trilha criptográfica.',
      description:
        'Serviço de ledger financeiro projetado nos padrões de engenharia de 2026: valores monetários exclusivamente em centavos inteiros (BRL/USD), transferências atômicas por partidas dobradas, estornos imutáveis, erros RFC 9457 (application/problem+json), paginação por cursor, cabeçalhos IETF RateLimit, W3C Trace Context, Outbox assinada com HMAC-SHA256 e métricas OpenMetrics/Prometheus.',
      contact: {
        name: 'NorthBridge Financial — Plataforma de Pagamentos',
      },
      license: {
        name: 'Proprietary Portfolio Spec',
      },
    },
    servers: [
      {
        url: `${serverOrigin}/api/v1`,
        description: 'Servidor ativo (v1)',
      },
    ],
    tags: [
      { name: 'Contas', description: 'Cadastro, ciclo de vida, cálculo determinístico de saldo e extratos' },
      { name: 'Lançamentos', description: 'Créditos, débitos idempotentes e estornos imutáveis' },
      { name: 'Transferências', description: 'Transferências atômicas por partidas dobradas (double-entry)' },
      { name: 'Auditoria e Observabilidade', description: 'Integridade SHA-256, Outbox de eventos, saúde e Prometheus' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Opcional em desenvolvimento; exigido quando LEDGER_API_KEY estiver configurada no servidor.',
        },
      },
      parameters: {
        IdempotencyKeyHeader: {
          name: 'Idempotency-Key',
          in: 'header',
          required: true,
          description: 'Chave única (4–128 caracteres) para garantir criação idempotente com fingerprint SHA-256.',
          schema: { type: 'string', minLength: 4, maxLength: 128 },
        },
        CorrelationIdHeader: {
          name: 'X-Correlation-Id',
          in: 'header',
          required: false,
          description: 'Identificador de correlação distribuída propagado para eventos e respostas.',
          schema: { type: 'string' },
        },
      },
      schemas: {
        ProblemDetails: {
          type: 'object',
          description: 'RFC 9457 Problem Details for HTTP APIs (application/problem+json)',
          required: ['type', 'title', 'status', 'code', 'detail', 'instance', 'requestId', 'correlationId', 'timestamp'],
          properties: {
            type: { type: 'string', format: 'uri' },
            title: { type: 'string' },
            status: { type: 'integer' },
            code: { type: 'string' },
            detail: { type: 'string' },
            instance: { type: 'string' },
            requestId: { type: 'string' },
            correlationId: { type: 'string' },
            timestamp: { type: 'string', format: 'date-time' },
            errors: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  field: { type: 'string' },
                  message: { type: 'string' },
                },
              },
            },
            details: { type: 'object', additionalProperties: true },
          },
        },
        CreateAccountRequest: {
          type: 'object',
          required: ['holderName', 'externalReference', 'type'],
          properties: {
            holderName: { type: 'string', minLength: 2, maxLength: 120 },
            externalReference: { type: 'string', pattern: '^[A-Z0-9_-]{3,40}$' },
            type: { type: 'string', enum: ['OPERATING', 'SETTLEMENT', 'ESCROW', 'FEE_REVENUE'] },
            currency: { type: 'string', enum: ['BRL', 'USD'], default: 'BRL' },
          },
        },
        CreateTransactionRequest: {
          type: 'object',
          required: ['accountId', 'type', 'amountCents', 'description'],
          properties: {
            accountId: { type: 'string' },
            type: { type: 'string', enum: ['CREDIT', 'DEBIT'] },
            amountCents: { type: 'integer', minimum: 1, description: 'Valor inteiro em centavos (sem float)' },
            description: { type: 'string', minLength: 3, maxLength: 200 },
            reference: { type: 'string', maxLength: 80 },
          },
        },
        CreateTransferRequest: {
          type: 'object',
          required: ['sourceAccountId', 'destinationAccountId', 'amountCents', 'description'],
          properties: {
            sourceAccountId: { type: 'string' },
            destinationAccountId: { type: 'string' },
            amountCents: { type: 'integer', minimum: 1 },
            description: { type: 'string', minLength: 3, maxLength: 200 },
            reference: { type: 'string', maxLength: 80 },
          },
        },
        ReverseTransactionRequest: {
          type: 'object',
          required: ['reason'],
          properties: {
            reason: { type: 'string', minLength: 3, maxLength: 200 },
          },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          tags: ['Auditoria e Observabilidade'],
          summary: 'Verifica saúde do serviço e integridade contábil do livro-razão',
          responses: {
            '200': { description: 'Serviço operacional e cadeia criptográfica íntegra' },
          },
        },
      },
      '/metrics': {
        get: {
          tags: ['Auditoria e Observabilidade'],
          summary: 'Expõe métricas em formato OpenMetrics / Prometheus',
          responses: {
            '200': { description: 'Texto OpenMetrics (text/plain; version=0.0.4)' },
          },
        },
      },
      '/accounts': {
        get: {
          tags: ['Contas'],
          summary: 'Lista contas financeiras cadastradas com saldos calculados em tempo real',
          parameters: [
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['ACTIVE', 'FROZEN', 'CLOSED'] } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['OPERATING', 'SETTLEMENT', 'ESCROW', 'FEE_REVENUE'] } },
            { name: 'currency', in: 'query', schema: { type: 'string', enum: ['BRL', 'USD'] } },
            { name: 'search', in: 'query', schema: { type: 'string' } },
          ],
          responses: { '200': { description: 'Lista de contas com saldos em centavos' } },
        },
        post: {
          tags: ['Contas'],
          summary: 'Cadastra uma nova conta no livro-razão',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateAccountRequest' } } },
          },
          responses: {
            '201': { description: 'Conta criada com sucesso' },
            '400': { description: 'Erro de validação (RFC 9457)' },
            '409': { description: 'Referência externa duplicada' },
          },
        },
      },
      '/accounts/{id}': {
        get: {
          tags: ['Contas'],
          summary: 'Obtém os detalhes e saldo consolidado de uma conta',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Detalhes da conta' },
            '404': { description: 'Conta não encontrada' },
          },
        },
      },
      '/accounts/{id}/status': {
        patch: {
          tags: ['Contas'],
          summary: 'Altera o status operacional da conta (ACTIVE, FROZEN ou CLOSED)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'Status atualizado' },
            '422': { description: 'Regra de negócio violada (ex.: saldo diferente de zero ao encerrar)' },
          },
        },
      },
      '/accounts/{id}/balance': {
        get: {
          tags: ['Contas'],
          summary: 'Calcula o saldo determinístico em centavos a partir das entradas imutáveis',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'Saldo atual, créditos e débitos acumulados' } },
        },
      },
      '/accounts/{id}/statement': {
        get: {
          tags: ['Contas'],
          summary: 'Gera extrato auditável da conta com saldo inicial, final e saldo corrente por linha',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['CREDIT', 'DEBIT'] } },
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
          ],
          responses: { '200': { description: 'Extrato financeiro completo' } },
        },
      },
      '/transactions': {
        get: {
          tags: ['Lançamentos'],
          summary: 'Consulta o livro-razão com paginação por cursor e filtros combináveis',
          parameters: [
            { name: 'accountId', in: 'query', schema: { type: 'string' } },
            { name: 'type', in: 'query', schema: { type: 'string', enum: ['CREDIT', 'DEBIT'] } },
            { name: 'currency', in: 'query', schema: { type: 'string', enum: ['BRL', 'USD'] } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          ],
          responses: { '200': { description: 'Página de lançamentos e metadados de cursor' } },
        },
        post: {
          tags: ['Lançamentos'],
          summary: 'Registra lançamento de crédito ou débito com proteção idempotente',
          parameters: [{ $ref: '#/components/parameters/IdempotencyKeyHeader' }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateTransactionRequest' } } },
          },
          responses: {
            '201': { description: 'Lançamento criado e encadeado em SHA-256' },
            '200': { description: 'Replay idempotente (cabeçalho Idempotency-Replayed: true)' },
            '409': { description: 'Conflito de chave de idempotência com payload diferente' },
            '422': { description: 'Saldo insuficiente ou conta congelada/encerrada' },
          },
        },
      },
      '/transactions/{id}/reverse': {
        post: {
          tags: ['Lançamentos'],
          summary: 'Registra estorno compensatório imutável sem apagar o lançamento original',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { $ref: '#/components/parameters/IdempotencyKeyHeader' },
          ],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ReverseTransactionRequest' } } },
          },
          responses: {
            '201': { description: 'Estorno registrado com sucesso' },
            '409': { description: 'Lançamento já estornado anteriormente' },
            '422': { description: 'Saldo insuficiente ou tentativa de estornar um estorno' },
          },
        },
      },
      '/transfers': {
        post: {
          tags: ['Transferências'],
          summary: 'Executa transferência atômica por partidas dobradas (débito origem + crédito destino)',
          parameters: [{ $ref: '#/components/parameters/IdempotencyKeyHeader' }],
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateTransferRequest' } } },
          },
          responses: {
            '201': { description: 'Partidas dobradas confirmadas com journalId compartilhado' },
            '200': { description: 'Replay idempotente' },
            '422': { description: 'Saldo insuficiente ou incompatibilidade de moedas' },
          },
        },
      },
      '/audit/verify': {
        get: {
          tags: ['Auditoria e Observabilidade'],
          summary: 'Recalcula toda a cadeia SHA-256 e valida as invariantes de saldo do ledger',
          responses: { '200': { description: 'Relatório de integridade criptográfica e contábil' } },
        },
      },
      '/audit/events': {
        get: {
          tags: ['Auditoria e Observabilidade'],
          summary: 'Lista eventos da Transactional Outbox assinados com HMAC-SHA256',
          responses: { '200': { description: 'Lista de eventos de domínio assinados' } },
        },
      },
    },
  };
}
