/**
 * Command-line entry: budget, plan, exec, skill. `main` returns the exit code
 * and takes all its I/O through `io`, so it can be tested without a terminal.
 */
import { toAcp, toAcpJsonRpc } from './acp.mjs';
import { EXIT, UsageError, parseArgs } from './args.mjs';
import { ConfigError, displayPath, loadConfig, resolveConfig } from './config.mjs';
import { disclose, disclosePools, shownValue } from './disclose.mjs';
import { execute } from './exec.mjs';
import { helpFor } from './help.mjs';
import { COMPLEXITIES, STATUSES, TASK_TYPES, toIso, withStatus } from './model.mjs';
import { collectPools } from './probes/index.mjs';
import { redact, redactDeep, sanitizeError, secretsFromEnv } from './redact.mjs';
import { colorEnabled, renderBudget, renderPlan } from './render.mjs';
import { RouterError, plan } from './router.mjs';
import { safeText } from './safe-text.mjs';
import { installSkill, readSkill } from './skill.mjs';
import { TRUST_FLAG, commandTrust } from './trust.mjs';
import { NAME, VERSION } from './version.mjs';

export { EXIT };

export const HELP = `${NAME} ${VERSION} — route each coding-agent task to the right paid pool

Usage: ${NAME} <command> [options]        (alias: pgs)

Commands
  budget [--json | --acp [--jsonrpc]]   all pools: usage, resets, expiry
  plan "<task>" [routing options]       pick the pool for a task and explain why
  exec "<task>" [routing options] [--dry-run] [--yes] [--expect <id>]
                [--trust-project-config]
                                        plan, then run the command; a dry run
                                        unless --yes is given
  skill [--print | --install claude|codex [--dest <dir>] [--force]]
                                        print or install the agent skill
  help [command]                        this page, or the help of one command
                                        (same as: <command> --help)

Routing options
  --type <code|review|research|bulk|image>   task type (default: code)
  --complexity <complex|normal>              default: normal; complex = heavy
  --pool <id>          use this pool; an explicit choice always wins
  --allow-reserve      let emergency reserve credits be selected
  --json               print the decision as JSON
  --show-task          print the task text and command arguments (masked,
                       best effort)

Exec options
  --expect <id>        refuse to run unless the plan chooses this pool
  --trust-project-config
                       allow --yes to run a project-local config command

Common options
  --demo               built-in sample data: probes nothing, runs nothing, and
                       ignores config files unless --config is given
  --config <path>      config file (default: ./poolguyswag.config.json, then
                       ~/.config/poolguyswag/config.json)
  --no-color           plain output (also NO_COLOR, or when not a terminal)
  -h, --help   -V, --version

Budget formats: --json = normalized pools with status; --acp = ACP "Quotas and
Limits" snapshot (Draft, unstable); --acp --jsonrpc wraps it as a notification.

Exit codes: 0 ok · 1 error · 2 usage error · 3 no eligible pool (plan, exec)
            exec --yes exits with the code of the command it ran
Try it:     ${NAME} budget --demo
`;

async function loadPools(flags, ctx) {
  const demo = flags.demo === true;
  const { config, path = null, origin = 'defaults' } = demo && !flags.config
    ? { config: resolveConfig(undefined) }
    : loadConfig({ explicitPath: flags.config, cwd: ctx.cwd, env: ctx.env, home: ctx.home });
  const now = ctx.now();
  const pools = await collectPools({ config, demo, deps: { ...ctx.deps, env: ctx.env, now } });
  return { config, pools, now, demo, path, origin };
}

async function budget(flags, _positionals, ctx) {
  if (flags.json && flags.acp) throw new UsageError('choose one of --json or --acp', 'budget');
  if (flags.jsonrpc && !flags.acp) throw new UsageError('--jsonrpc only applies together with --acp', 'budget');
  const { config, pools, now, demo } = await loadPools(flags, ctx);
  const options = { thresholds: config.thresholds, now };
  if (flags.acp) {
    const snapshot = toAcp(pools, options);
    ctx.json(flags.jsonrpc ? toAcpJsonRpc(snapshot) : snapshot);
  } else if (flags.json) {
    const shownPools = disclosePools(withStatus(pools, options), { showTask: flags['show-task'] === true });
    ctx.json({ version: VERSION, generatedAt: toIso(now), ...(demo ? { demo: true } : {}), pools: shownPools });
  } else {
    ctx.out(renderBudget(pools, { ...options, demo, color: ctx.color, mask: ctx.mask }));
  }
  return EXIT.OK;
}

/**
 * exec --expect <id>: plan and exec are separate runs, and quotas can move in
 * between. Returns the refusal when the plan no longer chooses the pool the
 * user approved; undefined when it does, or when --expect was not given.
 */
function unexpectedPool(decision, expected) {
  const chosen = decision.chosen?.poolId;
  if (expected === undefined || chosen === expected) return undefined;
  return `refusing to run: the plan now chooses ${chosen ?? 'no pool'} instead of the approved pool ${shownValue(expected)} - run plan again and confirm`;
}

