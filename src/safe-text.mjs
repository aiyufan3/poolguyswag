/**
 * Terminal-safe text: control characters are replaced by visible escapes so
 * untrusted strings cannot move the cursor, recolor or forge output lines.
 */

const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

const NAMED = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

function escapeChar(ch) {
  if (NAMED[ch]) return NAMED[ch];
  const code = ch.charCodeAt(0);
  if (code < 0x100) return `\\x${code.toString(16).padStart(2, '0')}`;
  return `\\u${code.toString(16).padStart(4, '0')}`;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Stringify a value and replace C0/C1 controls, DEL, U+2028 and U+2029 with
 * visible escapes (\n, \r, \t, \xNN, \uNNNN). Everything else is unchanged.
 * @param {unknown} value
 * @returns {string}
 */
export function safeText(value) {
  return String(value).replace(UNSAFE, escapeChar);
}

/**
 * Copy a value, passing every string (recursively through arrays and
 * plain-object values) through `safeText`. Keys and other values are kept
 * as they are; the input is never mutated.
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function safeDeep(value) {
  if (typeof value === 'string') return safeText(value);
  if (Array.isArray(value)) return value.map(safeDeep);
  if (isPlainObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, safeDeep(item)]));
  }
  return value;
}
