# Evaluation

`pnpm eval --model <ref> [--runs n] [--clean]` runs three testers (exploratory, edge cases, responsive; desktop and phone; 5 minutes at most) on `fixtures/skerry`, a booking app with six seeded bugs.

**Scoring uses no AI judge.** Each verified finding is replayed against variants of the app with one bug fixed. If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug. `--clean` runs on the fully fixed app: verified findings there are false alarms or real, unseeded issues.

## Running the second benchmark

Use `pnpm eval --fixture market --model <ref>` and repeat with `--clean`. Skerry remains the default. Market has four routes and four independent defects involving a cart discount, postal code validation, draft recovery after browser Back, and asynchronous pagination with a filter. The fixture test exercises the buggy app, each individual fix and the clean app without a model.

Each completed run atomically replaces the results file with all completed rows, so a later failure preserves earlier runs. Each row identifies its fixture. Compare recall, precision, coverage, time and token usage within the same fixture. The duplicate count measures extra verified reports of an already attributed seeded bug. The duplicate rate divides that count by all verified reports and is null when none verified.

## Toolshop, a public site

`pnpm eval --fixture toolshop --model <ref> [--runs n] [--clean]` tests https://with-bugs.practicesoftwaretesting.com, a practice shop whose owner lists its bugs. `--clean` tests https://practicesoftwaretesting.com, the same shop without them. The site belongs to somebody else: one session at a time, made-up data, no demo accounts, no attacks. The run stops when the site is down.

- **Answer key.** `eval/toolshop/listOfBugs.md` is the owner's list at commit `7766cb7`. `answer-key.json` marks, with a reason each, the 31 of 94 bugs that are functional and visible in Chromium. Both were frozen before the first live run, and a test fails when either changes. At least 12 of the 31 need an account or a file upload, so recall cannot get near 100%.
- **Matching.** The two shops have different addresses, products and names, so a finding cannot be replayed on the clean one as on Skerry. A verified finding is matched by its page and by words that its title, its "actual" text and its checks must contain. The result quotes them. Each match is then read by a person or agent. Corrections, and real bugs that the owner does not list, go to `eval/toolshop/reviews.json` with the reason.
- **What counts.** Only distinct functional bugs of the list count as found. *Listed precision* is the share of verified findings that are any bug of the list. *Precision* also accepts real bugs that are not on it.
- **Time to first functional bug** runs from the request to launch until the replays have confirmed the bug. A run without one counts as the full time limit.
- **Bug guide.** The shop serves its own bug guide. Testers and replays cannot load it (`blockedPaths`), and a run in which one could is thrown away.
- Public addresses are allowed only in the temporary data folder of the evaluation. "Local addresses only" stays on in Probe.

## Time to the first verified bug, 2026-12-27

`pi:openai-codex/gpt-6-luna`, 3 testers, 5 minutes at most, 3 replays, one run at a time. Before = commit `7e8d6dc` (only the measuring was added), after = `cefc4ec`. **The goal was not fully reached: two of its quality conditions failed in the final set, and a third number is a point lower.**

| Measure | Before | After | Goal |
|---|---|---|---|
| Toolshop: median time to first functional bug | 29.7 s | 27.7 s | Goal: 60 s or less. Met, and it was met before |
| Toolshop: functional bugs per run | 1.4 | 2.0 | Met |
| Toolshop: precision | 11 of 11 (100%) | 13 of 16 (81%) | **Missed.** 3 false claims, from 0 |
| Toolshop: listed precision | 7 of 11 (64%) | 10 of 16 (63%) | **Missed** by one point |
| Toolshop: input tokens per run | 559 k | 419 k | Met |
| Toolshop, clean: false alarms | 1 | 0 | Met |
| Skerry: seeded bugs per run, of 6 | 2.5 | 2.0 | **Missed.** One bug fewer in two runs |
| Skerry: input tokens per run | 725 k | 269 k | Met |

`node eval/compare.ts` prints these tables from `eval/baselines/first-bug-2026-12-27/` and `eval/toolshop/reviews.json`. Whenever a verdict was in doubt, it counts as false, before and after alike. With a mild reading of the three (each mentions a real symptom), precision after is still below the 100% before.

### Every run

Before:

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| before-skerry-1 | 18.2 s | F3 F4 | 2, 0, 0 | 654 k | 122 |
| before-skerry-2 | 18.1 s | F2 F3 F4 | 3, 0, 0 | 796 k | 146 |
| before-toolshop-1 | 29.1 s | T43 T8 | 2, 1, 0 | 337 k | 55 |
| before-toolshop-2 | 25.9 s | T43 | 1, 2, 0 | 845 k | 97 |
| before-toolshop-3 | 38.7 s | T8 | 1, 1, 0 | 774 k | 90 |
| before-toolshop-4 | 29.7 s | T25 T43 T8 | 3, 0, 0 | 403 k | 60 |
| before-toolshop-5 | none (300 s) | none | 0, 0, 0 | 436 k | 63 |
| before-toolshop-clean-1 |  | none | 0, 0, 0 | 751 k | 86 |
| before-toolshop-clean-2 |  | none | 0, 0, 1 | 1305 k | 128 |

