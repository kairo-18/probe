# Design specification

Source: `probe-claude-design-output/Main.dc.html` (`M:` = line in that file). Reference images: `docs/design-reference/`.
Labels: **[O]** Observed in the design, **[I]** Inferred, **[P]** Proposed. A label on a heading covers the whole section unless a row overrides it.

## 1. Principles [I]

- Dense, quiet developer tool. Neutral greys carry the UI; colour means status only (live, bug, warning).
- One-pixel lines separate regions. Shadows appear only on the toast, palette and dialog.
- Recording marks ("ticks") are the signature motif: sidebar rows, tester tabs, replay lanes.
- Colour is always paired with a word, a shape or a height.

## 2. Colour tokens [O] (M:16-17)

Scope `.pb`; light theme is `.pb[data-theme=light]`. Default is dark.

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#18191B` | `#FAFAF9` | Main surface, dialogs, sticky table header |
| `--side` | `#131415` | `#F1F1EF` | Sidebar, launch plan, input fill |
| `--well` | `#0E0F10` | `#E3E3E0` | Browser stage, map canvas, code block |
| `--raise` | `#232528` | `#E6E6E3` | Hover, selected (`.on`), toast |
| `--line` | `#292B2F` | `#DEDEDA` | Region and row dividers |
| `--line2` | `#3D4046` | `#BFBFBA` | Control borders, scrollbar, resizer hover |
| `--tx` | `#ECECE9` | `#1A1B1D` | Primary text |
| `--tx2` | `#B3B5BA` | `#4A4D53` | Secondary text |
| `--tx3` | `#8F9299` | `#5F6269` | Metadata, times, hints |
| `--live` | `#74C7E5` | `#0A6786` | Running, tester activity, focus ring, user notes |
| `--bug` | `#FF8160` | `#B23A18` | Critical/High bug, failed path, console error, HTTP >= 400 |
| `--warn` | `#E3B45C` | `#7D5407` | Medium bug, paused, console warn, viewing-the-past, form error |
| `--btn` / `--btx` | `#ECECE9` / `#18191B` | `#1E1F22` / `#FAFAF9` | Primary button, checkbox, switch, slider |

Fixed colours outside the tokens:

| Value | Where |
|---|---|
| `rgba(8,9,10,.55)` | Palette and dialog backdrop, both themes |
| `#74C7E5` tester box, `#FF8160` bug box, `#121416` tag text | Overlay on the tested page, both themes |
| `#121416` on `var(--live)` | Map presence badge |

Severity: Critical and High `--bug`, Medium `--warn`, Low `--tx2`.
Tester status: running `--live`, paused `--warn`, done `--tx2`, stopped `--tx3`.

Measured text contrast across `bg`, `side`, `well`, `raise`:

| Theme | `tx` | `tx2` | `tx3` | `live` | `bug` | `warn` |
|---|---|---|---|---|---|---|
| Dark, lowest | 12.98 | 7.49 | 4.93 | 8.08 | 6.26 | 8.01 |
| Light, lowest | 13.40 | 6.59 | 4.75 | 4.95 | 4.65 | 5.20 |

- All text tokens pass 4.5:1.
- The map badge in light theme is 2.90:1 and fails. **[P]** Use `var(--btx)` text there.
- `--line2` control borders are 1.4 to 1.9:1, below 3:1 for control boundaries. **[P]** Keep the look; every control also has text or an icon.

## 3. Type [O]

| Role | Spec |
|---|---|
| UI base | 13px/1.45 IBM Plex Sans, fallback `'Segoe UI', sans-serif` |
| Mono `.m` | 11.5px IBM Plex Mono, tracking -.01em: times, URLs, counts, keys, code |
| New session headline | 26px / 1.2 / 600 / -.02em |
| Finding title | 21px / 1.25 / 600 / -.015em, `text-wrap: balance` |
| Settings title | 19px / 600 |
| Map page title | 17px / 600 |
| Dialog title | 16px / 600 |
| Wordmark | 15.5px / 600; the "o" is a circle with a `--bug` probe line (13x19 SVG) |
| Section heading `.h3`, breadcrumb h1 | 13px / 600 |
| Small label | 12px or 12.5px |
| Palette input | 14px |

