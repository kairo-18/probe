# Native browser checks and replay verification

[13 live sessions (CSV)](native-checks.csv) · [6 review-fix validation sessions (CSV)](native-checks-review-fixes.csv) · [Chromium fixture timings (JSON)](native-checks-fixtures.json)

The first verified finding arrived sooner on both buggy apps. Toolshop yielded more distinct bugs per session. Skerry's seeded coverage stayed at four of six. The samples are small and the changes were tested together, so the results cannot isolate the effect of any one feature.

## Live results

Means per session on the buggy variants. Token counts include input and output, including stalled sessions.

| App | Version | Runs | Distinct bugs | First bug | Wall time | Tokens |
|---|---|---:|---:|---:|---:|---:|
| Skerry | Baseline | 2 | 4 | 84.3 s | 463 s | 3.50M |
| Skerry | Updated | 2 | 4 | 31.3 s | 370 s | 3.41M |
| Toolshop | Baseline | 3 | 9.67 | 21.7 s | 303.6 s | 4.31M |
| Toolshop | Updated | 2 | 14.5 | 9.0 s | 308.0 s | 4.98M |

The first Toolshop baseline stalled after about three minutes. Excluding it gives 10 distinct bugs and 5.25M tokens per run. Token savings are inconclusive. Skerry also experienced provider throttling. Wall time includes verification after the five-minute exploration budget.

Each clean variant ran once per version. Skerry had no verified findings in either run. Toolshop had two before and six after. Review classified those as real defects in the clean version. No false positives were identified in the updated runs. The clean samples are too small to estimate a false-positive rate.

### How to read the CSV

The CSV contains selected counters from the saved runs. It excludes page content, session identifiers, typed values and private local paths. `verified` counts reports before deduplication. `other` counts reports without a verified verdict, including blocked replays. `distinct_bugs` uses Skerry's seeded IDs and manual within-run deduplication on Toolshop. The first-bug clock measures the first functional bug on Skerry and first verified report on Toolshop. Empty times indicate no verified finding.

### Finding-level evidence

Each row below names reports that reproduced in all three attempts. Labels are local to each updated Toolshop session.

| Variant | Run | Reports | Check |
|---|---:|---|---|
| Buggy | 1 | F1 | Broken image at `/broken.png` |
| Buggy | 2 | F1, F4, F14 | Broken image, Angular NG0100 console error, checkout overflow |
| Clean | 1 | F3, F5, F7 | Covered control, invoice overflow, covered control |

- Both updated Skerry runs found the obstructed Continue button first. Both versions found F2, F3, F4 and F6. Neither consistently exercised the payment race or the Back navigation defect.
- An intermediate build reproduced a covered control at 601 × 844 on clean Skerry. The final live runs did not report it. It is excluded from the table.
- Across the three updated Toolshop sessions, 18 findings involved disposable registrations. Fourteen verified and four were blocked at other steps. None hit HTTP 409. An earlier development build had ten registration conflicts. Those historical reports were not rerun.
- Cart clicks still blocked one finding in three updated sessions. Eight findings across four baseline sessions stopped at that step. The number of cart attempts varied.
- Three updated Toolshop reports had confirmed shorter reproductions. The minimizer only omits earlier exploration or stops early when all planned replays support the shorter sequence.

## Review-fix validation

After addressing review feedback on commit `98267fa`, we ran a separate validation pass rather than overwriting the historical sessions in `native-checks.csv`. Skerry ran fresh before (`98267fa`) and after the fixes on both buggy and clean variants; local Toolshop (`sprint5-with-bugs` and clean `sprint5`) ran on the final fixed code against fresh disposable containers. All six sessions used OpenCode Go DeepSeek V4.1 Flash (`subscription`, no fallback), three testers, a five-minute exploration budget and three verification replays.

| App | Variant | Revision | Verified | Other | Distinct bugs | First bug | Wall time | Tokens | Steps |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| Skerry | Buggy | Before (`98267fa`) | 4 | 0 | 4 | 40.6 s | 365 s | 4.61M | 394 |
| Skerry | Clean | Before (`98267fa`) | 1 | 0 | 0 | — | 305 s | 4.26M | 383 |
| Skerry | Buggy | After fixes | 4 | 1 | 4 | 45.5 s | 400 s | 4.51M | 394 |
| Skerry | Clean | After fixes | 1 | 0 | 0 | — | 306 s | 4.52M | 347 |
| Toolshop | Buggy | After fixes | 18 | 3 | 17 | 10.5 s | 327.2 s | 5.42M | 385 |
| Toolshop | Clean | After fixes | 0 | 5 | 0 | — | 302.7 s | 5.12M | 407 |

