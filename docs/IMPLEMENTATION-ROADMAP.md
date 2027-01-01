# Implementation roadmap

For native Android development builds, start with the [consolidated Android plan](MOBILE-ANDROID.md). The phases below describe the web product.

Tracks: **E** engine (Codex), **U** desktop UI (Claude Code), **I** contract, fixture, shell, evaluation, integration (lead). U builds against a mock client of the contract, so E and U run in parallel.

| Phase | Track | Delivers | Accepted when |
|---|---|---|---|
| 0 Foundation | I | Contract, workspace, `fixtures/skerry` with 6 seeded bugs, each switchable | Every bug present when on, absent when off. **Done** |
| 1 Harness and browser | E | OpenCode then PI adapters, MCP tools, scope and masking, event store, server | A real model completes a Skerry task through each harness; abort < 2 s; 2 concurrent OpenCode testers work; no orphan processes; a scripted fake harness covers the same path in tests |
| 2 Exploration | E | Page and state identity, map, journeys, coverage, loop guard, nudges | Scripted run yields the expected graph; repeated actions are refused |
| 3 Bugs | E | `report_bug` rules, check evaluation, replay verification, de-duplication, exports, `probe verify` | All 6 seeded bugs verify N of N on buggy Skerry and 0 of N on fixed Skerry; trivial checks never verify |
| 4 Recording | E, U | Screenshots, recorded frames, console, network, tool calls; synchronized replay | Every step has a screenshot; seek lands on the right step |
| 5 Multi-tester | E | Launch plan, up to 6 concurrent testers, shared knowledge, limits, queue, steer, pause | 3 testers run at once; pause blocks actions; limits end the session with a reason |
| 6 Desktop | U, I | All screens in FEATURES.md, shell, packaging | Matches `docs/design-reference/`; full flow works in the packaged app with a real model |
| 7 Evaluation | I | `eval/`: precision, recall, coverage, cost, time per harness and model | Reproducible report from one command, buggy and fixed variants |

## Status, 2026-12-26

| Phase | Status | Evidence |
|---|---|---|
| 0 | Done | `fixtures/skerry`, each bug checked on and off |
| 1 to 5 | Done | `packages/engine/test`, live runs in `docs/EVALUATION.md` |
| 6 | Done on macOS | `apps/desktop/test`, packaged app driven end to end with a real model |
| 7 | Baseline done | `docs/EVALUATION.md` |

Next, in order of value: a second evaluation app that Probe was not developed against; the first signed release (updates and the workflow are built, see [RELEASING.md](RELEASING.md)); Windows and Linux; Codex and Claude Code as tester harnesses.

Order of dependency: 0 → (1 → 2, 3, 4 → 5) and 0 → 6 with mock → 6 with engine → 7.

## Plan review

Antigravity reviewed this plan on 2026-12-26 (12 findings, 5 blockers). All were addressed in ARCHITECTURE.md and the contract except: the start command stays because the approved design has it, and subresource requests may reach other local ports because local apps commonly call an API on another port.
