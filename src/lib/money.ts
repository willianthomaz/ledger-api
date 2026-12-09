import type { AccountStatus, AccountType, CurrencyCode, OutboxEventType } from '../types/ledger.ts';

/**
 * Utilitários monetários estritamente em unidades menores inteiras (centavos).
 * Valores financeiros nunca utilizam aritmética de ponto flutuante (IEEE-754).
 */

/**
 * Converte string monetária em pt-BR ("1.250,50" ou "1250,50") ou padrão internacional ("1250.50")
 * para centavos inteiros exatos sem multiplicação em ponto flutuante.
 */
export function parseDecimalToCents(raw: string): number | null {
  const cleaned = raw.replace(/R\$|\$|\s/g, '').trim();
  if (!cleaned) return null;

  let normalized = cleaned;
  const hasComma = normalized.includes(',');
  const hasDot = normalized.includes('.');

  if (hasComma && hasDot) {
    // Decide qual é o separador decimal pela última ocorrência
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      // Formato pt-BR: 1.250,50
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato US: 1,250.50
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasComma) {
    // 1250,50 -> 1250.50
    normalized = normalized.replace(',', '.');
  }

  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) return null;

  const wholePart = match[1];
  const fractionalPadded = (match[2] ?? '').padEnd(2, '0');

  const majorUnits = Number.parseInt(wholePart, 10);
  const minorUnits = Number.parseInt(fractionalPadded, 10);

  if (!Number.isSafeInteger(majorUnits) || !Number.isSafeInteger(minorUnits)) {
    return null;
  }

  const totalCents = majorUnits * 100 + minorUnits;
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    return null;
  }

  return totalCents;
}

/**
 * Formata centavos inteiros em pt-BR usando exclusivamente divisão inteira e resto.
 */
export function formatCents(
  amountCents: number,
  currency: CurrencyCode = 'BRL',
  options?: { signed?: boolean; showCurrencyCode?: boolean }
): string {
  const safe = Number.isSafeInteger(amountCents) ? amountCents : 0;
  const isNegative = safe < 0;
  const abs = Math.abs(safe);

  const whole = Math.trunc(abs / 100);
  const cents = abs % 100;

  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const centsFormatted = cents.toString().padStart(2, '0');

  const sign = isNegative ? '-' : options?.signed && safe > 0 ? '+' : '';
  const symbol = currency === 'BRL' ? 'R$ ' : 'US$ ';
  const suffix = options?.showCurrencyCode ? ` ${currency}` : '';

  return `${sign}${symbol}${wholeFormatted},${centsFormatted}${suffix}`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatAccountType(type: AccountType | string): string {
  switch (type) {
    case 'OPERATING':
      return 'Operacional';
    case 'SETTLEMENT':
      return 'Liquidação';
    case 'ESCROW':
      return 'Custódia (Escrow)';
    case 'FEE_REVENUE':
      return 'Receita de Tarifas';
    default:
      return type;
  }
}

export function formatAccountStatus(status: AccountStatus | string): string {
  switch (status) {
    case 'ACTIVE':
      return 'Ativa';
    case 'FROZEN':
      return 'Congelada';
    case 'CLOSED':
      return 'Encerrada';
    default:
      return status;
  }
}

export function formatOutboxEventType(type: OutboxEventType | string): string {
  switch (type) {
    case 'account.created':
      return 'Conta cadastrada';
    case 'account.status_changed':
      return 'Status da conta alterado';
    case 'transaction.posted':
      return 'Lançamento registrado';
    case 'transfer.completed':
      return 'Transferência concluída';
    case 'transaction.reversed':
      return 'Estorno registrado';
    default:
      return type;
  }
}
