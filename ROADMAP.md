# Roadmap

poolguyswag v0.1 answers one question: *which pool should this task burn?*
Everything below is planned, not promised. Nothing here exists yet.

## v0.2 — verifiable execution receipts

Today `exec` trusts the agent's own word that a task succeeded. v0.2 adds a
cross-vendor receipt, so "done" means the same thing on every pool:

- **The runner reruns the tests.** After the agent exits, poolguyswag runs the
  project's test command itself and records the real exit code.
- **Diff hash.** A hash of the working-tree diff the run produced, so a receipt
  is tied to exact changes.
- **Exit codes.** The agent's exit code and the verification exit code, side by
  side.
- **Hash-chained receipts.** Each receipt includes the hash of the previous
  one, so a local log cannot be edited quietly.
- **Verified vs agent-claimed.** Every field is labelled as verified by the
  runner or merely claimed by the agent; the two are never mixed.

## ACP

- **stdio `quota/status` responder.** A tiny JSON-RPC server that answers
  `quota/status` and sends `quota/status_update`, so ACP clients can read the
  snapshot directly. v0.1 only prints the snapshot shape.
- **Track the RFD.** "Quotas and Limits" is a Draft; field names may change and
  this tool will follow them.
- **`Quota exceeded` (-32003) data** for runs that fail on a limit.

## Native live probes

v0.1 probes Claude Code, Codex and the DeepSeek balance. Everything else is a
manual pool: you type the balance and expiry into `poolguyswag.config.json`.
The goal is a native, zero-token, read-only probe for each of these, wherever
the tool offers a way to read usage without a model call:

- **xAI / Grok.**
- **Google Gemini CLI.**
- **Meta Muse.**
- **More ACP-compatible harnesses**, read through the ACP quota methods once
  agents serve them. Other tools that report quota, such as GitHub Copilot,
  belong here too.

Also planned for manual pools: monthly auto-renewing grants and spend caps.

## Watch mode

- `budget --watch`: refresh on an interval, and say when a window resets or a
  pool crosses a threshold.

## Known gaps in v0.1

- The budget footer only knows "Burn first"; it has no tip for tight or
  exhausted pools.
- Commands are spawned without a shell, so Windows `.cmd` shims do not start.
- The Claude probe parses the prose of `/usage`, which is not a stable schema.
  When the text changes, the probe reports "unrecognized /usage output" rather
  than guessing.
- The default `deepseek` command template is only an example; point it at the
  DeepSeek-capable CLI you actually use, for example DeepSeek Harness (`dsh`).
  poolguyswag does not start or detect `dsh` itself.
- The package is not on the npm registry yet; it runs from a checkout.
