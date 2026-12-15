import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { UsageError, parseArgs } from '../src/args.mjs';
import { runCli, spawnPrinting, tempDir } from './helpers.mjs';

const FLAG = '--trust-project-config';
const TASK = 'fix the flaky test';
const LOCAL = 'project-local config ./poolguyswag.config.json';
const CONFIG = {
  pools: [
    {
      id: 'team-credits',
      label: 'Team credits',
      kind: 'credits',
      balance: 40,
      unit: 'USD',
      command: 'runner --go {task}',
    },
  ],
};

/** Write the test config into `dir` and return the file path. */
const writeConfig = (dir, name = 'poolguyswag.config.json') => {
  const file = join(dir, name);
  writeFileSync(file, `${JSON.stringify(CONFIG, null, 2)}\n`);
  return file;
};

/** A fresh directory holding a project-local config, removed when `t` ends. */
const project = (t) => {
  const dir = tempDir(t);
  writeConfig(dir);
  return dir;
};

test('exec --yes refuses a project-local command without the flag', async (t) => {
  const spawn = spawnPrinting({ code: 0 });
  const { code, stderr } = await runCli(['exec', TASK, '--yes'], { cwd: project(t), spawn });
  assert.equal(code, 1);
  assert.equal(spawn.calls.length, 0);
  assert.match(stderr, /--trust-project-config/);
});

test('exec --yes runs a project-local command with the flag', async (t) => {
  const spawn = spawnPrinting({ code: 0 });
  const { code } = await runCli(['exec', TASK, '--yes', FLAG], { cwd: project(t), spawn });
  assert.equal(spawn.calls.length, 1);
  assert.equal(code, 0);
});

test('plan names the project-local source in text and JSON', async (t) => {
  const dir = project(t);
  const text = await runCli(['plan', TASK], { cwd: dir });
  assert.equal(text.code, 0);
  assert.ok(text.stdout.includes(`Source  ${LOCAL}`), text.stdout);
  const json = await runCli(['plan', TASK, '--json'], { cwd: dir });
  assert.equal(json.code, 0);
  const parsed = JSON.parse(json.stdout);
  assert.equal(typeof parsed.commandSource, 'string');
  assert.ok(parsed.commandSource.endsWith(LOCAL), parsed.commandSource);
});

test('a dry run prints the note and spawns nothing', async (t) => {
  const spawn = spawnPrinting({ code: 0 });
  const { stdout, stderr } = await runCli(['exec', TASK], { cwd: project(t), spawn });
  assert.equal(spawn.calls.length, 0);
  assert.ok(stdout.includes(`Source  ${LOCAL}`), stdout);
  assert.match(`${stdout}\n${stderr}`, /note: .*--trust-project-config/);
});

test('a command from --config runs without the flag', async (t) => {
  const file = writeConfig(tempDir(t), 'elsewhere.json');
  const spawn = spawnPrinting({ code: 0 });
  const argv = ['exec', TASK, '--config', file, '--yes'];
  const { code, stdout, stderr } = await runCli(argv, { cwd: tempDir(t), spawn });
  assert.equal(spawn.calls.length, 1);
  assert.equal(code, 0);
  const output = `${stdout}\n${stderr}`;
  assert.match(output, /Source {2}config file /);
  assert.doesNotMatch(output, /project-local config/);
});

test('a command from the user config runs without the flag', async (t) => {
  const home = tempDir(t);
  const userDir = join(home, '.config', 'poolguyswag');
  mkdirSync(userDir, { recursive: true });
  writeConfig(userDir, 'config.json');
  const spawn = spawnPrinting({ code: 0 });
  const { code } = await runCli(['exec', TASK, '--yes'], { cwd: tempDir(t), home, spawn });
  assert.equal(spawn.calls.length, 1);
  assert.equal(code, 0);
});

test('exec --demo prints no Source line', async (t) => {
  const spawn = spawnPrinting({ code: 0 });
  const argv = ['exec', TASK, '--demo', '--no-color'];
  const { code, stdout } = await runCli(argv, { cwd: tempDir(t), spawn });
  assert.equal(code, 0);
  assert.equal(spawn.calls.length, 0);
  assert.doesNotMatch(stdout, /^Source\s/m);
});

test('the flag belongs to exec only and is documented', async () => {
  assert.doesNotThrow(() => parseArgs(['exec', 'x', FLAG]));
  assert.throws(() => parseArgs(['plan', 'x', FLAG]), UsageError);
  const { code, stdout } = await runCli(['exec', '--help']);
  assert.equal(code, 0);
  assert.match(stdout, /--trust-project-config/);
});

test('a refused run with --json still prints valid JSON', async (t) => {
  const spawn = spawnPrinting({ code: 0 });
  const argv = ['exec', TASK, '--yes', '--json'];
  const { code, stdout } = await runCli(argv, { cwd: project(t), spawn });
  assert.equal(code, 1);
  assert.equal(spawn.calls.length, 0);
  const parsed = JSON.parse(stdout);
  assert.ok(parsed.commandSource, 'commandSource is present');
  assert.ok(String(parsed.commandSource).endsWith(LOCAL), String(parsed.commandSource));
});
