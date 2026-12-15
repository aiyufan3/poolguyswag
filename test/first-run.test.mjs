import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETUP_ADVICE, SETUP_LINES, needsSetup } from '../src/setup.mjs';
import { runCli, tempDir } from './helpers.mjs';

const lastLine = (text) => text.trimEnd().split('\n').pop();

test('needsSetup is true only when every pool was skipped', () => {
  const skipped = { probe: { skipped: true } };
  assert.equal(needsSetup([]), false);
  assert.equal(needsSetup([skipped, { probe: { skipped: 'not installed' } }]), true);
  assert.equal(needsSetup([skipped, { probe: { ok: true } }, skipped]), false);
  assert.equal(needsSetup([skipped, {}]), false);
  assert.equal(needsSetup(undefined), false);
  assert.equal(needsSetup(null), false);
  assert.equal(needsSetup({ probe: { skipped: true } }), false);
  assert.equal(Object.isFrozen(SETUP_LINES), true);
  assert.equal(SETUP_LINES[0], 'Nothing is set up yet. To get started:');
  assert.equal(
    SETUP_LINES[SETUP_LINES.length - 1],
    '  • see it with sample data: poolguyswag budget --demo',
  );
});

test('budget with nothing set up ends with the setup lines', async () => {
  const res = await runCli(['budget', '--no-color']);
  assert.equal(res.code, 0);
  assert.ok(
    res.stdout.endsWith('\n\n' + SETUP_LINES.join('\n') + '\n'),
    'stdout should end with an empty line followed by SETUP_LINES',
  );
  const lines = res.stdout.split('\n');
  assert.equal(lines.some((line) => line.startsWith('Next: ')), false);
  assert.equal(lines.some((line) => line.startsWith('Burn first: ')), false);
  assert.match(res.stdout, /not installed/);
});

test('plan with nothing set up recommends the setup advice', async () => {
  const text = await runCli(['plan', 'anything', '--no-color']);
  assert.equal(text.code, 3);
  assert.ok(text.stdout.includes('nothing is set up yet'));
  const lines = text.stdout.split('\n');
  const nextIndex = lines.findIndex((line) => line.startsWith('Next  '));
  assert.ok(nextIndex >= 0, 'expected a line starting with "Next  "');
  const indent = ' '.repeat(6);
  const parts = [lines[nextIndex].slice(indent.length).trim()];
  for (let i = nextIndex + 1; i < lines.length && lines[i].startsWith(indent); i += 1) {
    parts.push(lines[i].slice(indent.length).trim());
  }
  const nextText = parts.join(' ');
  assert.ok(
    nextText.startsWith(SETUP_ADVICE),
    `expected the joined "Next" text to start with the setup advice, got: ${nextText}`
  );

  const json = await runCli(['plan', 'anything', '--json']);
  assert.equal(json.code, 3);
  const parsed = JSON.parse(json.stdout);
  assert.equal(typeof parsed.recommendation, 'string');
  assert.ok(parsed.recommendation.startsWith(SETUP_ADVICE));
});

test('no setup hint when there is something to show', async (t) => {
  const demo = await runCli(['budget', '--demo', '--no-color']);
  assert.equal(demo.code, 0);
  assert.equal(demo.stdout.includes(SETUP_LINES[0]), false);
  assert.ok(lastLine(demo.stdout).startsWith('Burn first: '));

  const dir = await tempDir(t);
  const file = join(dir, 'pgs.json');
  writeFileSync(
    file,
    JSON.stringify({
      pools: [{ id: 'team', label: 'Team credits', kind: 'credits', balance: 40, unit: 'USD' }],
    }),
  );
  const configured = await runCli(['budget', '--config', file, '--no-color']);
  assert.equal(configured.stdout.includes(SETUP_LINES[0]), false);
});

test('demo plan is unaffected', async () => {
  const res = await runCli(['plan', 'x', '--demo', '--json']);
  assert.equal(res.code, 0);
  const parsed = JSON.parse(res.stdout);
  assert.notEqual(parsed.chosen, null);
  assert.notEqual(parsed.chosen, undefined);
  assert.equal(String(parsed.recommendation ?? '').startsWith(SETUP_ADVICE), false);
});
