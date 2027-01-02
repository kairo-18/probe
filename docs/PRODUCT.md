# Probe: product

Probe is a local-first desktop app (macOS first) where developers launch autonomous AI testers against a web app or an Electron app. Testers explore, find bugs and record everything. Probe verifies each bug by replaying it, and the developer reviews, replays and exports it.

**User:** a developer running a web app locally who already pays for an AI subscription or has a model configured in OpenCode, PI, Claude Code or Codex.

**Promise:** no separate AI bill. Probe drives the harness the user already has, never reads its credentials, and never switches to paid usage by itself.

| In scope for v1 | Out of scope for v1 |
|---|---|
| Everything in [FEATURES.md](FEATURES.md) | Cloud sync, accounts, team features |
| OpenCode, PI, Claude Code and Codex harnesses | Antigravity and direct APIs as *testers* (the adapter allows them later) |
| Chromium, viewport emulation for tablet and phone. Android builds as a [preview](#android-preview) | Real devices, Firefox, WebKit, iOS apps, native apps other than Electron and the Android preview |
| Electron apps on macOS: a project folder or a packaged app, at one window size | Electron apps on Windows and Linux, saved users in desktop apps, menus and dialogs of the system |
| Apps reachable without login, with a sign-in the user saves once for each user of the app, or via pages a tester can sign in to with details in the instructions | Stored passwords, replays in which several users act, apps that keep the sign-in only in session storage |
| Self-signed macOS app that updates itself ([RELEASING.md](RELEASING.md)) | Windows and Linux releases |

**Differences from the approved design**

| Design | Built | Why |
|---|---|---|
| Model picker: Claude API, Claude Code, Codex, Ollama | Same control, listing models found in OpenCode, PI, Claude Code and Codex | Harness-first requirement |
| Wordmark whose "o" is a ring with a coral line | A mark beside the name: a path that forms a P, turns inward and ends in a coral point. Also the app icon, drawn in `apps/desktop/build/icon.svg` | The ring looked like a power button and said nothing about finding bugs |
| Settings "AI providers" with API keys | Same section, listing providers read from the harnesses with billing type. No key entry | Credentials stay in the harness |
| Settings "Agent CLIs" | OpenCode, PI, Claude Code and Codex status, path, Locate | Same layout |
| Dollar budget always shown | Dollars only for pay-per-use models. Others show tokens, cached input included, and the Budget slider becomes a token limit (1 to 50 million, default 10) | Contradiction C-10; long runs used a plan without any cap |
| Findings shows bugs only | Above the bugs, "What limited this run" lists where testers got stuck or did not look | "0 bugs" looked the same for a clean app and a stuck run |
| No updates | Settings has an Updates section, and "Restart to update" appears above Settings in the sidebar once a new version is downloaded | People who installed the app need a way to get fixes |
| New session has no sign-in | A Sign-in section below Target, with a row for each saved user. The user comes before the role of a tester in the plan and the live tabs | Without it, bugs behind a login fail to replay and SSO is out of reach. Apps with roles need testers that are different users at the same time |
| New session targets are a project, a new project or a URL | **Electron app** is a fourth choice, with a folder field and a note. Sign-in and Viewports are left out for it. Once tested, the app is a project like any other, of which only the name can be edited | Desktop apps are tested in windows of one size, by a new copy with an empty profile each |
| Testers are assigned from strategies and viewports | A Testers section with their number, and **Customize testers** for the name, role, strategy, viewport, user and task of each. Live and Replay have a **Tester details** line for a customized one | Teams want testers with different jobs in one run |
| Verification verdict | Interrupted and Verification error appear alongside the existing verdicts, with retry available | An incomplete replay cannot establish whether a bug still occurs |
| New session | Show target, sign-in, instructions and model in that order. The model is one line until **Change model**. Empty instructions offer starters. Advanced settings hold strategies, viewports and limits. Validation opens the relevant section and shows the error beside the field that receives focus. The terminal command has its own disclosure. | Most sessions keep their model. A warning beside Launch could scroll out of view when the form focused a field. |
| Live | Start with the dock closed unless saved. Reveal new console errors for the selected tester. Name tester controls and show step counts. | Keep the recording visible and distinguish local actions from session controls |
| Live after the run | A line on top sums up the run and leads to findings and recording. The message field is gone. Elsewhere in the app a message tells it, and in the background a system notification | A run ended without a word |
| Stop | Asks first, for one tester and for all | It cannot be undone, and it is next to Pause |
| All testers | More than three wrap into two rows. The tester that the timeline and controls belong to has an outline. A message can go to all | Six in one row left phones 50 px wide |
| Findings actions | **Check fix** replays a bug at any time. Export and Save regression check are under More. The screenshot enlarges, a request or console error leads to the recording, and the source position opens in the editor chosen in Settings | Checking was only offered after sending the bug to an agent |
| Verdict after a fix | `No longer reproduces` when a verified bug ran all its steps in every replay without showing. A stuck replay says `Replay blocked` and can show a masked screenshot of that step. Completed runs can be `Not reproduced` or `Intermittent`. When every replay shows the same bug earlier, the detail view also lists the shorter sequence | A fixed bug looked the same as one that never reproduced |
| Project page | The sidebar leads to all bugs of a project and to its regression checks, with a count of failing checks | Bugs of several runs were scattered, and a dialog had to stay open while checks ran |
| Sidebar menu | Right click, or "…": rename, rerun and delete a session, edit a project. Reruns are numbered | These were only in the command palette, or nowhere |
| Toasts | In the sidebar instead of over it. Only Critical and High bugs interrupt, counted in one toast | A run that found many bugs kept the corner covered |
| Live shows a step once it is over | A line above the page says what the tester does now ("Clicking Find sailings", "Thinking") and why, in its own words. The pointer travels to its target before the page changes, and rests there between steps. After 10 s without a step the line counts the wait for the model | About 94% of a run is the model deciding. A still picture looked stuck |
| Findings layout | Show Export all and Send all with the count of open and accepted bugs above both panes. Keep triage actions visible while scrolling and show expected and actual results above the screenshot. | Make the scope of bulk actions clear and keep decisions within reach while reviewing evidence |
| Findings | Filter verdicts separately from triage, highlight verified findings, and put individual export under More. Show run outcome with coverage, recording and rerun actions. | Separate confidence from severity and support recovery without launching automatically. A rerun keeps the sign-in choice, and asks for passwords again because they were never stored |
| Replay | Show the current action, compare adjacent screenshots, solo a tester track and preview steps on hover. Diamonds mark bugs. | Connect actions with visible consequences |
| Map | Count reached pages and scenarios apart, show the number of bugs on a page, and highlight unexplored targets. | Avoid suggesting that discovery is exhaustive |
| Layout | Below 1024px, Live and Map use drawers. Replay places its inspector beside or below the recording. Separate the findings list and detail when space is limited, and wrap compact session controls. Increase secondary contrast and log size in both themes. | Keep playback and session controls reachable in split windows |

## Regression checks

A previously verified finding offers **Save regression check** under More. Enter exact, visible text unique to the corrected outcome. **Regression checks** on the project page lists saved checks across sessions. **Run all** replays each once, in sequence, without a model, also while you look at something else. **Run** replays one. **Stop after this check** ends the sequence. Use test data because the original actions can write to the app.

- **Passed** means the original bug check no longer holds and the expected text is visible.
- **Bug present** means the original bug reproduced before any confirmed pass. **Returned** means it reproduced after a pass.
- **Needs review** means the replay was blocked, failed or could establish neither outcome.

While Probe is open, the page shows how many checks finished in a stopped or interrupted run. Rows skipped by that run label their previous verdict as **Earlier result**. After restarting Probe, **Latest saved results** summarizes each check’s last recorded verdict across runs.

Editing the expected text resets the result. Checks use the original session’s address and viewport, and run as the user that found the bug. Replays requiring masked values cannot be saved. Remove checks before deleting their source session or project.

## Bugs of a project

Every run reports its own findings. The project page lists each defect once: the same page, and the same checks or nearly the same title. Two reports of one run are never joined, because the testers confirmed that they are distinct.

| Standing | Meaning |
|---|---|
| New | Only the last finished run, or one still in progress, reported it |
| Still there | The last run reported it again |
| Not in last run | The last run did not report it. It may not have looked there |
| Gone | The latest replay, by Check fix or a regression check, no longer shows it |
| Returned | It was gone and was seen again |

## Android preview

Off unless Probe starts with `PROBE_ANDROID=1`, from a source checkout. It keeps its own data folder, so recordings of web apps stay apart. Web sessions work as before.

| Part | What it does |
|---|---|
| New session | **Platform** chooses the Android app. Give the APK and instructions for an AI tester, which finds its own way like on the web. Or write the exact steps and one check, which needs no model. Models that are billed per use are refused, because Android runs have no budget |
| Local servers | The app can use up to 5 TCP ports of this computer that the user names, as `localhost` or `10.0.2.2`. It reaches nothing else unless the internet is allowed. Probe checks that limit from inside the emulator before it installs the app. Replays and comparisons get the same ports, and need the servers to run. A **reset command** of the user puts the data of the servers back, and runs on this computer before every start of the app. Without one, a replay that starts with other data than the run gives no verdict. **An app that loads its code from such a server**, such as a React Native debug build, is tested with the code the server has at that moment. The digest of its APK does not cover that code, and Probe says so with the bug, the comparison and the saved check |
| Internet | Off unless **Allow internet** is switched on for the run. The app then reaches every public address. The local network and other ports of this computer stay closed, except for DNS lookups. What the tester does online is real: it is told not to buy, order, post or send anything, and it cannot tap a control that says delete, erase or close account, unless the instructions ask for it. Replays and comparisons get the internet too. A replay of the same build that starts with another first screen gives no verdict. The result lists the sites the emulator connected to, Google services included, with nothing of what was sent. The setting *Local addresses only* is about the web |
| Permissions | What the app asks for is granted before each start where Android allows that, also while someone signs in, because Android asks in a dialog that Probe does not read. What happens after *Don’t allow* is not tested |
| Sign-in | Someone signs in once in an emulator window, with a test account. Probe does not read, record or log that window. It then starts copies of the device to see that the sign-in lasts, and refuses one that works only once. Every start and every replay of a run as that user begins in the saved state. If the user names a text that shows the account, such as an email address, every start is checked for it, and recordings and models see `[account]` instead. Without one, Probe only checks that the app is signed in, and says so with each bug |
| Steps | Tap, hold, type, swipe and back. A swipe goes over the app or one row. Typing replaces what the field holds |
| Names | A control goes by its text, description or ID. One without any goes by what it stands beside, as in `checkbox beside Buy milk`, and several alike by number, as in `Edit [2 of 3]`, counted from the top |
| Checks | The whole text of one control, or whether some words are on the screen, also within a longer text. Nothing else is judged. When words are missing, an AI tester is asked once whether this is the right screen, and only a second check reports it |
| AI tester | Goes on after a mistake or a bug. The app starts again with cleared data after a bug, or when its state is unknown. Up to 5 bugs in a run |
| Live, Replay, Findings | As for the web, with frames of the app alone. No map, console or requests |
| Verification | Each bug is replayed from cleared data, without a model, and the result is watched for 20 s. A replay that gets stuck gives no verdict, and neither does one whose expected text was there before the last step |
| What limited this run | Failed checks after a tap, typing or Back that changed nothing, which cannot be replayed, buttons that did nothing more than once, controls that Probe would not use because they delete or sign out, and crashes. With either, the CLI exits with 2 instead of 0 |
| **Compare another build** | Replays a bug on a rebuilt APK with the same package and signer. The recorded bug does not change |
| Saved check | Keeps what the bug expected, and the last verdict with the digest of its build |

Not there yet: signing in with Google, several testers or users at once, physical devices, landscape and tablets, accented letters, and the packaged app. Screens with a password field, or a text that gives a password or card number, are not read or recorded. A control with something like an email address, token or long number is hidden as a whole, with everything inside it: testers see `[private text]`, and pictures are black there. It can be used by its ID and not be checked. A check for words that only a hidden control shows gives no verdict. Private text that an app spreads over separate controls, without one that holds all of it, is not recognized.
