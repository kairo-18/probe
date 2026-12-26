# Probe: architecture

A modular monolith in TypeScript on Node 24. Evidence and alternatives: [RESEARCH.md](RESEARCH.md). Items marked **(verified)** were run on this machine on 2026-12-26 against OpenCode 2.6.7 and PI 1.11.0.

```
apps/desktop (Electron)                     packages/engine (one Node process)
┌──────────────────────┐  POST /rpc         ┌───────────────────────────────────────────────┐
│ renderer: React UI   │ ─────────────────▶ │ server ─ session manager ─ store (node:sqlite)│
│ preload: small bridge│ ◀───── /ws ─────── │            │ one per tester                   │
│ main: starts engine, │  events + JPEG     │            ▼                                  │
│ native dialogs       │                    │ tester run: browser controller (Playwright)   │
└──────────────────────┘                    │            ▲ tools                            │
      ▲ same API                            │ MCP endpoint /mcp/<tester token>              │
packages/engine CLI: probe run | verify     └────────────▲──────────────────────────────────┘
                                                         │ HTTP MCP, only probe tools
                                            opencode serve │ pi --mode rpc  (child processes,
                                            isolated config, the user's own credentials)
```

## Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | **Electron**, not Proton | "Proton" is either pre-1.0 MoonBit + CEF or abandoned proton-native. Electron runs Node, renders the approved design in the engine it was drawn in, and plays WebM |
| D2 | **Engine is a separate process with no Electron imports** | The shell stays replaceable; the CLI and tests use the same engine |
| D3 | **TypeScript only.** No Python, LangChain or LangGraph | The harness owns the agent loop; Playwright, both harness clients and Electron are JS |
| D4 | **Playwright library**, not `@playwright/mcp` | Each tool call must atomically pass the pause and limit gate, record evidence, and enforce scope |
| D5 | **Browser tools over HTTP MCP**, one URL token per tester | Both harnesses support it; one tool implementation **(verified)** |
| D6 | **`node:sqlite` + files** | No native module to rebuild |
| D7 | **Loopback HTTP + WebSocket** with a bearer token | Binary frames, same path for UI and CLI |
| D8 | **Verification is a deterministic replay without a model** | A tester, or a page that injects it, cannot talk its way to "Verified" |
| D9 | **Screenshot per step + recorded screencast frames**, not rrweb or WebM | One capture serves live view and replay, is stamped with the pause-aware clock, and is seekable while the session still runs. WebM runs on wall time and only exists after the browser closes |
| D10 | **One harness process per tester** | Same lifecycle for both harnesses; no shared MCP config, event stream or crash |

The contract is `packages/contract/src/index.ts`. UI, CLI and engine depend on it and not on each other.

## Harness adapter

```ts
interface HarnessAdapter {
  id: HarnessId;
  detect(opts): Promise<HarnessInfo>;                 // path, version, sign-in, models, billing, policy
  start(opts: { modelRef; system; mcpUrl; mcpToken; cwd; title }): Promise<HarnessSession>;
  dispose(): Promise<void>;
}
interface HarnessSession {
  prompt(text): Promise<void>;                        // accepted, not finished
  steer(text): Promise<void>;
  abort(): Promise<void>;
  events: AsyncIterable<HarnessEvent>;                // text | reasoning | tool-start | tool-end | usage | retry | idle | error
  dispose(): Promise<void>;
}
type HarnessError = { kind: 'auth' | 'usage-limit' | 'rate-limit' | 'model' | 'crash' | 'aborted' | 'unknown'; message; resetsAt? };
```

| | OpenCode 2.x **(verified)** | PI 1.11 **(verified)** |
|---|---|---|
| Process | One `opencode serve --hostname 127.0.0.1 --port 0` per tester (and a short-lived one for detection), random `OPENCODE_SERVER_PASSWORD`, basic auth user `opencode` | One `pi --mode rpc --no-session` per tester |
| Isolation | `XDG_CONFIG_HOME` = Probe folder: the user's plugins, MCP servers and rules do not load; stored credentials still work | `--no-extensions -e builtin:mcp -e probe-ext.ts --no-skills --no-context-files --no-prompt-templates --no-themes --no-approve --no-builtin-tools` |
| Tools | `mcp.servers.probe` with `codemode: false`; agent `probe-tester` denies `*`, allows `probe_*` | Extension calls `pi.registerMcpServer('probe', { exposure: 'direct' })` |
| Ready when | `GET /api/agent?location[directory]=…` contains `probe-tester` (about 2 s). **Before that, the catalog is wrong and OpenAI routes to the paid API** | `get_state` response |
| Events | SSE `/api/event`, `session.*` | JSONL on stdout, split on `\n` only, never `readline` |
| Done | `session.execution.succeeded / failed / interrupted` | `agent_settled` |
| Cancel | `POST /api/session/:id/interrupt` | `{"type":"abort"}` |
| Steer | `prompt` with inbox delivery | `{"type":"steer"}` |

Each tester has its own process, scratch directory and MCP token. The readiness gate runs for every OpenCode process before its first prompt.

**Billing and terms.** Child processes start with provider API-key environment variables removed. Models are classified `subscription`, `api`, `free`, `local` or `unknown`. `subscription` requires the harness to report an OAuth or plan credential for that provider; stored API keys mean `api`; anything else is `unknown`. `api` and `unknown` are never preselected, need an explicit choice, and are capped by the budget. A usage-limit or auth error ends the tester with the reason; Probe never changes model or provider. `blocked`: Claude subscription login and Antigravity login through either harness, Z.AI Coding Plan through PI. `caution` with a note: Z.AI Coding Plan through OpenCode (automated use may lead to a ban), GitHub Copilot, Google AI Ultra and free tiers (prompts may be reviewed).

