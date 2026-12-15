// Billing guard: keyed on the `claude` executable, whatever provider the pool declares.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepareEnv } from '../src/exec.mjs';
import { runCli, spawnPrinting, tempDir } from './helpers.mjs';

const KEY_NAME = 'ANTHROPIC_API_KEY';
const makeKey = () => 'k'.repeat(12);
const CLAUDE_ARGV = ['claude', '-p', 'x'];
const manualCredits = () => ({ provider: 'manual', kind: 'credits', label: 'Claude API credits' });
const manualSubscription = () => ({ provider: 'manual', kind: 'subscription', label: 'Claude plan' });

test('manual credit pool running claude without the key is blocked', () => {
  const result = prepareEnv(manualCredits(), CLAUDE_ARGV, {});
  assert.match(result.blocker, /ANTHROPIC_API_KEY/);
  assert.match(result.blocker, /Claude API credits/);
});

test('manual credit pool running claude with the key is allowed, with a note', () => {
  const key = makeKey();
  const result = prepareEnv(manualCredits(), CLAUDE_ARGV, { [KEY_NAME]: key });
  assert.equal(result.blocker, undefined);
  assert.ok(result.notes.length >= 1);
  assert.equal(result.env[KEY_NAME], key);
  assert.equal(result.notes.join('\n').includes(key), false, 'notes never contain the value');
});

test('an empty key counts as missing', () => {
  const result = prepareEnv(manualCredits(), CLAUDE_ARGV, { [KEY_NAME]: '' });
  assert.match(result.blocker, /ANTHROPIC_API_KEY/);
});

test('manual subscription pool running claude gets the key removed', () => {
  const result = prepareEnv(manualSubscription(), CLAUDE_ARGV, { [KEY_NAME]: makeKey(), KEEP_ME: 'yes' });
  assert.equal(result.blocker, undefined);
  assert.equal(KEY_NAME in result.env, false);
  assert.equal(result.env.KEEP_ME, 'yes');
  assert.ok(result.notes.length >= 1);
});

test('a claude executable given with a directory behaves the same', () => {
  const argv = ['/usr/local/bin/claude', '-p', 'x'];
  assert.match(prepareEnv(manualCredits(), argv, {}).blocker, /ANTHROPIC_API_KEY/);
  const allowed = prepareEnv(manualCredits(), argv, { [KEY_NAME]: makeKey() });
  assert.equal(allowed.blocker, undefined);
  const stripped = prepareEnv(manualSubscription(), argv, { [KEY_NAME]: makeKey() });
  assert.equal(KEY_NAME in stripped.env, false);
});

test('a non-claude executable on a manual pool is left alone', () => {
  const env = { [KEY_NAME]: makeKey(), KEEP_ME: 'yes' };
  for (const pool of [manualCredits(), manualSubscription()]) {
    const result = prepareEnv(pool, ['codex', 'exec', 'x'], env);
    assert.equal(result.blocker, undefined);
    assert.deepEqual(result.env, env);
  }
  assert.equal(prepareEnv(manualCredits(), ['codex', 'exec', 'x'], {}).blocker, undefined);
});

test('provider claude behaves as before', () => {
  const credits = { provider: 'claude', kind: 'credits', label: 'Claude API credits' };
  const subscription = { provider: 'claude', kind: 'subscription', label: 'Claude plan' };
  assert.match(prepareEnv(credits, CLAUDE_ARGV, {}).blocker, /ANTHROPIC_API_KEY/);
  const allowed = prepareEnv(credits, CLAUDE_ARGV, { [KEY_NAME]: makeKey() });
  assert.equal(allowed.blocker, undefined);
  assert.ok(allowed.notes.length >= 1);
  const stripped = prepareEnv(subscription, CLAUDE_ARGV, { [KEY_NAME]: makeKey() });
  assert.equal(stripped.blocker, undefined);
  assert.equal(KEY_NAME in stripped.env, false);
});

/** Write a config with one manual pool that inherits the claude template by its id. */
async function writeConfig(t) {
  const dir = await tempDir(t);
  const file = join(dir, 'cfg.json');
  const config = {
    probes: { claude: false, codex: false, deepseek: false },
    pools: [{ id: 'claude-api', label: 'Claude API credits', kind: 'credits', balance: 40, unit: 'USD' }],
  };
  await writeFile(file, JSON.stringify(config));
  return file;
}

test('exec --yes on a manual claude-api pool refuses to run without the key', async (t) => {
  const file = await writeConfig(t);
  const spawn = spawnPrinting({ code: 0 });
  const result = await runCli(['exec', 'do it', '--yes', '--config', file], { env: {}, spawn });
  assert.equal(result.code, 1);
  assert.equal(spawn.calls.length, 0);
  assert.match(`${result.stdout ?? ''}${result.stderr ?? ''}`, /ANTHROPIC_API_KEY/);
});

test('exec --yes on a manual claude-api pool runs claude when the key is set', async (t) => {
  const file = await writeConfig(t);
  const spawn = spawnPrinting({ code: 0 });
  const key = makeKey();
  const result = await runCli(['exec', 'do it', '--yes', '--config', file], { env: { [KEY_NAME]: key }, spawn });
  assert.equal(spawn.calls.length, 1);
  assert.equal(spawn.calls[0].command, 'claude');
  assert.equal(spawn.calls[0].args.join(' ').includes(key), false, 'the key never travels on the command line');
  assert.equal(`${result.stdout ?? ''}${result.stderr ?? ''}`.includes(key), false);
});