- Weights used: 400, 500, 600.
- Fonts load from Google Fonts. **[P]** Bundle them; a local-first app must not fetch fonts.
- Bricolage Grotesque belongs to the sample app only.

## 4. Spacing, shape, size [O]

| Item | Value |
|---|---|
| Header, sidebar top, replay controls, list toolbars | 44px high |
| URL bar, timeline header | 38px |
| Buttons `.b`, `.g` | 28px; compact 24 or 26px; steer Send 32px; Launch 36px |
| Sidebar action rows | 30px; project row 28px |
| Inputs `.in` | 32px; settings key input 28px; palette 46px |
| Replay lane | 38px each, lane label column 92px |
| Gutters | 14px panes; 28px finding detail; 40px new session |
| Radii | 5 controls, 6 grouped lists and zoom, 7 toast, 9 dialogs, 4 checkbox and page nodes, 14 state nodes, 10 switch |
| Shadows | toast `0 8px 24px rgba(0,0,0,.3)`; overlays `0 24px 60px rgba(0,0,0,.45)` |
| Z-order | resizers 3, toast 20, palette and dialog 30 |

## 5. Component classes [O] (M:18-36)

| Class | Meaning |
|---|---|
| `.b` | Bordered button |
| `.b.p` | Primary button, one per decision area |
| `.g` | Ghost button, also tabs and segmented options |
| `.r` | Row button: hover fill only, layout set inline |
| `.on` | Selected: `--raise` fill, `--tx` text |
| `.i` | 16px icon |
| `.m` / `.e` | Mono text / single-line ellipsis |
| `.in` | Input or textarea |
| `.hx` / `.hy` | Column / row resizer, 7px target with -3px margins |
| `.seg` | Wrapping option group |
| `.lb` | Stacked label and field |
| `.fs`, `legend`, `.fb` | Form row: 104px legend, body `1 1 340px` |
| `.ck` | 16px checkbox box |
| `.sr` | Visually hidden |
| `table` rules | Sticky header, 4px 12px cells |
| `.nd` | Map node; **no CSS rule exists**, styling is inline |

Composite pieces to build as components **[I]**: TickStrip, TesterTab, BrowserStage (image, highlight box, crosshair, tag), TimelineRow, FindingRow, MapNode, Switch, SettingRow, Toast, Overlay.

### Tick strip [O]

| Event | Height | Colour |
|---|---|---|
| Action | 50% | `--tx3` |
| Observation | 25% | `--tx3` |
| First sighting of a bug | 100% | Severity colour |
| After the playhead (replay only, non-bug) | unchanged | `--line2` |

- `x = t / total`. Tick width 1.5px; 2px in replay lanes.
- Total: sidebar `max(60, clocks)`, tester tabs `max(150, clocks)`, replay `max(10, clocks)`.

### Browser stage overlay [O] (SkerryPage `renderVals`)

- Page scales to fit (`contain`), centred; top-aligned in the all-testers grid.
- Box is the target rect plus 6px; border `max(2, 1.8/scale)`; radius 8.
- Crosshair sits at 62% / 60% of the target. It is hidden for bugs.
- Tag is mono 600, about 11.5px on screen, below the box; above it if there is no room; clamped to the viewport.

## 6. Layout regions [O]

