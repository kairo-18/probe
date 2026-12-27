# Evaluation

`pnpm eval --model <ref> [--runs n] [--clean]` runs three testers (exploratory, edge cases, responsive; desktop and phone; 5 minutes at most) on `fixtures/skerry`, a booking app with six seeded bugs.

**Scoring uses no AI judge.** Each verified finding is replayed against variants of the app with one bug fixed. If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug. `--clean` runs on the fully fixed app: verified findings there are false alarms or real, unseeded issues.

## Running the second benchmark

Use `pnpm eval --fixture market --model <ref>` and repeat with `--clean`. Skerry remains the default. Market has four routes and four independent defects involving a cart discount, postal code validation, draft recovery after browser Back, and asynchronous pagination with a filter. The fixture test exercises the buggy app, each individual fix and the clean app without a model.

Each completed run atomically replaces the results file with all completed rows, so a later failure preserves earlier runs. Each row identifies its fixture. Compare recall, precision, coverage, time and token usage within the same fixture. The duplicate count measures extra verified reports of an already attributed seeded bug. The duplicate rate divides that count by all verified reports and is null when none verified.

## Baseline, 2026-12-26

| Harness and model | Seeded bugs found | Precision | Duplicates | Pages reached | Time | Input tokens (mostly cached) |
|---|---|---|---|---|---|---|
| OpenCode, `opencode-go/glm-5.3-flash` | 5 of 6, 5 of 6 | 100%, 100% | 1, 0 | 100% | 3.6 to 4.7 min | 4.7 M to 5.7 M |
| PI, `openai-codex/gpt-6-luna` | 3 of 6, 2 of 6, 3 of 6 | 100%, 100%, 100% | 0 | 90 to 100% | 1.5 to 2 min | 0.6 M to 1.0 M |

Later the same day, after the changes in the last three rows of the table below (same model, runs in parallel):

| PI, `openai-codex/gpt-6-luna` | Seeded bugs found | Precision | Pages reached | Input tokens |
|---|---|---|---|---|
| Before, 2 runs | 2, 2 of 6 | 100%, 100% | 90 to 100% | 0.5 M to 0.6 M |
| After, 3 runs | 4, 4, 3 of 6 | 100% each | 80 to 90% | 0.5 M to 0.6 M |
| After, clean app, 1 run | 0 verified findings | | 90% | 1.0 M |

| Clean app | Verified findings | Notes |
|---|---|---|
| PI, 2 runs | 0, 0 | One false claim was made; its replays failed 0 of 3, so it stayed "Not verified" |
| OpenCode, 1 run | 2 | Both real gaps in the fixture (card checksum, no hint at the 9-adult limit), since fixed |

Raw results: `eval/baselines/`. In `oc-glm-3` the infants bug is labelled F5 because its reproduction passes through both bugs; its check is F6. The scorer now resolves this by title.

## Read these numbers with care

- **The historical baseline covers only Skerry.** Prompts and rules are generic, but they were improved by looking at runs on Skerry. Market has no live-model baseline yet.
- One to three runs per setup. Results vary between runs.
- OpenCode and PI ran different models, so this does not compare the harnesses.
- The runs span small changes to the engine and the fixture. `oc-glm-2` predates the improved refusal messages.
- F5 (state lost after browser Back) was not found on its own by any baseline run.

## What the evaluation changed

| Seen in runs | Change | Effect |
|---|---|---|
| Checks like "reached the next page" verified but did not show the bug: precision 50% | Refuse checks that cannot isolate a bug | 100% in every later run that reported bugs |
| Double booking found but tied to a generated reference: 0 of 3 replays | Refuse generated IDs, suggest a request count | Verified 3 of 3 |
| A refused report made a small model give up: one run found nothing | Refusals name the false check and suggest one that holds; Probe flags blank pages and uncaught errors | 2 to 3 bugs per run |
| The same bug reported twice in other words | Ask the tester to confirm similar reports are distinct | One duplicate in the six later runs on the buggy app |
| Phone testers met a covered button twice, then finished without a word | A control covered twice is a symptom: `finish` is refused once while it is unreported | Covered button (F3) reported in 3 of 3 runs, from 1 of 3 |
| Testers were told to start on a different page than the others | Removed again | Recall fell to 1, 1 and 2 of 6 with it |
| In two real sessions 19% of the steps pressed the same key as the step before, at about 2 s each | `press_key` takes `until` and `times` | Reaching a control 14 stops away: 3, 4 and 3 steps in 4.1, 5.9 and 4.2 s, from 16 to 17 steps and 23.3 s (3 runs each, `gpt-6-luna`). With `times` alone the model overshot: 5 to 7 steps. Skerry hardly needs the keyboard |
| On a real canvas app, a third of all actions pressed Tab because canvas nodes had no ref | Keep refs for canvas nodes, options and hand-cursor elements | Not measured here: Skerry has no canvas |
| On the same canvas app, all 10 `select_option` calls failed: custom dropdowns, stale refs and an option that did not exist | Open custom dropdowns, and name the options when one is missing | A task with one native and one custom dropdown: 3 steps and 3.4 s, from 6 steps and 8.2 s (3 runs each, `gpt-6-luna`). Skerry has native selects only: 3, 3 and 3 of 6 bugs, from 2, 2 and 2, and no false alarm on the clean app |
| In an app with roles, a member opened a page for admins and reported it, but a reproduction of one step could not be verified | Compare a single opened page with the start page; use a new account for each replay of a sign-up; count matches that the actions add to old data | On a small app with two roles: 2 of 3 findings verified, from 0 of 4 (2 runs each, `gpt-6-luna`). The third started among old data, and the counting was added after that run. Skerry: 2 and 3 of 6 bugs, from 4 and 1, precision 100%, and nothing reported on the clean app before or after |
