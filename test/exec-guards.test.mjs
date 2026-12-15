// exec guards: --json keeps stdout pure JSON; --expect refuses a pool the user did not approve.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { parseArgs } from '../src/args.mjs';
import { HELP } from '../src/cli.mjs';
import { execute, runArgv } from '../src/exec.mjs';
import { helpFor } from '../src/help.mjs';
import { BIN, ROOT, runCli, spawnPrinting, tempDir } from './helpers.mjs';

const TASK = 'fix the flaky test';
const PROBES_OFF = { claude: false, codex: false, deepseek: false };
const REDIRECTED = ['inherit', 2, 'inherit'];

/** A manual credit pool that can run code; its command is `runner-<id> {task}` unless given. */
const manual = (id, balance, command = `runner-${id} {task}`) =>
  ({ id, label: id.toUpperCase(), kind: 'credits', balance, granted: 100, unit: 'USD', canRun: ['code'], command });

/** Write a throw-away config with every probe disabled; returns its path. */
function writeConfig(file, pools) {
  writeFileSync(file, JSON.stringify({ probes: PROBES_OFF, pools }, null, 2));
  return file;
}
const configFile = (t, pools) => writeConfig(join(tempDir(t), 'config.json'), pools);

/** `exec <TASK> ...args` in-process. Without `spawn` the helper default stays: running anything throws. */
const exec = (args, spawn) => runCli(['exec', TASK, ...args], spawn ? { spawn } : {});
const spawned = (spawn) => spawn.calls.map(({ command, args }) => [command, ...args]);
const refusal = (chosen, approved) =>
  `refusing to run: the plan now chooses ${chosen} instead of the approved pool (value not shown) - run plan again and confirm\n`;

/** The pool id `plan <TASK> ...args` chooses. */
async function planned(args) {
  const { stdout } = await runCli(['plan', TASK, '--json', ...args]);
  return JSON.parse(stdout).chosen?.poolId;
}

test('exec --json: the child stdout is sent to stderr; without --json stdio is inherited', async (t) => {
  const config = configFile(t, [manual('alpha', 90)]);
  const plain = spawnPrinting();
  const json = spawnPrinting();
  const first = await exec(['--yes', '--config', config], plain);
  const second = await exec(['--yes', '--json', '--config', config], json);

  assert.deepEqual([first.code, second.code], [0, 0]);
  assert.deepEqual(spawned(plain), [['runner-alpha', TASK]]);
  assert.deepEqual(spawned(json), [['runner-alpha', TASK]]);
  assert.equal(plain.calls[0].options.stdio, 'inherit');
  assert.deepEqual(json.calls[0].options.stdio, REDIRECTED);
  assert.equal(JSON.parse(second.stdout).dryRun, false);
});

test('runArgv and execute: childStdout "stderr" maps the child stdout to file descriptor 2', async () => {
  const proc = { on() {}, removeListener() {} };
  const decision = { task: 'go', chosen: { poolId: 'alpha' }, argv: ['runner', 'go'], command: 'runner go' };
  const stdioOf = async (run, options) => {
    const spawn = spawnPrinting({ code: 7 });
    const { exitCode } = await run({ spawn, env: {}, proc, ...options });
    assert.equal(exitCode, 7, 'the exit code is still the one of the child');
    return spawn.calls[0].options.stdio;
  };
  const direct = (options) => runArgv(decision.argv, options);
  const viaExecute = (options) => execute(decision, { yes: true, ...options });

  for (const run of [direct, viaExecute]) {
    assert.equal(await stdioOf(run, {}), 'inherit');
    assert.equal(await stdioOf(run, { childStdout: 'inherit' }), 'inherit');
    assert.deepEqual(await stdioOf(run, { childStdout: 'stderr' }), REDIRECTED);
  }
});

test('exec --yes --json with the real bin: stdout is the decision JSON only, the child output lands on stderr', (t) => {
  const dir = tempDir(t);
  const marker = 'child-marker';
  // The child prints an environment value, so the marker is never part of its own command line
  // (which the decision JSON quotes). The binary is found through PATH: the template is split on
  // whitespace, and a bare name cannot contain any.
  const command = `${basename(process.execPath)} -p process.env.PGS_TEST_MARKER {task}`;
  const config = writeConfig(join(dir, 'config.json'), [manual('p', 90, command)]);
  const env = { PATH: dirname(process.execPath), HOME: dir, PGS_TEST_MARKER: marker };
  const args = [BIN, 'exec', 'hello', '--yes', '--json', '--config', config];
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { encoding: 'utf8', cwd: dir, env });

  assert.equal(status, 0, stderr);
  const decision = JSON.parse(stdout);
  assert.equal(decision.chosen.poolId, 'p');
  assert.equal(decision.dryRun, false);
  assert.ok(!stdout.includes(marker), 'the child wrote into the JSON on stdout');
  assert.ok(stderr.includes(marker), 'the child output is missing from stderr');
});

