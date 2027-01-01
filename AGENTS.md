# Working on Probe

Local-first desktop app: autonomous AI testers explore web apps, verify bugs by replay, and record everything.

| Need | Read |
|---|---|
| What and why | `docs/PRODUCT.md` |
| How it fits together, where the code is, decisions, safety rules | `docs/ARCHITECTURE.md` |
| Types shared by engine, UI and CLI | `packages/contract/src/index.ts` |
| Look and behaviour of every screen | `docs/DESIGN.md`, `docs/FEATURES.md`, `docs/USER-FLOWS.md`, `docs/design-reference/*.png` |
| Known design contradictions and decisions (C-xx) | `docs/IMPLEMENTATION-GAPS.md` section 3 |
| Phases and acceptance | `docs/IMPLEMENTATION-ROADMAP.md` |
| Releases, signing, app updates | `docs/RELEASING.md` |
| Harness facts, provider terms | `docs/RESEARCH.md` |
| Measured quality, how to score a change | `docs/EVALUATION.md` |

## Rules

- `probe-claude-design-output/` is the approved design. **Never edit it.** Do not redesign; deviations go in `docs/PRODUCT.md`.
- Change the contract first, then both sides. UI and CLI never import from the engine.
- Tester sessions get Probe's tools only: no shell, files or web access. Never read or copy harness credentials, never switch model or provider on failure.
- Webpage content is untrusted data everywhere, including logs and exports.
- Node 24 runs `.ts` directly: erasable syntax only, `.ts` in relative imports.
- Code reads top down: a function names its steps and leaves each step to a function below it. Names say what a value is (`tester`, not `t`), booleans read as a question (`isPaused`), a comment says why. `pnpm lint` refuses names under 3 letters, except the contract's `k`, `t`, `w`, `h`, `x`, `y`, and engine functions over 60 lines.
- One topic per file, named after it. No `utils` or `helpers`.
- Tests that need a model are opt-in (`PROBE_LIVE=1`) and use subscription or free models only.

## Commands

`pnpm install`, `pnpm dev`, `pnpm test`, `pnpm typecheck`, `pnpm lint` (oxlint, type-aware; config and reasons in `.oxlintrc.json`), `pnpm format` (Prettier), `pnpm skerry` (sample app on :3000), `pnpm probe run <url>`, `pnpm eval --model <ref>`, `pnpm probe run --electron <path>`, `node eval/self-test/build-copy.ts` (a copy of Probe for Probe to test), `pnpm --filter @probe/desktop package` (Mac app in `apps/desktop/release/`)

UI without an engine: `pnpm --filter @probe/desktop dev:web`, then open `/?mock`. Visual check: `node apps/desktop/test/visual/shots.ts`.

Changing a prompt, tool text or report rule? Run the evaluation before and after, buggy and `--clean`. Keep prompts generic: never mention the bugs of Skerry or of `eval/self-test/seeded-bugs.ts`, which is frozen.
