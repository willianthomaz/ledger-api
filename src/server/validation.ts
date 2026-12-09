import { z } from 'zod';
import { LedgerError } from './ledgerStore.ts';
import type { FieldError } from '../types/ledger.ts';

const safePositiveCents = z
  .number({
    error: 'Informe o valor como número inteiro positivo em centavos (sem ponto flutuante).',
  })
  .int('Valores financeiros não podem usar ponto flutuante; informe em centavos inteiros.')
  .positive('O valor deve ser maior que zero (mínimo 1 centavo).')
  .max(Number.MAX_SAFE_INTEGER, 'O valor excede o limite seguro de inteiros.');

export const createAccountSchema = z.object({
  holderName: z
    .string({ error: 'O nome do titular é obrigatório.' })
    .trim()
    .min(2, 'O nome do titular deve ter ao menos 2 caracteres.')
    .max(120, 'O nome do titular deve ter no máximo 120 caracteres.'),
  externalReference: z
    .string({ error: 'A referência externa é obrigatória.' })
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9_-]{3,40}$/,
      'A referência externa deve ter de 3 a 40 caracteres (A-Z, 0-9, _ ou -).'
    ),
  type: z.enum(['OPERATING', 'SETTLEMENT', 'ESCROW', 'FEE_REVENUE'], {
    error: 'Tipo inválido. Use OPERATING, SETTLEMENT, ESCROW ou FEE_REVENUE.',
  }),
  currency: z
    .enum(['BRL', 'USD'], {
      error: 'Moeda não suportada. Utilize BRL ou USD.',
    })
    .default('BRL'),
});

export const updateAccountStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'FROZEN', 'CLOSED'], {
    error: 'Status inválido. Utilize ACTIVE, FROZEN ou CLOSED.',
  }),
});

export const createTransactionSchema = z.object({
  accountId: z
    .string({ error: 'O identificador da conta (accountId) é obrigatório.' })
    .trim()
    .min(1, 'O identificador da conta (accountId) é obrigatório.'),
  type: z.enum(['CREDIT', 'DEBIT'], {
    error: 'O tipo do lançamento deve ser CREDIT ou DEBIT.',
  }),
  amountCents: safePositiveCents,
  description: z
    .string({ error: 'A descrição é obrigatória.' })
    .trim()
    .min(3, 'A descrição deve ter entre 3 e 200 caracteres.')
    .max(200, 'A descrição deve ter entre 3 e 200 caracteres.'),
  reference: z
    .string()
    .trim()
    .max(80, 'A referência externa deve ter no máximo 80 caracteres.')
    .optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const createTransferSchema = z.object({
  sourceAccountId: z
    .string({ error: 'A conta de origem é obrigatória.' })
    .trim()
    .min(1, 'A conta de origem é obrigatória.'),
  destinationAccountId: z
    .string({ error: 'A conta de destino é obrigatória.' })
    .trim()
    .min(1, 'A conta de destino é obrigatória.'),
  amountCents: safePositiveCents,
  description: z
    .string({ error: 'A descrição é obrigatória.' })
    .trim()
    .min(3, 'A descrição deve ter entre 3 e 200 caracteres.')
    .max(200, 'A descrição deve ter entre 3 e 200 caracteres.'),
  reference: z
    .string()
    .trim()
    .max(80, 'A referência externa deve ter no máximo 80 caracteres.')
    .optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const reverseTransactionSchema = z.object({
  reason: z
    .string({ error: 'O motivo do estorno é obrigatório.' })
    .trim()
    .min(3, 'O motivo do estorno deve ter entre 3 e 200 caracteres.')
    .max(200, 'O motivo do estorno deve ter entre 3 e 200 caracteres.'),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export function parseOrThrow<T>(schema: z.ZodType<T>, data: unknown, title: string): T {
  const result = schema.safeParse(data);
  if (result.success) {
    return result.data;
  }

  const fieldErrors: FieldError[] = result.error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }));

  throw new LedgerError(
    400,
    'VALIDATION_ERROR',
    title,
    'A requisição contém campos inválidos ou ausentes. Verifique os detalhes abaixo.',
    { fieldErrors }
  );
}
