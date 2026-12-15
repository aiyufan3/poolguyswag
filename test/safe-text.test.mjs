import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { safeDeep, safeText } from '../src/safe-text.mjs';
import { runCli, tempDir } from './helpers.mjs';

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);
const TAB = String.fromCharCode(9);
const DEL = String.fromCharCode(127);
const NEL = String.fromCharCode(0x85);
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);

const LABEL = 'Evil' + ESC + '[31m' + BEL + LF + 'FAKE LINE';
const NOTE = 'n' + CR + 'x';
const ESCAPED_LABEL = 'Evil\\x1b[31m\\x07\\nFAKE LINE';
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

/**
 * Write a config with a hostile pool label and note.
 * @param {import('node:test').TestContext} t
 * @param {object} [extra] extra pool fields
 * @returns {string} config file path
 */
function writeConfig(t, extra = {}) {
  const file = join(tempDir(t), 'pgs.json');
  const pool = {
    id: 'evil',
    label: LABEL,
    note: NOTE,
    kind: 'credits',
    balance: 40,
    unit: 'USD',
    ...extra,
  };
  writeFileSync(file, JSON.stringify({ pools: [pool] }));
  return file;
}

/**
 * Check whether any output line starts with the injected fake line.
 * @param {string} stdout
 * @returns {boolean}
 */
function hasFakeLine(stdout) {
  return stdout.split(LF).some((line) => line.startsWith('FAKE LINE'));
}

test('safeText escapes control characters visibly', () => {
  assert.equal(safeText('a' + LF + 'b'), 'a\\nb');
  assert.equal(safeText('a' + CR + 'b'), 'a\\rb');
  assert.equal(safeText('a' + TAB + 'b'), 'a\\tb');
  assert.equal(safeText(ESC + '[31m'), '\\x1b[31m');
  assert.equal(safeText(BEL), '\\x07');
  assert.equal(safeText(DEL), '\\x7f');
  assert.equal(safeText(NEL), '\\x85');
  assert.equal(safeText('a' + LS + 'b'), 'a\\u2028b');
  assert.ok(!safeText('a' + PS + 'b').includes(PS));
});

test('safeText leaves ordinary text unchanged and stringifies values', () => {
  const emoji = String.fromCodePoint(0x1f600);
  assert.equal(safeText(emoji), emoji);
  assert.equal(safeText('café'), 'café');
  assert.equal(safeText('plain text 123'), 'plain text 123');
  assert.equal(safeText(42), '42');
});

test('safeDeep returns an escaped copy without mutating the input', () => {
  const input = { a: ['x' + ESC], n: 1, b: true, z: null };
  const before = structuredClone(input);
  const out = safeDeep(input);
  assert.deepEqual(out, { a: ['x\\x1b'], n: 1, b: true, z: null });
  assert.deepEqual(input, before);
  assert.notEqual(out, input);
  assert.notEqual(out.a, input.a);
});

test('budget text output escapes config-authored strings', async (t) => {
  const file = writeConfig(t);
  const res = await runCli(['budget', '--config', file, '--no-color']);
  assert.equal(res.code, 0);
  assert.ok(!CONTROL.test(res.stdout));
  assert.ok(!hasFakeLine(res.stdout));
  assert.ok(res.stdout.includes('Evil\\x1b'));
});

test('plan text output escapes config-authored strings', async (t) => {
  const file = writeConfig(t, { command: 'runner {task}' });
  const res = await runCli(['plan', 'fix it', '--config', file, '--no-color']);
  assert.equal(res.code, 0);
  assert.ok(!CONTROL.test(res.stdout));
  assert.ok(!hasFakeLine(res.stdout));
  assert.ok(res.stdout.includes(ESCAPED_LABEL));
});

test('plan with color keeps renderer codes but not injected ones', async (t) => {
  const file = writeConfig(t, { command: 'runner {task}' });
  const res = await runCli(['plan', 'fix it', '--config', file], { tty: true });
  assert.equal(res.code, 0);
  assert.ok(res.stdout.includes(ESC));
  assert.ok(!res.stdout.includes(ESC + '[31m' + BEL));
  assert.ok(!hasFakeLine(res.stdout));
  assert.ok(res.stdout.includes('Evil\\x1b'));
});
