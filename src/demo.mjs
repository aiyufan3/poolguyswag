/**
 * Demo fixtures for `--demo`: generic round sample numbers whose reset and expiry
 * times are RELATIVE to now, so countdowns always look alive. Nothing here
 * probes anything: synthetic provider payloads are pushed through the same
 * pure mappers the live probes use, so the demo exercises the real code paths.
 */
import { toMs } from './model.mjs';
import { buildClaudePools } from './probes/claude.mjs';
import { mapCodexRateLimits } from './probes/codex.mjs';
import { mapDeepseekBalance } from './probes/deepseek.mjs';
import { manualPool } from './probes/manual.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Head start so "resets in 1h 12m" does not tick to 1h 11m while rendering. */
const SLACK = 30_000;

/**
 * @param {Date|number|string} [now]
 * @returns {import('./model.mjs').Pool[]} Pools with `source: "demo"`, in display order.
 */
export function demoPools(now = new Date()) {
  const base = (toMs(now) ?? Date.now()) + SLACK;
  const iso = (offset) => new Date(base + offset).toISOString();
  const unix = (offset) => Math.floor((base + offset) / 1000);

  // Claude Max plan: a busy 5-hour window, plus a model with its own weekly cap.
  const claude = buildClaudePools(
    {
      session: { usedPercent: 74, resetsAt: iso(1 * HOUR + 12 * MINUTE) },
      week: { usedPercent: 41, resetsAt: iso(3 * DAY + 6 * HOUR) },
      models: [{ model: 'Opus', usedPercent: 80, resetsAt: iso(3 * DAY + 6 * HOUR) }],
    },
    now,
    { label: 'Claude Max plan' },
  );

  // Codex Plus: quiet windows, a credit balance and one emergency reset credit.
  const codexWindows = {
    planType: 'plus',
    primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: unix(3 * HOUR + 40 * MINUTE) },
    secondary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: unix(5 * DAY + 2 * HOUR) },
    credits: { hasCredits: true, unlimited: false, balance: '120.00' },
  };
  const codex = mapCodexRateLimits(
    {
      rateLimits: codexWindows,
      rateLimitsByLimitId: { codex: codexWindows },
      rateLimitResetCredits: {
        availableCount: 1,
        credits: [{ title: 'Rate limit reset', resetType: 'weekly', status: 'available', expiresAt: unix(13 * DAY) }],
      },
    },
    now,
  );

  const deepseek = mapDeepseekBalance(
    {
      is_available: true,
      balance_infos: [{ currency: 'CNY', total_balance: '150.00', granted_balance: '0.00', topped_up_balance: '150.00' }],
    },
    now,
  );

  // Use-it-or-lose-it API credits declared by hand: the pool to burn first.
  const apiCredits = manualPool(
    {
      id: 'claude-api',
      label: 'Claude API credits',
      provider: 'claude',
      kind: 'credits',
      balance: 80,
      granted: 100,
      unit: 'USD',
      expiresAt: iso(13 * DAY),
      note: 'Monthly API credits, no rollover',
    },
    now,
  );

  return [...claude, ...codex, ...deepseek, apiCredits].map((pool) => ({ ...pool, source: 'demo' }));
}
