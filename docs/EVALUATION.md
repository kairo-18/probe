# Evaluation

`pnpm eval --model <ref> [--runs n] [--clean]` runs three testers (exploratory, edge cases, responsive; desktop and phone; 5 minutes at most) on `fixtures/skerry`, a booking app with six seeded bugs.

**Scoring uses no AI judge.** Each verified finding is replayed against variants of the app with one bug fixed. If it stops reproducing when F3 is fixed, it is F3. If it still reproduces with everything fixed, it is not a seeded bug. `--clean` runs on the fully fixed app: verified findings there are false alarms or real, unseeded issues.

## Running the second benchmark

Use `pnpm eval --fixture market --model <ref>` and repeat with `--clean`. Skerry remains the default. Market has four routes and four independent defects involving a cart discount, postal code validation, draft recovery after browser Back, and asynchronous pagination with a filter. The fixture test exercises the buggy app, each individual fix and the clean app without a model.

Each completed run atomically replaces the results file with all completed rows, so a later failure preserves earlier runs. Each row identifies its fixture. Compare recall, precision, coverage, time and token usage within the same fixture. The duplicate count measures extra verified reports of an already attributed seeded bug. The duplicate rate divides that count by all verified reports and is null when none verified.

## Toolshop, a public site

`pnpm eval --fixture toolshop --model <ref> [--runs n] [--clean]` tests https://with-bugs.practicesoftwaretesting.com, a practice shop whose owner lists its bugs. `--clean` tests https://practicesoftwaretesting.com, the same shop without them. The site belongs to somebody else: one session at a time, made-up data, no demo accounts, no attacks. The run stops when the site is down.

- **Answer key.** `eval/toolshop/listOfBugs.md` is the owner's list at commit `7766cb7`. `answer-key.json` marks, with a reason each, the 31 of 94 bugs that are functional and visible in Chromium. Both were frozen before the first live run, and a test fails when either changes. The licence of the list forbids publishing copies, so neither file is in the repository: they are kept where the evaluation ran, and the test is skipped elsewhere. At least 12 of the 31 need an account or a file upload, so recall cannot get near 100%.
- **Matching.** The two shops have different addresses, products and names, so a finding cannot be replayed on the clean one as on Skerry. A verified finding is matched by its page and by words that its title, its "actual" text and its checks must contain. The result quotes them. Each match is then read by a person or agent. Corrections, and real bugs that the owner does not list, go to `eval/toolshop/reviews.json` with the reason.
- **What counts.** Only distinct functional bugs of the list count as found. *Listed precision* is the share of verified findings that are any bug of the list. *Precision* also accepts real bugs that are not on it.
- **Time to first functional bug** runs from the request to launch until the replays have confirmed the bug. A run without one counts as the full time limit.
- **Bug guide.** The shop serves its own bug guide. Testers and replays cannot load it (`blockedPaths`), and a run in which one could is thrown away.
- Public addresses are allowed only in the temporary data folder of the evaluation. "Local addresses only" stays on in Probe.

## Probe tests a copy of itself, 2026-12-28

`pnpm eval --fixture probe --model <ref> --minutes 10 --strategy exploratory,functional,edge-cases` runs three testers on a copy of Probe's desktop app with 8 seeded bugs. How the copy is kept apart: [ARCHITECTURE.md](ARCHITECTURE.md), "Desktop apps under test". The bugs are in `eval/self-test/seeded-bugs.ts`. They were frozen before the first live run; a test fails when the file changes, or when a prompt or tool text names one.

**Proof without a model.** `node eval/self-test/verify-seeds.ts` replays a reference reproduction of each bug on the buggy copy and on a copy with only that bug fixed: **10 of 10 with the bug and 0 of 10 without it, for all 8**.

**Live runs**, `opencode:opencode-go/deepseek-v4.1-flash`, 3 testers, 10 minutes, 3 replays, one session at a time. A finding is matched by replaying it on 8 copies with one bug fixed each. What matched none was read by hand, and compared with the code.

