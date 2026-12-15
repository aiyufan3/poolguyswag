/**
 * The agent skill: print it, or install it for Claude Code / Codex.
 * An existing, different SKILL.md is never overwritten without `force`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const SKILL_NAME = 'poolguyswag';
/** Install target -> the agent's config directory under the home directory. */
export const SKILL_TARGETS = Object.freeze({ claude: '.claude', codex: '.codex' });
const SKILL_SOURCE = new URL(`../skills/${SKILL_NAME}/SKILL.md`, import.meta.url);

export const readSkill = () => readFileSync(SKILL_SOURCE, 'utf8');

/**
 * Copy SKILL.md to `<dest>/SKILL.md`, or by default to
 * `~/.claude/skills/poolguyswag/SKILL.md` (claude) / `~/.codex/skills/poolguyswag/SKILL.md` (codex).
 * @param {{ target: string, dest?: string, force?: boolean, home?: string, cwd?: string }} options
 * @returns {{ file: string, status: 'installed'|'unchanged'|'overwritten' }}
 * @throws {Error} code "EEXIST" when a different file is already there and `force` is not set.
 */
export function installSkill({ target, dest, force = false, home = homedir(), cwd = process.cwd() } = {}) {
  if (!Object.hasOwn(SKILL_TARGETS, target)) {
    throw Object.assign(new Error(`unknown install target (use: ${Object.keys(SKILL_TARGETS).join(', ')})`), { code: 'EINVAL' });
  }
  const dir = dest ? resolve(cwd, dest) : join(home, SKILL_TARGETS[target], 'skills', SKILL_NAME);
  const file = join(dir, 'SKILL.md');
  const content = readSkill();
  const existed = existsSync(file);
  if (existed && readFileSync(file, 'utf8') === content) return { file, status: 'unchanged' };
  if (existed && !force) {
    throw Object.assign(new Error(`${file} already exists and differs; pass --force to overwrite it`), { code: 'EEXIST' });
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, content);
  return { file, status: existed ? 'overwritten' : 'installed' };
}
