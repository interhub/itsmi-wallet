import { Prisma } from '../generated/prisma/client.js';
import { walletError } from './errors.js';

const AMOUNT_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;
const MIN_FRACTION_DIGITS = 2;
const STORAGE_FRACTION_DIGITS = 4;

export type Money = Prisma.Decimal;

/** Parses a client supplied amount: positive, at most 2 fraction digits. */
export function parseAmount(input: string): Money {
  if (!AMOUNT_PATTERN.test(input)) {
    throw walletError(
      'INVALID_AMOUNT',
      'Amount must be a decimal string with at most 2 fraction digits',
    );
  }
  const value = new Prisma.Decimal(input);
  if (!value.greaterThan(0)) {
    throw walletError('INVALID_AMOUNT', 'Amount must be greater than zero');
  }
  return value;
}

/** Parses a decimal produced by the database (up to 4 fraction digits). */
export function parseStoredMoney(text: string): Money {
  return new Prisma.Decimal(text);
}

/**
 * Canonical API representation: at least 2 and at most 4 fraction digits,
 * trailing zeros beyond the second digit removed ("100.30", "59.999").
 */
export function formatMoney(value: Money | string): string {
  const fixed = new Prisma.Decimal(value).toFixed(STORAGE_FRACTION_DIGITS);
  const [integerPart, fraction = ''] = fixed.split('.');
  const trimmed = fraction.replace(/0+$/, '').padEnd(MIN_FRACTION_DIGITS, '0');
  return `${integerPart}.${trimmed}`;
}
