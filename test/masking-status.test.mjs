// masking-status: a secret-looking env value that collides with a status word must not break rendering.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCli } from './helpers.mjs';

// Every secret-looking value below is assembled at runtime from harmless pieces.
const STATUS_WORD = ['EXPIR', 'ING'].join('');
const CALM_LIKE = ['CALM', 'ish', 'value'].join('-');
const TIGHT_LIKE = 'TIGHT' + 'ZZ';
const REAL_SECRET = ['abcdef', '123456'].join('');

test('plan --demo renders when an env secret equals a status word', async () => {
  const { code, stdout, stderr } = await runCli(['plan', 'x', '--demo', '--no-color'], { env: { MY_TOKEN: STATUS_WORD } });
  assert.equal(code, 0);
  assert.equal(stderr, '');
  assert.notEqual(stdout, '');
  assert.ok(!stdout.includes('is not iterable'));
});

test('plan --demo still exits 0 with env values that contain status words', async () => {
  for (const env of [{ MY_API_KEY: CALM_LIKE }, { SOME_SECRET: TIGHT_LIKE }]) {
    const { code, stdout, stderr } = await runCli(['plan', 'x', '--demo', '--no-color'], { env });
    assert.equal(code, 0, JSON.stringify(Object.keys(env)));
    assert.ok(!stdout.includes('is not iterable'));
    assert.ok(!stderr.includes('is not iterable'));
  }
});

test('plan --demo --json stays valid JSON when an env secret equals a status word', async () => {
  const { code, stdout } = await runCli(['plan', 'x', '--demo', '--json'], { env: { MY_TOKEN: STATUS_WORD } });
  assert.equal(code, 0);
  const parsed = JSON.parse(stdout);
  assert.equal(typeof parsed, 'object');
  assert.notEqual(parsed, null);
});

test('a real env secret never reaches stdout of plan or exec', async () => {
  for (const command of ['plan', 'exec']) {
    const { stdout } = await runCli([command, 'x', '--demo'], { env: { MY_TOKEN: REAL_SECRET } });
    assert.ok(!stdout.includes(REAL_SECRET), `${command} leaked the secret`);
    assert.ok(!stdout.includes('is not iterable'));
  }
});
