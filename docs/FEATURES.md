# Feature inventory

Every row is **Observed** in the design unless marked **[I]** Inferred or **[P]** Proposed.
Prototype column: **Real** = works as UI logic and can be ported; **Mock** = scripted or fixed data; **Label** = text only, nothing behind it.
Entities are defined in `IMPLEMENTATION-GAPS.md` section 2.

## Shell and sidebar

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-001 | Window chrome per platform (traffic lights or window buttons) | platform | Label |
| F-002 | Show or hide sidebar | UI state | Real |
| F-003 | Resize sidebar by drag or arrows | UI state | Real, not saved |
| F-004 | "Search or run" opens the palette, with platform shortcut hint | platform | Real |
| F-005 | New session entry | | Real |
| F-006 | Projects collapse and expand, show port | Project.name, port | Mock list |
| F-007 | Session row: name, status or age, counts | Session, testers, findings | Mock data |
| F-008 | Session row tick strip: all testers' events merged, bugs coloured | Event.t, kind, severity | Mock data |
| F-009 | Sidebar bug count leaves out dismissed bugs | Finding.triage | Real |
| F-010 | Smart open: live or paused → Live, finished → Findings | Session status | Real |
| F-011 | Empty project text | | Real |
| F-012 | Settings entry | | Real |
| F-013 | Breadcrumb project / session | Session | Real |
| F-014 | View tabs with live finding count | findings | Real |
| F-015 | Session time and "spent of budget" | elapsed, spend, budget | Mock values |
| F-016 | Pause all, Resume all, Stop all | tester statuses | Mock effect |
| F-017 | Stop toast with "Review findings" | | Real |
| F-018 | Dock and timeline toggles, Live only | UI state | Real |
| F-019 | Panels hide below 900px and return above | window width | Real |

## Live

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-101 | Tester tabs: name, role, status dot and word, current action, ticks | Tester, Event | Mock data |
| F-102 | Live browser stage, scaled to fit | frame, viewport | Mock (drawn sample app) |
| F-103 | Highlight box, crosshair and tag naming the action ("Wren typed in …") | target box, verb, target | Mock box, real drawing |
| F-104 | Bug step turns the box coral and shows the bug's short note | Finding.note | Mock |
| F-105 | URL bar: dimmed host, path, viewport size | Event.url, viewport | Mock; read-only |
| F-106 | Pause, resume or stop one tester | Tester.status | Mock effect |
| F-107 | All-testers grid, widths in proportion to viewport, click to focus | frames of every tester | Real layout |
| F-108 | Next tester | | Real |
| F-109 | Pin a past step; stage, URL, console and network rewind | history, page image per step | Real over mock data |
| F-110 | Back to live by button, Esc or second click; new steps keep arriving | | Real |
| F-111 | Timeline of actions and first-person observations | Event | Mock data |
| F-112 | Timeline filter All, Actions, Notes | Event.kind | Real |
| F-113 | Bug card inline after the step that found it | Finding, eventId | Mock data |
| F-114 | "… is deciding what to do next" line while following | status, clock | Mock |
| F-115 | Steer the tester with a message | SteerNote | Mock: note shown, no effect |
| F-116 | "You" note placed under the step current when sent; sending resets the filter to All | SteerNote.afterEventId | Real |
| F-117 | Steer disabled when the tester has ended; allowed while paused | status | Real |
| F-118 | Console tab: time, level, message, source; count turns coral on errors | ConsoleEntry | Mock data |
| F-119 | Probe writes its own console rows (source `probe`, "tap target covered") | ConsoleEntry.source | Mock data |
| F-120 | Network table: time, method, path, status, type, duration | NetworkEntry | Mock data |
| F-121 | "<name>'s browser" owner label | Tester.name | Real |
| F-122 | Timeline and dock scroll to newest unless pinned | | Real; also pulls you down if you scrolled up |
| F-123 | Toast when a bug is found in any running session, with Review | finding event | Real over mock data |
| F-124 | Resize timeline and dock | UI state | Real, not saved |

