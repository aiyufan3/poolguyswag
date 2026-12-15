// Status badges and the small pure helpers of the data model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deriveStatus, durationToMs, formatCountdown, formatDuration, minutesToDuration, toFiniteNumber, windowLabel, withStatus } from '../src/model.mjs';
import { DAY, HOUR, MIN, NOW, at, meter, pool } from './helpers.mjs';

const status = (fields, thresholds) => deriveStatus(pool('p', fields), { now: NOW, thresholds });
const weekly = (percent) => ({ meters: [meter('seven_day', 'P7D', percent)] });
const fiveHour = (percent) => ({ meters: [meter('five_hour', 'PT5H', percent)] });
const balance = (remaining, fields = {}) => ({ kind: 'credits', meters: [{ id: 'balance', remaining, unit: 'USD' }], ...fields });

test('usedPercent: CALM below 50, WARM from 50, TIGHT from 85, EXHAUSTED from 100', () => {
  const cases = [[0, 'CALM'], [49.9, 'CALM'], [50, 'WARM'], [84.9, 'WARM'], [85, 'TIGHT'], [99.9, 'TIGHT'], [100, 'EXHAUSTED'], [130, 'EXHAUSTED']];
  for (const [percent, expected] of cases) assert.equal(status(weekly(percent)), expected, `weekly ${percent}%`);
});

test('a short window (<= 5h) is already TIGHT at 70', () => {
  const cases = [[49, 'CALM'], [50, 'WARM'], [69, 'WARM'], [70, 'TIGHT'], [99, 'TIGHT'], [100, 'EXHAUSTED']];
  for (const [percent, expected] of cases) assert.equal(status(fiveHour(percent)), expected, `5h ${percent}%`);
  assert.equal(status(weekly(70)), 'WARM', 'the 70 line applies to short windows only');
});

test('the worst meter decides', () => {
  assert.equal(status({ meters: [meter('five_hour', 'PT5H', 10), meter('seven_day', 'P7D', 90)] }), 'TIGHT');
  assert.equal(status({ meters: [meter('five_hour', 'PT5H', 100), meter('seven_day', 'P7D', 5)] }), 'EXHAUSTED');
});

test('UNKNOWN when there is nothing to judge', () => {
  assert.equal(status({ probe: { ok: false, error: 'timed out' }, meters: [meter('w', 'P7D', 5)] }), 'UNKNOWN');
  assert.equal(status({ probe: { ok: false, skipped: 'not installed' } }), 'UNKNOWN');
  assert.equal(status({ meters: [] }), 'UNKNOWN', 'no numbers at all');
  assert.equal(status({ meters: [{ id: 'x', label: 'no values' }] }), 'UNKNOWN');
  assert.equal(status({ state: 'unavailable', meters: [meter('w', 'P7D', 5)] }), 'UNKNOWN');
  assert.equal(deriveStatus(undefined), 'UNKNOWN');
});

test('the provider’s own verdict is respected', () => {
  assert.equal(status({ state: 'available', meters: [] }), 'CALM', 'e.g. unlimited credits');
  assert.equal(status({ state: 'exhausted', meters: [meter('w', 'P7D', 5)] }), 'EXHAUSTED');
});

test('balances: used up is EXHAUSTED, below minCreditBalance is TIGHT', () => {
  assert.equal(status(balance(0)), 'EXHAUSTED');
  assert.equal(status(balance(-3)), 'EXHAUSTED');
  assert.equal(status(balance(1.99)), 'TIGHT');
  assert.equal(status(balance(2)), 'CALM');
  assert.equal(status(balance(1, { kind: 'reserve' })), 'CALM', 'a count of resets is not a spendable balance');
  assert.equal(status(balance(1.99), { minCreditBalance: 1 }), 'CALM');
});

test('EXPIRING: a balance with a hard expiry inside the window', () => {
  assert.equal(status(balance(80, { expiresAt: at(13 * DAY) })), 'EXPIRING');
  assert.equal(status(balance(80, { expiresAt: at(14 * DAY) })), 'EXPIRING', 'exactly 14 days counts');
  assert.equal(status(balance(80, { expiresAt: at(14 * DAY + 1) })), 'CALM');
  assert.equal(status(balance(80, { expiresAt: at(20 * DAY) }), { expiringWithinDays: 30 }), 'EXPIRING');
  assert.equal(status(balance(80, { expiresAt: at(-1) })), 'EXHAUSTED', 'already expired');
  assert.equal(status(balance(0, { expiresAt: at(DAY) })), 'EXHAUSTED', 'nothing left to burn');
  assert.equal(status({ ...weekly(10), expiresAt: at(DAY) }), 'CALM', 'no balance, no EXPIRING badge');
});

test('thresholds are configurable', () => {
  assert.equal(status(weekly(60), { warm: 70 }), 'CALM');
  assert.equal(status(weekly(60), { warm: 40, tight: 60 }), 'TIGHT');
  assert.equal(status(fiveHour(74), { shortWindowBlockHeavy: 80 }), 'WARM');
});

test('withStatus attaches the badge without touching the input', () => {
  const pools = [pool('a', weekly(10)), pool('b', weekly(90))];
  const tagged = withStatus(pools, { now: NOW });
  assert.deepEqual(tagged.map((p) => p.status), ['CALM', 'TIGHT']);
  assert.equal('status' in pools[0], false);
});

test('window minutes become ISO 8601 durations', () => {
  const cases = [[300, 'PT5H'], [10080, 'P7D'], [90, 'PT90M'], [60, 'PT1H'], [1440, 'P1D'], ['300', 'PT5H']];
  for (const [minutes, expected] of cases) assert.equal(minutesToDuration(minutes), expected);
  for (const bad of [0, -5, undefined, null, 'soon']) assert.equal(minutesToDuration(bad), undefined);
  assert.equal(durationToMs('PT5H'), 5 * HOUR);
  assert.equal(durationToMs('P7D'), 7 * DAY);
  assert.equal(durationToMs('5 hours'), undefined);
  assert.equal(windowLabel('PT5H'), '5-hour limit');
  assert.equal(windowLabel('P7D'), 'Weekly limit');
});

test('countdowns show the two largest units', () => {
  assert.equal(formatDuration(2 * DAY + 4 * HOUR + 59 * MIN), '2d 4h');
  assert.equal(formatDuration(72 * MIN), '1h 12m');
  assert.equal(formatDuration(72 * MIN, { compact: true }), '1h12m');
  assert.equal(formatDuration(13 * DAY), '13d');
  assert.equal(formatDuration(20_000), '<1m');
  assert.equal(formatCountdown(at(45 * MIN), NOW), '45m');
  assert.equal(formatCountdown(at(-1), NOW), 'now');
  assert.equal(formatCountdown(undefined, NOW), undefined);
});

test('unknown numbers stay unknown, never 0', () => {
  for (const value of [undefined, null, '', '  ', 'n/a', NaN, Infinity]) assert.equal(toFiniteNumber(value), undefined);
  assert.equal(toFiniteNumber('118.5'), 118.5);
  assert.equal(toFiniteNumber(0), 0);
});
