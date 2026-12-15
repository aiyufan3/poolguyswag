// Regression tests: secrets must be masked before control characters are escaped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NOW, runCli, tempDir } from './helpers.mjs';

const TAB = String.fromCharCode(9);
const LF = String.fromCharCode(10);
const TOKEN = ['Example', '123456'].join('');
const KEY_TAIL = ['abcdef', '123456'].join('');
const KEY = ['sk', KEY_TAIL].join('-');
const TASK = ['use Bearer', `${TOKEN} now`].join(TAB);

/**
 * Write a config whose pool label hides a key behind a line feed.
 * @param {object} t test context
 * @param {object} [extra] extra pool fields
 * @returns {Promise<string>} config file path
 */
async function writeConfig(t, extra = {}) {
  const file = join(await tempDir(t), 'pgs.json');
  const pool = { id: 'evil', label: `x${LF}${KEY}`, kind: 'credits', balance: 40, unit: 'USD', ...extra };
  writeFileSync(file, JSON.stringify({ pools: [pool] }));
  return file;
}

test('plan --show-task masks a credential split by a tab', async () => {
  const { stdout } = await runCli(['plan', TASK, '--demo', '--show-task', '--no-color']);
  assert.ok(!stdout.includes(TOKEN));
  assert.ok(stdout.includes('<redacted>'));
});

test('exec dry run masks a credential split by a tab', async () => {
  const { stdout, stderr } = await runCli(['exec', TASK, '--demo', '--show-task', '--no-color']);
  assert.ok(!(stdout + stderr).includes(TOKEN));
});

test('budget masks a key placed after a control character in a label', async (t) => {
  const file = await writeConfig(t);
  const { code, stdout } = await runCli(['budget', '--config', file, '--no-color']);
  assert.equal(code, 0);
  assert.ok(!stdout.includes(KEY_TAIL));
});

test('budget keeps derived status when a secret matches part of a date', async () => {
  const value = ['2026', '12'].join('-');
  const { code, stdout } = await runCli(['budget', '--demo', '--no-color'], { env: { MY_TOKEN: value }, now: NOW });
  assert.equal(code, 0);
  assert.ok(stdout.includes('EXPIRING'));
  assert.ok(stdout.includes('Burn first'));
});

test('plan masks a key placed after a control character in a label', async (t) => {
  const file = await writeConfig(t, { command: 'runner {task}' });
  const { stdout } = await runCli(['plan', 'fix it', '--config', file, '--no-color']);
  assert.ok(!stdout.includes(KEY_TAIL));
});
