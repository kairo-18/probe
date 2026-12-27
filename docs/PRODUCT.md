# Probe: product

Probe is a local-first desktop app (macOS first) where developers launch autonomous AI testers against a web app. Testers explore, find bugs and record everything. Probe verifies each bug by replaying it, and the developer reviews, replays and exports it.

**User:** a developer running a web app locally who already pays for an AI subscription or has a model configured in OpenCode or PI.

**Promise:** no separate AI bill. Probe drives the harness the user already has, never reads its credentials, and never switches to paid usage by itself.

| In scope for v1 | Out of scope for v1 |
|---|---|
| Everything in [FEATURES.md](FEATURES.md) | Cloud sync, accounts, team features |
| OpenCode and PI harnesses | Codex, Claude Code, Antigravity, direct APIs as *testers* (the adapter allows them later) |
| Chromium, viewport emulation for tablet and phone | Real devices, Firefox, WebKit, native apps |
| Apps reachable without login, with a sign-in the user saves once for each user of the app, or via pages a tester can sign in to with details in the instructions | Stored passwords, replays in which several users act, apps that keep the sign-in only in session storage |
| macOS packaging (unsigned) | Signing, notarization, auto update |

**Differences from the approved design**

| Design | Built | Why |
|---|---|---|
| Model picker: Claude API, Claude Code, Codex, Ollama | Same control, listing models found in OpenCode and PI | Harness-first requirement |
| Settings "AI providers" with API keys | Same section, listing providers read from the harnesses with billing type. No key entry | Credentials stay in the harness |
| Settings "Agent CLIs" | OpenCode and PI status, path, Locate | Same layout |
| Dollar budget always shown | Dollars only for pay-per-use models. Others show tokens, cached input included, and the Budget slider becomes a token limit (1 to 50 million, default 10) | Contradiction C-10; long runs used a plan without any cap |
| Findings shows bugs only | Above the bugs, "What limited this run" lists where testers got stuck or did not look | "0 bugs" looked the same for a clean app and a stuck run |
| New session has no sign-in | A Sign-in section below Target, with a row for each saved user. The user comes before the role of a tester in the plan and the live tabs | Without it, bugs behind a login fail to replay and SSO is out of reach. Apps with roles need testers that are different users at the same time |
| Verification verdict | Interrupted and Verification error appear alongside the existing verdicts, with retry available | An incomplete replay cannot establish whether a bug still occurs |
| New session | Start with model availability and a URL when no project exists. Expand advanced settings for strategies, viewports and limits. The terminal command has its own disclosure. | Keep setup short and show the target, duration and usage before launch |
| Live | Start with the dock closed unless saved. Reveal new console errors for the selected tester. Name tester controls and show step counts. | Keep the recording visible and distinguish local actions from session controls |
| Live shows a step once it is over | A line above the page says what the tester does now ("Clicking Find sailings", "Thinking") and why, in its own words. The pointer travels to its target before the page changes, and rests there between steps. After 10 s without a step the line counts the wait for the model | About 94% of a run is the model deciding. A still picture looked stuck |
| Findings | Filter verdicts separately from triage, highlight verified findings, and put individual export under More. Show run outcome with coverage, recording and rerun actions. | Separate confidence from severity and support recovery without launching automatically. A rerun keeps the sign-in choice, and asks for passwords again because they were never stored |
| Replay | Show the current action, compare adjacent screenshots, solo a tester track and preview steps on hover. Diamonds mark bugs. | Connect actions with visible consequences |
| Map | Count reached pages among known pages, distinguish scenarios and highlight unexplored targets. | Avoid suggesting that discovery is exhaustive |
| Layout | Use drawers below 1024px, separate the findings list and detail when space is limited, and wrap compact session controls. Increase secondary contrast and log size in both themes. | Keep controls reachable in split windows |

## Regression checks

A previously verified finding offers **Save regression check**. Enter exact, visible text unique to the corrected outcome. The project sidebar’s **Regression checks** dialog lists saved checks across sessions. **Run all** replays each once, in sequence, without a model. Closing the dialog stops after the current replay. Use test data because the original actions can write to the app.

- **Passed** means the original bug check no longer holds and the expected text is visible.
- **Bug present** means the original bug reproduced before any confirmed pass. **Returned** means it reproduced after a pass.
- **Needs review** means the replay was blocked, failed or could establish neither outcome.

While Probe is open, reopening the dialog shows how many checks finished in a stopped or interrupted run. Rows skipped by that run label their previous verdict as **Earlier result**. After restarting Probe, **Latest saved results** summarizes each check’s last recorded verdict across runs.

Editing the expected text resets the result. Checks use the original session’s address and viewport, and run as the user that found the bug. Replays requiring masked values cannot be saved. Remove checks before deleting their source session or project.
