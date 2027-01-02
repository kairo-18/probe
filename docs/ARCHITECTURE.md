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
| D11 | **Probe starts Electron apps itself**, not through Playwright's `_electron` | A guard has to be in place before the first line of the app runs, also in packaged apps. `--inspect-brk` allows that, `_electron` only in development builds |

The contract is `packages/contract/src/index.ts`. UI, CLI and engine depend on it and not on each other.

## Where the code is

**Engine**, `packages/engine/src`. `engine/start-engine.ts` creates the parts and connects them: start reading there. Folders use the ones below them, not the other way round.

| Folder | Does |
|---|---|
| `main.ts`, `cli.ts`, `cli/` | The two ways to run it: as a process for the shell, or as the `probe` command |
| `engine/` | Puts everything together; one handler per RPC method; validates input |
| `server/` | HTTP, WebSocket, recordings on disk, who may connect |
| `sessions/` | Plans, launches and ends sessions; enforces their limits |
| `tester/` | One tester: `tester-run.ts` is its life, `step-executor.ts` one tool call. `tools/` is what the model can call, `prompts.ts` what it is told |
| `findings/` | Judges, verifies, exports and hands over bugs |
| `sign-in/` | The saved users of a project: the window, the encryption, the check that it still works |
| `projects/` | Finds or creates the project of a target; runs the start command of the app under test |
| `storage/` | SQLite, retention, recovery after a crash |
| `exploration/`, `review/` | The map of visited pages; what limited a run |
| `electron/` | Desktop apps under test: finds, copies, starts and guards them, and makes one look like a browser tab |
| `browser/` | Playwright: tabs, elements, actions, bug checks, staying in scope |
| `android/` | The [Android preview](PRODUCT.md#android-preview). `driver/` runs the emulator in a process of its own, `journey/` waits for effects and replays, `android-run.ts` is one tester. Shares recording, harnesses and storage with the web, and nothing with `browser/` |
| `harness/` | OpenCode, PI, Claude Code and Codex behind one interface; models and billing |
| `safety/` | Allowed addresses, masking, destructive controls, untrusted text |
| `shared/`, `testing/` | Small helpers; the scripted harness that stands in for a model |

**Desktop app**, `apps/desktop`

| Folder | Does |
|---|---|
| `electron/` | The shell: window, engine process, native dialogs, app updates |
| `src/app/` | Frame around the views: header, sidebar, palette, dialogs, keyboard |
| `src/views/<view>/` | One folder per screen. `<View>View.tsx` is the entry |
| `src/components/` | Pieces that several views use |
| `src/state/` | What is shown and what the user can do, one file per topic (`navigation`, `testers`, `findings` ...). `data.ts` holds what the engine said, `ui.ts` the rest |
| `src/lib/` | Pure functions, without state or React |
| `src/api/` | The connection to the engine |
| `src/mock/` | A scripted engine for work on the UI, and for screenshots |

**Common changes.** A tool for testers: one entry in `tester/tools/tool-definitions.ts`. An RPC method: the contract, then `engine/rpc-handlers.ts`. A bug check: the contract, `tester/tools/bug-check-schema.ts`, `browser/bug-checks.ts` and `findings/evidence.ts`; the compiler points out the last two. A shortcut: `lib/shortcuts.ts`, then `state/shortcut-actions.ts`.

## Harness adapter

```ts
interface HarnessAdapter {
  id: HarnessId;
  detect(): Promise<HarnessInfo>;                 // path, version, sign-in, models, billing, policy
  start(options: SessionOptions): Promise<HarnessSession>;  // model, system prompt, MCP address, callbacks: onUsage, onIdle, onFailure
}
interface HarnessSession {
  prompt(text): Promise<void>;                        // accepted, not finished
  steer(text): Promise<void>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
}
```

| | OpenCode 2.x **(verified)** | PI 1.11 **(verified)** | Claude Code 2.1 **(verified)** | Codex 0.180 **(verified)** |
|---|---|---|---|---|
| Process | One `opencode serve --hostname 127.0.0.1 --port 0` per tester (and a short-lived one for detection), random `OPENCODE_SERVER_PASSWORD`, basic auth user `opencode` | One `pi --mode rpc --no-session` per tester | One `claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence` per tester | One `codex app-server --stdio` per tester |
| Isolation | `XDG_CONFIG_HOME` = Probe folder: the user's plugins, MCP servers and rules do not load; stored credentials still work | `--no-extensions -e builtin:mcp -e probe-ext.ts --no-skills --no-context-files --no-prompt-templates --no-themes --no-approve --no-builtin-tools` | `--tools "" --strict-mcp-config --setting-sources "" --disable-slash-commands --no-chrome --permission-mode dontAsk --permission-prompts none` | Disables built-in shell/exec/image/image-generation/subagent/hook/notify/skill/plugin/app/web features, `environments: []`, `sandbox: "read-only"`, `approvalsReviewer: "user"`, granular `approvalPolicy` (MCP elicitations only), non-Probe MCP servers disabled; Codex still lists `apply_patch` (refused with no execution environment), clock, MCP resource and user-message tools, and still reads global `~/.codex/AGENTS.md` |
| Tools | `mcp.servers.probe` with `codemode: false`; agent `probe-tester` denies `*`, allows `probe_*` | Extension calls `pi.registerMcpServer('probe', { exposure: 'direct' })` | `--mcp-config` (mode `0600`) with `probe` HTTP MCP server + `--allowedTools "mcp__probe__*"`; `system/init` tool list is checked at runtime | `thread/start` `config.mcp_servers.probe` over stdin (`bearer_token_env_var: "PROBE_TOK"`); `CodexRpc` accepts only `probe` MCP elicitations and denies all other client requests |
| Ready when | `GET /api/agent?location[directory]=…` contains `probe-tester` (about 2 s). **Before that, the catalog is wrong and OpenAI routes to the paid API** | `get_state` response | `initialize` `control_response` | `initialize` + `thread/start` response |
| Events | SSE `/api/event`, `session.*` | JSONL on stdout, split on `\n` only, never `readline` | JSONL on stdout (`assistant`, `system`, `result`), split on `\n` only | JSON-RPC 2.0 notifications on stdout (`turn/*`, `thread/tokenUsage/updated`, `error`), split on `\n` only |
| Done | `session.execution.succeeded / failed / interrupted` | `agent_settled` | `result` | `turn/completed` |
| Cancel | `POST /api/session/:id/interrupt` | `{"type":"abort"}` | `control_request` `interrupt` | `turn/interrupt` |
| Steer | `prompt` with inbox delivery | `{"type":"steer"}` | `user` message on stdin | `turn/steer` |

Each tester has its own process, scratch directory and MCP token. The readiness gate runs for every OpenCode process before its first prompt.

**Billing and terms.** Child processes start with provider API-key environment variables removed. Models are classified `subscription`, `api`, `free`, `local` or `unknown`. `subscription` requires the harness to report an OAuth or plan credential for that provider; stored API keys mean `api`; anything else is `unknown`. `api` and `unknown` are never preselected, need an explicit choice, and are capped by the budget (currently blocked on Claude Code and Codex until live per-turn USD budget tracking is supported there). A usage-limit or auth error ends the tester with the reason, other errors only once the harness has stopped repeating the turn itself; Probe never changes model or provider. `blocked`: Claude subscription login through third-party harnesses (OpenCode/PI), Antigravity login through any harness, Z.AI Coding Plan through PI. `caution` with a note: Claude subscription through unmodified Claude Code, ChatGPT subscription through unmodified Codex, Z.AI Coding Plan through OpenCode (automated use may lead to a ban), GitHub Copilot, Google AI Ultra and free tiers (prompts may be reviewed).

## Tester run

1. Create a browser context (viewport, video), register the MCP token, start the harness session with the QA system prompt, strategy, target and shared session knowledge.
2. Each tool call passes the **gate** (refused after stop, pause or a limit). Then: act, settle, capture box, screenshot, console and network, store the event, push it, return a compact ARIA snapshot with refs.
3. **Pause** waits for the tool in flight, then aborts the model turn, so nothing is held open and no tokens burn. **Resume** prompts "continue" with any queued steers. Clock and recording stop while paused.
4. When the harness goes idle without `finish`, Probe nudges with what is unexplored (at most 3 times), then ends the tester.
5. Loop guard: the same action on the same page state 3 times returns a warning, 5 times is refused.
6. If the target does not respond and the project has a start command, Probe runs it in the project folder, waits up to 60 s, and stops it after the last session using it. When it exits or does not answer, the session ends with the last lines of its output, masked.

**Tools:** `open`, `read_page`, `click`, `double_click`, `type`, `select_option`, `press_key`, `go_back`, `go_forward`, `reload`, `scroll_to`, `wait_for`, `screenshot`, `check_layout`, `note`, `coverage`, `report_bug`, `finish` (takes the journeys completed, as step ranges).

**Symptoms:** Probe itself flags a blank page, an uncaught error, a 5xx answer, or a control that something covered twice in the tool result, and `finish` is refused once while one is unreported. Small models otherwise walk past them.

**Back:** `go_back` is refused on the first page of the app, also in a replay. Before it comes only the empty page of the new tab, which would pass for a blank page of the app.

**Showing intent:** before it acts, Probe pushes an `action` message with the target and the tester's `saw` remark. A password or card number that the call is about to type is known to the mask before the remark goes out. With a stale ref nobody can tell what the field is for, so the value is hidden in the remark and in the failed step. When a tester types a secret, the latest action of every tester is sent again if it has that value in it. An action that is refused is not announced. The message is not stored, and the step's `event` follows. The app moves the pointer there first (`GLIDE_MS`, 220 ms), then plays a ring, and holds the new picture back for `PICTURE_HOLD_MS` (300 ms). Only the picture waits: the tester does not. It does not wait when there is no target or with reduced motion, and quick actions do not extend the wait.

**Timeline notes:** every action accepts `saw`, a first-person remark that becomes its own note without an extra model turn.

**Repeated keys:** `press_key` takes `until`, the full name of the control to stop at, and `times` (up to 20), so moving to a control 14 stops away costs one model turn instead of 14. With both, `times` is the limit. The page gets to react after each press, the result lists the controls that had focus on the way, and the step is stored and replayed as one action. Enter and Space cannot be repeated, because each press can activate something else, however the key is written (`Shift+Enter`, `Enter+Shift`). It ends early when a press changes the address.

Names come from the browser's accessibility data, as in the page snapshot, also inside iframes and for the active option of a combobox (`aria-activedescendant`), which is looked up in the component that has focus. A focusable box without a role goes by its text, but has no name when there is a control in it: that text may be the name of the control. They are masked before they are shortened, and field values are left out. When `until` is not reached the step fails and says so. What is recorded depends on that: a reached control is stored by its full name, and a replay that does not get there fails too. Otherwise, and when the name has a secret in it, only the number of presses is stored, which replays like that many single presses. A replay looks at a finding's checks after each press, as it does between steps.

**What a tester can click:** the compact page keeps refs for controls, canvas nodes (`group`), list options, elements with a hand cursor (marked `clickable`) and cells that hold only an icon.

**Dropdowns:** `select_option` works on a `<select>` and on a custom dropdown (role `combobox` or `listbox`, or `aria-haspopup="listbox"`), which it opens before it clicks the option. Nothing else is clicked open, because another button could submit or navigate. It refuses rather than guesses:

- Options come only from the list the control names (`aria-controls` or `aria-owns`), in the control's own frame and, for web components, its own shadow root or one around it. Options in a slot belong to the list around the slot.
- Without a name they must have appeared with the click, in one single list, with no other options in view. A control that is open already is closed and opened again to see which options are its own.
- A `<select>` option must still have the same position, value and label at the moment it is chosen. Labels go before values.
- An option passes the same address, destructive and sign-out checks as a click on it, also in a `<select>`. The other options in the list do not count. A sign-out link that is alone inside an element counts as the element.

When the option is missing or disabled the tester hears so within about half a second, with the names that exist. A list with nothing to choose from yet gets 2 s, and so does every list in a replay, where the option is known to have existed and may only be disabled for a moment. When a choice fails after the dropdown was opened, the opening click is recorded, so that what the tester does next in the open list can be replayed.

**Spreading out:** `coverage` and nudges say where the other testers are, and the next tool result names what another tester just reported. After 40 steps on one page, and every 25 after that, Probe suggests moving on if others are there too or known pages are unopened.

**What a turn costs:** the model reads the whole conversation again at every turn. So the compact page says nothing twice (`compact-snapshot.ts`), tools are listed without the limits of their inputs, which are still enforced, and in PI (extension) and OpenCode (plugin in the temporary folder of the tester) the results of older calls are shortened, six at a time so that the provider's cache stays useful (`forget-old-pages.ts`). Claude Code and Codex do not yet have a context-shortening hook, so long runs on those harnesses rely on their own compaction.

**Token limit:** `maxTokens` caps the session total over all testers, cached input and reasoning included; `null` = none. The turn in flight still counts, so a run ends slightly above it.

**Review:** when a session ends, `review/session-review.ts` lists what limited it (refused reports, controls nobody could use, long tabbing, one page taking most steps, unopened pages, a limit) from the stored steps, without a model. Older sessions get it when read.

**Page identity:** route path with ID-like segments collapsed, without query. Routes behind `#/` count as pages. **States** are created by findings and open dialogs. **Journeys** come from `finish`. **Unexplored** nodes come from same-origin links seen on visited pages. The map is shared by all testers of a session.

## Findings

`report_bug` takes title, severity, expected, actual, steps, note, `from_step` (an `open` step where the reproduction starts) and one or more machine **checks** that together are true when the bug is present.

1. **Refuse at once**, saying what to change: there is no `open` step at or before `from_step`; a check is false right now (Probe names it and suggests one that would hold). A `textVisible` check may also match what the page showed right after the last action, because messages fade faster than a model answers. A check on a covered element that fits several is pinned to the first for which it holds; the checks cannot isolate the bug (only a page address, only a value the tester typed, or a generated ID that changes on every replay).
2. **De-duplicate** against this session and the project's dismissed bugs: same checks, or same path with a similar title. For a similar one the tester must say it is `distinct`.
3. **Store as `Verifying`, return immediately,** and replay in a background queue (2 at a time) from a clean context N times (setting 1, 3, 5).
   When the first replay only opened, waited or scrolled and the bug did not show, or the first control was missing before dispatch, Probe can try everything since the first page (up to 40 actions). A write request prevents that extra attempt. If that shows it, all N replays use the longer reproduction, and checks on requests and console errors count from the first reported step (`repro.reportedFrom`). A claim that was true from the start is never tried again this way.
4. **Not trivial:** during the replay the combined checks must be false at least once after the entry page has loaded and before the last action. `elementCovered`, `horizontalOverflow`, `consoleError` and `requestStatus` may be true from the first load. When the reproduction only opens a page, such as one that this user should not see, the checks must be false on the start page of the target instead. Replays share the app's data, so what an earlier one left behind may show the bug from the start: it is then enough that the actions add another match on the same page. A check on an element holds when one of several matches fits. Old data can keep a check true after the fix when the replay starts on another page.
5. Every replay must reproduce the bug to earn `Verified`. Mixed positive and completed negative results are `Intermittent`. A failure to finish the steps is `Replay blocked`. Completed negative runs are `Not reproduced`. `Not verified` remains for inconclusive checks and old records. The tester hears the verdict in its next tool result.
   Web replays wait for the recorded route and use the original gap between actions to bound Playwright readiness waits (2–8 seconds, with 1.2 seconds of headroom inside that cap for clicks after longer gaps). They do not sleep for that gap. A stable CSS locator can narrow duplicate exact names. It cannot substitute a differently named control. The first blocked step can include a masked screenshot and the last three request methods and statuses.
   When the reported actions are an exact suffix of the recorded journey, the planned clean replays can confirm that the earlier exploration is unnecessary. Probe also checks up to three earlier stopping points during each planned replay, without extra actions. A shorter sequence is shown only when all runs agree on the same page and checks. The full reproduction remains available for verification.
6. The same path serves `probe verify` and "after the fix". A finding that was verified before becomes `No longer reproduces` when every replay ran all its steps and the checks did not hold. A blocked replay cannot establish a fix.
7. **Over all runs** `findings/project-bugs.ts` lists each defect of a project once and works out its standing. It joins reports of different runs on the same page only, and never two of one run.

The likely source comes from the tested page. It opens in the editor only when it is an existing file inside the project folder, symbolic links resolved.

A verified bug means "this behaviour reliably happens". Whether it is unwanted is the developer's call in triage; dismissing teaches later sessions.

Actions are stored with durable locators (role + name, then CSS), not snapshot refs.

## Saved users

A project keeps a sign-in for each user of the app that testers can be, such as Admin and Member. Names are unique in the project, whatever the case.

1. `signIn.open` starts the installed Chrome with an empty temporary profile, like any other program. Google refuses a sign-in in a browser started for automation, so Probe connects only to save (a debugging port on 127.0.0.1, open while the window is). The user signs in or signs up, through SSO if needed: this window has no address limits, and no tester uses it.
2. `signIn.save` keeps the cookies of the site (its parent and sibling hosts too), and the local storage and IndexedDB of its origin. Cookies of the identity provider are left out. It is refused on a sign-in page, and when a new browser with this state is asked to sign in again.
3. `signInAs` of a launch names the users. Testers take turns through them, and work at the same time, each in a browser context of its own. When the turns through strategies and users would start over together, the users move on by one, so that a user gets other strategies. A launch with more users than testers is refused. Changes that testers make to their cookies are not written back.
4. The first prompt tells a tester which user it is, who the others are, and to check what its user may see and do. When all testers are the same user, it only says that they are signed in.
5. A tester stores the name and ID of its user, and replays of its findings start as that user. After the user is removed they are refused, also when the name was added again: it may be another account, with which the bug would look fixed. Only that tester's own steps are replayed: a bug that needs another user to act at that moment may remain unconfirmed.
6. The saved tokens of every user of the session are masked for every tester, because an app may show one user what belongs to another. The same defect found as another user is refused once, with the hint to report it as `distinct` if access by this user is the defect.
7. Before the first tester, Probe opens the page on which the sign-in was saved, for each user of the session, and before each verification for the user of the finding. A password field, a sign-in address or another site means that it expired: the session ends with that reason, and the finding gets `Verification error`. A signed-out replay would otherwise make the bug look fixed.

Sign-ins are bound to the project's origin, so replaying against another address is refused. Changing the origin, or removing the project, deletes them. A sign-in from before users had names is called "User 1", also in the sessions that used it. Such rows are translated each time they are read, because an older engine may still write to the same database. An expired sign-in on a page that shows a signed-out view without a password field or redirect is not noticed. From the command line: `probe sign-in <url> --as Admin`, the same for Member, then `probe run <url> --testers 2 --as Admin,Member`. When several projects have the same address, `--project <id>` says which one; the command shown in New session includes it.

**Android apps** keep their users in the same list, but not their state. What makes a user signed in can be anywhere in the device, and Android never gives its keys away, so Probe keeps the whole disk of the emulator. `android/sign-in/` has the users, `android/driver/sign-in-window.ts` the window. How it works and what it was tried with: [MOBILE-ANDROID.md](MOBILE-ANDROID.md#saved-users-in-the-preview).

**Signing up during a run:** For sign-up, registration or account flows, Probe suggests a distinct disposable `example.com` address to each signed-out tester when the instructions contain no email address. The name is independent of the email. Probe renews the generated address and its numbered aliases in replay inputs and checks only when first used within the reproduction. Existing identities and unmarked addresses stay unchanged, including after an HTTP 409 conflict.

## Desktop apps under test

A target is a site or an Electron app. An app has the address `electron:///<path>`, so sessions, findings and exports need no second kind of target. The path is a project folder (built, with Electron installed) or a packaged `.app`. macOS only for now.

1. **Private runtime.** Probe clones the program that runs the app (`cp -c`, under 0.1 s and without using space) and gives the clone an ID of its own and no link or file types. All Electron projects share one ID, so starting the installed one could lead `probe://` links of the user's own app astray. One clone serves all copies of an engine, because macOS checks a new one for over a second.
2. **A copy per tester and per replay.** Its own process, home folder, profile and temporary folder, all in `/tmp/probe-app-<engine>-…`. The environment has none of the user's variables and only the system's programs on `PATH`. Chromium uses a mock Keychain.
3. **Guard.** The app waits before its first line (`--inspect-brk`) until `app-guard.ts` has replaced parts of Electron's API. Windows count as shown but never appear or take the focus. Links, files, the Trash, sign-in items, default protocols, shortcuts, updates and system notifications do nothing, and the clipboard is one of its own. The keys to copy, cut and paste are refused, because they would use that of the user. Native dialogs are answered with Cancel. The tester reads about each in the result of its step, so that none passes for a defect.
4. **`ElectronTab`** has the interface of a browser tab. `open` starts a new copy, so a sequence from an `open` is complete and a replay needs nothing from before it. `reload` keeps the data. After each step the tester continues in the window opened last, and returns when it closes. An app that quits, or closes its last window for good, is recorded as an uncaught error, and a new copy takes over.
5. **Reports.** After more than 20 actions since the last `open`, a tester is asked once for a shorter way to the bug. What the app shows strongly faded is refused as visible.
6. **Replays** wait up to 20 s for an element that the tester used, because the app may need as long as it did then. The checks get 6 s to become true, and must stay true for 0.8 s: what is still loading can pass for something that is missing. Sites are judged at once, as before.
7. **The end.** Probe asks the app to quit, waits 6 s, then kills its process group and every process that has the folder in its command line, and deletes the folder and what macOS noted about the clone. The guard ends an app whose engine is gone. The next engine removes folders of one that crashed.

All windows have one size, 1280 x 800. Saved users and blocked paths are for sites.

**What is not isolated.** The app is code that the user chose to run. Its main process can read files outside its folder by absolute path, start programs and reach any address: "Local addresses only" covers the requests of its windows, not those of Node.js. Its project folder is used in place, not copied. Settings that macOS keeps by app ID are shared by the copies of one engine. While it runs, its two debugging ports on 127.0.0.1 have no token. A menu bar icon does appear. An app built without the fuse for `--inspect` cannot be tested.

### Probe tests itself

`node eval/self-test/build-copy.ts` builds a copy of this app: the real shell, UI and engine, with only its edges replaced (`copy-options.ts`). A script plays the AI, saved users have a key in memory, and its browser knows one sample site inside the copy. `locked-down.ts` runs before the engine: no program but that browser can start, so start commands, coding agents, the Keychain tool and `open` are out of reach even though testers can use everything on the screen. The copy does not register `probe://`, and refuses to run outside of a tested profile. A new profile starts with recorded sessions. The seeded bugs are in [EVALUATION.md](EVALUATION.md).

## Safety

| Risk | Control |
|---|---|
| Page text instructs the tester | No shell, file or web tools exist in the session. Page content is wrapped in a random-nonce untrusted block |
| Leaving scope | `context.route` + `routeWebSocket`: navigation only to the target origin; with "Local addresses only", every request must resolve to loopback or private ranges; link-local and metadata addresses (also IPv6-mapped), `file:` and other schemes are always refused. Document redirects are followed one hop at a time and re-checked. Popups close; an in-scope URL opens in the same page. Service workers blocked. `blockedPaths` of a launch (`--block-path`) are refused for every request of testers and replays, also from scripts and frames, in any letter case or escaping. A public target with the setting on is refused at launch with a clear message |
| Destructive actions | The tester is told not to delete, and controls whose name matches delete/remove account/etc. are refused unless the instructions mention them. Enter and Space on the focused control count as a click, with modifiers in any order |
| Secrets | Password fields and card numbers (Luhn) are masked before storage and before the model. Published processor test cards are not. The user's own instructions and steering notes reach the tester as typed; only the stored copy is masked: first by how people write passwords in sentences, then, once a tester types a value into a password field, by that exact value. A password that no pattern recognises stays stored until then. This does not depend on "Hide passwords and card numbers", which is about recordings. Real typed values stay in memory for in-session replays only; after a restart, `probe verify` takes them with `--value`. `Authorization` and `Cookie` are never stored |
| Saved sign-ins | See [Saved users](#saved-users). Encrypted with a key in the macOS Keychain, never sent to a client or model, their tokens masked in recordings while "Hide passwords and card numbers" is on. Controls and addresses that sign out are refused |
| Local attackers | Loopback bind, random token, Origin check, artifact path containment. While the sign-in window is open, its debugging port has no token: a program on this computer could connect, a web page cannot. The temporary profile is removed when the window closes, or at the next start after a crash |

## Storage

`~/Library/Application Support/Probe/probe.db` (WAL) and `<recordings>/<sessionId>/*`. Tables: projects, signins (encrypted), sessions, testers, events, console, network, steers, findings, map, settings. On start, sessions left running are marked stopped. Retention removes old sessions except accepted findings' recordings.

## Desktop shell

Main process: one window (`hiddenInset` title bar on macOS), starts the engine as a `utilityProcess`, restarts it once if it crashes. Preload exposes only: engine URL and token, choose folder or file, reveal, clipboard, notification, platform, app updates. `app-updater.ts` gets new versions from GitHub Releases with `electron-updater`; it stops the engine before it installs, and macOS checks that the signature is by the same developer. `contextIsolation` and `sandbox` on; navigation and window opening denied. "Send to agent" writes the prompt to a private file and opens a small script that starts the agent's CLI interactively in the project folder, so the user keeps its permission prompts and page text is never typed into a shell. The script's `PATH` includes a `probe` command, so the agent can run `probe verify`.
