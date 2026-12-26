# User flows and states

Labels: **[O]** Observed, **[I]** Inferred, **[P]** Proposed. Feature IDs refer to `FEATURES.md`; C-numbers to `IMPLEMENTATION-GAPS.md`.

## 1. Navigation model [O]

| View | Crumb | Reached by |
|---|---|---|
| Live | project / session | `1`, tab, palette, launch, sidebar click on a live or paused session |
| Replay | project / session | `2`, tab, "Replay from", map activity row |
| Findings | project / session | `3`, tab, bug toast, timeline bug card, map bug row, sidebar click on a finished session |
| Map | project / session | `4`, tab, palette |
| New session | Probe / New session | `N`, sidebar, palette, "Send a tester here" |
| Settings | Probe / Settings | `,`, sidebar, palette |

- All four session tabs work for any session, live or finished.
- Changing view clears the pinned step. Selected tester is shared by Live and Replay.
- There is no router, back stack or deep link in the prototype. `probe://<sessionId>?t=<seconds>` appears in exports.

## 2. Flows [O]

| ID | Flow | Steps |
|---|---|---|
| UF-01 | Launch | `N` → choose target → instructions → strategies, viewports, model, limits → review plan → Launch or `⌘↵` → Live, toast "N testers launched against host." |
| UF-02 | Watch | Pick a tester → stage, timeline and dock follow it → `G` for all testers → pick one to focus |
| UF-03 | Inspect a past step while live | Click a timeline step → stage, URL, console and network show that moment → "Viewing m:ss. Back to live", `Esc`, or click the step again |
| UF-04 | Steer | Type in "Tell Wren what to try next" → Send → note pinned under the current step, filter returns to All, toast "will take this into account after the current step" |
| UF-05 | Bug arrives | Toast "<Severity> bug found: <title>" + Review → Findings with that bug |
| UF-06 | Pause, resume, stop | Whole session (header, `Space`) or one tester (URL bar) |
| UF-07 | Replay | Play or scrub → pick lane → step through → inspect screenshots, tool call, console, network |
| UF-08 | Replay a bug | "Replay from m:ss" or `R` → right tester, 8 s before the bug, playing at 1× |
| UF-09 | Triage | `J`/`K` → `A` or `D` → next bug selected → Undo in toast |
| UF-10 | Fix with an agent | `S` → choose agent → edit prompt → Send → bug becomes Accepted, labelled "Sent to <agent>" |
| UF-11 | Export | `E` one bug, or Export all → Markdown, JSON or Playwright stub → edit → copy |
| UF-12 | Explore coverage | Map → filter by journey or status → node → open a bug, open an action in replay, or send a tester |
| UF-13 | Cover a gap | Map node → "Send a tester here" → New session prefilled: 1 tester, "Go to <place> and test it thoroughly…" |
| UF-14 | Configure | Settings section → change → applies at once, no Save except provider keys |

## 3. State machines

### 3.1 Tester status

Enum **[O]**: `running | paused | done | stopped`. Labels: Running, Paused, Finished, Stopped.

| From | Trigger | To |
|---|---|---|
| (launch) | Launch | `running` |
| `running` | Pause, Pause all, `Space` | `paused` |
| `paused` | Resume, Resume all, `Space` | `running` |
| `running`, `paused` | Stop, Stop all | `stopped` |
| `running` | Work finished | `done` |

- `done` and `stopped` are final: no pause, stop or steering controls.
- Second line of the tester tab: running = current action; paused = "Waiting for you to resume"; done and stopped = "Recording saved".
- **[I]** Pausing takes effect at a step boundary; the clock stops while paused.
- **[P]** Add `starting` and `failed` with a reason, and `endReason`: `completed | user_stopped | budget | time_limit | error`. The design has no visual for any of these.

### 3.2 Session status (derived from testers) [O]

| Condition | Sidebar label | Header |
|---|---|---|
| Any tester running | `live` in `--live` | Pause all, Stop all |
| None running, any paused | `paused` | Resume all, Stop all |
| All ended in this run | `now` | No run buttons |
| All ended earlier | Age: `3h`, `1d` | No run buttons |

- With a mix of running and paused, "Pause all" pauses the running ones. "Resume all" appears only when none are running.
- Elapsed = the longest tester clock. Spend = session total against budget.

### 3.3 Finding: two independent states

**Verification [O]**: `Not verified` ("seen once") → `Verifying` ("1 of 3 replays") → `Verified` ("3 of 3 replays").
**[I]** The setting "Replays to verify a bug" sets the total; every replay must reproduce. **[P]** The design has no state for a failed verification; keep `Not verified` with, for example, "1 of 3 replays".

