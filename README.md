# Probe

Autonomous AI testers for web and Electron apps, on your own machine. Testers explore your app in real browsers, report bugs with evidence, and Probe verifies each one by replaying it. It uses the AI plan you already have through [OpenCode](https://opencode.ai), [PI](https://pi.dev), Claude Code or Codex; there is no Probe account and no extra AI bill.

## Set up

Needs macOS, Node 24+, pnpm, and OpenCode 2.x, PI 1.11+, Claude Code or Codex signed in to at least one model provider.

```sh
pnpm install
npx playwright-core@1.66.1 install chromium   # skipped if Google Chrome is installed
pnpm dev                                       # the desktop app
pnpm skerry                                    # optional: a sample app with six bugs on http://localhost:3000
```

Build the Mac app: `pnpm --filter @probe/desktop package`, then open `apps/desktop/release/mac-arm64/Probe.app`. It is signed for this computer only, not notarized, and does not update itself. Releases do: see [docs/RELEASING.md](docs/RELEASING.md).

## Command line

```sh
pnpm probe models
pnpm probe run http://localhost:3000 --model pi:openai-codex/gpt-6-luna --testers 3 --instructions "Book a crossing, then try to break it"
pnpm probe run --electron ~/code/my-app --instructions "Try everything"   # a built Electron project, or a packaged .app
pnpm probe sign-in http://localhost:3000   # for an app behind a login; add --as Admin here and to "probe run" to name the user
pnpm probe findings
pnpm probe verify F1        # exits 0 for no reproduction, 1 for any reproduction, 2 for a blocked, inconclusive or interrupted check or an error
```

## Android apps, preview

Tests a development build on an emulator that only Probe uses. The app reaches only the ports of local servers you name, and the internet if you allow it. It needs a source checkout, a Mac with Apple silicon, and Android Studio with the versions named in [the Android plan](docs/MOBILE-ANDROID.md#the-source-preview). Your app needs no changes.

```sh
PROBE_ANDROID=1 pnpm dev      # New session then offers "Android app, preview"
export PROBE_ANDROID=1
pnpm probe android app-debug.apk --model opencode:opencode-go/deepseek-v4.1-flash --instructions "Add a task and check the list"
pnpm probe android app-debug.apk --journey steps.json          # no model, example in fixtures/android/one-add.json
pnpm probe android app-debug.apk --local-port 3000,8081 --journey steps.json   # the app may use these servers of yours
pnpm probe android app-debug.apk --local-port 3000 --reset-command ./reset-data.sh --model <ref>   # the server starts over with the app
pnpm probe android app-debug.apk --internet --model <ref>      # the app may use the internet, but not your home network
pnpm probe sign-in app-debug.apk --as Ana --local-port 3000    # sign in once yourself, in an emulator window
pnpm probe android app-debug.apk --as Ana --journey steps.json # every start and replay is then as Ana
pnpm probe verify <finding id> --apk rebuilt.apk               # is the bug gone in this build?
pnpm probe regression <finding id> --save                      # then --apk <file> for each later build
```

Close Android Studio's emulators first. In the app, a local server is `localhost` or `10.0.2.2`. For a React Native debug build, start Metro and name its port, usually 8081. Verdicts then apply to the code Metro has at that moment, so do not edit it during a run.

**Apps that need the internet:** switch on *Allow internet*, or pass `--internet`. What the tester does online is real, so use a test account and, better, a test server. A user that was saved with the internet gets it in every run. Online data changes, so a replay ends without a verdict more often.

**Apps behind a sign-in:** use a test account. Probe does not look at the window in which you sign in. Saving takes a few minutes, because Probe starts the app three times to see that the sign-in lasts, and about 900 MB per user. With a reset command, save the data of the server after you signed in, or the reset ends the sign-in. A sign-in on a server online needs `--internet` too. Signing in with Google has not been tried.

## Good to know

- Testers stay on the target site and, by default, on local addresses. They have no access to your shell or files.
- An Electron app is tested in copies with an empty profile and hidden windows. Your own copy, its data, your clipboard and your links are left alone. Its own code can still reach files and the network: `docs/ARCHITECTURE.md` lists what is not isolated.
- After a run, "What limited this run" under Findings says where testers got stuck or did not look. No bugs does not mean no problems.
- Runs on a plan stop at a token limit (10 million by default, cached input included; `--max-tokens` in the CLI).
- Models billed per use are never preselected and stop at your budget. When a plan's limit is reached the tester stops; Probe never switches model.
- Some provider terms restrict automated use of a subscription. Probe blocks routes that are clearly forbidden and warns on unclear ones; see `docs/RESEARCH.md` section 3.
- "Verified" means the behaviour reliably happens again in a clean browser. Whether it is unwanted is your decision.

Contributors and coding agents: start with [AGENTS.md](AGENTS.md).