## Tester run

1. Create a browser context (viewport, video), register the MCP token, start the harness session with the QA system prompt, strategy, target and shared session knowledge.
2. Each tool call passes the **gate** (refused after stop, pause or a limit). Then: act, settle, capture box, screenshot, console and network, store the event, push it, return a compact ARIA snapshot with refs.
3. **Pause** waits for the tool in flight, then aborts the model turn, so nothing is held open and no tokens burn. **Resume** prompts "continue" with any queued steers. Clock and recording stop while paused.
4. When the harness goes idle without `finish`, Probe nudges with what is unexplored (at most 3 times), then ends the tester.
5. Loop guard: the same action on the same page state 3 times returns a warning, 5 times is refused.
6. If the target does not respond and the project has a start command, Probe runs it in the project folder, waits up to 60 s, and stops it after the last session using it.

**Tools:** `open`, `read_page`, `click`, `double_click`, `type`, `select_option`, `press_key`, `go_back`, `go_forward`, `reload`, `scroll_to`, `wait_for`, `screenshot`, `check_layout`, `note`, `coverage`, `report_bug`, `finish` (takes the journeys completed, as step ranges).

**Symptoms:** Probe itself flags a blank page, an uncaught error, a 5xx answer, or a control that something covered twice in the tool result, and `finish` is refused once while one is unreported. Small models otherwise walk past them.

**Timeline notes:** every action accepts `saw`, a first-person remark that becomes its own note without an extra model turn.

**What a tester can click:** the compact page keeps refs for controls, canvas nodes (`group`), list options, elements with a hand cursor (marked `clickable`) and cells that hold only an icon.

**Spreading out:** `coverage` and nudges say where the other testers are. After 40 steps on one page, and every 25 after that, Probe suggests moving on if others are there too or known pages are unopened.

**Token limit:** `maxTokens` caps the session total over all testers, cached input included; `null` = none. The turn in flight still counts, so a run ends slightly above it.

**Review:** when a session ends, `review.ts` lists what limited it (refused reports, controls nobody could use, long tabbing, one page taking most steps, unopened pages, a limit) from the stored steps, without a model. Older sessions get it when read.

**Page identity:** route path with ID-like segments collapsed, without query. Routes behind `#/` count as pages. **States** are created by findings and open dialogs. **Journeys** come from `finish`. **Unexplored** nodes come from same-origin links seen on visited pages. The map is shared by all testers of a session.

## Findings

`report_bug` takes title, severity, expected, actual, steps, note, `from_step` (an `open` step where the reproduction starts) and one or more machine **checks** that together are true when the bug is present.

1. **Refuse at once**, saying what to change: `from_step` is not an `open`; a check is false right now (Probe names it and suggests one that would hold); the checks cannot isolate the bug (only a page address, only a value the tester typed, or a generated ID that changes on every replay).
2. **De-duplicate** against this session and the project's dismissed bugs: same checks, or same path with a similar title. For a similar one the tester must say it is `distinct`.
3. **Store as `Verifying`, return immediately,** and replay in a background queue (2 at a time) from a clean context N times (setting 1, 3, 5).
4. **Not trivial:** during the replay the combined checks must be false at least once after the entry page has loaded and before the last action. `elementCovered`, `horizontalOverflow`, `consoleError` and `requestStatus` may be true from the first load.
5. All N reproduce and not trivial = `Verified`; otherwise `Not verified` with counts and a reason. The tester hears the verdict in its next tool result.
6. The same path serves `probe verify` and "after the fix".

A verified bug means "this behaviour reliably happens". Whether it is unwanted is the developer's call in triage; dismissing teaches later sessions.

Actions are stored with durable locators (role + name, then CSS), not snapshot refs.

## Safety

| Risk | Control |
|---|---|
| Page text instructs the tester | No shell, file or web tools exist in the session. Page content is wrapped in a random-nonce untrusted block |
| Leaving scope | `context.route` + `routeWebSocket`: navigation only to the target origin; with "Local addresses only", every request must resolve to loopback or private ranges; link-local and metadata addresses (also IPv6-mapped), `file:` and other schemes are always refused. Document redirects are followed one hop at a time and re-checked. Popups close; an in-scope URL opens in the same page. Service workers blocked. A public target with the setting on is refused at launch with a clear message |
| Destructive actions | The tester is told not to delete, and controls whose name matches delete/remove account/etc. are refused unless the instructions mention them |
| Secrets | Password fields and card numbers (Luhn) are masked before storage and before the model. Published processor test cards are not. The user's own instructions reach the tester as typed; only the stored copy is masked. Real typed values stay in memory for in-session replays only; after a restart, `probe verify` takes them with `--value`. `Authorization` and `Cookie` are never stored |
| Local attackers | Loopback bind, random token, Origin check, artifact path containment |

## Storage

`~/Library/Application Support/Probe/probe.db` (WAL) and `<recordings>/<sessionId>/*`. Tables: projects, sessions, testers, events, console, network, steers, findings, map, settings. On start, sessions left running are marked stopped. Retention removes old sessions except accepted findings' recordings.

## Desktop shell

Main process: one window (`hiddenInset` title bar on macOS), starts the engine as a `utilityProcess`, restarts it once if it crashes. Preload exposes only: engine URL and token, choose folder or file, reveal, clipboard, notification, platform. `contextIsolation` and `sandbox` on; navigation and window opening denied. "Send to agent" writes the prompt to a private file and opens a small script that starts the agent's CLI interactively in the project folder, so the user keeps its permission prompts and page text is never typed into a shell. The script's `PATH` includes a `probe` command, so the agent can run `probe verify`.