| Run | Seeded bugs, of 8 | Verified: seeded, real and not seeded, false | Not verified | Input tokens | Steps |
|---|---|---|---|---|---|
| Trial | P1 P2 P7 | 3, 0, 0 | 4 | 12.2 M | 547 |
| Set 1, run 1 | P1 P2 P3 P7 | 4, 0, 0 | 1 | 10.6 M | 542 |
| Set 1, run 2 | P1 P2 P3 P6 P7 | 5, 2, 1 | 1 | 16.1 M | 623 |
| Set 1, run 3 | P2 P7 P8 | 3, 0, 1 | 3 | 15.4 M | 650 |
| Set 2, run 1 | P1 P2 P3 P7 P8 | 5, 1, 0 | 1 | 12.8 M | 560 |
| Set 2, run 2 | P1 P2 P3 P6 P7 | 5, 0, 1 | 0 | 16.6 M | 635 |
| Set 2, run 3 | P1 P2 P3 P7 | 4, 1, 0 | 2 | 16.1 M | 614 |

| | Set 1 | Set 2 (final code) | Goal |
|---|---|---|---|
| Seeded bugs per run | 4.0 | **4.7** | 4 |
| Verified findings that are real | 14 of 16 (88%) | **16 of 17 (94%)** | 90% |

Set 1 missed the goal for precision, so the code was changed and three new runs were made. Read set 2 with that in mind: it is three runs, and one more false claim would have made it 88%. P4 was never reported, P5 once, in a sequence too long to replay.

The script counts differently in two places, corrected by hand: in set 1, run 2 it matched a finding about a start command with P3, and in run 3 it matched the finding about Undo with P1, because its title has both words. The false claims: the map does not filter (it fades what is filtered out), the list of shortcuts has no key for Settings (Probe had left the comma out of the page text), and Esc does not close Settings (it closes dialogs).

**What the runs changed**, for desktop apps only:

| Seen | Change | Effect |
|---|---|---|
| Correct reports ended as "Not verified": replays of 50 to 134 actions got stuck on a step that the bug did not need | A report after more than 20 actions is sent back once, with the request to open again and do only what is needed. A wait whose text has passed does not stop a replay | Reproductions of 2 to 18 actions, from up to 147. No finding got stuck in set 2 |
| A filter was reported as broken because faded elements look unchanged in the page text | Such an element is refused as proof | Not seen again |
| A key was reported as missing because lone punctuation is left out of the page text | It stays, in desktop apps | Not seen again |

**Bugs of Probe itself** that the testers found. They are not fixed:

1. **Next bug** in Replay skips a bug that is less than half a second after the current one (`nextBug` in `apps/desktop/src/lib/select.ts`). With bugs at 0:03 and 0:03 it never shows one of them.
2. In Replay, the position slider rounds the time and the clock cuts it off, so a screen reader can say 0:03 while the clock shows 0:02 (`Scrubber` in `RecordingLanes.tsx`).
3. **New project** accepts a start command without a folder. The command then never runs, and nothing says so (`ensureReady` in `project-servers.ts`).

A fourth came up while reading a false claim: Probe leaves text that is only punctuation out of what testers read, on sites still (`DECORATION` in `compact-snapshot.ts`).

**Second app.** `fixtures/jot`, a notes app of one page with a preferences window and system dialogs, has three seeded bugs. One run of `pnpm probe run --electron fixtures/jot` with 2 testers verified all three, and a fourth finding that is real: a fast double click on Add note adds the note and also says "Write something first."

**Web testing** was not evaluated again. Its prompts and rules are the same, and its tests pass. 9 of the 12 live runs that were allowed were used: the seven above, Jot, and one started from New session.

## DeepSeek v4.1 Flash through OpenCode, 2026-12-28

