import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalJson, requestHash } from '../../src/wallet/request-hash.js';

describe('canonicalJson', () => {
  it('sorts object keys at every level', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(
      '{"a":{"c":[3,{"y":2,"z":1}],"d":2},"b":1}',
    );
  });

  it('serializes equal values identically whatever the key order', () => {
    expect(canonicalJson({ x: 1, y: 'a' })).toBe(
      canonicalJson({ y: 'a', x: 1 }),
    );
  });

  it('keeps array order', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('serializes scalars like JSON', () => {
    expect(canonicalJson('a"b')).toBe('"a\\"b"');
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(5)).toBe('5');
  });
});

describe('requestHash', () => {
  it('is 64 lowercase hex characters', () => {
    expect(requestHash('deposit', [1001], '10.00')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is stable for the same input', () => {
    expect(requestHash('transfer', [1001, 501], '1.00')).toBe(
      requestHash('transfer', [1001, 501], '1.00'),
    );
  });

  it('equals an independently computed SHA-256 of the canonical JSON', () => {
    const expected = createHash('sha256')
      .update(
        '{"accountIds":[1001,501],"amount":"12.50","operation":"transfer"}',
      )
      .digest('hex');
    expect(requestHash('transfer', [1001, 501], '12.50')).toBe(expected);
  });

  it('differs when the operation differs', () => {
    expect(requestHash('deposit', [1001], '1.00')).not.toBe(
      requestHash('withdraw', [1001], '1.00'),
    );
  });

  it('differs when the accounts differ', () => {
    expect(requestHash('deposit', [1001], '1.00')).not.toBe(
      requestHash('deposit', [501], '1.00'),
    );
  });

  it('differs when the transfer direction differs', () => {
    expect(requestHash('transfer', [1001, 501], '1.00')).not.toBe(
      requestHash('transfer', [501, 1001], '1.00'),
    );
  });

  it('differs when the amount differs', () => {
    expect(requestHash('deposit', [1001], '1.00')).not.toBe(
      requestHash('deposit', [1001], '1.01'),
    );
  });
});