**Triage [O]**: `open | accepted | dismissed`, plus "Sent to <agent>", which counts as accepted.

| From | Action | To |
|---|---|---|
| open | Accept / `A` | accepted |
| open | Dismiss / `D` | dismissed |
| open, accepted, dismissed | Send dialog confirmed | accepted + sent to agent |
| accepted or sent | Reopen / `A` | open (the sent label is lost) |
| accepted or sent | Dismiss / `D` | dismissed |
| dismissed | Reopen / `D` | open |
| dismissed | Accept / `A` | accepted |
| any | Undo in toast | previous state, bug reselected |

After marking, selection moves to the next bug in the list, else the previous.

**Fix loop [I]**: sent → agent changes code → Probe replays → result. The toast promises this. No state, badge or result screen exists.

### 3.4 Map node [O]

`unexplored | tested | failed`. State nodes tied to a bug go straight from unexplored to failed. Page nodes with bugs stay `tested`. An edge takes its target's status.

### 3.5 Replay

`paused ↔ playing` (`Space`). Pauses on seek, step, next bug, opening export, or reaching the end. Play at the end restarts from 0. Speeds 0.5, 1, 2, 4. During a live session the end keeps moving.

## 4. View states

| View | State | Shown |
|---|---|---|
| Sidebar | Project without sessions | "No sessions yet." [O] |
| Live | Following | "<name> is deciding what to do next" [O] |
| Live | Pinned | Amber "Viewing m:ss. Back to live" [O] |
| Live | Tester ended | Steer input and Send disabled [O] |
| Live | No console rows | Empty dock, no text [O]; add copy [P] |
| New | Invalid | One alert above Launch, cleared on any edit [O] |
| Replay | No bugs | Toast "No bugs in this recording yet." [O] |
| Findings | None found | "No bugs found yet. They appear here as testers confirm them." [O] |
| Findings | Open list empty | "Every bug has been reviewed." [O] |
| Findings | Other filter empty | "Nothing here yet." [O] |
| Findings | Export all, none | Toast "There are no bugs to export yet." [O] |
| Map | Unexplored node | "No tester has reached this page/state in this session." [O] |
| Palette | No match | "Nothing matches. Try a page name or a bug title." [O] |
| Dialog | Clipboard refused | Toast "The clipboard is blocked here. Select the text and copy it." [O] |
| Settings | CLI missing | "Not found on your PATH" + Locate [O] |

Missing from the design **[P]**: first run with no projects or keys, app not reachable, start command failed, provider error or rate limit, CLI signed out, limit reached, tester crashed, recording deleted by retention, loading states, offline.

Form errors, in check order **[O]**:
1. Choose at least one strategy.
2. Choose at least one viewport.
3. Write what the testers should do.
4. Name the new project.
5. Enter a full URL, such as http://localhost:3000.

## 5. Keyboard shortcuts [O]

Ignored while typing or with ⌘, Ctrl or Alt held, except the palette and launch.

| Key | Where | Action | In the settings list |
|---|---|---|---|
| `⌘K` or `Ctrl K` | Anywhere, also while typing | Open palette | Yes |
| `1` `2` `3` `4` | Anywhere | Live, Replay, Findings, Map | Yes |
| `N` | Anywhere | New session | Yes |
| `,` | Anywhere | Settings | Yes |
| `[` | Anywhere | Sidebar | Yes |
| `]` | Live | Console and network dock | Yes |
| `\` | Live | Timeline | Yes |
| `G` | Live | All testers | Yes |
| `Space` | Live | Pause or resume all (not while a button has focus) | Yes |
| `T` | Live, Replay | Next tester | Yes |
| `Space` | Replay | Play or pause (same exception) | Yes |
| `←` `→` | Replay | Previous, next step | Yes |
| `B` | Replay | Next bug across all testers, wraps | Yes |
| `J` `K` | Findings | Next, previous bug | Yes |
| `↓` `↑` | Findings | Same | **No** |
| `A` `D` | Findings | Accept, dismiss (toggle) | Yes |
| `S` `E` | Findings | Send to agent, export | Yes |
| `R` | Findings | Replay the bug | Yes |
| `Enter` | Findings | Nothing, though the button tooltip says Enter (C-01) | No |
| `⌘↵` or `Ctrl ↵` | New session | Launch | Yes |
| `Esc` | Anywhere | Close palette or dialog, else unpin | **No** |
| `↑` `↓` `Enter` | Palette | Move, run | **No** |
| Arrows | Focused divider | Resize 16px | In labels only |

Letters are matched in lower case, so Shift or Caps Lock disables them. **[P]** Match case-insensitively.