## New session

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-201 | Target mode: Project, New project, URL only | | Real |
| F-202 | Project picker with folder and URL | Project | Mock paths |
| F-203 | New project: name, folder, start command (default `npm run dev`), URL | Project | Mock: folder and command discarded |
| F-204 | URL only: creates a sidebar group named after the host | | Real |
| F-218 | Saved users: sign in once per user in a browser window; testers take turns through the users that are on, at the same time, and a bug replays as the user that found it. Add, use, renew or remove | Project.signIns, Tester.signInAs | Not in the design |
| F-219 | Electron app: a project folder or a packaged app. Each tester and replay gets a new copy with an empty profile, in hidden windows | SessionTarget.path, Project.url | Not in the design |
| F-220 | Customize testers: count, and for each its name, role, strategy, viewport, saved user and a task on top of the shared instructions. A desktop app has no viewports or users to choose | LaunchInput.customTesters, Tester.task | Not in the design |
| F-205 | Plain-language instructions | instructions | Mock: not used by testers |
| F-206 | Strategies: Exploratory, Functional, Edge cases, Responsive (multi) | Strategy | Real selection |
| F-207 | Viewports: Desktop 1280×800, Tablet 768×1024, Phone 390×844 (multi) | Viewport | Real selection |
| F-208 | Model: Claude Sonnet 5.6, Claude Code, Codex CLI, Ollama | Runner | Mock list |
| F-209 | Limits: testers 1-12 (6 run at a time, the others wait), budget $1-25 or, when not billed per use, token limit 1-50 M, time 5-60 min by 5 | Limits | Real inputs, not enforced |
| F-210 | "What will run": testers with role and size, updates live | LaunchPlan | Real algorithm |
| F-211 | Cost or subscription sentence per model type | cost estimate | Mock formula |
| F-212 | "Same run from a terminal" command | form | Label: no CLI exists; omits model and instructions |
| F-213 | Validation, one message at a time | | Real |
| F-214 | Launch from anywhere in the form with ⌘↵ | | Real |
| F-215 | Session named from the first sentence of the instructions, max 80 characters | instructions | Real |
| F-216 | Form keeps its values after launch | | Real |
| F-217 | Launch toast with tester count and host | | Real |

## Replay

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-301 | Recorded stage at the current step, with highlight and tag | Event, page image | Mock; steps, not video |
| F-302 | Play, pause, step back, step forward | events | Real |
| F-303 | Speeds 0.5×, 1×, 2×, 4× | | Real |
| F-304 | Position and total time | | Real |
| F-305 | One lane per tester on a shared clock | Event.t | Real |
| F-306 | Scrub by dragging; the lane pressed selects that tester; click snaps to a nearby step (0.6%) | | Real |
| F-307 | Keyboard-operable hidden range input, 1 s steps | | Real |
| F-308 | Adaptive time marks: 10, 15 or 60 s | | Real |
| F-309 | Next bug across all testers, in time order, wraps | findings | Real |
| F-310 | Event list with current step, future steps dimmed, bug labels, follows playback | events | Real |
| F-311 | Before and after screenshots | page images | Mock |
| F-312 | Tool call: name, input, result, requests, console, model, viewport | ToolCall | Mock, built in code |
| F-313 | Console and Network up to now, newest first; click to jump | entries | Real over mock data |
| F-314 | Replay a session that is still running; the end keeps moving | | Real |

## Findings

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-401 | Filters Open, Accepted, Dismissed with counts | triage | Real, in memory |
| F-402 | List sorted by severity; bar height and colour show severity | severity | Real |
| F-403 | Verification word and "Sent to …" in the row | verification, sentTo | Mock data |
| F-404 | Header: severity, verification and runs, finder and time, path | Finding | Mock data |
| F-405 | Highlighted evidence screenshot with a short note, at the tester's viewport | screenshot, box, note | Mock |
| F-406 | Expected, Actual, Steps to reproduce, Evidence | Finding | Mock data |
| F-407 | "Likely source" file and line | sourceHint | Mock; not clickable |
| F-408 | Accept, Dismiss, Reopen, moving to the next bug | triage | Real |
| F-409 | Undo in toast | | Real |
| F-410 | "Testers will not report it again" after dismissing | suppression | Label |
| F-411 | Send to coding agent: pick agent, edit prompt | AgentPrompt | Mock: nothing is sent |
| F-412 | Prompt contains source hint, regression test request, `probe verify <id>` and the report | Finding | Real text |
| F-413 | "Probe will replay the bug when the fix lands" | FixAttempt | Label |
| F-414 | Export as Markdown, JSON, Playwright stub; editable | Finding | Real |
| F-415 | Copy to clipboard with fallback and failure message | | Real |
| F-416 | Export all leaves out dismissed bugs | triage | Real (button only, see C-03) |
| F-417 | Recording link `probe://<session>?t=<s>` in Markdown | | Label: no handler |
| F-418 | Replay from the bug: starts 8 s earlier, autoplays unless reduced motion | | Real |

