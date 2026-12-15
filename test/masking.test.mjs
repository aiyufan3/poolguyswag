// masking: secrets and emails in a task never reach stdout or stderr, while the command that runs keeps the real task.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { REDACTED, REDACTED_EMAIL, redact, redactDeep } from '../src/redact.mjs';
import { NOW, deepFreeze, fakeKey, runCli, spawnPrinting, tempDir } from './helpers.mjs';

// Every secret-looking value below is assembled at runtime from harmless pieces.
const EMAIL = ['dev.team', 'example.invalid'].join('@');
const KEY = fakeKey();
const alnum = (n) => 'a1B2c3D4'.repeat(8).slice(0, n);
const github = (n = 24, prefix = 'ghp') => [prefix, alnum(n)].join('_');
const githubPat = (n = 24) => ['github', 'pat', alnum(n)].join('_');
const slack = (n = 12, prefix = 'xoxb') => [prefix, alnum(n)].join('-');
const aws = (n = 16) => ['AKIA', 'Q7RX'.repeat(8).slice(0, n)].join('');
const google = (n = 35) => ['AIza', 'b3X-_'.repeat(8).slice(0, n)].join('');
const BEARER = ['b', '7'.repeat(4), 'q'.repeat(6), '42'].join('');
const ASSIGNED = ['v', '9'.repeat(4), 'zq'.repeat(4)].join('');
const AFTER_COLON = ['t', '3'.repeat(5), 'kx'.repeat(4)].join('');

/** name -> [task, the raw value that must not be printed] */
const SHAPES = {
  'bearer-scheme credential': [`call it with ${['Bearer', BEARER].join(' ')} first`, BEARER],
  'api_key=value pair': [`try ${['api_key', ASSIGNED].join('=')} once`, ASSIGNED],
  'token: value pair': [`use ${['token', AFTER_COLON].join(': ')} here`, AFTER_COLON],
  'GitHub token': [`push with ${github()} now`, github()],
  'GitHub fine-grained token': [`push with ${githubPat()} now`, githubPat()],
  'Slack token': [`post with ${slack()} now`, slack()],
  'AWS access key id': [`sync using ${aws()} now`, aws()],
  'Google API key': [`geocode with ${google()} now`, google()],
};

/** One runnable manual pool, every probe off. */
const CONFIG = {
  probes: { claude: false, codex: false, deepseek: false },
  pools: [{ id: 'p', label: 'P', kind: 'credits', balance: 90, granted: 100, unit: 'USD', canRun: ['code'], command: 'runner {task}' }],
};

/** Write CONFIG to a throw-away directory and return the file path. */
function configFile(t) {
  const file = join(tempDir(t), 'poolguyswag.config.json');
  writeFileSync(file, JSON.stringify(CONFIG));
  return file;
}

/** Run the CLI and check that `raw` reaches neither stdout nor stderr. */
async function runClean(argv, raw, io) {
  const needsFlag = ['plan', 'exec'].includes(argv[0]) && !argv.includes('--show-task');
  const result = await runCli(needsFlag ? [...argv, '--show-task'] : argv, io);
  for (const stream of ['stdout', 'stderr']) {
    assert.ok(!result[stream].includes(raw), `${stream} of "${argv[0]}" must not show the raw value`);
  }
  return result;
}

// --- plan and exec output ----------------------------------------------------

test('plan --demo --json: an email in the task is masked everywhere', async () => {
  const { code, stdout } = await runClean(['plan', `send the report to ${EMAIL}`, '--demo', '--json'], EMAIL);
  assert.equal(code, 0);
  const decision = JSON.parse(stdout);
  assert.equal(decision.demo, true);
  assert.ok(JSON.stringify(decision).includes(REDACTED_EMAIL), 'the mask replaces the address');
  for (const field of ['task', 'command', 'argv', 'reasons']) {
    assert.ok(!JSON.stringify(decision[field] ?? null).includes(EMAIL), `${field} is masked`);
  }
});

for (const [command, ...flags] of [['plan', '--json'], ['plan'], ['exec'], ['exec', '--json']]) {
  test(`${[command, '--demo', ...flags].join(' ')}: an sk- key in the task is not printed`, async () => {
    const { code, stdout } = await runClean([command, `deploy with ${KEY} set`, '--demo', '--no-color', ...flags], KEY);
    assert.equal(code, 0);
    assert.ok(stdout.includes(REDACTED), 'the mask is shown instead');
    if (flags.includes('--json')) assert.equal(typeof JSON.parse(stdout), 'object', 'stdout stays pure JSON');
  });
}

for (const [name, [task, raw]] of Object.entries(SHAPES)) {
  test(`plan --demo masks a ${name} in the task (JSON and text)`, async () => {
    for (const format of [['--json'], []]) {
      const { code, stdout } = await runClean(['plan', task, '--demo', '--no-color', ...format], raw);
      assert.equal(code, 0);
      assert.ok(stdout.includes(REDACTED), 'the mask is shown instead');
      if (format.length > 0) assert.equal(typeof JSON.parse(stdout), 'object');
    }
  });
}