test('exec --expect: refuses without spawning when the plan chooses another pool', async (t) => {
  const config = configFile(t, [manual('beta', 90), manual('alpha', 50)]);
  assert.equal(await planned(['--config', config]), 'beta');
  const spawn = spawnPrinting();
  const { code, stderr } = await exec(['--yes', '--expect', 'alpha', '--config', config], spawn);

  assert.equal(spawn.calls.length, 0);
  assert.equal(code, 1);
  assert.ok(stderr.includes(refusal('beta', 'alpha')), stderr);
});

test('exec --expect: runs the real argv when the plan chooses the approved pool', async (t) => {
  const config = configFile(t, [manual('alpha', 90), manual('beta', 50)]);
  const spawn = spawnPrinting();
  const { code, stderr } = await exec(['--yes', '--expect', 'alpha', '--config', config], spawn);

  assert.equal(code, 0);
  assert.deepEqual(spawned(spawn), [['runner-alpha', TASK]]);
  assert.doesNotMatch(stderr, /refusing to run/);
});

test('exec --expect: a quota change between plan and exec is refused instead of running another pool', async (t) => {
  const file = configFile(t, [manual('alpha', 90), manual('beta', 50)]);
  const approved = await planned(['--config', file]);
  assert.equal(approved, 'alpha');

  writeConfig(file, [manual('alpha', 1), manual('beta', 50)]); // alpha drops below the minimum and is skipped
  const guarded = spawnPrinting();
  const refused = await exec(['--yes', '--expect', approved, '--config', file], guarded);
  assert.equal(refused.code, 1);
  assert.equal(guarded.calls.length, 0);
  assert.ok(refused.stderr.includes(refusal('beta', 'alpha')), refused.stderr);

  const unguarded = spawnPrinting(); // without --expect nothing changes: the other pool runs
  const ran = await exec(['--yes', '--config', file], unguarded);
  assert.equal(ran.code, 0);
  assert.deepEqual(spawned(unguarded), [['runner-beta', TASK]]);
});

test('exec --expect: says "no pool" when nothing is eligible any more', async (t) => {
  const config = configFile(t, [manual('alpha', 1)]);
  const spawn = spawnPrinting();
  const guarded = await exec(['--yes', '--expect', 'alpha', '--config', config], spawn);
  const unguarded = await exec(['--yes', '--config', config], spawn);

  assert.equal(guarded.code, 1);
  assert.ok(guarded.stderr.includes(refusal('no pool', 'alpha')), guarded.stderr);
  assert.equal(unguarded.code, 3);
  assert.equal(spawn.calls.length, 0);
});

test('exec --expect with --demo --json: valid JSON and exit 0 when the pool matches', async () => {
  const approved = await planned(['--demo']);
  assert.equal(typeof approved, 'string');
  const { code, stdout, stderr } = await exec(['--demo', '--json', '--expect', approved]);
  const decision = JSON.parse(stdout);

  assert.equal(code, 0);
  assert.equal(decision.chosen.poolId, approved);
  assert.deepEqual([decision.demo, decision.dryRun], [true, true]);
  assert.doesNotMatch(stderr, /refusing to run/);
});

test('exec --expect only checks: a dry run with another pool exits 1 and never forces the pool', async () => {
  const approved = await planned(['--demo']);
  for (const mode of [['--demo'], ['--demo', '--dry-run'], ['--demo', '--yes']]) {
    const { code, stdout, stderr } = await exec([...mode, '--json', '--expect', 'no-such-pool']);
    assert.equal(code, 1);
    assert.equal(JSON.parse(stdout).chosen.poolId, approved);
    assert.ok(stderr.includes(refusal(approved, 'no-such-pool')), stderr);
  }
});

test('--expect belongs to exec: plan and budget reject it as a usage error', async () => {
  for (const argv of [['plan', TASK, '--demo', '--expect', 'alpha'], ['budget', '--demo', '--expect', 'alpha']]) {
    const { code, stderr } = await runCli(argv);
    assert.equal(code, 2);
    assert.match(stderr, /option only applies to: exec/);
  }
  assert.equal(parseArgs(['exec', 'go', '--expect', 'alpha']).flags.expect, 'alpha');
  assert.equal(parseArgs(['exec', 'go', '--expect=alpha']).flags.expect, 'alpha');
  assert.equal((await exec(['--demo', '--expect'])).code, 2); // a value is required
});

test('help: the exec page and the general page describe --expect', () => {
  const line = /^ {2}--expect <id> +refuse to run unless the plan chooses this pool$/m;
  assert.match(helpFor('exec', HELP), line);
  assert.match(HELP, line);
  assert.doesNotMatch(helpFor('plan', HELP), /--expect/);
});

test('SKILL.md: exec is run with --expect <chosen.poolId>, and plan again after a refusal', () => {
  const skill = readFileSync(join(ROOT, 'skills', 'poolguyswag', 'SKILL.md'), 'utf8');
  assert.match(skill, /exec "<task>" \.\.\. --yes --expect <chosen\.poolId>/);
  assert.match(skill, /If exec refuses[^.]*run `plan` again\s+and ask the user again/);
  assert.match(skill, /Do not override the router with `--pool`/);
  assert.doesNotMatch(skill, /npx/);
});
