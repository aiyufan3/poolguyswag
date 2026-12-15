/**
 * Where a pool's command template comes from. The plan names the source of a
 * command that a config file defines, and `exec --yes` runs a command from a
 * project-local config only after an explicit opt-in.
 */
import { isAbsolute, relative } from 'node:path';
import { DEFAULT_CONFIG, displayPath } from './config.mjs';
import { commandFor } from './probes/common.mjs';

/** The exec flag that allows a command from a project-local config. */
export const TRUST_FLAG = 'trust-project-config';

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Origin of the command template of one pool.
 * @param {string} poolId id of the chosen pool
 * @param {object[]} pools every known pool
 * @param {object} config the effective config
 * @returns {'config'|'builtin'} 'config' when the template is not a built-in default
 */
export function commandOrigin(poolId, pools = [], config = {}) {
  const pool = pools.find((candidate) => candidate.id === poolId);
  if (!pool) return 'builtin';
  if (pool.command) return 'config';
  const template = commandFor(pool, config.commands ?? {});
  return same(template, commandFor(pool, DEFAULT_CONFIG.commands)) ? 'builtin' : 'config';
}

/**
 * Human label for the place a command template was defined.
 * @param {'flag'|'cwd'|'user'|'defaults'} origin config origin from loadConfig()
 * @param {string|null} path config file path
 * @param {string} [cwd] working directory, used to shorten the path
 * @param {string} [home] home directory, used to shorten the path
 * @returns {string}
 */
export function describeSource(origin, path, cwd, home) {
  if (origin === 'defaults' || !path) return 'built-in default';
  const inside = cwd ? relative(cwd, path) : '';
  const local = origin === 'cwd' && inside && !inside.startsWith('..') && !isAbsolute(inside);
  const shown = local ? `./${inside}` : displayPath(path, home);
  return origin === 'cwd' ? `project-local config ${shown}` : `config file ${shown}`;
}

/**
 * What plan and exec say about the chosen command, and whether exec may run it.
 * @param {object} decision routing decision (`chosen` names the pool)
 * @param {{ pools: object[], config: object, origin: string, path: string|null,
 *   cwd?: string, home?: string, trusted?: boolean, live?: boolean }} context
 *   `trusted`: --trust-project-config was given; `live`: exec would spawn the
 *   command (--yes and not a demo)
 * @returns {{ source?: string, lines: string[], refusal?: string }} `source` is
 *   set only for a command that is not built in; `lines` go after the plan text
 */
export function commandTrust(decision, { pools, config, origin, path, cwd, home, trusted = false, live = false }) {
  // No config file at all (including --demo): every command is a built-in one.
  if (origin === 'defaults') return { lines: [] };
  const id = decision.chosen?.poolId;
  if (!id || commandOrigin(id, pools, config) !== 'config') return { lines: [] };
  const source = describeSource(origin, path, cwd, home);
  const lines = [`Source  ${source}`];
  if (origin !== 'cwd' || trusted) return { source, lines };
  if (!live) {
    lines.push(`note: to run this command, --${TRUST_FLAG} is needed with --yes`);
    return { source, lines };
  }
  const refusal = `refusing to run: the command comes from a project-local config (${source.replace('project-local config ', '')}); `
    + `review it, then pass --${TRUST_FLAG} to run it`;
  return { source, lines, refusal };
}
