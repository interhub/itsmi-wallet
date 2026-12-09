import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vitest';
import {
  formatMoney,
  parseAmount,
  parseStoredMoney,
} from '../../src/wallet/money.js';

function codeOf(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    if (error instanceof GraphQLError) {
      return error.extensions.code;
    }
    throw error;
  }
  return undefined;
}

describe('parseAmount', () => {
  it.each([
    ['100', '100'],
    ['100.3', '100.3'],
    ['100.30', '100.3'],
    ['0.01', '0.01'],
    ['0.10', '0.1'],
    ['1234567890123456', '1234567890123456'],
    ['1234567890123456.99', '1234567890123456.99'],
    ['007', '7'],
  ])('accepts %s', (input, expected) => {
    expect(parseAmount(input).toString()).toBe(expected);
  });

  it.each([
    ['zero', '0'],
    ['zero with fraction', '0.00'],
    ['negative', '-1'],
    ['three fraction digits', '1.234'],
    ['letters', 'abc'],
    ['empty', ''],
    ['exponent', '1e3'],
    ['leading space', ' 1'],
    ['trailing space', '1 '],
    ['trailing dot', '5.'],
    ['leading dot', '.5'],
    ['comma separator', '1,5'],
    ['plus sign', '+1'],
    ['seventeen integer digits', '12345678901234567'],
    ['non-ASCII digits', '١٢٣'],
    ['newline suffix', '1\n'],
  ])('rejects %s', (_label, input) => {
    expect(codeOf(() => parseAmount(input))).toBe('INVALID_AMOUNT');
  });

  it('keeps exact decimal arithmetic', () => {
    const sum = parseAmount('0.10').plus(parseAmount('0.20'));
    expect(sum.toString()).toBe('0.3');
    expect(sum.equals(parseAmount('0.30'))).toBe(true);
  });
});

describe('formatMoney', () => {
  it.each([
    ['100.3', '100.30'],
    ['0.3', '0.30'],
    ['12.5', '12.50'],
    ['0', '0.00'],
    ['100', '100.00'],
    ['0.01', '0.01'],
    ['59.999', '59.999'],
    ['59.9990', '59.999'],
    ['1.2300', '1.23'],
    ['1.23456', '1.2346'],
    ['-5.5', '-5.50'],
    ['1234567890123456.78', '1234567890123456.78'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatMoney(input)).toBe(expected);
  });

  it('formats decimals and strings alike', () => {
    expect(formatMoney(parseStoredMoney('12.5000'))).toBe('12.50');
    expect(formatMoney(parseAmount('100.3'))).toBe('100.30');
  });

  it('never leaves fewer than 2 or more than 4 fraction digits', () => {
    for (const input of ['1', '1.1', '1.12', '1.123', '1.1234', '1.12345']) {
      const fraction = formatMoney(input).split('.')[1];
      expect(fraction.length).toBeGreaterThanOrEqual(2);
      expect(fraction.length).toBeLessThanOrEqual(4);
    }
  });
});

describe('parseStoredMoney', () => {
  it('reads database decimals with four fraction digits exactly', () => {
    expect(parseStoredMoney('5723.6800').toString()).toBe('5723.68');
    expect(parseStoredMoney('0.0001').toString()).toBe('0.0001');
  });
});