`opencode:opencode-go/deepseek-v4.1-flash`, 3 testers, 5 minutes, 3 replays, one session at a time. Before = commit `71a0511`, after = `7806ff8`. Every verified finding was read by hand; `reviews.json` in the folder of the results has each correction with its reason.

| Measure | Before | After | Reading |
|---|---|---|---|
| Toolshop: median time to first functional bug | 25.1 s | 28 s | Same: 3 s in 4 runs. Goal of 60 s met |
| Toolshop: functional bugs per run | 5.8 | 7.8 | **Better** |
| Toolshop: precision | 43 of 44 (98%) | 55 of 56 (98%) | Same |
| Toolshop: listed precision | 32 of 44 (73%) | 39 of 56 (70%) | Same: the new code reports more real bugs that the owner does not list |
| Toolshop: input tokens per run | 7905 k | 5875 k | **26% fewer** |
| Toolshop, clean: false alarms | 1 of 2 (50%) | 0 of 3 (0%) | Better, but only 1 run after and 2 before |
| Skerry: seeded bugs per run, of 6 | 3.8 | 4.2 | Slightly better |
| Skerry: precision | 25 of 28 (89%) | 26 of 31 (84%) | Slightly lower: 5 false claims in 6 runs, from 3 |
| Skerry: input tokens per run | 5283 k | 4524 k | **14% fewer** |

`node eval/compare.ts eval/baselines/deepseek-2026-12-28` prints these tables. The number of runs was decided on the way: Skerry went from 4 to 6 a side because it was the measure in doubt. Clean runs of the final code: one on the shop, none on Skerry, because the user ended the evaluation there. The version before (`trial-b`) had one clean Skerry run without a false alarm.

Measured before this branch was merged with the work on several users and saved checks. The two touch the same rules for checks and replays, and the merged code was tested but not evaluated again.

### Every run

Before:

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| before-skerry-1 | 47.3 s | F2 F3 F4 F6 | 4, 0, 0 | 5872 k | 378 |
| before-skerry-2 | 106.8 s | F2 F3 F4 | 3, 1, 0 | 5552 k | 365 |
| before-skerry-3 | 53.9 s | F2 F3 F4 F6 | 4, 0, 0 | 5374 k | 356 |
| before-skerry-4 | 50.7 s | F2 F3 F4 F6 | 4, 1, 0 | 6012 k | 378 |
| before-skerry-5 | 44.2 s | F2 F3 F4 F6 | 4, 0, 3 | 6365 k | 421 |
| before-skerry-6 | 43.2 s | F2 F3 F4 F6 | 4, 0, 0 | 2523 k | 245 |
| before-skerry-clean-1 |  | none | 0, 0, 0 | 5717 k | 360 |
| before-toolshop-1 | 33.3 s | T2 T29 T40 T52 T8 | 7, 4, 0 | 7458 k | 315 |
| before-toolshop-2 | 20.7 s | T2 T29 T40 T43 T52 T8 | 9, 3, 1 | 7817 k | 342 |
| before-toolshop-3 | 22.4 s | T2 T29 T40 T43 T52 T8 | 7, 1, 0 | 8017 k | 329 |
| before-toolshop-4 | 27.8 s | T2 T29 T40 T43 T52 T8 | 9, 3, 0 | 8330 k | 339 |
| before-toolshop-clean-1 |  | none | 0, 0, 0 | 7594 k | 327 |
| before-toolshop-clean-2 |  | none | 0, 1, 1 | 7659 k | 358 |