| Region | Default | Min | Max | Resize | Visibility |
|---|---|---|---|---|---|
| Sidebar | 248 | 200 | 380 | Drag, arrows (16px) | `[`, buttons |
| Right pane: Live timeline and Replay inspector share one width | 344 | 280 | 520 | Drag, arrows | `\` hides it in Live only |
| Bottom dock (Live) | 178 | 90 | 420 | Drag, up/down arrows | `]` in Live |
| Browser stage | rest | 160 high | | | |
| Map inspector | 296 | | | Fixed | Always |
| Findings list | `1 1 300px` | | | Wraps | |
| Finding detail | `999 1 540px` | | | Wraps | |
| Launch plan | `1 1 330px` | | | Wraps under the form | |
| Settings tabs | `0 1 200px` | | | Wraps | |
| App root | 100vh | 480 high | | | |

- Arrow keys move the divider in the arrow's direction.
- "Reset panels" restores 248 / 344 / 178 and shows all three.
- Sizes are not persisted. **[P]** Persist them.

## 7. Responsive rules [O]

| Condition | Behaviour |
|---|---|
| App width falls below 900 | Sidebar and Live right pane hide |
| App width returns to 900 or more | Both reopen, **even if the user had hidden them** |
| Header too narrow | Scrolls sideways; right controls clipped at 820 and 480 |
| Findings, New session, Settings narrow | Columns wrap and stack |
| Findings at 820 with the sidebar hidden | List stacks above the detail |
| Replay at 480 | Inspector stays 344, leaving 136 for the stage (unusable) |
| Map at 480 | Inspector stays 296, leaving 184 for the canvas (unusable) |

**[P]** Remember the user's own panel choice, separate from the automatic one. Set a desktop minimum window of about 820x560. Let the replay and map inspectors collapse below 900.

## 8. Iconography [O]

- Inline 16x16 SVG, stroke 1.4, round caps and joins, `currentColor`, no fill. No icon library.
- Icons: sidebar, search, plus, chevron, sliders, play, pause, stop, dock, right panel, globe, grid, previous, next, close, minus, check, circle, cross.
- Map status: check = tested, circle = unexplored, cross = failed.
- Map shape: square corners = page, rounded = state, dashed = unexplored.

## 9. Motion [O]

| Item | Behaviour |
|---|---|
| Highlight, crosshair, tag | `left/top .45s cubic-bezier(.3,.7,.2,1)`, `width/height .3s` |
| Panels, overlays, toasts, views | No transition |
| `prefers-reduced-motion` | Overlay transition off; replay does not autoplay from a bug |
| Reduced motion in the prototype | Also freezes the demo simulation. **[P]** Real live data must keep updating |

## 10. Copy tone [O]

- Plain sentences, sentence case, no exclamation marks. Short imperatives: "Find what breaks.", "Send a tester here".
- User-facing noun is **bug**; the tab is **Findings**. Agents are **testers** with first names.
- Say what happens next: "Stops at $5.00 or 10 minutes, whichever comes first."
- Errors tell the user what to do: "Choose at least one strategy."
- Empty states explain when content arrives.
- Observations are first person, in the tester's voice.
- Numbers: `m:ss`, `$0.00`, `1280 × 800` with a real multiplication sign, `142 ms`.
- Shortcut glyphs: `⌘` on macOS, `Ctrl ` elsewhere.

## 11. Accessibility

| Convention | Status |
|---|---|
| Landmarks and labels on nav, main, asides, sections | [O] |
| `role=tablist/tab` with `aria-selected`; `aria-pressed` toggles; `role=switch`; `role=checkbox` | [O] |
| Toast `role=status`; form error `role=alert`; dialogs `aria-modal` | [O] |
| 1.5px `--live` focus ring; palette input suppresses it | [O] |
| Stage is `role=img` with a text description; ticks are `aria-hidden` | [O] |
| Overlays focus the input on open and return focus to the root on close | [O] |

Defects found by running it, to fix in the build **[P]**:

| Defect [O] | Fix |
|---|---|
| Shortcuts do nothing until something inside the app has focus | Listen on `window` |
| Focus drops to `body` when the focused control unmounts (Stop, Stop all, picking a tester in the grid), and shortcuts then stop | Same fix, plus move focus deliberately |
| Tab leaves the open palette for the page behind | Trap focus, make the background inert |
| Arrow keys do not move between tabs; no `tabpanel` or `aria-controls` | Roving tabindex |
| Resizers are plain buttons with no value | `role=separator` with `aria-valuenow/min/max` |
| Palette has no listbox or active-descendant semantics | Combobox pattern |
| Stop and Stop all act at once with no confirmation | Keep; see IMPLEMENTATION-GAPS C-19 |

## 12. Platform chrome

- **[O]** `platform` prop: "macOS" shows three grey traffic lights in the sidebar header; "Windows / Linux" shows minimise, maximise and close at the header's right end. Both are decorative.
- **[O]** With the sidebar hidden on macOS the traffic lights vanish.
- **[P]** Use native traffic lights over a hidden title bar, keep their inset at the top left when the sidebar is hidden, and make both 44px headers draggable.
