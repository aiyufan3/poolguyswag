import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { fmtPercent } from '../src/format.mjs';
import { deriveStatus } from '../src/model.mjs';
import { manualPool } from '../src/probes/manual.mjs';
import { NOW, runCli, tempDir } from './helpers.mjs';

const entry = (numbers) => ({
  id: 'tiny',
  label: 'Tiny',
  kind: 'credits',
  unit: 'USD',
  canRun: ['code'],
  command: 'runner {task}',
  ...numbers,
});

const build = (numbers) => {
  const pool = manualPool(entry(numbers), NOW);
  return { pool, meter: pool.meters[0], status: deriveStatus(pool, { now: NOW }) };
};

const writeConfig = (t, numbers) => {
  const file = join(tempDir(t), 'config.json');
  const config = {
    probes: { claude: false, codex: false, deepseek: false },
    pools: [entry(numbers)],
  };
  writeFileSync(file, JSON.stringify(config));
  return file;
};

test('a tiny remaining balance is not rounded up to 100% used', () => {
  const { meter, status } = build({ balance: 4, granted: 100000 });
  assert.ok(meter.usedPercent < 100);
  assert.equal(meter.usedPercent, 99.99);
  assert.notEqual(status, 'EXHAUSTED');
  assert.equal(fmtPercent(meter.usedPercent), '99.9%');
});

test('fractional balances stay below 100% used', () => {
  for (const balance of [0.0001, 1e-9]) {
    const { meter, status } = build({ balance, granted: 100000 });
    assert.ok(meter.usedPercent < 100, `balance ${balance}`);
    assert.notEqual(status, 'EXHAUSTED', `balance ${balance}`);
  }
});

test('a zero balance is 100% used and EXHAUSTED', () => {
  const { meter, status } = build({ balance: 0, granted: 100000 });
  assert.equal(meter.usedPercent, 100);
  assert.equal(status, 'EXHAUSTED');
});

test('a negative balance is EXHAUSTED', () => {
  const { meter, status } = build({ balance: -5, granted: 100000 });
  assert.ok(meter.usedPercent >= 100);
  assert.equal(status, 'EXHAUSTED');
});

test('ordinary values keep their exact rounding', () => {
  assert.equal(build({ balance: 100, granted: 100 }).meter.usedPercent, 0);
  assert.equal(build({ balance: 150, granted: 100 }).meter.usedPercent, 0);
  assert.equal(build({ balance: 80, granted: 100 }).meter.usedPercent, 20);
  const low = build({ balance: 4, granted: 100 });
  assert.equal(low.meter.usedPercent, 96);
  assert.notEqual(low.status, 'EXHAUSTED');
});

test('no usedPercent when granted is missing or zero', () => {
  for (const numbers of [{ balance: 5 }, { balance: 5, granted: 0 }]) {
    const { meter, status } = build(numbers);
    assert.equal(meter.usedPercent, undefined);
    assert.notEqual(status, 'EXHAUSTED');
  }
});

test('no usedPercent when balance is missing', () => {
  const { meter } = build({ granted: 100 });
  assert.equal(meter.usedPercent, undefined);
});

test('budget and plan keep a pool with a tiny balance usable', async (t) => {
  const file = writeConfig(t, { balance: 4, granted: 100000 });

  const budget = await runCli(['budget', '--config', file, '--no-color']);
  assert.ok(!budget.stdout.includes('100%'), budget.stdout);
  assert.ok(!budget.stdout.includes('EXHAUSTED'), budget.stdout);

  const plan = await runCli(['plan', 'x', '--config', file, '--json']);
  assert.equal(JSON.parse(plan.stdout).chosen.poolId, 'tiny');
});

test('budget shows an empty pool as EXHAUSTED', async (t) => {
  const file = writeConfig(t, { balance: 0, granted: 100000 });
  const budget = await runCli(['budget', '--config', file, '--no-color']);
  assert.ok(budget.stdout.includes('EXHAUSTED'), budget.stdout);
});