After. `after-toolshop-frozen` is shown but not counted, see below:

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| after-skerry-1 | 27.4 s | F2 F3 F4 F6 | 4, 1, 2 | 4549 k | 407 |
| after-skerry-2 | 63 s | F2 F3 F4 F6 | 4, 0, 1 | 4526 k | 408 |
| after-skerry-3 | 33.4 s | F2 F3 F4 F6 | 4, 0, 1 | 4436 k | 393 |
| after-skerry-4 | 70 s | F1 F2 F3 F4 F6 | 5, 0, 0 | 4736 k | 410 |
| after-skerry-5 | 69.1 s | F2 F3 F4 F6 | 4, 0, 0 | 3907 k | 354 |
| after-skerry-6 | 26.4 s | F2 F3 F4 F6 | 4, 0, 1 | 4991 k | 419 |
| after-toolshop-1 | 18.7 s | T2 T25 T29 T3 T40 T43 T52 T60 T8 | 12, 4, 1 | 5832 k | 416 |
| after-toolshop-2 | 28.5 s | T2 T25 T29 T3 T40 T43 T52 T8 | 9, 6, 0 | 5936 k | 431 |
| after-toolshop-3 | 37.5 s | T2 T29 T40 T43 T52 T60 T8 | 9, 4, 0 | 6284 k | 426 |
| after-toolshop-4 | 27.5 s | T2 T25 T29 T40 T43 T52 T8 | 9, 2, 0 | 5448 k | 417 |
| after-toolshop-clean-1 |  | none | 0, 3, 0 | 3767 k | 339 |
| after-toolshop-frozen | 27.7 s | T2 T25 T29 T40 T43 T52 T8 | 8, 1, 0 | 4069 k | 382 |

Trials of earlier versions, which count for neither side: `trial-a` = `bf4258b`, `trial-b` = `6846b2a`. `trial-b-skerry-2` and `trial-b-toolshop-4` were frozen.

| Run | First functional bug | Functional bugs | Verified: listed, unlisted, false | Input tokens | Steps |
|---|---|---|---|---|---|
| trial-a-skerry-1 | 43.7 s | F2 F3 F4 F6 | 5, 0, 2 | 4329 k | 385 |
| trial-a-skerry-2 | 98.8 s | F2 F3 F4 F6 | 4, 0, 1 | 4160 k | 390 |
| trial-a-toolshop-1 | 22.2 s | T2 T25 T29 T40 T52 T8 | 7, 3, 0 | 2879 k | 307 |
| trial-a-toolshop-2 | 36.7 s | T2 T25 T29 T40 T43 T52 T8 | 9, 2, 0 | 4288 k | 360 |
| trial-a-toolshop-clean-1 |  | none | 0, 3, 0 | 4726 k | 390 |
| trial-b-skerry-1 | 50.6 s | F2 F4 F6 | 3, 0, 1 | 4415 k | 401 |
| trial-b-skerry-2 | 34.4 s | F3 | 1, 0, 0 | 354 k | 97 |
| trial-b-skerry-3 | 96.8 s | F2 F3 F4 F5 | 4, 0, 1 | 4092 k | 383 |
| trial-b-skerry-4 | 88.6 s | F2 F3 F4 | 3, 1, 1 | 4497 k | 389 |
| trial-b-skerry-clean-1 |  | none | 0, 1, 0 | 4650 k | 393 |
| trial-b-toolshop-1 | 33.9 s | T2 T25 T29 T3 T40 T43 T47 T52 T8 | 12, 4, 0 | 5840 k | 392 |
| trial-b-toolshop-2 | 28.3 s | T2 T29 T40 T43 T52 T8 | 7, 3, 0 | 5838 k | 410 |
| trial-b-toolshop-3 | 23.7 s | T2 T25 T29 T3 T40 T43 T52 T8 | 11, 6, 0 | 5843 k | 443 |
| trial-b-toolshop-4 | 41.1 s | T2 T40 T43 T8 | 6, 1, 0 | 831 k | 118 |
| trial-b-toolshop-clean-1 |  | none | 0, 3, 1 | 5308 k | 409 |
| trial-b-toolshop-clean-2 |  | none | 0, 1, 0 | 5197 k | 415 |

### What limits it

