import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { redact } from '../src/redact.mjs';
import { plan } from '../src/router.mjs';
import { resolveConfig } from '../src/config.mjs';
import { STATUSES } from '../src/model.mjs';
import { runCli, tempDir } from './helpers.mjs';

const caught = async (fn) => {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  return assert.fail('expected an error to be thrown');
};

test('hardening: env values are masked even inside longer words', () => {
  const value = ['demo', '987654321'].join('');
  const out = redact(`prefix_${value}_suffix and ${value}`, { secrets: [value], home: '' });
  assert.ok(!out.includes(value));
  assert.equal(out.split('<redacted>').length - 1, 2);
});

test('hardening: a status word is never masked by a short env value', async () => {
  assert.ok(STATUSES);
  const env = { MY_TOKEN: ['EXP', 'IRI'].join('') };
  const json = await runCli(['plan', 'x', '--demo', '--json'], { env });
  assert.equal(json.code, 0);
  assert.equal(JSON.parse(json.stdout).chosen.status, 'EXPIRING');
  const text = await runCli(['plan', 'x', '--demo', '--no-color'], { env });
  assert.ok(text.stdout.includes('EXPIRING'));
  assert.ok(!text.stdout.includes('<redacted>'));
  const opts = { secrets: [env.MY_TOKEN], home: '' };
  assert.equal(redact('EXPIRING', opts), 'EXPIRING');
  assert.ok(redact(`x ${env.MY_TOKEN} y`, opts).includes('<redacted>'));
});

test('hardening: --pool and --expect values are not shown', async () => {
  const a = await runCli(['plan', 'x', '--demo', '--pool', 'MixedCaseMarker'], {});
  assert.equal(a.code, 2);
  assert.ok(a.stderr.includes('(value not shown)'));
  assert.ok(!a.stderr.includes('MixedCaseMarker'));
  const b = await runCli(['exec', 'x', '--demo', '--expect', 'MixedCaseMarker'], {});
  assert.ok(!b.stderr.includes('MixedCaseMarker'));
});

test('hardening: plan() does not echo a bad type or complexity', async () => {
  const a = await caught(() => plan({ task: 'x', type: 'PrivateMarker' }));
  assert.ok(!a.message.includes('PrivateMarker'));
  assert.ok(a.message.includes('unknown task type'));
  const b = await caught(() => plan({ task: 'x', complexity: 'PrivateMarker' }));
  assert.ok(!b.message.includes('PrivateMarker'));
});

test('hardening: config values and keys are not quoted in errors', async () => {
  const a = await caught(() => resolveConfig({ thresholds: { warm: 'Marker9876' } }));
  assert.ok(!a.message.includes('Marker9876'));
  assert.ok(a.message.includes('got a string'));
  const b = await caught(() => resolveConfig({ commands: { 'runner ArgMarker {task}': false } }));
  assert.ok(!b.message.includes('ArgMarker'));
  assert.ok(b.message.includes('invalid key (not shown)'));
});

test('hardening: an invalid route entry is not shown', async (t) => {
  const dir = tempDir(t);
  const first = join(dir, 'first.json');
  writeFileSync(first, JSON.stringify({ routes: { image: ['runner PrivateMarker {task}', 'codex'] } }));
  const a = await runCli(['plan', 'x', '--demo', '--type', 'image', '--config', first, '--json'], {});
  assert.ok(!(a.stdout + a.stderr).includes('PrivateMarker'));
  const second = join(dir, 'second.json');
  writeFileSync(second, JSON.stringify({ routes: { image: ['bad entry?', 'codex'] } }));
  const b = await runCli(['plan', 'x', '--demo', '--type', 'image', '--config', second, '--json'], {});
  assert.ok(!(b.stdout + b.stderr).includes('bad entry'));
});