After:

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| after-skerry-1 | 29.2 s | F3 F4 | 2, 0, 0 | 345 k | 103 |
| after-skerry-2 | 35.1 s | F3 F4 | 2, 0, 0 | 193 k | 80 |
| after-toolshop-1 | 36 s | T25 T8 | 2, 1, 1 | 341 k | 90 |
| after-toolshop-2 | 27.7 s | T25 T43 T8 | 3, 0, 0 | 323 k | 78 |
| after-toolshop-3 | 51.5 s | T25 | 1, 0, 1 | 441 k | 103 |
| after-toolshop-4 | 25 s | T2 T43 T8 | 3, 1, 1 | 449 k | 110 |
| after-toolshop-5 | 25.9 s | T43 | 1, 1, 0 | 542 k | 136 |
| after-toolshop-clean-1 |  | none | 0, 0, 0 | 1111 k | 201 |
| after-toolshop-clean-2 |  | none | 0, 0, 0 | 729 k | 171 |

Trials on the way, each on different code (1 to 6 in order), so they do not count for either side. In trial 1 the model provider dropped the connection of two testers.

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| trial-1-skerry-1 | 28.8 s | F3 F4 F6 | 3, 0, 0 | 506 k | 118 |
| trial-1-toolshop-1 | 23.9 s | T43 | 1, 1, 0 | 573 k | 110 |
| trial-2-skerry-1 | 26.7 s | F3 F4 F6 | 4, 0, 0 | 1080 k | 182 |
| trial-2-toolshop-1 | 18.8 s | T2 T43 T8 | 3, 1, 0 | 929 k | 144 |
| trial-3-skerry-1 | 34.5 s | F2 F4 | 2, 0, 0 | 352 k | 117 |
| trial-3-toolshop-1 | 31 s | T43 T8 | 2, 1, 1 | 690 k | 135 |
| trial-4-skerry-1 | 32.4 s | F1 F3 F4 F6 | 6, 0, 0 | 726 k | 163 |
| trial-4-toolshop-1 | 24.4 s | T25 T40 T43 | 3, 0, 0 | 323 k | 81 |
| trial-5-toolshop-clean-1 |  | none | 0, 0, 0 | 439 k | 106 |
| trial-6-toolshop-1 | 34.7 s | T25 T8 | 2, 2, 0 | 431 k | 106 |
| trial-6-toolshop-2 | 23 s | T43 | 1, 0, 0 | 279 k | 76 |

These are 29 runs. The 30th and last was a `probe run` on Skerry, to see its output. No run was left out, no site refused a request, and no tester got the bug guide, used a demo account or created an account.

### Where the time to the first bug goes

Mean seconds of the runs that found one, as matched by the script (before: 4 runs, after: 5).

| Part | Before | After |
|---|---|---|
| Startup: harness, browser, model session | 2.4 | 2.3 |
| Model turns | 15.8 | 14.5 |
| Browser actions | 1.2 | 1.4 |
| Network | 2.8 | 2.2 |
| Verification, 3 replays one after the other | 8.8 | 7.4 |

Model turns are the largest part, and most turns were wasted on refusals: Probe refused 21 of 33 bug reports before, and 9 of 25 after.

### What limits it

- **Two runs on Skerry and five on Toolshop are few.** One bug more or less decides a condition. The four trials and two final runs with the new code found 3, 3, 2, 4, 2 and 2 of 6 bugs on Skerry, the two runs before found 2 and 3: this says neither better nor worse.
- **False claims about a stated limit.** All three come from one product that allows "only one per customer". The model expects a violation, sees none, and reports one with a check that proves something else. The replays confirm the check, not the claim.
- **Testers stop early.** Runs end after 80 to 124 s of 300, and Skerry now uses 37% of the tokens it did. There is room to test more.

### What to try next

1. Refuse a report whose checks were all true before the last action already, unless the report says that the action did nothing. This would have stopped one of the three false claims.
2. Ask a tester once to go on when it finishes with most of its time and pages left. It should raise recall within the old token use.
3. Measure Skerry with 10 runs a side. It is local and costs little, and only then can recall be compared.
4. Start replays 2 and 3 together after the first one succeeded. It would save about 2 to 3 s, but needs care with apps that share state between visitors.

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
| Error messages faded before the model answered, so correct reports were refused as false | `textVisible` also accepts what the page showed right after the last action. The replays still have to see it | Refused reports on Toolshop: 9 of 25, from 21 of 33 |
| A reproduction began at the cart, which is empty in a fresh browser: 0 of 3 replays | When the first replay does not show the bug, everything since the first page is replayed instead, again with the full number of replays. Requests count from the first reported step only | Not measured alone |
| Checks such as "the cell with $0.00" fitted 12 elements | The check is pinned to the element for which it holds, and refusals name the real text | Part of the refusals above |
| Every turn repeated about 4,000 tokens (estimated) of tool schemas and rules, and pages named the same thing up to three times | Flat schemas without limits, remark rule once, no repeated text, long option lists cut, old pages shortened (PI) | Fixed part 1,900 tokens (measured). Input tokens per run: 25% fewer on Toolshop, 63% fewer on Skerry |
| Forms took one turn per field, and three testers repeated the same test | Several `type` calls in one turn, and testers hear at once what others reported | Not measured alone |
| A dropped connection to the model ended two testers | PI repeats the turn first | No tester was lost since |