- **The rate limit of the provider.** OpenCode Go refuses requests when three testers work fast. OpenCode repeats them with growing pauses, which can last until the end: three sessions stood still that way. A session counts as frozen when no tester did a step in its last minute; it is then repeated. In the final runs a tester still waited up to 88 s. Three sessions at a time do not work at all.
- **Guessed rules.** The false claims on Skerry are mostly rules that the app does not state, such as nine passengers in all where it says "9 at most" for each kind. Asking for a quote in `expected` did not end this.
- **The first bug is not found faster.** Skerry's median is 48 to 49 s before and after.
- **DeepSeek uses the whole time limit**, so the advice for testers that finish early hardly matters with it. It was made for `gpt-6-luna`, with which only two runs were completed before the plan limit: 3 and 2 of 6 bugs on Skerry.

### What to try next

1. Two testers instead of three on OpenCode Go: fewer refusals may mean more steps for each.
2. Shorten what the model itself wrote in old turns. Without old pages that is most of the conversation.

## Time to the first verified bug, 2026-12-27

`pi:openai-codex/gpt-6-luna`, 3 testers, 5 minutes at most, 3 replays, one run at a time. Before = commit `71a0511` (only the measuring was added), after = `6d4f36f`. **The goal was not fully reached: two of its quality conditions failed in the final set, and a third number is a point lower.**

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
- **Testers stop early.** (Changed on 2026-12-28.) Runs end after 80 to 124 s of 300, and Skerry now uses 37% of the tokens it did. There is room to test more.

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

Raw results: `eval/baselines/`. Those of 2026-12-27 and later are not in the repository, because they are large: their numbers are above. In `oc-glm-3` the infants bug is labelled F5 because its reproduction passes through both bugs; its check is F6. The scorer now resolves this by title.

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
| Checks such as "the cell with $0.00" fitted 12 elements | The check was pinned to the element for which it holds. Since the merge with the work on several users, it holds when any of them fits. Refusals name the real text | Part of the refusals above |
| Every turn repeated about 4,000 tokens (estimated) of tool schemas and rules, and pages named the same thing up to three times | Flat schemas without limits, remark rule once, no repeated text, long option lists cut, old pages shortened (PI) | Fixed part 1,900 tokens (measured). Input tokens per run: 25% fewer on Toolshop, 63% fewer on Skerry |
| Forms took one turn per field, and three testers repeated the same test | Several `type` calls in one turn, and testers hear at once what others reported | Not measured alone |
| A dropped connection to the model ended two testers | PI repeats the turn first | No tester was lost since |
| "One per customer" was reported as broken with the rule itself, or the typed value, as the proof | Refuse checks that only show text from before the last action or a typed value | No such claim since, on either site |
| Titles claimed what the tester had expected, not what it saw | The report asks for what was seen first and for the title last | Not measured alone |
| Testers of `gpt-6-luna` finished after a third of the time | The first `finish` is answered with controls that nobody used, different ones for each tester | Not measured alone. DeepSeek does not finish early |
| Only PI shortened old pages | A small OpenCode plugin does the same | Input tokens per run: 26% fewer on Toolshop, 14% fewer on Skerry |
| The second of two equal lists lost its options, so a tester took a chosen port for a blank one | Every list keeps its options | The false claim did not come back |
| A real bug was reported with "the next page opened" as proof, and did not count | Ask once whether the page itself is the defect | None in 6 runs on Skerry, from 2 in 3 |
| Testers stood still for minutes and nothing said why | The tester shows that it waits for the provider, and the review says how long | |
| In an app with roles, a member opened a page for admins and reported it, but a reproduction of one step could not be verified | Compare a single opened page with the start page; use a new account for each replay of a sign-up; count matches that the actions add to old data | On a small app with two roles: 2 of 3 findings verified, from 0 of 4 (2 runs each, `gpt-6-luna`). The third started among old data, and the counting was added after that run. Skerry: 2 and 3 of 6 bugs, from 4 and 1, precision 100%, and nothing reported on the clean app before or after |
