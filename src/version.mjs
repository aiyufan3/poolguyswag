/**
 * Name and version, read once from package.json so the CLI, the ACP `_meta`
 * block and the Codex `clientInfo` can never disagree.
 */
import { readFileSync } from 'node:fs';

function readVersion() {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const NAME = 'poolguyswag';
export const VERSION = readVersion();