- **Skerry before vs after**: Both buggy runs verified the same four of six seeded bugs (`F2`, `F3`, `F4`, `F6`) with `1.0` precision and zero duplicates; the after-fixes buggy run also had one `Replay blocked` report (`F5`, blocked on `back`) and three findings with confirmed `shorterSteps`. Both clean runs had zero native-check findings and one verified unseeded functional finding each (missing free-change UI before; ignored return date on booking confirmation after). Provider throttling added up to `39 s` / `73 s` of tester wait before and `59 s` / `8 s` after.
- **Toolshop buggy after fixes**: `18` verified reports (`0` false positives) manually deduplicated to `17` distinct real bugs, plus `3` `Replay blocked` reports. Native checks verified `/broken.png` on `/` at both desktop (`1280 × 800`, `F1`) and phone (`390 × 844`, `F2`) because `brokenImage` deduplication is now viewport-scoped (counted once in manual deduplication), and horizontal overflow on checkout at phone width (`F11`). Two reports had confirmed `shorterSteps`, `0` bug-guide requests bypassed the block, `0` cart clicks were blocked, and `0` registrations hit HTTP 409 (`8` registration-involved reports: `6` verified, `2` blocked after `POST 201` on route transitions).
- **Toolshop clean after fixes**: `0` verified findings (`0` false positives), `0` blocked bug-guide requests, and `0` HTTP 409 registration conflicts (`3` successful registrations). Five reports from one tester were `Replay blocked` at step 40 of a long trajectory where the add-to-cart toast covered the navbar `cart` control during replay.
- **Limitations**: Each validation cell is `n = 1`, Skerry experienced variable provider throttling, and local Toolshop ran only on the final fixed code (unpaired against a fresh `98267fa` Toolshop run). Raw session exports and private local paths are excluded.

## Method and scope

Baseline commit `821e097` and the updated workspace used OpenCode Go DeepSeek V4.1 Flash, three testers, a five-minute exploration budget and three verification replays. The Toolshop baseline came from an earlier same-day campaign. The comparison was unpaired. The updated live runs preceded the final patch that preserves read-only restrictions through replay and rechecks. The 95 fixture observations were recorded with the review fixes in `c676bb8`.

For Toolshop we used local [Practice Software Testing](https://github.com/testsmith-io/practice-software-testing/tree/ad84108) Docker variants `sprint5-with-bugs` and `sprint5`. Each run used a fresh disposable database, seeded data and cleared cache. The bug guide was blocked. Exploratory, edge-case and responsive testers exercised browsing, filters, search, sorting, cart quantities, checkout, contact and account flows on desktop and phone. The local database reset harness and raw session files are excluded.

## Repeat the checks

With the workspace dependencies and Chromium installed, run from the repository root. The fixture benchmark needs no model. Its 95 observations repeat 11 fixture cases, including a clean-only console batch (`clean-only-4-entries`) and a breakpoint-only non-overflow obstruction case (`/bp-obstructed`). All matched expectations with zero false positives and zero false negatives. Timings are machine-specific.

```sh
node eval/native-checks-bench.ts --iterations 10 --out /tmp/native-checks.json
node --test packages/engine/test/native-checks.test.ts packages/engine/test/replay-reliability.test.ts packages/engine/test/replay-data.test.ts packages/engine/test/sign-in.test.ts
```

The [browser tests](../../packages/engine/test/native-checks.test.ts) exercise an isolated 767 × 800 report through initial replay, SQLite persistence and recheck, custom-viewport masked screenshot persistence, untrusted breakpoint tool output separation, unified path normalization across pre-open checks and redirects, post-visibility obstruction caps with nested scroll restoration, 3-breakpoint (`±1`) width sweeps, and route/viewport-scoped deduplication. The [replay tests](../../packages/engine/test/replay-reliability.test.ts) cover readiness, CSS-narrowed failure diagnostics, ambiguity refusal, diagnostic masking and shorter reproductions. The [sign-in tests](../../packages/engine/test/sign-in.test.ts) cover multi-user sibling-token masking across initial verification and rechecks with fail-closed behavior when masks are unavailable.

For the optional live Skerry comparison, run these commands separately on each revision with the subscription configured. Use distinct output locations for each revision. Live runs consume quota and may produce different findings.

```sh
export PROBE_LIVE=1
model=opencode:opencode-go/deepseek-v4.1-flash
node eval/run.ts --fixture skerry --model "$model" --minutes 5 --testers 3 --runs 2 --out /tmp/skerry-buggy.json
node eval/run.ts --fixture skerry --model "$model" --minutes 5 --testers 3 --runs 1 --clean --out /tmp/skerry-clean.json
```
