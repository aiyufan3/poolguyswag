import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redact } from '../src/redact.mjs';
import { runCli } from './helpers.mjs';

const b64 = (text) => Buffer.from(text).toString('base64');

test('prose after the word Basic stays visible', () => {
  for (const text of ['Basic auth improvements shipped', 'basic authentication and more']) {
    assert.equal(redact(text), text);
  }
});

test('base64 Basic credentials are masked', () => {
  for (const cred of [b64('user:pass'), b64('Aladdin:open sesame')]) {
    const out = redact(['login', 'Basic', cred, 'done'].join(' '));
    assert.equal(out, 'login Basic <redacted> done');
  }
});

test('the Basic scheme word matches case-insensitively and keeps its spelling', () => {
  const cred = b64('user:pass');
  for (const scheme of ['basic', 'BASIC', 'bAsIc']) {
    assert.equal(redact([scheme, cred].join(' ')), `${scheme} <redacted>`);
  }
});

test('Bearer credentials are masked as before', () => {
  const token = ['ab', 'cd'].join('');
  assert.equal(redact(['Bearer', token].join(' ')), 'Bearer <redacted>');
  assert.equal(redact(['use bearer', token, 'now'].join(' ')), 'use bearer <redacted> now');
});

test('plan output keeps a task that mentions Basic auth', async () => {
  const result = await runCli(['plan', 'Basic auth improvements', '--demo', '--no-color', '--show-task']);
  assert.equal(result.code, 0);
  assert.ok(result.stdout.includes('Basic auth improvements'));
});
