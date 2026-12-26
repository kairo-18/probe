# Implementation gaps and data contract

> Written before the build, as input to it. **Status 2026-12-26:** G-01 to G-29 are implemented, except: G-16 (no API keys are stored; the harness keeps them), G-19 (no automatic replay after a fix; use "Verify again" or `probe verify`), G-28 (source position only when an error's stack gives one). The live contract is `packages/contract/src/index.ts`; section 2 is history.

Labels: **[O]** Observed, **[I]** Inferred, **[P]** Proposed. `M:` = line in `Main.dc.html`.

1. Mocked behaviour → backend capability
2. Data contract implied by the design
3. Contradictions in the design
4. Frontend reuse assessment

## 1. Mocked behaviour → backend capability

Left column **[O]**, right column **[P]**.

| ID | Prototype does | Backend needs |
|---|---|---|
| G-01 | Plays three fixed scripts, four passes, one step per timer tick | Agent loop per tester: observe, decide, act, record |
| G-02 | Draws a fake site (`SkerryPage`) | Isolated browser per tester; live frames to the UI |
| G-03 | Finds the target box in the fake DOM | Element box and pointer position in viewport pixels, per step |
| G-04 | Rebuilds past steps from state | Saved screenshot per step ("always kept for each step") |
| G-05 | Fixed bugs appear at fixed steps | Detection, structured report, de-duplication |
| G-06 | Verification fixed per bug | Clean replay of the steps N times; live progress |
| G-07 | Pause, resume, stop flip a flag | Control at step boundaries; stop cancels in-flight work and saves the recording |
| G-08 | Steering only displays the note | Queue per tester, added to context after the current step |
| G-09 | Spend = base + $0.013 per step | Usage metering per provider; no dollar figure for subscriptions and local models |
| G-10 | Budget and time limit ignored | Enforcement across the session, with an end reason |
| G-11 | Estimate = min(budget, testers × minutes × 0.11) | Estimate by model and history |
| G-12 | Hand-placed map nodes, edges, journeys | Page and state identity, link discovery, layout, journey naming |
| G-13 | One console line and one request per step at most | Full capture, linked to steps |
| G-14 | Tool call text invented from the step | Store real tool calls |
| G-15 | Settings mostly unconnected | Persistent settings that take effect |
| G-16 | Last 4 characters of a key held in memory | Keychain; the UI gets only the last 4 |
| G-17 | CLI path and sign-in fixed | Detect binaries and sign-in state |
| G-18 | "Sent to agent" sets a label | Start an agent session in the project folder with the edited prompt |
| G-19 | "Will replay the bug when the fix lands" | Detect completion, run verify, report the result |
| G-20 | "Testers will not report it again" | Suppression list used by later sessions |
| G-21 | New project drops folder and start command | Save project, start and stop the app, check it responds |
| G-22 | Disk use and retention fixed | Measure, clean up, exempt accepted bugs |
| G-23 | Masking is text only | Redact before writing or sending to a model |
| G-24 | Local-only is text only | Network policy at browser level |
| G-25 | Everything lost on reload | Local database, file store, crash recovery |
| G-26 | CLI and `probe://` are text | CLI binary and URL handler, or hide the text until they exist |
| G-27 | File pickers are toasts | Native pickers, notifications, clipboard |
| G-28 | Source hint fixed | Stack traces, source maps or repo search; must be optional |
| G-29 | No video though "Record video" exists | Decide on recording; playback needs a UI |

## 2. Data contract implied by the design

### 2.1 Conventions

| Topic | Rule |
|---|---|
| Event time | **[O]** Seconds on the tester's own clock from launch. It stops while paused. All testers share one replay axis from 0. **[P]** Send `tMs` plus wall-clock `at` |
| Money | **[O]** US dollars, 2 decimals. **[P]** Integer micro-dollars or `null` when not metered |
| Order | **[O]** Events by `seq`; findings by severity, then discovery order |
| Display strings | **[P]** Backend sends enums; UI owns labels, relative ages and plurals |
| Derived, do not store | Session status, elapsed, bug counts, tick strips, node presence, filter counts |
| Images | **[P]** Referenced by ID and fetched separately, never inline |

### 2.2 Enums, with exact UI text [O unless marked]

| Enum | Wire value **[P]** → UI text **[O]** |
|---|---|
| TesterStatus | `running` Running, `paused` Paused, `done` Finished, `stopped` Stopped; **[P]** `starting`, `failed` |
| SessionStatus (derived) | `live`, `paused`, `ended` (UI: `now` or age) |
| Verb | `open`, `click`, `tap`, `double-click`, `type`, `select`, `press`, `wait for`, `scroll to`, `observe` |
| Verb, past tense in stage tag | opened, clicked, tapped, double-clicked, typed in, chose, pressed, waited for, scrolled to; observe = "is reading" |
| Tool per verb | `navigate`, `click`, `tap`, `click`, `type`, `select_option`, `press_key`, `wait_for`, `scroll_into_view`, `read_page`; shown as `browser.<tool>` |
| ConsoleLevel | `info`, `warn`, `error`; **[P]** map `log` and `debug` to `info` |
| ResourceType | `document`, `fetch`; **[P]** other browser types pass through |
| Severity | `Critical`, `High`, `Medium`, `Low` |
| Verification | `Verified`, `Verifying`, `Not verified` |
| Triage | `open`, `accepted`, `dismissed` |
| Strategy | `exploratory` Exploratory, `functional` Functional, `edge-cases` Edge cases, `responsive` Responsive |
| ViewportPreset | `desktop` 1280×800, `tablet` 768×1024, `phone` 390×844 |
| NodeKind | `page`, `state` |
| NodeStatus | `tested`, `unexplored`, `failed` ("Failed path" in the inspector) |
| ExportFormat | Markdown, JSON, Playwright stub |
| CodingAgent | Claude Code, Codex CLI |
| Provider | Anthropic, OpenAI, Google, OpenRouter, Ollama |
| AgentCli | Claude Code, Codex CLI, OpenCode |
| TargetMode | `project`, `create`, `url` |

### 2.3 Entities

Field shapes are **[P]**; each field exists because the UI shows or needs it **[O]**, except those marked `// P`.

```ts
type Id = string;

interface Project {
  id: Id;                       // P: prototype keys by name
  name: string;
  path: string | null;          // "~/code/skerry-web"; null for URL-only
  startCommand: string | null;  // "npm run dev"
  url: string;                  // "http://localhost:3000"; port label derived
  kind: 'project' | 'url';      // P: URL-only groups are hidden from the project picker
}

interface Limits {
  testers: number;              // 1..6
  budgetUsd: number;            // 1..25, step 1
  maxMinutes: number;           // 5..60, step 5
}

interface Session {
  id: Id;                       // used in probe://<id>?t=<s>
  projectId: Id;
  name: string;                 // first sentence of instructions, max 80 chars
  targetUrl: string;            // no trailing slash
  instructions: string;
  strategies: Strategy[];
  viewports: ViewportPreset[];
  runnerId: Id;
  limits: Limits;
  spendUsd: number | null;      // null = subscription or local
  testers: Tester[];
  createdAt: string;            // P
  endedAt: string | null;       // age label
  endReason: 'completed' | 'user_stopped' | 'budget' | 'time_limit' | 'error' | null; // P
}

interface Tester {
  id: Id;                       // P: prototype uses array index
  sessionId: Id;
  name: string;                 // Wren, Otis, Juno, Pike, Sol, Mara, in this order
  role: string;                 // First-time visitor | Core journey | Edge cases | Responsive
  strategy: Strategy;
  viewport: { width: number; height: number };
  model: string;                // shown in tool call, e.g. "Claude Sonnet 5.6"
  status: TesterStatus;
  clockMs: number;              // active time
  lastSeq: number;              // current step
  error: { code: string; message: string } | null; // P
}

interface TesterEvent {
  id: Id;
  testerId: Id;
  seq: number;
  tMs: number;
  at: string;                   // P
  verb: Verb;                   // 'observe' = note, everything else = action
  target: string;               // human name: "Find sailings"; path for open; key for press
  detail: string;               // "Ada Lindqvist", "1 to 2", "blocked by fare bar", ""
  text: string | null;          // observation, first person
  url: string;                  // host dimmed, path emphasised
  nodeId: Id | null;            // map node, for presence and history
  targetBox: { x: number; y: number; width: number; height: number } | null; // viewport CSS px
  pointer: { x: number; y: number } | null;   // P: prototype fakes 62%/60% of the box
  beforeShotId: Id | null;      // prototype uses the previous step's "after"
  afterShotId: Id | null;
  toolCall: ToolCall | null;
  findingId: Id | null;         // set only on the first sighting
}

interface ToolCall {
  name: string;                 // "browser.click"
  input: Record<string, unknown>;  // {target,value?} | {url} | {key} | {mode:"accessibility_tree"} | {click_count,delay_ms}
  result: { ok: boolean; url: string; requests?: string[]; console?: string };
}

interface ConsoleEntry {
  id: Id; testerId: Id; eventId: Id | null; tMs: number;
  level: ConsoleLevel; message: string;
  source: string;               // "app.tsx:18"; "probe" for Probe's own checks
}

interface NetworkEntry {
  id: Id; testerId: Id; eventId: Id | null; tMs: number;
  method: string; path: string; // path with query
  status: number | null;        // P: null = pending or failed
  resourceType: string; durationMs: number | null;
  requestBodyRef?: Id; responseBodyRef?: Id;  // P: setting exists, viewer does not
}

interface SteerNote {
  id: Id; testerId: Id; text: string;
  afterEventId: Id;             // position in the timeline
  tMs: number;                  // P
  status: 'queued' | 'applied'; // P
}

interface Finding {
  id: Id;                       // used in `probe verify <id>`
  sessionId: Id; testerId: Id;
  eventId: Id; tMs: number;     // "Found by Wren at 1:31", replay start = tMs - 8 s
  title: string;
  severity: Severity;
  verification: { status: Verification; reproduced: number; required: number };
                                // "3 of 3 replays", "1 of 3 replays", "seen once"
  path: string;                 // "/book/payment"
  nodeIds: Id[];                // page node and state node
  expected: string; actual: string;
  steps: string[];
  evidence: Evidence[];
  note: string;                 // stage tag, about 30 chars: "Two bookings, two charges"
  screenshotId: Id;
  highlightBox: TesterEvent['targetBox'];
  viewport: { width: number; height: number };
  sourceHint: string | null;    // "src/checkout/PayForm.tsx:61"
  triage: Triage;
  sentTo: CodingAgent | null;   // "Sent to Codex CLI"; triage is accepted
}

interface Evidence {
  kind: 'network' | 'console' | 'dom';   // P: prototype has strings only
  text: string;                 // exact line shown and exported
  refId: Id | null;             // P
}

interface MapNode {
  id: Id; sessionId: Id;
  kind: NodeKind;
  name: string;                 // "Passengers", "3 infants, 1 adult"
  path: string;                 // second line; may be a condition: "390 px wide"
  description: string | null;   // UI has its own text for unexplored nodes
  status: NodeStatus;
  parentId: Id | null;          // P: page that owns a state
  findingIds: Id[];
  x: number; y: number;         // 150x46 box; may be computed in the UI
}
interface MapEdge { from: Id; to: Id; route?: string } // status = target node's
interface Journey { id: Id; name: string; nodeIds: Id[] } // ordered; consecutive pairs highlighted

interface Runner {              // "Model" in New session
  id: Id; name: string;         // Claude Sonnet 5.6 | Claude Code | Codex CLI | Ollama
  kind: 'api' | 'cli' | 'local';
  description: string;          // "Anthropic, your API key"
  available: boolean; unavailableReason?: string;  // P
}

interface LaunchPlan {
  testers: { name: string; role: string; strategy: Strategy; width: number; height: number }[];
  estimateUsd: number | null;   // api only
  command: string;
}

interface ProviderState {
  id: Provider; description: string;
  keyLast4: string | null;      // shown as "•••• a91f"
  endpoint?: string;            // Ollama: http://localhost:11434
  running?: boolean; visionModels?: number;  // "Running, 2 vision models"
}
interface AgentCliState {
  id: AgentCli; path: string | null;
  state: 'signed_in' | 'signed_out' | 'not_found';  // signed_out is P
}
interface StorageState { folder: string; usedBytes: number } // "~/Probe/recordings", "4.2 GB used"

interface Settings {            // defaults [O]
  defaultTesters: 1 | 3 | 5;            // 3
  defaultBudgetUsd: 2 | 5 | 10;         // 5
  verifyReplays: 1 | 3 | 5;             // 3
  localOnly: boolean;                   // true
  notifyCritical: boolean;              // true
  fixAgent: CodingAgent;                // Claude Code
  keepRecordings: '7d' | '30d' | 'forever';  // 30d
  recordVideo: boolean;                 // true
  saveBodies: boolean;                  // true
  maskSensitive: boolean;               // true
  theme: 'dark' | 'light';              // dark
}

interface UiPrefs {             // P: persist
  sidebarWidth: number;         // 248 (200..380)
  rightWidth: number;           // 344 (280..520)
  dockHeight: number;           // 178 (90..420)
  sidebarOpen: boolean; rightOpen: boolean; dockOpen: boolean;
  openProjects: Record<Id, boolean>;
}
```

### 2.4 Launch plan rules [O] (M:708-715)

| Rule | Detail |
|---|---|
| Strategy | Tester `i` gets `strategies[i % n]`, in the order selected |
| Role | exploratory → First-time visitor; functional → Core journey; edge-cases → Edge cases; responsive → Responsive |
| Viewport, responsive | Last selected non-desktop viewport, else desktop |
| Viewport, others | Selected non-phone viewports, moving to the next after each full round of strategies; else phone |
| Consequence | A chosen viewport can go unused: Phone without Responsive is never tested if another viewport is selected |

**[P]** The backend computes the plan so the preview and the launch cannot differ.

### 2.5 Commands the UI issues

Names **[P]**; triggers and parameters **[O]**.

| Command | Parameters | Result or effect | UI source |
|---|---|---|---|
| `listProjects` | | Project[] | Sidebar, form |
| `listSessions` | | Session summaries with ticks and open bug count | Sidebar, palette |
| `getSession` | sessionId | Session, events, entries, notes, findings, map | Any session view |
| `createProject` | name, path, startCommand, url | Project | Launch in New project mode |
| `previewLaunch` | LaunchRequest | LaunchPlan | Every form edit |
| `launchSession` | LaunchRequest | Session | Launch, ⌘↵ |
| `pauseSession`, `resumeSession`, `stopSession` | sessionId | Status events | Header, Space |
| `pauseTester`, `resumeTester`, `stopTester` | testerId | Status events | URL bar |
| `steerTester` | testerId, text | SteerNote | Timeline form |
| `setFindingTriage` | findingId, triage, sentTo? | Finding; Undo sends the previous values | Accept, Dismiss, Reopen, Undo |
| `exportFindings` | findingIds[], format | text | Export dialog |
| `buildAgentPrompt` | findingId | text | Send dialog |
| `sendToAgent` | findingId, agent, prompt (edited) | agent run started, triage accepted | Send dialog |
| `verifyFinding` | findingId | verification events | After a fix; CLI |
| `getScreenshot` | shotId | image | Stage, before and after, findings |
| `getSettings`, `updateSettings` | partial Settings | Settings | Settings |
| `setProviderKey` | provider, key | keyLast4 only | Settings |
| `listProviders`, `listAgentClis`, `listRunners` | | states | Settings, form |
| `locateAgentCli` | cli | path from native picker | Settings |
| `chooseRecordingsFolder` | | StorageState | Settings |
| `getStorage` | | StorageState | Settings |
| `copyText` | text | ok or refused | Dialogs |
| `notify` | title, body, findingId | system notification | Critical bug in background |

```ts
interface LaunchRequest {
  target:
    | { mode: 'project'; projectId: Id }
    | { mode: 'create'; name: string; path: string; startCommand: string; url: string }
    | { mode: 'url'; url: string };
  instructions: string;
  strategies: Strategy[];       // at least 1, order matters
  viewports: ViewportPreset[];  // at least 1
  runnerId: Id;
  limits: Limits;
}
```

UI only, no command: theme preview, panels, pin, filters, map pan and zoom, playback.

### 2.6 Live stream, backend to UI [P]

| Message | Payload | Updates |
|---|---|---|
| `session.updated` | id, spendUsd, endReason | Header, sidebar |
| `tester.updated` | id, status, clockMs, lastSeq | Tabs, header |
| `tester.frame` | testerId, image or stream handle | Stage, grid |
| `event.added` | TesterEvent | Timeline, ticks, map, replay |
| `event.updated` | id, afterShotId, targetBox, toolCall | Step finished |
| `console.added`, `network.added`, `network.updated` | entry | Dock |
| `note.updated` | SteerNote | Timeline |
| `finding.added` | Finding | Toast, timeline, findings, map |
| `finding.updated` | Finding | Verification, triage, fix result |
| `map.updated` | nodes, edges, journeys changed | Map |

- Deliver for every active session; bug toasts and sidebar rows cover sessions not in view **[O]**.
- Number messages per session and allow resuming from the last one after a reload.
- UI advances the clock between messages.
- Target: action to timeline under 250 ms.

### 2.7 Export formats [O] (M:662-673)

| Format | Content |
|---|---|
| Markdown | `## title`, Severity, `Status: Verified (3 of 3 replays)`, Where, Steps, Expected, Actual, Evidence, `Recording: probe://<session>?t=<s>`; several joined by `---` |
| JSON | Array of `{title, severity, status, path, expected, actual, steps, evidence, source}`; `status` = verification |
| Playwright stub | `test(title, …)` with `page.goto(url)` and the steps as comments; runs no checks |
| Agent prompt | "Fix this bug in <project>. Start in <source>." + "Add a regression test, then run \`probe verify <id>\` to replay it." + Markdown |

`sourceHint` can be null in reality: omit the "Start in" sentence then **[P]**.

## 3. Contradictions in the design

Left column **[O]**, decision **[P]**.

| ID | Contradiction | Decision |
|---|---|---|
| C-01 | Replay button tooltip says "Enter"; the key is `R`, Enter does nothing | Tooltip "R" |
| C-02 | Findings tab counts dismissed bugs; the sidebar does not (6 against 5) | Leave out dismissed in both |
| C-03 | "Export all" button leaves out dismissed; the palette command includes them, and does nothing when there are no bugs | One shared action, button behaviour |
| C-04 | Opening a bug (toast, timeline, palette) keeps the current filter, so another bug or none is shown. From the map it forces Open and shows the wrong bug if already triaged | Switch to the filter that contains the bug |
| C-05 | Settings defaults for testers and budget never reach the form | Seed the form from settings |
| C-06 | Defaults offer 1/3/5 testers and $2/$5/$10; the form allows 1-6 and $1-25 | Fine as presets |
| C-07 | "Model" list mixes one API model with CLIs; Google, OpenAI, OpenRouter keys and OpenCode cannot be chosen anywhere | Treat as Runner; list what is configured |
| C-08 | "Hide passwords and card numbers" is on, yet a full card number appears in timeline, tool call, screenshots and exports | Mask in all of them |
| C-09 | "Local addresses only" is on, yet any public URL launches | Block with a clear message, or ask for consent |
| C-10 | Subscription and Ollama runs still show dollar spend and a budget; summary says no cost | Hide spend, disable budget |
| C-11 | "Same run from a terminal" leaves out instructions and model; New project mode passes only the URL | Include them, or hide until the CLI exists |
| C-12 | "Every action can be reached from the keyboard": focus loss breaks shortcuts; map pan and zoom keys are missing | See DESIGN section 11 |
| C-13 | "What testers did here" groups by tester, so the "last 9" are not the latest | Sort by time |
| C-14 | Seeded role is "Phone, 390 px"; launched role is "Responsive" | Use launch-plan roles |
| C-15 | "Send a tester here" on a state gives odd text ("continue covered on 390 px wide"), keeps old viewports, and runs only the first strategy | Build the text by node kind; pick a matching viewport |
| C-16 | Empty text says bugs appear "as testers confirm them"; unverified bugs appear at once | Show at once, with their label |
| C-17 | "Record video" exists; replay shows steps only | Steps first; hide the switch until video plays |
| C-18 | Marking a sent bug open drops the "Sent to" record | Keep a send history |
| C-19 | Stop is final but has no confirmation or undo | Keep immediate; offer "Run again" later |
| C-20 | Toast sits over the sidebar's lower rows and hides older toasts, even a critical bug | Queue; keep bug toasts ahead of notices |
| C-21 | URL-only groups always show `:443` when no port is given, even for http | Derive from scheme, or show none |
| C-22 | A project named with `.` or `:` disappears from the picker | Use `Project.kind` |
| C-23 | Dismissed bugs still count as failed on the map | Decide with product; default: keep failed |
| C-24 | Reduced motion freezes live updates | Only affects motion |

## 4. Frontend reuse assessment

### 4.1 What the files are

- **[O]** The template is HTML with `{{path}}` bindings, `<sc-if>`, `<sc-for>` and `<dc-import>`. The logic class has `state`, `setState`, lifecycle methods and `renderVals()`.
- **[O]** The exporter's runtime already renders it with React, so state and event behaviour carry over closely.
- **[P]** Port by hand. Do not ship `_runtime/`: it compiles templates in the browser and loads files by name.

### 4.2 Reuse by part [P]

| Part | Reuse | How |
|---|---|---|
| CSS block M:15-36 | Verbatim | `src/styles/probe.css`, imported once; keep `.pb` scope and class names |
| Tokens | Verbatim | Keep on `.pb` and `[data-theme=light]` |
| Inline styles | Nearly verbatim | Convert to JSX style objects one for one. Move to CSS only after the visual comparison passes |
| Template markup | Direct, mechanical | Table below |
| SVG icons | Verbatim paths | `<Icon name>`; `Main` uses about 20 |
| `drag`, `jump`, `nextBug`, `play`, `scrub`, `fitMap`, pan and zoom | Port | Hooks: `useResizable`, `usePlayback`, `useMapView` |
| `ticksFor`, `mmss`, `conRow`, `netRow`, `tag`, severity maps | Port | Pure functions with unit tests |
| `planOf`, `exportText`, `md`, agent prompt | Port logic | Backend owns them; use the prototype's output as test fixtures |
| `renderVals`, `moreVals`, `*Vals` | Restructure | One selector or hook per screen; keep the field names while porting |
| `key`, `keyMore` | Port table | One `window` listener driven by a shortcut map that also feeds Settings and tooltips |
| `state` | Split | Server data in an event-fed store; UI state apart; form local |
| `SCRIPTS`, `FINDINGS`, `NODES`, `EDGES`, `JOURNEYS` | Fixtures only | Typed mock backend for development and visual tests |
| `SkerryPage` | Overlay maths only | Port scaling, box and tag placement to `BrowserStage` over a real frame. Keep the page itself as a fixture |
| `tick`, `events`, `tester`, `found`, `spendOf`, `toolCall` | Discard | Replaced by the backend; reuse in the mock backend |
| `focusRoot`, `wake`, `start` prop | Discard | Prototype needs only |

### 4.3 Conversion rules

| Template | React |
|---|---|
| `<sc-if value="{{x}}">` | `{x && (…)}`; use `x > 0` for numbers |
| `<sc-for list="{{xs}}" as="x">` | `xs.map(x => <… key={x.id}>)`; real IDs as keys |
| `class`, `stroke-width`, `tabindex` | `className`, `strokeWidth`, `tabIndex` |
| `style="a: {{b}}px"` | `style={{ a: b }}` |
| `1.500px`, `12.500px` | `1.5`, `12.5` (exporter formatting) |
| `hint-*`, `data-dc-*` | Drop |
| `<dc-import name="SkerryPage">` | `<BrowserStage>` |
| `onChange` on inputs | Same meaning in React |

### 4.4 Suggested files

`app/Shell`, `Sidebar`, `Header`, `Toast`, `CommandPalette`; `live/`, `new-session/`, `replay/`, `findings/`, `map/`, `settings/`; `shared/` (Icon, TickStrip, BrowserStage, TimelineRow, Resizer, Segmented, Switch, Dialog); `state/` (store, selectors, shortcuts); `api/` (contract types, client, mock client).

### 4.5 Order of work

1. CSS, fonts, shell and shared parts.
2. Contract types and a mock client that replays the prototype's scripts with a controllable clock.
3. Screens in this order: Live, Findings, Replay, New session, Map, Settings.
4. Visual comparison against `docs/design-reference/` at the same sizes and states.
5. Fix the contradictions above, each as a deliberate change from the reference.
6. Replace the mock client with the real backend.

### 4.6 Risks

| Risk | Response |
|---|---|
| Full re-render on every tick in the prototype | Narrow store selectors; virtualise the timeline, console and network lists |
| Four or more live frames in the grid | Lower frame rate for testers out of focus |
| Long sessions make tick strips dense | Combine ticks per pixel; never drop bug ticks |
| Real node counts exceed 18 | Layout algorithm, wheel and pinch zoom |
| Desktop webview may differ from Chromium (range inputs, scrollbars, `text-wrap`) | Check in the actual shell early |
| Long labels from real pages | Existing ellipsis and wrap rules; cap lengths in the backend |

### 4.7 Reference images

- Taken in headless Chromium at 1440x900, device scale 1, IBM Plex loaded, clock controlled. 27 and 28 are 820x900; 29 is 480x900.
- 01-06 and 21 show the opening live state or a few steps later; 13-20 and 22-26 show the later state used by the wrapper files.
- 12 shows a freshly launched session with a toast. 16 was taken after accepting one bug, so its background counts differ from 15.
- Mask the browser stage when comparing with real pages.
