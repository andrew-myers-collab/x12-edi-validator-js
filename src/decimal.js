'use strict';
// Exact decimal numbers. A value is { coef: BigInt, scale: number, negZero: boolean }.
// Quantities must not use floats: 15 and 15.0 compare equal, and sums stay exact.

const NUM_RE = /^-?(\d+\.?\d*|\.\d+)$/;

// Parse a trimmed string. Return null when it is not a number.
function parse(text) {
  const value = text.trim();
  if (!NUM_RE.test(value)) return null;
  const neg = value.startsWith('-');
  const body = neg ? value.slice(1) : value;
  const [whole, frac = ''] = body.split('.');
  const coef = BigInt((whole + frac) || '0');
  return { coef: neg ? -coef : coef, scale: frac.length, negZero: neg && coef === 0n };
}

const ZERO = { coef: 0n, scale: 0, negZero: false };

// Bring two values to the same scale. Return [a, b, scale] as BigInt coefficients.
function align(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return [a.coef * 10n ** BigInt(scale - a.scale), b.coef * 10n ** BigInt(scale - b.scale), scale];
}

function add(a, b) {
  const [x, y, scale] = align(a, b);
  return { coef: x + y, scale, negZero: false };
}

function sub(a, b) {
  const [x, y, scale] = align(a, b);
  return { coef: x - y, scale, negZero: false };
}

function abs(a) {
  return { coef: a.coef < 0n ? -a.coef : a.coef, scale: a.scale, negZero: false };
}

function cmp(a, b) {
  const [x, y] = align(a, b);
  return x < y ? -1 : x > y ? 1 : 0;
}

const eq = (a, b) => cmp(a, b) === 0;

function sum(values) {
  return values.reduce(add, ZERO);
}

// Text form, with the same rules as Python's str(Decimal).
function str(a) {
  const sign = a.coef < 0n || a.negZero ? '-' : '';
  const digits = (a.coef < 0n ? -a.coef : a.coef).toString();
  const exp = -a.scale;
  const adjusted = exp + digits.length - 1;
  if (exp <= 0 && adjusted >= -6) {
    if (exp === 0) return sign + digits;
    const padded = digits.padStart(a.scale + 1, '0');
    return `${sign}${padded.slice(0, padded.length - a.scale)}.${padded.slice(padded.length - a.scale)}`;
  }
  const mantissa = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return `${sign}${mantissa}E${adjusted >= 0 ? '+' : ''}${adjusted}`;
}

module.exports = { parse, add, sub, abs, cmp, eq, sum, str, ZERO };