/** plan and exec share everything up to the decision. */
const route = (run) => async (flags, positionals, ctx) => {
  const command = run ? 'exec' : 'plan';
  const task = positionals.join(' ').trim();
  const { type = 'code', complexity = 'normal' } = flags;
  if (!task) throw new UsageError(`missing task: ${NAME} ${command} "<task>"`, command);
  if (!TASK_TYPES.includes(type)) throw new UsageError(`--type must be one of: ${TASK_TYPES.join(', ')}`, command);
  if (!COMPLEXITIES.includes(complexity)) throw new UsageError(`--complexity must be one of: ${COMPLEXITIES.join(', ')}`, command);

  const { config, pools, now, demo, path, origin } = await loadPools(flags, ctx);
  const decision = plan({ task, type, complexity, pool: flags.pool, pools, config, now, allowReserve: flags['allow-reserve'] === true });
  // Demo pools are not the user's pools: with --demo nothing is ever executed.
  const dryRun = !run || !flags.yes || flags['dry-run'] === true || demo;
  const trust = commandTrust(decision, { pools, config, origin, path, cwd: ctx.cwd, home: ctx.home, trusted: flags[TRUST_FLAG] === true, live: !dryRun });
  const showTask = flags['show-task'] === true;
  const view = disclose(decision, { showTask });
  if (flags.json) ctx.json({ ...view, ...(trust.source ? { commandSource: trust.source } : {}), ...(demo ? { demo: true } : {}), ...(run ? { dryRun } : {}) });
  else ctx.out(renderPlan(view, { color: ctx.color, demo, showTask, mask: ctx.mask }));
  if (!flags.json) trust.lines.forEach((text) => ctx.out(safeText(ctx.mask(text))));
  if (trust.refusal) return ctx.err(trust.refusal), EXIT.ERROR; // nothing is spawned without the opt-in
  if (!run) return decision.chosen ? EXIT.OK : EXIT.NO_POOL;
  const mismatch = unexpectedPool(decision, flags.expect);
  if (mismatch) return ctx.err(mismatch), EXIT.ERROR; // nothing is spawned, even with --yes

  const log = (line) => (flags.json ? ctx.err : ctx.out)(safeText(ctx.mask(line))); // keep stdout pure JSON with --json
  if (!flags.json) log('');
  if (demo && flags.yes) log('note: --yes is ignored with --demo');
  const childStdout = flags.json ? 'stderr' : 'inherit'; // the command must not write into the JSON either
  const result = await execute(decision, { pools, yes: true, dryRun, spawn: ctx.spawn, env: ctx.env, log, childStdout, showTask });
  return result.exitCode;
};

async function skill(flags, _positionals, ctx) {
  if (flags.install === undefined) {
    if (flags.dest || flags.force) throw new UsageError('--dest and --force only apply together with --install', 'skill');
    ctx.out(flags.print ? readSkill() : `Usage: ${NAME} skill --print | --install claude|codex [--dest <dir>] [--force]`);
    return EXIT.OK;
  }
  if (flags.print) throw new UsageError('choose one of --print or --install', 'skill');
  try {
    const { file, status } = installSkill({ target: flags.install, dest: flags.dest, force: flags.force === true, home: ctx.home, cwd: ctx.cwd });
    ctx.out(`skill ${status}: ${displayPath(file, ctx.home)}`);
    return EXIT.OK;
  } catch (error) {
    if (error?.code === 'EINVAL') throw new UsageError(error.message, 'skill');
    throw error;
  }
}

const COMMANDS = { budget, plan: route(false), exec: route(true), skill };

/**
 * Run the CLI.
 * @param {string[]} [argv]  Arguments after the script name.
 * @param {{ stdout?: object, stderr?: object, env?: object, cwd?: string, home?: string,
 *           now?: (() => Date)|Date|number|string, deps?: object, spawn?: Function }} [io]
 *        `deps` (spawn/fetch/which) feeds the probes; `spawn` runs the exec command.
 * @returns {Promise<number>} Exit code (see EXIT).
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const env = io.env ?? process.env;
  // Status words are protocol values, not secrets.
  const secrets = secretsFromEnv(env).filter((value) => !STATUSES.includes(value));
  // Everything printed is masked first; only what is printed, never what is run.
  const mask = (value) => redactDeep(value, { secrets, home: '' });
  const line = (stream) => (text) => {
    const safe = mask(String(text));
    stream.write(safe.endsWith('\n') ? safe : `${safe}\n`);
  };
  const ctx = {
    env, cwd: io.cwd ?? process.cwd(), home: io.home, deps: io.deps ?? {}, spawn: io.spawn,
    now: typeof io.now === 'function' ? io.now : () => (io.now === undefined ? new Date() : new Date(io.now)),
    mask, out: line(stdout), err: line(stderr), json: (value) => stdout.write(`${JSON.stringify(mask(value), null, 2)}\n`),
  };
  try {
    const { command, flags, positionals } = parseArgs(argv);
    ctx.color = colorEnabled({ stream: stdout, env, noColor: flags['no-color'] === true });
    if (flags.version) return ctx.out(`${NAME} ${VERSION}`), EXIT.OK;
    if (flags.help || command === undefined || command === 'help') {
      // "<command> --help" and "help <command>" show that command's own page.
      return ctx.out(helpFor(command === 'help' ? positionals[0] : command, HELP)), EXIT.OK;
    }
    return await COMMANDS[command](flags, positionals, ctx);
  } catch (error) {
    const usage = error instanceof UsageError || error instanceof RouterError;
    const expected = usage || error instanceof ConfigError || error?.code === 'EEXIST';
    ctx.err(`${NAME}: ${expected ? redact(error.message, { secrets }) : sanitizeError(error, { secrets, maxLength: 300 })}`);
    if (usage) ctx.err(`Run "${NAME} --help" for usage.`);
    return usage ? EXIT.USAGE : EXIT.ERROR;
  }
}
