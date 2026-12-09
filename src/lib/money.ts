/**
 * Strict integer minor-unit (cents) monetary utilities.
 * Financial values never use floating-point arithmetic.
 */

const DECIMAL_PATTERN = /^\s*\$?\s*(\d{1,12})(?:\.(\d{1,2}))?\s*$/;

/**
 * Parses a decimal USD string (e.g. "1250.50" or "42") into exact integer cents
 * without converting through IEEE-754 floating-point multiplication.
 */
export function parseDecimalToCents(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  if (!cleaned) return null;

  const match = DECIMAL_PATTERN.exec(cleaned);
  if (!match) return null;

  const wholePart = match[1];
  const fractionalRaw = match[2] ?? '';
  const fractionalPadded = fractionalRaw.padEnd(2, '0');

  const dollars = Number.parseInt(wholePart, 10);
  const cents = Number.parseInt(fractionalPadded, 10);

  if (!Number.isSafeInteger(dollars) || !Number.isSafeInteger(cents)) {
    return null;
  }

  const totalCents = dollars * 100 + cents;
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    return null;
  }

  return totalCents;
}

/**
 * Formats integer cents as USD currency using pure integer division and remainder.
 */
export function formatCents(
  amountCents: number,
  options?: { signed?: boolean; showCurrencyCode?: boolean }
): string {
  const safe = Number.isSafeInteger(amountCents) ? amountCents : 0;
  const isNegative = safe < 0;
  const abs = Math.abs(safe);

  const wholeDollars = Math.trunc(abs / 100);
  const remainderCents = abs % 100;

  const wholeFormatted = wholeDollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const centsFormatted = remainderCents.toString().padStart(2, '0');

  const sign = isNegative ? '-' : options?.signed && safe > 0 ? '+' : '';
  const suffix = options?.showCurrencyCode ? ' USD' : '';

  return `${sign}$${wholeFormatted}.${centsFormatted}${suffix}`;
}

export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatAccountType(type: string): string {
  switch (type) {
    case 'OPERATING':
      return 'Operating';
    case 'SETTLEMENT':
      return 'Settlement';
    case 'ESCROW':
      return 'Escrow';
    case 'FEE_REVENUE':
      return 'Fee Revenue';
    default:
      return type;
  }
}
