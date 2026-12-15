// exec: dry run by default, a real spawn only with `yes`, and the billing guard.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { resolveConfig } from '../src/config.mjs';
import { DRY_RUN_NOTICE, execute } from '../src/exec.mjs';
import { plan } from '../src/router.mjs';
import { DAY, NOW, at, claudePlan, codex, fakeKey, pool, spawnPrinting } from './helpers.mjs';

const config = resolveConfig(undefined);
const TASK = "ship it; rm -rf $(pwd) && echo 'done'";
const decide = (pools, input = {}) => plan({ task: TASK, pools, config, now: NOW, ...input });
const apiCredits = () => pool('claude-api', { label: 'Claude API credits', provider: 'claude', kind: 'credits', meters: [{ id: 'balance', remaining: 80, unit: 'USD' }], expiresAt: at(13 * DAY) });

/** Run execute() with a recording spawn, a private signal source and captured log lines. */
async function run(pools, options = {}, input = {}) {
  const spawn = options.spawn ?? spawnPrinting({ code: 0 });
  const log = [];
  const proc = new EventEmitter();
  const result = await execute(decide(pools, input), { pools, env: {}, ...options, spawn, proc, log: (line) => log.push(line) });
  return { result, spawn, log, proc };
}

test('dry run by default: the plan is not executed', async () => {
  assert.equal(DRY_RUN_NOTICE, 'dry run: nothing executed (pass --yes to run)');
  for (const options of [{}, { yes: false }, { yes: true, dryRun: true }]) {
    const { result, spawn, log } = await run([codex()], options);
    assert.equal(spawn.calls.length, 0);
    assert.deepEqual([result.executed, result.dryRun, result.exitCode], [false, true, 0]);
    assert.equal(log.at(-1), DRY_RUN_NOTICE);
  }
});

test('--yes spawns the argv without a shell, the task as one argument', async () => {
  const { result, spawn, log, proc } = await run([codex()], { yes: true, showTask: true, env: { PATH: '/opt/fake/bin' } });
  assert.deepEqual([result.executed, result.dryRun, result.exitCode], [true, false, 0]);
  assert.equal(spawn.calls.length, 1);
  const [{ command, args, options }] = spawn.calls;
  assert.equal(command, 'codex');
  assert.deepEqual(args, ['exec', TASK], 'nothing in the task is split or interpreted');
  assert.equal(options.stdio, 'inherit');
  assert.equal(options.shell, false);
  assert.deepEqual(options.env, { PATH: '/opt/fake/bin' });
  assert.match(log.join('\n'), /^running: codex exec '/m);
  assert.deepEqual(proc.eventNames(), [], 'signal handlers are removed afterwards');
});

test('the running line shows only the command name and task length by default', async () => {
  const { log } = await run([codex()], { yes: true });
  assert.ok(log.join('\n').includes(`running: codex (task: ${TASK.length} chars)`));
  for (const line of log) {
    assert.ok(!String(line).includes(TASK), 'the task text is not logged');
    assert.ok(!String(line).includes('ship it'), 'no part of the task is logged');
  }
});

test('the exit code of the command is propagated', async () => {
  const cases = [
    [{ code: 7 }, 7],
    [{ signal: 'SIGTERM' }, 143],
    [{ error: Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' }) }, 127],
  ];
  for (const [behavior, expected] of cases) {
    const { result } = await run([codex()], { yes: true, spawn: spawnPrinting(behavior) });
    assert.equal(result.exitCode, expected);
  }
  const { result, log } = await run([codex()], { yes: true, spawn: spawnPrinting({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }) });
  assert.equal(result.executed, false);
  assert.equal(log.at(-1), 'error: cannot start "codex": command not found on PATH');
});

test('nothing runs without an eligible pool (exit 3)', async () => {
  const { result, spawn, log } = await run([codex(100)], { yes: true });
  assert.equal(spawn.calls.length, 0);
  assert.deepEqual([result.executed, result.exitCode], [false, 3]);
  assert.deepEqual(log, ['nothing executed: no eligible pool']);
});

test('refuses a task that looks like an option, or a pool without a command', async () => {
  const dashed = await run([codex()], { yes: true }, { task: '--dangerously-skip-everything' });
  assert.equal(dashed.spawn.calls.length, 0);
  assert.equal(dashed.result.exitCode, 1);
  assert.match(dashed.log.join('\n'), /refusing to run: the task starts with "-"/);

  const bare = await run([pool('homemade', { meters: [{ id: 'balance', remaining: 5 }] })], { yes: true });
  assert.equal(bare.spawn.calls.length, 0);
  assert.equal(bare.result.exitCode, 1);
  assert.match(bare.log.join('\n'), /refusing to run: no command template for pool "homemade"/);
});

test('subscription run: ANTHROPIC_API_KEY is removed from the child environment', async () => {
  const key = fakeKey();
  const { result, spawn, log } = await run([claudePlan()], { yes: true, env: { ANTHROPIC_API_KEY: key, KEEP_ME: 'yes' } });
  assert.equal(result.executed, true);
  assert.deepEqual(spawn.calls[0].args, ['-p', TASK]);
  assert.deepEqual(spawn.calls[0].options.env, { KEEP_ME: 'yes' });
  assert.match(log.join('\n'), /note: ANTHROPIC_API_KEY is removed from the child environment/);
  assert.equal(log.join('\n').includes(key), false, 'variables are named, values never printed');
});

test('API-credit run: needs the key in the environment, never on the command line', async () => {
  const key = fakeKey();
  const missing = await run([apiCredits()], { yes: true });
  assert.equal(missing.spawn.calls.length, 0);
  assert.equal(missing.result.exitCode, 1);
  assert.match(missing.log.join('\n'), /refusing to run: ANTHROPIC_API_KEY is not set, so claude would bill your subscription/);

  const dry = await run([apiCredits()]);
  assert.deepEqual([dry.result.exitCode, dry.result.executed], [0, false]);
  assert.match(dry.log.join('\n'), /warning: --yes would refuse to run — ANTHROPIC_API_KEY is not set/);

  const billed = await run([apiCredits()], { yes: true, env: { ANTHROPIC_API_KEY: key } });
  assert.equal(billed.result.executed, true);
  assert.equal(billed.spawn.calls[0].options.env.ANTHROPIC_API_KEY, key);
  assert.equal(billed.spawn.calls[0].args.join(' ').includes(key), false);
  assert.equal(billed.log.join('\n').includes(key), false);
});