## Map

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-501 | Graph of pages (square) and states (rounded) | MapNode, MapEdge | Mock, hand-placed |
| F-502 | Status tested, unexplored, failed by icon, border and edge style | status | Derived from mock |
| F-503 | Unexplored places are listed before anyone reaches them | discovered links | Mock |
| F-504 | Status filters with counts; hidden ones fade to 12% | | Real |
| F-505 | Journeys highlight a path and fade the rest to 35% | Journey | Mock list |
| F-506 | Live tester badges on the node they are at (running or paused) | tester position | Real |
| F-507 | Pan by drag, zoom 40-200% by buttons, reset to fit | | Real; no wheel or pinch zoom |
| F-508 | Inspector: status, name, path, description | MapNode | Mock data |
| F-509 | Bugs on this node | findingIds | Mock |
| F-510 | "What testers did here", last 9, opens replay at that step | Event | Real, order wrong (C-13) |
| F-511 | "Send a tester here" prefills New session | node | Real |

## Settings

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-601 | Provider keys: Anthropic, OpenAI, Google, OpenRouter. Add, Replace, Cancel; last 4 shown | Provider | Mock store |
| F-602 | Ollama address, status, vision-model count | Provider | Mock |
| F-603 | Agent CLIs: path and sign-in for Claude Code, Codex CLI, OpenCode | AgentCli | Mock |
| F-604 | Locate a missing CLI | file picker | Label |
| F-605 | "Send fixes to" default agent | settings | Real |
| F-606 | Default testers 1/3/5 and budget $2/$5/$10 | settings | Not connected to the form |
| F-607 | Replays to verify 1/3/5 | settings | Not connected |
| F-608 | Local addresses only (default on) | settings | Not connected |
| F-609 | System notification for critical bugs, in background | settings | Not connected |
| F-610 | Recordings folder and disk use, Change | storage | Mock |
| F-611 | Keep recordings 7 days, 30 days, forever; accepted bugs exempt | settings | Not connected |
| F-612 | Record video | settings | Not connected; replay has no video |
| F-613 | Save request and response bodies | settings | Not connected; no body viewer |
| F-614 | Hide passwords and card numbers | settings | Not connected |
| F-615 | Theme, applies at once | settings | Real, not saved |
| F-616 | Reset panels | UI state | Real |
| F-617 | Shortcut list | | Real, incomplete |
| F-618 | Updates: version, check, download progress, restart to update; asks first while a session is active | desktop shell | Not in the design |

## Palette, toasts

| ID | Feature | Data | Prototype |
|---|---|---|---|
| F-701 | Palette: 11 commands, then bugs in this session, then all sessions | sessions, findings | Real, substring match |
| F-702 | Theme switch and "Export all bugs" from the palette | | Real |
| F-703 | Arrow keys, Enter, Esc, click outside | | Real; no scroll into view |
| F-704 | One toast at a time, 9 s, colour bar, one action, dismiss | | Real; a new one replaces the old |

## Implied, with no screen

| ID | Feature | Evidence |
|---|---|---|
| F-801 [I] | `probe` CLI: `run`, `verify <id>` | F-212, F-412 |
| F-802 [I] | `probe://` URL handler | F-417 |
| F-803 [I] | Start and health-check the app with the start command | F-203 |
| F-804 [I] | Independent verification runs | F-403, F-607 |
| F-805 [I] | Bug de-duplication; repeats do not create new bugs | `first` flag, M:418 |
| F-806 [I] | Map discovery and layout | F-501, F-503 |
| F-807 [I] | Retention clean-up | F-611 |
| F-808 [P] | Rename or delete a session, edit or remove a project, delete a key, clear storage | Absent |
| F-809 [P] | First-run setup and error screens | Absent |