for (const format of [[], ['--json']]) {
  test(`${['exec', '--yes', ...format].join(' ')}: the command gets the real task, the output a masked one`, async (t) => {
    const task = `mail ${EMAIL} the build log`;
    const spawn = spawnPrinting({ code: 0 });
    const { code, stdout } = await runClean(['exec', task, '--config', configFile(t), '--yes', '--no-color', ...format], EMAIL, { spawn });
    assert.equal(code, 0);
    assert.equal(spawn.calls.length, 1);
    assert.equal(spawn.calls[0].command, 'runner');
    assert.deepEqual(spawn.calls[0].args, [task], 'the argv keeps the exact, unmasked task');
    assert.ok(stdout.includes(REDACTED_EMAIL), 'the printed plan shows the mask');
    if (format.length > 0) assert.equal(JSON.parse(stdout).dryRun, false);
  });
}

// --- errors and the environment ------------------------------------------------

test('plan --pool with a key-like value: usage error without the raw value', async () => {
  const value = fakeKey('pool');
  const { code, stderr } = await runClean(['plan', 'x', '--pool', value, '--demo'], value);
  assert.equal(code, 2);
  assert.match(stderr, /--help/);
});

test('plan --type with an email: usage error without the raw value', async () => {
  const { code, stderr } = await runClean(['plan', 'x', '--type', EMAIL, '--demo'], EMAIL);
  assert.equal(code, 2);
  assert.match(stderr, /--type must be one of/);
});

test('the value of a secret-named environment variable is masked in plan output', async () => {
  const value = ['plain', 'value', '42x'].join('');
  const task = `deploy with ${value} today`;
  const env = { MY_API_TOKEN: value };
  for (const format of [[], ['--json']]) {
    const argv = ['plan', task, '--demo', '--no-color', ...format, '--show-task'];
    const { code, stdout } = await runClean(argv, value, { env });
    assert.equal(code, 0);
    assert.ok(stdout.includes(`deploy with ${REDACTED} today`), 'only the value is replaced');
    assert.ok((await runCli(argv)).stdout.includes(task), 'without the variable the same text is no secret');
  }
  const failed = await runClean(['plan', 'x', '--pool', value, '--demo'], value, { env });
  assert.equal(failed.code, 2);
});

test('a task without secrets is printed unchanged', async () => {
  const task = 'rename the token and password fields';
  for (const argv of [
    ['plan', task, '--demo', '--no-color', '--show-task'],
    ['plan', task, '--demo', '--json', '--show-task'],
    ['exec', task, '--demo', '--no-color', '--show-task'],
  ]) {
    const { code, stdout } = await runCli(argv);
    assert.equal(code, 0);
    assert.ok(stdout.includes(task), `${argv[0]} ${argv.at(-1)} shows the task as given`);
  }
});

// --- redact and redactDeep -------------------------------------------------------

test('redactDeep masks nested strings; keys, other values and the input stay as they are', () => {
  const input = deepFreeze({ [EMAIL]: EMAIL, list: [`key ${KEY}`, 7, null, true, { deep: [EMAIL] }], count: 1.5, off: false, none: null });
  const before = JSON.stringify(input);
  const masked = redactDeep(input, { home: '' });
  assert.deepEqual(masked, { [EMAIL]: REDACTED_EMAIL, list: [`key ${REDACTED}`, 7, null, true, { deep: [REDACTED_EMAIL] }], count: 1.5, off: false, none: null });
  assert.equal(JSON.stringify(input), before, 'the input is not mutated');
  assert.notEqual(masked.list, input.list, 'arrays are copied');
});

test('redactDeep passes non-strings through and accepts null', () => {
  for (const value of [null, undefined, 0, 42, true, false]) assert.equal(redactDeep(value), value);
  assert.deepEqual(redactDeep([], { home: '' }), []);
  assert.deepEqual(redactDeep({}, { home: '' }), {});
  assert.equal(redactDeep(`to ${EMAIL}`, { home: '' }), `to ${REDACTED_EMAIL}`);
  assert.deepEqual(redactDeep({ when: new Date(NOW) }, { home: '' }), { when: new Date(NOW).toISOString() });
});

test('redact masks every vendor token shape', () => {
  const shaped = [
    ...['ghp', 'gho', 'ghu', 'ghs', 'ghr'].map((prefix) => github(24, prefix)), github(20), githubPat(), githubPat(20),
    ...['xoxb', 'xoxp', 'xoxa', 'xoxs'].map((prefix) => slack(12, prefix)), slack(10), aws(), google(),
  ];
  for (const value of shaped) {
    assert.equal(redact(`use ${value} now`, { home: '' }), `use ${REDACTED} now`, `shape ${value.slice(0, 5)}`);
  }
});

test('redact leaves too-short look-alikes of vendor tokens alone', () => {
  for (const nearMiss of [github(19), githubPat(19), slack(9), aws(15), google(34)]) {
    const text = `use ${nearMiss} now`;
    assert.equal(redact(text, { home: '' }), text, `look-alike ${nearMiss.slice(0, 5)}`);
  }
});
