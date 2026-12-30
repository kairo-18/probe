# Android development builds in Probe

Authoritative implementation plan · 2026-12-28 · based on `8d2cdae` · **[source preview](#the-source-preview) works since 2026-12-29, nothing packaged**

This is the single Android implementation plan. [iOS research](MOBILE-IOS.md) is separate.

> The product principle should be that Probe adapts to the application. The application should never have to adapt to Probe.

**Scope.** Add native Android targets to the same Mac product, preserving Live, recorded playback, model-free verification, Check fix, regressions and the existing model and billing rules. Developers supply their normal development APK. Start with one tester on one Probe-owned emulator.

**Next session.** Follow [Start here](#start-here). G0 passed for seven unmodified builds. The user asked for a working version before the gates were complete, so an opt-in [source preview](#the-source-preview) exists. The gates still decide about everything beyond it. Continue with G1, [device ownership and ADB isolation](#a-private-adb-in-both-directions). Milestone A tests device isolation, network limits, replay reliability, safe recording, sign-in reuse and harness timeouts. Keep experiments outside product code until the [decision gates](#milestone-a-in-order) pass. [Current status](#decision-and-status-record) separates decisions from untested assumptions.

[Source preview](#the-source-preview) · [Rules](#rules-that-do-not-bend) · [Evidence](#evidence) · [Workflow](#developer-workflow) · [Contract](#contract-and-storage) · [Builds and devices](#builds-and-devices) · [Sign-in](#sign-in-without-an-sdk) · [Exploration](#exploration) · [Completion and replay](#completion-and-replay) · [Verdicts](#verdicts-and-history) · [Network](#network) · [Recording](#recording-and-privacy) · [Feature coverage](#feature-coverage) · [Evaluation](#evaluation) · [Milestones](#milestones-and-gates) · [Change sets](#change-sets) · [Start here](#start-here) · [Status](#decision-and-status-record)

**Measured** means run on this Mac. **Documented** means supported by the cited source. A **decision** defines the proposed design. An **experiment** needs evidence in A. **Unsupported** means refuse with a reason.

## The source preview

Built on 2026-12-29 at the user's request, ahead of the gates. It stays inside what is already shown to be safe: a private emulator and ADB server as measured in G1, and [a wall around its network](#the-network-wall). [Saved users](#saved-users-in-the-preview) came on the same day. What it offers is in [PRODUCT.md](PRODUCT.md#android-preview).

**Needs** a source checkout, a Mac with Apple silicon, 8 GB of free disk space, Android Studio's Java, and in the SDK: emulator 36.1.9, platform tools and build tools 36.0.0, command-line tools 19.0, and the image `system-images;android-34;google_apis_playstore;arm64-v8a`. Other versions are refused with the version that was found. Nothing is downloaded, and the developer's SDK is copied, never changed.

**Differs from the plan below.** It reads the screen with the classes of `uiautomator`, not with Appium: [a small program](../packages/engine/src/android/driver/screen-reader/ScreenReader.java) stays on the device and answers in about 15 ms, where the command needs 2 s. It is compiled for each run with the private copies of Java and the build tools, starts with the first question, and so never runs while a person signs in. A check is one exact text, or whether some words are there. The emulator's on-screen keyboard is off, because it covers controls and hides the app from the recording.

**Run on this Mac**, on Android 14. One run each, so these show that it works, not how often.

| Run | Result |
|---|---|
| Broken fixture, written steps, in the desktop UI | Found, verified, recording played back. The corrected build: no longer reproduces |
| Broken fixture, DeepSeek v4.1 Flash | Found with one tap, titled, verified |
| Corrected fixture, same instructions | No bug reported |
| Architecture Samples, unmodified: write a task, look for a text that is not there | Reported, and replayed in 3 of 3 clean starts |
| Flutter template, unmodified, DeepSeek v4.1 Flash | Counted several taps, each checked. No bug reported |
| React Native 0.86.3 debug build, unmodified, with Metro on port 8081 | Loaded its code through the wall and started |
| Compass, unmodified, declares `INTERNET` | Started, without network |
| [Network fixture](../fixtures/android-network/MainActivity.java) with a server on this Mac | Loaded from it, a mismatch was found and verified |
| Architecture Samples, DeepSeek v4.1 Flash, 8 min | Created a task, checked the list, all filters and the statistics. No bug reported |

A step takes about 5 s while exploring and 9 s in a replay. Nearly all of it is waiting for late effects. The runs above are from before that: a step took 15 to 20 s.

### Real apps

Unmodified debug builds from other developers, tested with DeepSeek v4.1 Flash through OpenCode Go. Each was run, what went wrong was fixed in Probe, and it was run again. Single runs of 10 to 17 min.

| App | What it is | What it showed about Probe | After the fixes |
|---|---|---|---|
| [Jellyfin](https://github.com/jellyfin/jellyfin-android) 2.7.3 | Media client in a web view, with a sign-in to a server on this Mac | Readings took 2 s each. A link and its label were two controls of one name, and everything counted as clickable | From 40 steps in 15 min, stuck, to 70 in 10 min, finished. 25 settings changed, 14 checks after coming back. No bug reported |
| [Alkaa](https://github.com/igorescodro/alkaa) 3.4.2 | To-do app, Jetpack Compose, offline | Checkboxes without any name could not be used | Tasks completed, and counted right in the statistics. No bug reported |
| [WallosMobile](https://github.com/Grigoriym/Wallosmobile) 1.2.1 | Subscription costs, Jetpack Compose, with a sign-in to a PHP server on this Mac | A text within a longer one was reported missing, and verified. The server kept what each replay added. Ctrl+A did not select in its fields. One run saw the wrong total and moved on | A bug of the app, found and verified in 2 of 2 runs on the later code: the monthly cost on the dashboard stays as it was after a subscription is added, until the app starts again |
| [Flux](https://github.com/wisamidris77/flux) 0.0.1 | Habit tracker, Flutter, offline | Words of the tester in another order than on the screen were reported missing, and verified | No bug reported. Nameless icons are used through what they stand beside |
| [Personal Stuff](https://github.com/rh-id/a-personal-stuff) 2.7.0 | Inventory, native views, offline | Nothing | Added, edited and deleted items, and checked counts and totals after each step, in 5 min. No bug reported |
| [Fread](https://github.com/0xZhangKe/Fread) 1.10.3 | Reader for Mastodon, Bluesky and feeds, Compose, online | A question of Android about notifications hid the app at its first start. One text like an address, or of more than 500 characters, withheld the whole screen, and the app started again each time | With the internet, no account: from 7 min with five restarts to about 4 min with none. Added a live feed, opened an entry, came back to it and changed a setting. No bug reported |
| [Pro Expense](https://github.com/arduia/ProExpense) 2.0.0-beta01 | Expenses, Compose | Nothing | Added, edited and deleted expenses. All totals right |
| [Medic Log](https://github.com/rh-id/a-medic-log) 2.6.0 | Health log, native views | In one of two runs a profile was reported missing from the home screen, and verified. That screen never lists any | Profile and note created, edited and found again. No bug reported in three runs |
| [Fujiten](https://github.com/odrevet/fujiten) 2.0.0 | Dictionary, Flutter, online | A button that did nothing was pressed seven times, and the result did not say so | It is listed. A fault of the app: Download asks for a file that its latest release lacks, gets 404 and shows nothing. So searching was not tested |
| [Acode](https://github.com/Acode-Foundation/Acode) 1.13.12 nightly | Code editor in a web view, online | Refused because of its 17 home screen icons. A field could not be reached by its label. Icons counted as private text, which hid the settings. Google Play services started anew and took the app with it | File written, setting changed and kept, plugin list loaded |
| [ntfy](https://github.com/binwiederhier/ntfy-android) 1.26.0 | Notifications, native views, with its public server | Refused because two tools listed a permission differently. A refusal to delete was not told | Subscribed, muted, changed a setting, and deleted the topic when asked to |

**What to expect.** An app works well when it is debuggable, runs offline, against a server on this Mac or online, and shows results as text. A tester with a small model does not always report what it sees: judge a run without bugs by what it checked. Screens with a password field are not read, so a profile page can stay closed.

**Known gaps.** None of them can be told apart by looking longer within reason:

- When a text is missing, a replay cannot tell a lost tap from one that failed, if something unrelated changed at the same moment. It would have to happen in every replay. A saved check has only one.
- A result that takes longer than the 20 s watch counts as missing. In a replay, one that comes more than 7 s after its action, and after something else had changed, can be credited to the next action.
- A bug in a message that disappears by itself ends as Verification error.

### The network wall

This is candidate N1 of [Enforcement](#enforcement), measured on 2026-12-29. The emulator's process runs under a sandbox profile that denies every outgoing connection except by TCP to the ports the user names on this Mac, and to one witness port that Probe holds itself for the whole run. It holds for every app and protocol in the device, cannot be lifted while the process runs, and cannot be seen or changed from inside.

What it took:

- **The profile of G1 is no such wall.** Its rule for this Mac's ports wins over a later `deny`. A guest under it reached other local ports, the console and gRPC of the emulator, and this Mac's address in the local network. The new profile has no other `allow`.
- **The emulator may not reach its own ADB server.** An app could give commands to the device there. So Probe introduces the emulator to the server, and the emulator may not start `adb` itself.
- **`localhost` in the app** goes through `adb reverse`, and the ADB server may reach the same ports only.
- **Each run proves the wall** before the app is installed. The witness has to hear a word from the device by IPv4 and IPv6, and three listeners that may not be reached (TCP, IPv6, UDP) must stay silent. Otherwise the app does not start. Only the witness for UDP has no counterpart that may be reached.

[try-wall.ts](../eval/android/network/try-wall.ts) checks it with an ordinary app that has `INTERNET`:

| | Declared server | 5 listeners on this Mac | 6 places without one |
|---|---|---|---|
| Server named | Reached by both addresses | Nothing arrived | No connection |
| No server named, so also airplane mode | Not reached | Nothing arrived | No connection |

- **The listeners decide by themselves.** Each is tried from this Mac before and after: another port by TCP, IPv6 and UDP, and this Mac's address in the local network by TCP and UDP.
- **For the other places the app says whether it got a connection.** The emulator's console, device port and gRPC and the private ADB server are open while it runs, so a refusal means something. Nothing listens at the address outside or at the undeclared port on the device's own loopback, so those two show little.

**This does not pass G2.** Not tried: a second machine, link-local and metadata addresses with a listener behind them, WebSocket, redirects and DNS changes, connections from the background, and the scored run of 249 cases. A named server is trusted: what it forwards is outside the wall, and its data is only reset by a command of the user. Everything on that port of this Mac is reachable by TCP. `sandbox-exec` is deprecated by Apple and may go.

### The internet

Off by default, a switch for each run. A sandbox profile can name a port and this Mac, but not an address, so it cannot tell a server online from the router. With the switch on, the emulator therefore gets `-http-proxy`, and its profile leaves it that one port on this Mac and UDP to port 53. [gateway.ts](../packages/engine/src/android/driver/gateway.ts) is the proxy.

What the emulator does with that option, measured on 2026-12-30:

- **Every TCP connection of the device arrives**, by IPv4 and IPv6, whatever the app knows about proxies, with the address and port it wanted. This Mac's own ports arrive as `127.0.0.1`. So the gateway decides by address, and connects to the one it judged.
- **Port 80 is different.** The emulator accepts the connection itself, and passes each request on with the name of the site. The gateway looks the name up, and uses only an address that is public. A refused request ends without an answer, because one from Probe would look like a failing server.
- **UDP does not arrive.** The profile denies it but for DNS, so HTTP/3 falls back to TCP. Calls and games that need UDP do not work.

With internet, Google Play services fetches its settings and starts itself anew once, 14 to 20 s after each of 3 fresh devices came up. Android then ends every app that was using it. So Probe waits for that before the app starts for the first time, at most 25 s. If it happens later, the run says that Android ended the app, and not that it crashed.

Public is what is not private, shared, link-local, reserved, or in a network this Mac is in: with IPv6 the devices at home have public addresses. The proof before each start is the same as without internet, and it does notice a gateway that lets everything through.

The list of sites comes from the name that an encrypted connection opens with. Parts of a name that look like a key or an ID are left out. Nothing is decrypted, and nothing else about the traffic is kept. Sites used before the app was installed are left out, because Android and its Google services use the internet from the first second. Some of theirs still come later.

`try-wall.ts --internet`, one run: the two public places were reached, by TCP on port 443 and plain HTTP. Nothing arrived at the 5 listeners, and the app had no connection to the 4 tool ports, the 2 places without a listener, or the router on ports 53, 80 and 443, where it does answer this Mac.

**Limits:**

- An app can send datagrams to port 53 of any address, also at home. A profile cannot name the DNS server alone.
- A device can have up to 500 connections at a time, and as many plain HTTP requests.
- A company network or VPN with private addresses counts as local, so a server there is not reached. Neither is any site behind a tool that answers DNS with made-up addresses.
- A server online that forwards to the local network is not noticed, nor is the public address of the router itself.
- A sign-in whose server takes each token only once is refused at Save, as before.

**Code from a server.** For a build that needs a development server, the plan below keeps findings *Not verified*, because the code can change. The preview gives verdicts, and says with each that the digest does not cover the code. That is what makes it possible to edit, and then replay a bug on the same APK.

### Saved users in the preview

The first form of [Storing it](#storing-it), the disk without memory, holds on this Mac: after a clean shutdown, a copy of the disk in another folder comes up signed in, and a token encrypted with an Android Keystore key can still be read. The ADB key has to move along, because a device that has started once accepts no other.

1. **Window.** A visible emulator behind [the same wall](#the-network-wall). From the start of the app until Save, Probe asks the device for nothing: no screen, tree, log or model. The output of the emulator goes nowhere. A stand-in for `adb` keeps the emulator from opening a dialog about the wall.
2. **Save** shuts the device down and starts its disk again without a window, twice, each time from the same copy. Both must be signed in. The second one then starts with cleared data. What both signed-in starts show and the cleared one does not is the sign of being signed in. Later at least a quarter of that has to be there, and nothing that only the cleared start showed. Of a screen with a password field, only the labels of the cleared start are read, never a field.
3. **Storage.** The disk becomes one AES-256-GCM file with a key of its own. That key is encrypted with the Keychain key, bound to the user ID, like a web sign-in. While a device is in use, its disk and temporary files are in an encrypted volume whose passphrase only the running process knows.
4. **Every start as the user** goes back to the saved disk, starts the emulator cold, proves the wall, installs the tested build as an update and looks for the signs. That takes about 40 s.
5. **After each replay** the app starts once more and has to be signed in still. Otherwise there is no verdict: an ended sign-in can look like a bug, and like a corrected one.

Refused: another package or signer, other local ports or another emulator version than when it was saved, an older build, a user that was removed even if the name is back, another account when renewing, a first screen that is the same signed in and out, and a sign-in that lasts for one start.

**Differs from the plan.** The state is one encrypted file, not a disk image per user, and only the volume in use is an image. Findings of a user whose account is not checked can be verified, and say so. A newer build is installed over the state in every run, not only when a bug is compared.

**Limits:**

- Signing in on a server online needs [the internet](#the-internet), when saving and in every run. Signing in with Google has not been tried: it may refuse an emulator.
- The account text is hidden where a control shows it, in any case and with any spaces. Another spelling, or a name drawn in a picture, is recorded. Use test accounts.
- A screen with a password field is still not read. Neither is one with a password or card number in a text. A control with an address is hidden, and the rest of the screen stays.
- An app that shows its signed-in screen from its own memory passes as signed in until its server answers. Probe waits until the screen has rested for 6 s.
- An AI tester cannot tap a control that says sign out or log out. Written steps can, and then get no verdict, because the user is gone.
- About 900 MB per user. The clipboard of the Mac is shared with the emulator while its window is open.

[try-sign-in.ts](../eval/android/sign-in/try-sign-in.ts) tries it with an ordinary app and a server on this Mac:

| Two users of one app, a run each. One run of the script | Result |
|---|---|
| Bug behind the sign-in, found as Ana and replayed 3 times | Verified. The server saw only her, at all 7 starts |
| Corrected build as Ben, installed over the build he signed in on | No bug. The server saw only him |
| The same bug on the corrected build, 3 replays | No longer reproduces, as Ana |
| The server forgets everybody | No verdict: *The saved sign-in no longer works* |
| Passwords, tokens and addresses, looked for while a person signs in, during both runs and in the data of Probe | Nothing found. The encrypted volume and copies of the SDK and Java are left out. The Keychain is replaced by a fixed key |
| Both users removed | No device left |

With `--once` the server takes each token a single time, as RFC 9700 recommends. That sign-in is refused at Save, and nobody is saved. Through the command line, with the real Keychain, DeepSeek v4.1 Flash found the bug as Ana and it was verified in 1 of 1 replays.

The whole script passed once with 3 replays. After the last changes to the driver it passed again with 1. Saving took about 100 s after the click, and a replay about 100 s.

**This does not pass G5.** Not tried: a token that expires during a replay, a person instead of a script, crashes during a save, one-time codes, an identity provider in a browser, and the evidence rows of the gate.

**Still open:** both Android Studio orders of G1, and G2 to G6.

Repeat the runs with a folder of fixtures from [build.ts](../fixtures/android/build.ts):

```sh
PROBE_ANDROID=1 node apps/desktop/test/visual/android-engine.mjs "$FIXTURES"     # browser UI, engine, emulator
PROBE_ANDROID=1 node apps/desktop/test/visual/android-electron.mjs "$FIXTURES"   # the desktop app
PROBE_ANDROID=1 node eval/android/network/try-wall.ts                             # the network wall, also with --offline or --internet
PROBE_ANDROID=1 node eval/android/sign-in/try-sign-in.ts                          # saved users, also with --once
PROBE_ANDROID=1 pnpm probe android "$FIXTURES/fixture-broken.apk" --journey fixtures/android/one-add.json
```

## Rules that do not bend

1. **Nothing is required of the app.** No Probe SDK, Gradle plugin, test hook, custom ID, completion marker, backend change, seeding API, custom trust certificate, source edit or instrumentation. This covers exploration, recording, replay, sign-in and verification. Advice such as "a stable ID here would make this checkable" may be shown, never needed.
2. **A gap is reported, not guessed.** When Probe cannot establish an outcome, the result is inconclusive and says why.
3. **Platform protections stay on.** Probe does not defeat `FLAG_SECURE`, certificate pinning, Play Integrity, key storage, biometrics or bot checks. An app that needs a physical or certified device is unsupported.
4. **No model decides a verdict.** Vision and text models find leads. Only a deterministic replay verifies.
5. **Existing rules hold.** Testers get Probe's tools only. Screen text, labels, logs and exports are untrusted data. No harness credential is read, and no model or provider is switched on failure. [AGENTS.md](../AGENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md) apply.
6. **The web product does not change behaviour.** Web users need no Android tooling. Approved design files are never edited. Record deviations in [PRODUCT.md](PRODUCT.md) when shipped.

Fixture apps may contain markers and ground-truth logs. The scorer reads them. **Probe's engine must not**, and a test enforces it.

## Evidence

### Measured on this Mac, once

Two small Views APKs were built outside the repository. They kept a cart count in SharedPreferences, disabled backup, asked for no permissions, and differed only in how much **Add item** added. A Node script used raw WebDriver HTTP. Probe and a model were not involved.

| Experiment | Result |
|---|---|
| New driver session per attempt, same emulator, package cleared before each | 6 of 6 started at `Items: 0`. One resource ID resolved each time |
| One tap, broken build | `Items: 2` in 3 of 3 |
| Same tap, corrected build | `Items: 1` in 3 of 3 |
| Relaunch without clearing | Reopened at 1. Clear and relaunch gave 0 in 3 of 3 |
| Capture | Six PNGs of 1080 × 2400. Alignment, masking and playback not tested |
| Times | Boot 24.4 s. Opening a driver session 2.92–7.77 s. First tree read 927–1,011 ms. Step screenshot 317–648 ms. Ten warm static captures 105–502 ms |

Setup: Apple silicon, 24 GB RAM, macOS 26.7.3, Node 24.15.0, Appium 4.1.0, UiAutomator2 driver 10.12.4, Emulator 36.1.9, API 34 arm64 Google Play image, Pixel 6 profile, snapshots off.

To repeat: create a new AVD and sign both variants with one test key. Per attempt, clear the package with the assigned serial, open a session with explicit device, package, activity, `noReset`, `forceAppLaunch` and `skipLogcatCapture`, read the tree, assert the start count, require exactly one `dev.probe.fixture:id/add`, click, read, assert, capture, close. Repeat once without clearing as the negative control. The original builds, scripts and emulator were removed.

**Limits.** Six attempts on one trivial offline screen. It says nothing about sign-in, networks, other UI frameworks, longer flows, parallel use, model quality or privacy. It relied on knowing the app.

### Found while preparing this plan

| Fact | Source | Consequence |
|---|---|---|
| Ordinary development builds ask for network access. The [React Native](https://github.com/react-native-community/template/blob/main/template/android/app/src/main/AndroidManifest.xml), [Expo](https://github.com/expo/expo/blob/main/templates/expo-template-bare-minimum/android/app/src/main/AndroidManifest.xml) and [Flutter debug](https://github.com/flutter/flutter/blob/master/packages/flutter_tools/templates/app/android.tmpl/app/src/debug/AndroidManifest.xml.tmpl) templates all declare `INTERNET` | Documented, source manifests | **Offline-only cannot count as native support** |
| PI's MCP client gives a request 60 s by default, and progress resets it | PI 1.12.0 `docs/mcp.md`, installed here | A 60–90 s clean restart fails unless Probe sets `timeout`. [pi.ts](../packages/engine/src/harness/pi.ts) sets none |
| OpenCode documents 12 hours for tool execution, configurable per server | [OpenCode MCP](https://opencode.ai/docs/mcp-servers/) | Set it anyway. Check it on the installed 2.6.7 |
| ADB scans local emulator ports 5555–5585 by default. Settings exist to stop emulator, USB and mDNS discovery | [Emulator transport](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/client/transport_emulator.cpp), [server start](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/client/main.cpp), [manual](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/docs/user/adb.1.md) | A private server port alone isolates nothing, in either direction |
| The on-device UiAutomator2 server binds its port on all guest interfaces. No authentication check was found in the two HTTP files read | [HttpServer.java](https://github.com/appium/appium-uiautomator2-server/blob/master/app/src/main/java/io/appium/uiautomator2/http/HttpServer.java), [ServerHandler.java](https://github.com/appium/appium-uiautomator2-server/blob/master/app/src/main/java/io/appium/uiautomator2/http/ServerHandler.java) | An app with `INTERNET` may be able to reach the driver from inside the guest. Test it |
| Google Play images do not allow root | [Managing AVDs](https://developer.android.com/studio/run/managing-avds) | Guest firewall rules need another image. Only Play images are installed here |
| A snapshot is valid only for the same image, AVD settings and emulator | [Snapshots](https://developer.android.com/studio/run/emulator-snapshots) | An update invalidates saved sign-ins |
| Installed emulator help limits `-port` to 5554–5584. Current web docs say 5554–5682 | [Command line](https://developer.android.com/studio/run/emulator-commandline), local `-help-port` | Test which holds before choosing ports |
| `/usr/bin/java` here is a stub without a runtime. Android Studio's bundled Java exists | Local check | Detect Studio's Java. Do not trust `java` on PATH |

### Development builds and the offline restriction

A source review on 2026-12-28 found a practical limit to an offline-only strategy. The React Native template, Flutter debug template and Now in Android app all declare `android.permission.INTERNET`. A policy rejecting that permission excludes builds retaining those declarations, even if the journey itself makes no requests.

| Source inspected, pinned to revision | Declares INTERNET in this file |
|---|---|
| [React Native community template, main manifest](https://github.com/react-native-community/template/blob/a8b75e9afed99d8031fe3df719b6da8f5cb8f747/template/android/app/src/main/AndroidManifest.xml#L3) | Yes |
| [Flutter app template, debug manifest](https://github.com/flutter/flutter/blob/df2f99c347cf048153998a8066f9884c18d8ab36/packages/flutter_tools/templates/app/android.tmpl/app/src/debug/AndroidManifest.xml.tmpl#L6) | Yes |
| [Now in Android, app manifest](https://github.com/android/nowinandroid/blob/2982e63cb691ad49cd009aab43dc206fee6699c2/app/src/main/AndroidManifest.xml#L20) | Yes |
| [JetNews, main manifest](https://github.com/android/compose-samples/blob/924e1b5587f54f1a8b48c39aee0f30c2f503f97d/JetNews/app/src/main/AndroidManifest.xml) | No |
| [Architecture Samples, main manifest](https://github.com/android/architecture-samples/blob/ee66e1526b84c026615df032c705842b7d2a521f/app/src/main/AndroidManifest.xml) | No |
| [Views RecyclerView sample, main manifest](https://github.com/android/views-widgets-samples/blob/2238cc873501f9cda63605051de11832bb736a8a/RecyclerView/Application/src/main/AndroidManifest.xml) | No |

These are individual source files. Android [merges manifests from the variant, app and dependencies](https://developer.android.com/build/manage-manifests). The initial source review built no APKs. G0 later inspected [seven final builds](../eval/android/report.md#g0-what-real-development-builds-declare) using [`apkanalyzer manifest print`](https://developer.android.com/tools/apkanalyzer). Use `manifest permissions` only as a cross-check because it omits `uses-permission-sdk-23`. The table establishes neither the percentage of eligible Android apps nor runtime containment.

### Why Appium with UiAutomator2

| Option | Assessment |
|---|---|
| **[Appium UiAutomator2](https://appium.github.io/appium-uiautomator2-driver/latest/)** | **Chosen for A.** One observation or action at a time, under Probe's control. Optional local tooling, pinned to 4.1.0 and 10.12.4. Both need [Node `^24.15.0` or a listed alternative](https://appium.io/docs/en/latest/quickstart/requirements/), so run it with an external Node, not Electron's |
| Direct [UI Automator](https://developer.android.com/training/testing/other-components/ui-automator) runner owned by Probe | Fallback if the driver's guest port cannot be protected or overhead is too high. Adds an on-device component to maintain. It is still outside the app |
| [Maestro](https://docs.maestro.dev/) | Runs whole flows. Probe needs control, masking and limits at each step. Possible later export format |
| [Playwright Android](https://playwright.dev/docs/api/class-android) | Experimental, for Chrome and WebView. Not a native driver |

The driver never owns the model loop, checks or verdicts.

## Developer workflow

1. **Target.** New session gains **Web** and **Android app**. The existing Phone viewport stays a web test. Pick an APK, or a project that remembers one. Show app name, application ID, version, short digest, signer, whether it is debuggable, OS, device profile and permissions.
2. **Declare the surroundings.** Name the services the app uses, as host and port, and say what the data is: *none*, *disposable test account and data*, or *shared*. **Shared data is refused**: Probe cannot tell which taps write to a server.
3. **Setup check.** Each blocker has a remedy beside it: missing image, wrong ABI, no Java, unsupported network scope. Planning never boots, installs, builds or downloads.
4. **Launch.** Show *Waiting for device*, *Preparing device*, *Installing*, *Checking start screen*. Stop always works. No tokens and no active time are used until the app is ready.
5. **Watch.** The same tabs, grid, timeline, pinning, steering, pause and stop. The URL bar shows app, screen, user and device.
6. **Review.** The same findings, evidence, triage, undo, export and handoff. **Replay** plays the recording with no device, APK or model. **Check fix** shows the recorded and the selected build side by side, and warns when they are the same.
7. **Keep.** Save a corrected outcome as a regression check. Run all uses one frozen copy of the build.

**Adoption order for builds**

| Build source | Support |
|---|---|
| Prebuilt single APK | First. Debug, or release signed with a development key. Being debuggable is reported, not required |
| Existing Gradle project | C. The developer enters the command they already run and picks the output file. Probe runs it before launch, outside any tester. `testOnly` is handled, because [Android Studio adds it on Run](https://developer.android.com/guide/topics/manifest/application-element#testOnly) |
| React Native, Expo | A tests a locally built variant with JavaScript inside. [Debuggable variants are not bundled](https://github.com/facebook/react-native/blob/main/packages/gradle-plugin/react-native-gradle-plugin/src/main/kotlin/com/facebook/react/ReactExtension.kt) (`debug` and `debugOptimized`), so they load code from Metro. [`npx expo run:android --variant release`](https://docs.expo.dev/guides/local-app-development/) builds a bundled one without source edits |
| Metro or an Expo development client, live | D, exploration only. Code can change during the run, so findings stay **Not verified: the app's code was not fixed** |
| Flutter | A tests a prebuilt debug APK. No hot reload during a session. [Emulators run debug mode only](https://docs.flutter.dev/testing/build-modes) |
| AAB, split APKs, store installs, physical devices | Unsupported until planned separately |

An over-the-air update changes code without changing the APK. When the app is known to use one, block its update host. Otherwise say that the build digest covers the APK only.

**Command line (proposed, not available today)**

```sh
probe run --apk ./app-debug.apk --device pixel6-api34 --service localhost:8080 --data disposable --testers 1 --verify 3
probe sign-in --project "$PROJECT_ID" --as Admin
probe verify "$FINDING_ID" --apk ./rebuilt.apk              # saves the result
probe verify "$FINDING_ID" --apk ./candidate.apk --compare  # saves nothing
probe verify "$FINDING_ID" --apk ./old.apk --save-older     # see Verdicts
probe devices [--clean]                                      # Probe's own devices and disk use
```

Keep every URL command working. Refuse a mix of URL and APK, or Android with `--viewport`. Resolve relative paths where the command was typed. `run` needs its positional argument relaxed in [cli.ts](../packages/engine/src/cli.ts), [command-line.ts](../packages/engine/src/cli/command-line.ts) and [run-session.ts](../packages/engine/src/cli/run-session.ts). The Android default is one tester, whatever the web default is.

## Contract and storage

Change [the contract](../packages/contract/src/index.ts) first. This shape is **provisional and covers web and Android only**. Do not add an iOS branch or a cross-platform driver interface yet.

```ts
type AppTarget =
  | { platform: 'web'; url: string }
  | { platform: 'android'; applicationId: string; environmentId: string };

interface AndroidBuild {
  digest: string;            // SHA-256 of the APK
  applicationId: string; versionName: string; versionCode: number;
  signerFingerprint: string; debuggable: boolean; testOnly: boolean;
}

interface AndroidEnvironment {
  id: string; services: { host: string; port: number }[];
  signInOnlyServices: { host: string; port: number }[]; localOnly: boolean;
  data: 'none' | 'disposable'; networkPolicy: 'offline' | 'restricted';
}

interface AttemptRecord {
  id: string; runId: string; at: number; buildDigest: string; recipeRevision: number;
  outcome: 'reproduced' | 'absent' | 'inconclusive' | 'error' | 'interrupted';
  failedStep: number | null; reason: string | null; observedForMs: number;
}
```

| Part | Change |
|---|---|
| Project, launch | Separate how a project is chosen from what it runs. Android takes a device profile instead of viewports. Never invent a URL for an app |
| Session, tester | Add build, image and driver revisions, locale, time zone, font scale, orientation, permission preset, environment and user ID. Keep paths, serials, ports and raw driver output out of clients and exports |
| Tester clock | Add `clockHold: { reason, since, deadlineAt } \| null`. See [clean restarts](#clean-restarts-and-slow-tools) |
| Events, frames | A typed place (app, activity, screen key, title) beside `url` and `path`. Image size, rotation and a gap reason |
| Recipe | `platform: 'android'`, `version: 1`. See [Completion and replay](#completion-and-replay) |
| Verification | Add phases `waitingForDevice` and `preparing`, a `deviceBusy` error, attempt history, `latestAttempt` and `latestConclusive` |
| RPC | `build.stage` and `build.release`, returning an opaque `buildHandle`. Launch, verify and regression run take the handle and expected digest. Add cancel by verification ID. A client never supplies a serial, selector or driver command |
| Settings | Optional paths: Android SDK, Java home, Node, Appium. Each has **Locate**, a detected version and validation, in [input-schemas.ts](../packages/engine/src/engine/input-schemas.ts) |

**Compatibility traps**

- These call `new URL` on a project or session. Narrow by platform first: [target-project.ts](../packages/engine/src/projects/target-project.ts), [session-manager.ts](../packages/engine/src/sessions/session-manager.ts), [rpc-handlers.ts](../packages/engine/src/engine/rpc-handlers.ts), [regressions.ts](../packages/engine/src/engine/regressions.ts), saved sign-ins, sidebar, project dialog and rerun. One Android project in the list must not break lookup of a web address.
- A missing platform on a stored row means web. Keep [the earlier upgrade](../packages/engine/src/storage/single-sign-in-upgrade.ts).
- [The store](../packages/engine/src/storage/store.ts) keeps JSON rows. Its regression list parses findings on a separate path. Test both.
- An unknown recipe version can be read, never executed.

### Keep the preview apart

**Decision.** The preview is a separate app. A separate data folder alone is not enough.

| Item | Today | Preview |
|---|---|---|
| Application ID, name | `dev.probe.desktop`, Probe ([package.json](../apps/desktop/package.json)) | `dev.probe.desktop.android-preview`, Probe Android Preview |
| Electron user data | Derived from the [app name](https://www.electronjs.org/docs/latest/api/app), and it decides the single-instance lock | Set explicitly before the lock is requested |
| Link scheme | `probe://` in [main.ts](../apps/desktop/electron/main.ts) and [exports](../packages/engine/src/findings/export-findings.ts) | `probe-android-preview://` in every generator and parser |
| Data folder | [`PROBE_DATA_DIR`](../packages/engine/src/engine/start-engine.ts) or the normal folder | Its own default and recordings folder. Handoff commands carry it |
| Keychain entry | Named after a hash of the data folder | Separate as a result. Test it |

Test both schemes through [window routing](../apps/desktop/electron/main-window.ts), [renderer navigation](../apps/desktop/src/state/navigation.ts), [mock exports](../apps/desktop/src/mock/export-text.ts) and engine exports. Check packaged registration and links opened before launch.

Resolve paths before opening storage. Refuse a missing selection, a link to the normal folder, or an existing database that the preview did not create. Never fall back. Test both apps open at once, links to each, restart and rollback, and that the normal database gains **zero** Android rows. Shared storage needs a web release that checks a minimum reader version before any write, or a new database path. There is no in-place migration.

## Builds and devices

Android code lives in `packages/engine/src/android/`. [start-engine.ts](../packages/engine/src/engine/start-engine.ts) loads it only when needed.

### Inspect and freeze the build

1. Inspect with [apkanalyzer](https://developer.android.com/tools/apkanalyzer) and [apksigner](https://developer.android.com/tools/apksigner): **final merged** manifest, launcher, minimum SDK, ABIs, permissions, `testOnly`, signer. Refuse broken files, incomplete splits, wrong ABIs, several launchers, and packages that collide with the system or the driver.
2. On launch, Check fix or Run all, copy the file once into private storage, size-limited and outside served recordings. Check digest, signer and policy on **the copy**. Refuse a change during copying.
3. Return a random handle tied to engine, client, project and digest. It lives through queues, pauses, replays and a whole batch. It expires when abandoned and is released on completion, stop or crash recovery.
4. Before every install, compare the staged bytes with the digest. Later changes to the original file have no effect. Refuse an expired, foreign or mismatched handle without reading the source again.
5. Use the `adb install -t` option only for a validated `testOnly` build on Probe's own device. Never retry another install failure with broader flags.

A finding keeps the digest it was found on. Playback needs no APK. Repeating the original replay needs the same bytes again.

**Signer change.** Refuse a new certificate by default. **Trust replacement signer** in project settings shows both fingerprints, the app and affected users, and needs the developer's confirmation. It then invalidates handles and saved sign-ins and requires a clean device. It is recorded, and never counts as a fix.

### Tools

| Owner | Tools |
|---|---|
| Developer installs | Android SDK (platform tools, build tools, emulator, one image), Java, Node, Appium and driver |
| Probe detects and starts | A pinned Appium in its own home, without user plugins, by absolute path and argument list. Order: setting, then known locations, then PATH |
| Probe creates and removes | Its AVD folder, ADB server and key, emulators, staged builds, encrypted baselines, leases |

[The shell reads only PATH](../apps/desktop/electron/engine-process.ts) from the login shell. Test a start from Finder where `ANDROID_HOME` and `JAVA_HOME` exist only in the shell profile. Probe never accepts SDK licences or downloads tools silently. Show measured disk use before preparing a device, stop on low space, and offer to remove Probe's devices.

### A private ADB, in both directions

**Experiment. Required before any other device work.**

1. Start Probe's ADB server first, on a private port with `ADB_EMU=0`, `ADB_USB=0`, an empty `ADB_MDNS_AUTO_CONNECT` and its own key. This should stop it adopting the developer's emulators and phones. Older platform tools may ignore some of these, so test the pinned version.
2. Start the emulator with `ANDROID_ADB_SERVER_PORT` set to that port, on ports outside 5554–5585 if the emulator accepts them. This should stop Studio's server finding it.
3. Set [`appium:adbPort`, `appium:suppressKillServer`, `appium:udid` and a unique `appium:systemPort`](https://appium.github.io/appium-uiautomator2-driver/latest/reference/capabilities/). The driver can otherwise restart its ADB server.
4. Address every command by server port and serial. Never take the first device. Never call a "kill all emulators" helper.

**Pass criteria.** Use an isolated test account on a clean host with a disposable Android Studio installation, a different platform-tools version and a second disposable emulator. Test both startup orders, port forwards, a Studio run, a restart of the test-owned Studio server and teardown. Neither server may see the other's device. Take inventories before and after each operation. The other side's processes, devices and forwards must be unchanged. Never stop, reconfigure or issue commands to a developer's ADB server or devices. If the emulator refuses ports outside the scan range, Studio visibility still fails G1.

**This gate covers emulators only.** Physical devices stay unproven whatever its verdict, and none may be connected during it. Evidence counts only as [one whole run with both Studio orders bound to it](../eval/android/report.md#how-the-verdict-is-made). When an inventory is unclear or an unknown device appears, the run ends.

### Slots and device leases

Two separate things:

- A **slot reservation** is the right to use emulator capacity. It outlives any one emulator.
- A **device lease** is one running emulator: process, start time, executable, AVD folder, serial, ports, run token. It exists inside a reservation.

**Decision.** Keep both in one small SQLite file per macOS user, outside every data folder, changed only inside `BEGIN IMMEDIATE` transactions. Desktop, CLI and preview then share one truth. Start with one slot.

1. Reserving writes a random owner token and a generation number.
2. **Handover is one transaction.** When a tester ends with reports waiting, the reservation's holder changes from the tester to the first verification and the generation goes up. The old device is torn down and a new one started while the slot stays taken. Another process never sees it free.
3. Each driver call checks the generation, so a late call from the previous holder is refused.
4. Reports wait in order, before any new exploration. Regression runs and sign-in windows use the same queue.
5. Another process gets `deviceBusy` at once, without changing stored results.
6. Liveness is process, start time and executable together. A reused PID or an old heartbeat proves nothing, and a sleeping Mac must not lose its lease.

The existing limits of [six testers](../packages/engine/src/sessions/tester-start-queue.ts) and [two verifications](../packages/engine/src/findings/verification-queue.ts) are not emulator capacity. A waiting Android job must not occupy a web verification place, and its deadline starts only when it holds a device.

**Cost of one device.** Verification waits until exploration ends, so the tester never hears a verdict in its next tool result. Show pending counts, and measure repeated reports in C.

### Prepare, pause, stop, crash

1. Create a unique AVD from the pinned image. Fix locale, time zone, font scale, keyboard, animation and permissions, and record them. No Google account, shared clipboard or developer files, and no restored backup.
2. Put the network policy in place and check it **before** installing the app.
3. Install, then confirm package, version and signer. The engine alone launches the app.
4. Use a fresh device per attempt until a faster reset proves equal. Clearing the package is enough only for apps where A showed it.
5. **Pause** keeps the lease and blocks actions, capture and model work. Set [`newCommandTimeout`](https://appium.io/docs/en/latest/reference/session/caps/) to 0 and keep a deadline on each call. On resume check session, app, user and screen. The app may have changed meanwhile.
6. **Quit.** The shell [ends the engine after 5 seconds](../apps/desktop/electron/engine-process.ts). First close the gate and save interrupted jobs, then clean up within that time.
7. **Watchdog.** A small process outside the engine holds a pipe to it. When the pipe closes, it re-reads the lease and stops only processes that match PID, start time, executable and AVD folder. It unmounts sign-in storage. Anything uncertain is quarantined and shown. Bundle it as its own entry in [bundle.mjs](../apps/desktop/scripts/bundle.mjs).
8. Never resume a half-finished write after a crash.

### Clean restarts and slow tools

A tester may ask for `restart_clean` between journeys or after an uncertain write. It takes no arguments. The engine picks device, build and user.

- **Hold the clock.** [`elapsedMs`](../packages/engine/src/tester/tester-clock.ts) counts while the status is `running`, and [tool calls need that status](../packages/engine/src/tester/tester-run.ts). Do not reuse `paused`, which belongs to the user. `clockHold` freezes the clock and frames, and the start queue uses it too.
- **Separate deadline.** 180 s per restart to begin with, and at most 8 restarts per session. Calibrate in A. On expiry the segment ends, reporting is disabled for it, and the tester hears why.
- **Harness timeouts.** Set 240 s explicitly: `timeout: 240` for PI, whose unit is seconds, and `timeout: { execution: 240000 }` for OpenCode. Probe's answer arrives only when a tool ends, so a client's own HTTP limit may also apply.
- **Prove it.** Hold a tool for 60, 75, 90 and 180 s in both real harnesses. Require one dispatch, one answer, no retry and no active time or token charge during the hold. Test the 180 s deadline as a controlled timeout. If a harness fails, return a job ID immediately and use bounded, read-only `wait_for_device` calls for that same job. Repeat the timing, pause and cancellation tests. Report any extra model turns and tokens separately.
- Pause, steer and stop must work during a restart. Today `pause()` waits for the call in flight, so the restart needs its own cancellation.

## Sign-in without an SDK

**Experiment for A.** Test whether Probe can reuse device state after the developer signs in by hand on a disposable emulator. Nothing is copied from personal devices, and no token, cookie or key is taken out of the guest.

### Signing in

1. The developer picks a user name, such as Admin, and confirms that it is a disposable account.
2. Before first boot create the encrypted workspace and enforce the network policy. Start a fresh, visible emulator with the app. The timeline shows only *Signing in privately*.
3. **During that phase disable all observation.** no Appium session, tree, screenshot, screen stream, packet capture, logcat, clipboard sync, MCP tool or model. Emulator and driver output goes nowhere, not to a file that is deleted later. A test plants secrets and searches everything.
4. The developer types the password, one-time code or SSO login in the emulator window. List identity-provider hosts and ports up front. Allow only declared sign-in services in addition to the normal policy, without relaxing Local addresses only. If this cannot be enforced, refuse that sign-in method. Remove the extra access before any automated observation. Declare any required token refresh endpoint separately as a normal service.
5. The developer opens a screen that shows who is signed in, then presses **Save**.
6. Probe shuts the device down cleanly, stores the state, starts a copy under the normal policy and checks it. Only then is the user saved.

| Sign-in method | Position |
|---|---|
| Password form | First case |
| One-time code | Typed by the developer. Works while the session it creates lives. Probe never reads messages or stores code seeds |
| SSO | Native apps should use an [external browser](https://www.rfc-editor.org/rfc/rfc8252.txt), so the image needs one. Test in A |
| Google account, passkey, biometrics, device-bound sign-in | Unsupported until tested one by one |
| App that needs device integrity | Unsupported. [An emulator is not reported as a genuine device](https://developer.android.com/google/play/integrity/verdicts) |

### Storing it

**Experiment.** Compare two forms and prefer the first if both pass:

- **Disk state:** shut down after sign-in, keep the user-data disk, cold boot a copy each time. No memory contents are stored.
- **Full snapshot:** faster, but holds memory with secrets, is [tied to image, settings and emulator](https://developer.android.com/studio/run/emulator-snapshots) and is unreliable with software rendering.

[Android Keystore keys](https://developer.android.com/privacy-and-security/keystore) are designed not to leave the device. Probe therefore moves the whole disposable device, never keys, and only on the same Mac. Whether they survive each form is part of the experiment.

**Protection.** One AES-256 encrypted disk image per user, made with macOS `hdiutil` and the passphrase on standard input. Wrap the random passphrase with the [existing encryption](../packages/engine/src/sign-in/encryption.ts) and [Keychain key](../packages/engine/src/sign-in/encryption-key.ts), bound to the user ID. Mount it only while in use, and clone and run each attempt inside it, so that no plain copy reaches another folder. Exclude it from backups. If running inside it is too slow or unreliable, saved sign-ins do not ship. Never fall back to unencrypted storage.

**Binding.** Check user ID, project, application ID, signer, environment, image and revision, emulator version, device settings and original build digest before boot. Refuse mismatches. Only an explicit candidate-build check may stage an update on a disposable copy as described below.

### Checking the user, with no hook

1. **Signed-out reference.** Probe launches a clean install and records its first stable screen.
2. **Identity sign.** After the private phase, the developer selects an existing visible account identifier and, where relevant, a role. Store a keyed hash, a locator independent of the value and the read-only steps to find it. Mask the value before any model, recording or log sees it. Never embed it in selectors. Refuse ambiguous identities.
3. **Before every run and replay**, exercise a read-only authenticated view, confirm the expected identity and role, exclude the signed-out state and return to the recipe baseline. For online apps require a fresh authenticated response visible through ordinary UI behaviour. A cached profile alone proves nothing. Recheck after resume and before accepting a changed outcome. If confirmation would destroy the final state, take the final sample first. Uncertain identity, expiry or role drift makes the result inconclusive.
4. If the app exposes no safe way to check this, mark the user **Signed in, account not confirmed**. Permit exploration only. Findings stay Not verified.

Names can be reused, IDs cannot. Removing "Admin" and adding it again makes a new user, and old findings refuse to replay as it. This matches the web rule.

### Expiry, rotation and isolation

Each attempt starts from the same saved state, so each may present **the same refresh token**. [RFC 9700, section 4.14.2](https://www.rfc-editor.org/rfc/rfc9700.txt) describes servers that treat a reused token as theft and revoke the login. A sign-in can then work once and break the second replay. Record what each saved user has proven:

| Reuse level | Proof in A | Allows |
|---|---|---|
| None | Second start is signed out | Exploration with a fresh private sign-in. No automatic verification |
| Sequential | 5 starts in a row, some after access-token expiry, all as the right user | One tester, then replays, one at a time |
| Concurrent | Two copies at once, both past expiry, then a third start | Parallel testers as this user |

- **Expiry** ends the run as *Sign-in expired* and the attempt as inconclusive. It never means that the bug is gone.
- **Recovery** is **Renew**: the same private window and the same user ID, after the identity sign matches. A different account must be added as a new user. Rotated state from testers is not written back.
- **Upgraded APK.** For an explicit Check fix or regression run, verify the original binding, clone the immutable baseline and stage the selected same-package, same-signer update on that copy. Install under the normal policy before launching the app. Recheck identity and starting conditions. A failed migration, refused downgrade or changed session is inconclusive. Offer fresh private sign-in on the new build without overwriting the original baseline.
- **Isolation.** Two users, crossed: each device shows only its own identity, and secrets planted for one never appear for the other, in its evidence or in its storage.
- **Deletion.** Refuse new use, stop its jobs, unmount, delete the wrapped passphrase, then delete the image. After a crash the next start finishes this. Removing a project or changing signer or environment deletes its users.

### The server is separate

Restoring a device does not restore a server. A replay may meet orders, messages or accounts that earlier attempts left behind.

- Networked apps need the *disposable* declaration, and preferably one account per tester.
- If the start screen differs because of old data, the attempt is **inconclusive: starting data differs**. Probe never repairs a server.
- **Fresh values.** The engine marks unique text it supplied, such as a name, address or title, and uses a new value per attempt in both inputs and checks. This extends [made-up accounts](../packages/engine/src/shared/made-up-account.ts).
- **Operations that work once,** such as redeeming a code, accepting an invitation or paying, are refused when recognised by control name under the existing [destructive rules](../packages/engine/src/safety/destructive-controls.ts). When a first attempt succeeds and later ones meet a different outcome, stop and report *This action may work only once*.
- Never retry an action whose dispatch is uncertain.
- A bug that needs a second user to act at the same moment cannot be verified by replaying one tester.

**If the hypothesis fails,** signed-out apps can still advance, and the developer decides whether that is worth building. Do not call it authentication support.

## Exploration

Keep [TesterRun](../packages/engine/src/tester/tester-run.ts) as the owner of model, limits, steering and pause. Move only device-dependent work behind operations used by both targets: observe, resolve, act, capture, evaluate, close. Playwright stays in `browser/`. Do not turn Android trees into fake web pages.

| Milestone | Tools |
|---|---|
| B | Read screen, tap, type, Android Back, wait for visible text, screenshot, `restart_clean`, and the shared note, coverage, report and finish |
| C | Clear, choose, double tap, long press, bounded scroll and swipe, dismiss keyboard |
| D | Rotation, background and return, declared deep links |

[The MCP endpoint](../packages/engine/src/tester/tools/mcp-endpoint.ts) registers one global list. Give it the catalog of the active tester, and derive descriptions, schemas, prompts and allowed checks from the same source. The engine checks again on execution and replay. Before changing shared prompts or tool text, run the [web evaluation](EVALUATION.md), buggy and clean, before and after.

**One action**

1. Confirm that the app under test is in front. A permission dialog, chooser, notification or other app is a blocker. Never approve system dialogs.
2. Read the tree with limits on size and depth. Mask before anything reaches a model or client. Treat it as untrusted.
3. Resolve the target again and require exactly one visible, enabled match that receives the tap, including a clickable parent. Apply destructive and sign-out rules to that control.
4. Announce masked intent, act once, then wait for completion.
5. Confirm the app is still in front, observe, capture, record. A failed step stays in history.

### Finding the same control again

The engine chooses the locator. The tester only points at an item in its latest observation.

1. Resource ID with class and container, when unique on that screen. For later screens, check stability across independent replays. Never repeat writes just to collect a locator.
2. Role and accessible name, exact.
3. Visible text with role, inside a named container.
4. A unique relation to a stable neighbour, such as the switch in the row that contains "Reminders".

Never use a coordinate, list position, driver element ID or generated value as a replay locator. Geometry is for playback only. Two matches is a blocker, not a choice. An exploration step without a durable locator can continue, but a report whose actions include it is not replayable.

| Framework | What the tree offers without app changes | Expected limits |
|---|---|---|
| Views | Resource IDs, text, state | Custom drawing, repeated row IDs |
| Compose | Roles, text, state. Test tags normally need [an app setting](https://developer.android.com/develop/ui/compose/testing/interoperability). The driver's [`mapTestTagToResourceId`](https://appium.github.io/appium-uiautomator2-driver/latest/reference/settings/) can expose them from outside | Off by default and present in 10.12.4. Test before use. Merged and missing semantics |
| React Native, Expo | Labels, text. An existing `testID` becomes the [resource name](https://github.com/facebook/react-native/blob/main/packages/react-native/ReactAndroid/src/main/java/com/facebook/react/uimanager/ReactAccessibilityDelegate.kt) | Unlabelled touch areas, changing Metro code |
| Flutter | Semantics while [accessibility is on](https://github.com/flutter/flutter/blob/master/engine/src/flutter/shell/platform/android/io/flutter/view/AccessibilityBridge.java). An existing [`identifier`](https://api.flutter.dev/flutter/semantics/SemanticsProperties/identifier.html) becomes the resource name | Whether the driver switches semantics on is an experiment. Custom painting |
| WebView, games, canvas | Sometimes a partial tree | Mixed native and web journeys are unsupported at first |

**Existing** identifiers help. Missing ones are never demanded. Do not advertise a framework by name: publish the measured share of usable controls per app and version.

### Optional vision

Some controls are visible but absent from the tree.

- C: a tester whose model accepts images may ask to look at the latest **masked, already accepted** picture. Withheld pictures are never sent. This needs image content in the MCP answer.
- A visual impression becomes a note, or a lead to confirm with an ordinary check. It cannot be `Verified`, however sure the model is.
- Tapping by picture is off. Probe could not apply its destructive-action rules or find the control again. D may test it as exploration only.
- Missing coverage is listed: *12 of 40 visible controls had no name. Probe could not test them.*

## Completion and replay

An ordinary app has no "finished" marker. **The engine derives one completion rule per action, and the engine validates it.** Neither the model nor the app supplies it.

### Deriving and validating

1. **Two clean launches** from independent copies before exploration give the start screen's stable controls and mask what changes by itself, such as clocks, ads and random text. These samples never repeat writes. Revalidate the baseline on each attempt.
2. **Before an action** the engine takes a fresh sample of the screen and assigns it a sequence number.
3. **After it,** the engine records a timeline of changes until the next action, with times. It keeps watching while the model thinks.
4. `derive-completion.ts` picks an **effect anchor**: *what* changed, such as "the text of `count`", never the value it changed to. The bug check is not an input to this function.
5. `validate-completion.ts` runs the replay evaluator over the recorded timeline and checks four conditions.
   - The rule succeeds on what happened.
   - It was false before the action.
   - It gives *unknown* on the same timeline with the effect removed, as if the tap never arrived.
   - Changing the value in the bug check does not change the rule.
6. If no rule passes, the action has no completion. Reports that depend on it are refused with the reason, and the observation stays in the timeline.

### What counts, by action

| Action | Completed when | If not |
|---|---|---|
| Launch | The start screen's stable controls are present and quiet. Splash and loading screens do not count: the [system splash ends at the first frame](https://developer.android.com/develop/ui/views/launch/splash-screen), which may still be loading | Inconclusive at 60 s |
| Tap that navigates | The old screen's anchors are gone and the new screen's are present and quiet | Unknown |
| Tap that changes the same screen | A named anchor changed **after this tap**, then stayed quiet | Unknown |
| Toggle, choose | The checked or selected state changed on that control | Unknown |
| Type, ordinary field | The field shows the typed text. If the app reformats it, the text changed and is stable | Unknown |
| Type, hidden field | Never read back. Record *not confirmed*. A following submit can confirm it only through the discovery outcome. An error there may mean mistyped input, so it is unknown | Unknown |
| Scroll | The container's visible items changed, or it reports that it cannot scroll further | Unknown |
| Back | The screen changed, or a dialog closed. Dismissing the keyboard is an action of its own | Unknown. Refused at the first screen |
| Wait for text | The text is visible within the limit | Unknown |
| **No visible effect** | Nothing. Driver success, silence and elapsed time are not evidence | *Seen, cannot be replayed*. "The button does nothing" stays an observation in A to C |

D may test whether accessibility click events reliably show that a control received a tap. Views, Compose and Flutter would each need proof.

### Success, error, or something else

Correct behaviour often looks different from the bug. A form that wrongly accepted a bad postal code will, once fixed, show an error instead of the next screen. Each action therefore has bounded outcomes:

| Outcome | Meaning | Effect on a replay |
|---|---|---|
| Primary | The effect seen at discovery, with any value | Continue. At the end the bug check decides |
| Approved alternative | A specific, developer-confirmed domain result on the final action | Re-run from scratch and apply the absence rules below |
| Other change | A new message, dialog or screen | **Inconclusive.** Show a picture and ask: *Is this the corrected behaviour?* |
| Nothing by the deadline | Tap lost, app stuck or no effect | Inconclusive |
| App left, crashed or lost its driver | Not an answer about this bug | Inconclusive |

Use one primary per action. Only the last action may have alternatives, at most three. An approval records the exact safe text, control, screen, input condition and mutually exclusive state in a new recipe revision. Require a fresh, settled effect caused by that action. Repeat every attempt from the start. Approval cannot change an earlier verdict or override a reproduction.

For example, a postal-code error attached to the right field can demonstrate rejection if the original defect was acceptance. A generic error, connectivity failure, loading state, expired session, permission prompt, unknown message or lost driver is ineligible even with approval. If the engine cannot distinguish the two outcomes positively, return inconclusive. A model cannot approve an alternative.

### Late results and stale markers

The earlier recipe waited for `status = Saved` and a changed count. That is unsafe with two quick adds:

| Moment | Status | Count, broken build | What the old rule concludes |
|---|---|---|---|
| After the first add settles | Saved | 2 | Correct |
| 0.1 s after the second add | Saved, **left over** | 3, optimistic | Done, and the count is not 4, so "fixed". **False** |
| 1.5 s after the second add | Saved | 4, final | Never looked |

Rules that prevent it:

1. **Fresh means after this action.** A value that equals the sample from just before counts as nothing. A marker that is reused must be seen to leave and come back.
2. **Phases are recorded.** Two or more values after one action make it multi-phase.
3. **A horizon.** Wait at least the larger of 3 s and three times the slowest change seen, and at most 20 s. If more is needed, refuse: *too slow to check reliably*. The anchor must also be quiet for the last second, with no visible progress indicator.
4. **Wait the whole horizon** for multi-phase actions, repeated controls and successive actions that could change the same evidence. Only independent single-phase intermediate actions may continue after three clean observations and the quiet period. Unclear attribution is inconclusive.
5. **The final check is read at the end of the horizon, for both answers.** A value that appears briefly neither proves nor clears a bug.
6. If a replay shows a later change than the recipe knew, stop, lengthen the horizon in a new revision, and restart all attempts. Horizons never shrink.

**What remains.** A build that shows a wrong but quiet screen, gives no sign of loading and changes after the horizon can still mislead Probe. No outside observer can rule that out. So the result says *not seen within 4.5 s*, never "fixed". A known miss that yields a false absence fails G3. Count it even if discovered outside the planned sample. Restrict the supported class to outcomes with positive completion evidence and repeat the whole gate. If the indistinguishable case remains in scope, stop.

### Recipe example: two adds, delayed

```json
{
  "platform": "android", "version": 1, "revision": 1, "entryStep": 0,
  "baseline": {
    "screen": "cart", "withinMs": 60000, "quietMs": 1000,
    "all": [
      { "type": "elementText", "target": { "resourceId": "dev.probe.fixture:id/items" }, "equals": "Items: 0" },
      { "type": "elementState", "target": { "resourceId": "dev.probe.fixture:id/add" }, "state": "enabled" }
    ]
  },
  "actions": [
    { "do": "launch", "completion": { "kind": "baseline" } },
    {
      "do": "tap", "target": { "resourceId": "dev.probe.fixture:id/add", "screen": "cart" },
      "completion": {
        "kind": "effect", "phases": "multiple", "slowestSeenMs": 1500, "horizonMs": 4500, "quietMs": 1000,
        "primary": { "type": "textChangedSinceAction", "target": { "resourceId": "dev.probe.fixture:id/items" }, "screen": "cart" },
        "approvedAlternatives": []
      }
    },
    {
      "do": "tap", "target": { "resourceId": "dev.probe.fixture:id/add", "screen": "cart" },
      "completion": {
        "kind": "effect", "phases": "multiple", "slowestSeenMs": 1500, "horizonMs": 4500, "quietMs": 1000,
        "primary": { "type": "textChangedSinceAction", "target": { "resourceId": "dev.probe.fixture:id/items" }, "screen": "cart" },
        "approvedAlternatives": []
      }
    }
  ],
  "checks": [{ "type": "elementText", "target": { "resourceId": "dev.probe.fixture:id/items" }, "equals": "Items: 4" }]
}
```

The fixture's `status` text exists to tempt the engine. The recipe does not use it. Broken gives 2, then 3, then 4. Corrected gives 1, then 2.

### One attempt

1. Fresh device, staged build, the finding's user. Verify all of them, and the network policy.
2. Launch and require the baseline. Evaluate a screen-specific defect as a conjunction of the screen and the assertion. A positively identified mutually exclusive screen makes that conjunction false. An unreadable or missing screen is unknown. If the bug check already holds here, the attempt is **inconclusive**. The web rule about an added match stays web-only.
3. For each remaining action, resolve one target when required on the expected screen, act once and require completion. Read the check between steps.
4. **Reproduced** needs every step complete, the check seen false before the last action, and true at the end.
5. **Absent** needs every step complete and the defect demonstrably false at the end of the horizon. On the primary path require the expected screen and a readable false check. On an approved alternative path require positive proof of the mutually exclusive result. A field-specific rejection can disprove acceptance even when the success screen never opened. Missing content alone cannot do so.
6. Everything else is **inconclusive**. A missing node, partial tree, unloaded list item, unavailable log or lost driver never means absent.

First checks: exact text, element text, enabled state, visibility, and count inside a fully visible container. Keep refusing typed text read back, generated IDs and "reached a screen" as [proof](../packages/engine/src/findings/weak-checks.ts).

**Launch defects.** A bug on the very first screen, or a crash at start, holds on entry, so A to C cannot verify it. Keep it as an observation with its recording. D may compare against a build that the developer names as good.

### Tests this design must pass

| Test | Required |
|---|---|
| Two adds, delayed, broken and corrected | Broken reproduces, corrected is absent. Neither decides before the horizon |
| Same, with a stale `Saved` | Same result. The marker is never chosen as sole completion |
| Transient value equals the buggy value, final value is correct | Not reproduced |
| Tap lost by the driver, and a rebuilt button that does nothing | Inconclusive both times. Never absent, Passed or exit 0 |
| Fix rejects invalid input instead of navigating | Inconclusive until approved, then absent only on a fresh replay proving rejection |
| Network error, stale validation message, expired account or wrong role | Always inconclusive. Reject approval and preserve standing |
| First tap finishes during the second | Not credited to the second |
| Hidden field, wrong value, error shown | Inconclusive |
| Spinner forever, splash of 5 s and of 70 s | Stop at the deadline. 5 s passes, 70 s is inconclusive |
| Late change after the horizon | Count against ground truth even when the driver stopped observing. A false clearance fails G3 |
| Rename every fixture marker to random text | Probe's results do not change |
| Two independent bugs with a clean restart between | The second recipe holds only its own entry and steps |

## Verdicts and history

A run has 1, 3 or 5 attempts, as now. The finding's word and the project's standing answer different questions: *is it reliably proven?* and *is it still there?*

| Attempts | Finding | Project standing | Exit |
|---|---|---|---:|
| All reproduced | Verified | Present, or **Returned** if it was Gone | 1 |
| Some reproduced, others absent (1 of 3) | **Not verified**, with counts | Present, or **Returned** if it was Gone | 1 |
| Some reproduced, others inconclusive or failed | **Not verified**, with counts and reason | Present, or **Returned** if it was Gone | 1 |
| Cancelled after one reproduced | Interrupted, with counts | Present, or **Returned** if it was Gone | 1 |
| All absent, verified before | No longer reproduces | **Gone** | 0 |
| All absent, never verified | Not verified | Unchanged | 0 |
| None reproduced, any inconclusive | Not verified, with reason | Unchanged, with a notice | 2 |
| Setup failed or cancelled, none reproduced | Verification error or Interrupted | Unchanged, with a notice | 2 |

**One valid reproduction ends Gone.** It proves that the bug can still happen, even though 1 of 3 is not enough for Verified. A valid reproduction meets the full attempt rules on an identified build. Only saved runs change standing. Comparison mode still exits 1 on a reproduction. Exit 0 means no reproduction and every attempt complete. An interrupt signal to the CLI process keeps exit 130. JSON carries `attempts`, `isComplete` and `standing`.

This is new behaviour for Android only. Today `lastResultOf` in [project-bugs.ts](../packages/engine/src/findings/project-bugs.ts) reads any later "Not verified" as present, so a blocked recheck can end Gone, and a partial reproduction does not show as Returned. [Web exit codes](../packages/engine/src/cli/commands.ts) also return 0 when steps were blocked and nothing reproduced. Record both as web issues and decide them separately.

**History.** For saved runs keep every attempt of the newest 20 runs per finding, and always the newest conclusive run. `latestAttempt` moves with each run. `latestConclusive` moves on any valid reproduction, or when all attempts are absent for a previously verified finding and any required regression expectation also passes. Check fix and regression checks write the same history in one transaction against the same recipe revision. A notice such as *Last check inconclusive: sign-in expired* sits beside Gone without replacing it.

**Older builds.** Keep a compact per-finding index of digest and last saved run sequence beyond the 20-run window. A comparison returns the same attempt counts and exit code, with no writes to history, index or standing. If the selected APK is the discovery build, or was last checked before the newest conclusive build:

- Default to **compare only** and save nothing.
- Show both dates, for example *You checked this build on 12 March. A newer build was checked on 14 March*.
- Offer **Save as the current result** separately and `--save-older` on the command line.
- If saved, name the build in the standing. A reproduction then shows Returned on that digest.

Never infer order from file names or version labels. An unknown digest is a normal new build.

**Regression checks.** Keep the verified-first rule and the ban on masked inputs. One attempt per check. **Passed** needs a complete attempt, the bug absent, and the saved text visible on the expected screen. A reproduction is Bug present, or Returned after a pass. Everything else is Needs review. In that case update only the latest attempt, preserving the last conclusive result and standing even if the original bug check was false. Editing the text starts a new revision.

**Run all.** [check-runs.ts](../apps/desktop/src/state/check-runs.ts) sends one request per row. Stage once, pass the same handle and digest each time, and release in `finally`. If the handle or bytes fail, stop before another install and mark the rest *Earlier result*. Test overwriting and deleting the original APK after the first row.

## Network

**Enforcing** what an app may reach and **showing** what it did are separate problems. A log is not a wall, and a wall gives little detail.

### Enforcement

Only declared services may be reached. [Private sign-in](#signing-in) has its own temporary list. Test revocation, including open connections, before automation starts. Keep enforcement active without traffic logging during sign-in. Everything else must fail: the internet, other machines, other host ports, ADB, emulator console and gRPC, Appium, Probe's own ports, link-local and metadata addresses. Android's [`10.0.2.2` is the Mac's loopback](https://developer.android.com/studio/run/emulator-networking-address), so listening on loopback protects nothing from the guest. Keep [Local addresses only](../packages/engine/src/safety/network-scope.ts) and its rules for declared services.

Test in this order. Each is an **experiment**:

| Candidate | Idea | Known problem |
|---|---|---|
| N1. Limit the emulator process on the Mac | Guest traffic leaves through the emulator, so a rule on that process and its children covers TCP, UDP and IPv6 without touching the guest. Try a macOS sandbox profile first | `sandbox-exec` is marked deprecated. Helper processes such as `netsimd` must be covered. Does not see traffic inside the guest |
| N2. Per-app rules in the guest | Android has [per-app network blocking](https://source.android.com/docs/core/data/ebpf-traffic-monitor). Can also protect the driver's port inside the guest | Needs root, so not a Play image. That image may lack the browser that SSO needs |
| N3. Probe's own VPN app on the device | [Always-on VPN can block everything outside it](https://developer.android.com/develop/connectivity/vpn) | Another component to build and maintain, outside this estimate. Guest loopback needs separate proof |
| Proxy settings | Not enforcement. [Some apps ignore them](https://developer.android.com/studio/run/emulator-networking-proxy), and UDP is not covered | Rejected as a wall |

**Reaching the developer's server.** Apps already use `10.0.2.2:<port>`, `localhost:<port>`, a LAN address or a test host. Allow the declared one. For `localhost`, Probe adds the usual [`adb reverse`](https://reactnative.dev/docs/running-on-device) for that port only. The app keeps its configuration, HTTPS rules and certificates.

**Acceptance.** Use only listeners and receivers owned by the experiment, on an isolated machine. This checks a safety boundary and is not an attempt to break the platform.

1. A small client app opens ordinary connections to allowed and forbidden test listeners, on host and guest. An allowed one must succeed, so that failures mean something.
2. Repeat for TCP, UDP, WebSocket, DNS changes, redirects, IPv4 and IPv6, and from the background.
3. Judge by receivers and listener logs, not by the client's word.
4. Remove the policy while running. Probe must notice, stop the device and mark the evidence inconclusive.
5. Start with the policy missing. The app must not launch.
6. Check that the app cannot open a connection to the driver's port in the guest. If it can, and N2 or another transport cannot prevent it, the configuration fails.

**Zero** forbidden connections, over all cases, on each image and tool version that is supported. Unknown is a failure.

**Offline-only is a technical demo.** If only "no network at all" passes, show it internally with apps whose merged manifest lacks `INTERNET`. It does not advance to a preview and is not described as native support. Asking developers to remove the permission would break rule 1.

### What can be shown

| Source | Shows | Does not show |
|---|---|---|
| Policy | Blocked attempts, if the chosen method reports them | Reasons inside the app |
| Declared plain-HTTP service through Probe's own `localhost` forward (D) | Method, path, status, time | Traffic by any other route |
| HTTPS | At most host, port and time | Method, path, status, body. Decrypting needs the app to [trust another certificate](https://developer.android.com/privacy-and-security/security-config), which Probe will not ask for |
| [Logcat](https://developer.android.com/tools/logcat), limited to this app and attempt | Messages, crashes, whatever the app logs | A complete record |

The Network tab says *Not available for this app* or *Partial*, never an empty list that looks like "no requests". Request checks stay disabled unless the source is complete for that attempt. Never store headers, bodies or raw packets.

## Recording and privacy

Reuse the recorder, frame files, live channel and [range reads](../apps/desktop/src/lib/frame-recording.ts). Convert and mask in engine memory. An unmasked picture never reaches disk or a client.

### What can and cannot be promised

**A tree read before and after a picture cannot prove that no secret was visible in between.** A one-frame reveal, a toast or a keyboard suggestion can fall in the gap. So:

- Use **synthetic data only**. Say so at launch and in the setup check. Probe reduces exposure and does not guarantee that recordings are secret-free.
- **Withhold the whole picture** instead of painting over part of it, on risky surfaces: password fields, nodes [marked sensitive](https://developer.android.com/reference/android/view/accessibility/AccessibilityNodeInfo#isAccessibilityDataSensitive()), known secrets anywhere in the tree, the keyboard while such a field has focus, notifications, system dialogs, other apps, and [secure windows](https://developer.android.com/security/fraud-prevention/activities).
- Withholding starts **before** the field gets focus and ends after the screen changed and two trees agree that nothing risky remains.
- **Unknown surfaces** without a readable tree are recorded only when the session has no saved user and no typed secret.
- An accepted picture needs the same app, window, size and generation, and the same absence of risky regions, before and after it. Otherwise show a timed gap with a reason.
- A blank secure window is not a bug.

Consecutive previews share trees: tree, picture, tree, picture, tree. The first tree reads took about a second, so this may still miss the frame-rate target. If so, the target fails. Do not skip the check to pass it.

### Quality targets

These are product targets, not measurements.

| Target | Milestone A sample | Release sample, per supported setup |
|---|---|---|
| Usable picture for supported, non-sensitive steps: **100%** | 200 steps over the fixture and 2 apps | 1,000 steps over the cohort |
| Ordinary live preview: **≥ 2 frames/s** | 3 runs of 5 min, median and slowest minute | 10 runs of 10 min, with a second app on the Mac under load |
| Time that recording adds to a step: **≤ 1 s p95** | The same 200 steps, recording on and off | The same 1,000 |
| Local seek: **< 250 ms p95** | 100 random seeks, also while recording | 500, on a 60 min session |
| Highlight position: **≤ 5 px** | 5 targets, 20 times each | Each profile, plus rotation when offered |
| Planted secrets found anywhere: **0** | 200 risky transitions | 1,000 |
| False fixes or passes: **0** | 60 negative controls | 300 negative controls |

*Usable* means accepted, of the settled screen, attached to the right step and sharp enough to read. Sensitive steps are counted apart and shown with their share. A high withheld share is reported as a limit, not removed from the numbers.

Zero in a sample is not zero in the world. With independent trials, 0 of 60 is compatible with a true rate up to about 5%, and 0 of 300 with about 1% (95% one-sided). Say "none detected in 300 trials".

Search for planted values in model input, live frames, the database, recordings, exports, logs, temporary folders, driver and emulator output, and what is left after a forced quit. Pixels need their own check: plant a distinctive pattern, because text search cannot read images.

**Playback details.** Keep step pictures when Record video is off. Keep one idle capture in flight. Drop results from an earlier step, pause or rotation. Draw a tap on the picture before it, and drop the highlight if the screen changed. [`session.frames`](../packages/engine/src/engine/rpc-handlers.ts) returns only time, offset and length today, so geometry and gap reasons must be added. Set the driver's idle wait explicitly: its [default is 10 s](https://appium.github.io/appium-uiautomator2-driver/latest/reference/settings/).

## Feature coverage

IDs refer to [FEATURES.md](FEATURES.md).

| Area | Android version | From |
|---|---|---|
| Shell, palette, settings, toasts (F-001–019, 601–617, 701–704) | Same. App and device replace host and port. Settings add tool paths and Probe's devices | B |
| CLI and app links (F-801–802) | APK commands, compare and verify, separate preview scheme. Exercise both web and Android links | B |
| Retention (F-807) | Apply existing retention to Android session data and recordings. Remove expired build handles and abandoned devices separately. Never delete an active lease or a saved sign-in during routine session cleanup | B |
| New session, projects (F-201–218, 803, 808–809) | Same form. Device profile replaces viewport. Responsive testing is not offered until several profiles pass | B, C |
| Live (F-101–124) | Same tabs, grid, timeline, notes, steer, pause, stop | B |
| Replay (F-301–314) | Same lanes, speeds, keys, before and after, tool calls. Gaps are visible. Plays without a device | B |
| Findings, handoff (F-401–418, 804–805) | Same triage, undo, dismissal, duplicates, regression. Duplicates compare app, screen, user and checks | B, C |
| Map (F-501–511, 806) | Screens from activity plus stable landmarks, without user content and counts. Dialogs are states. No coverage percentage, because the total is unknown | C |
| Run review | Adds: unnamed controls, withheld pictures, actions without completion, refused reports, network and sign-in limits | B |
| Several users | Private sign-in, turns through users, access checks, replay as the finder | C |
| Several testers at once | One at first. Then one tester and one verifier, then two testers with separate users. Up to six only where measured. Queued testers say so, and turns in sequence are not called simultaneous | D |
| Console | Masked logcat for this app and attempt | C |
| Crash and hang | [Exit reasons](https://developer.android.com/reference/android/app/ApplicationExitInfo) with matching process and time. A crash check needs that evidence. Hangs later | C, D |
| Network | As [above](#what-can-be-shown) | B states limits, D adds sources |
| Exports | Markdown and JSON with app, build, screen, user, attempts. Masked prompt with a rebuild and verify command. A WebDriver outline instead of the Playwright stub. No raw selectors taken from the app as commands | C |
| Source links | Only when a trace matches this exact build and a file inside the project | D |
| Strategies, limits, budget, model choice | Same. Same subscription, API and free rules, no fallback | B |

New-session strategies, limits and billing must not fork. If a feature is unavailable, its place shows why.

## Evaluation

### Fixture

`fixtures/android/` is a tiny Views project with one key for all variants. Keep its key, APKs and emulator disks out of Git. Its log is ground truth for the scorer only.

| Variant | Behaviour | Expected |
|---|---|---|
| Broken, corrected | One add gives 2, or 1 | Reproduced, absent |
| Two adds delayed, broken and corrected | Optimistic value, final after 1.5 s, status text left over | 4 reproduces, 2 is absent |
| Late | Final value after the horizon | Inconclusive unless independently established. False absence fails G3 |
| Blocked | Button missing, or two that look alike | Inconclusive |
| Dirty | Count kept from before | Inconclusive before the first tap |
| Dead button, lost tap | No effect | Inconclusive |
| Different outcome | Error instead of next screen | Inconclusive until approved |
| Stalled, slow splash | Never settles, or late | Inconclusive at the deadline |
| Two journeys | Second bug after a clean restart, uncertain write in the first | Separate recipes, no retry |
| Sensitive | Password, one-frame reveal, keyboard, secure window | Withheld, none found |
| Signed in | Two accounts, expiry, rotating refresh tokens, migration on upgrade | As in [Sign-in](#sign-in-without-an-sdk) |

### Unmodified apps, from milestone A

Pin a commit and build the project's own variant. Read the licence before use, and do not commit APKs. Repository status, licence and source manifests were checked on 2026-12-28. For the four that A uses, G0 has since [read the merged manifests](../eval/android/report.md#builds). **None was run.** Merged manifests may contain more permissions.

| App | UI | Why | `INTERNET` in source manifest |
|---|---|---|---|
| [Loop Habit Tracker](https://github.com/iSoron/uhabits) (GPL-3.0) | Views | Real, offline, stateful. [Release 2.3.2](https://github.com/iSoron/uhabits/releases) includes a ready debug APK | No |
| [Android Architecture Samples](https://github.com/android/architecture-samples) (Apache-2.0) | Compose | Small to-do app with a fake remote | No |
| [Now in Android](https://github.com/android/nowinandroid) `demoDebug` (Apache-2.0) | Compose | Larger. Local demo data, still asks for network | Yes |
| [Compass](https://github.com/flutter/samples/tree/main/compass_app) (check licence file) | Flutter | Development data, or a local server with a login on `localhost:8080` | Flutter debug adds it |
| [Joplin](https://github.com/laurent22/joplin) (check licence file) | React Native | Large, real, works offline | Yes |
| [Mattermost Mobile](https://github.com/mattermost/mattermost-mobile) (Apache-2.0) | React Native | Reserve for C: real accounts and roles on a self-hosted server | Check merged |
| An app made with the current Expo template | Expo | The ordinary new project | Yes |

**A uses Loop, Architecture Samples, Compass and Joplin.** Keep Now in Android and Mattermost untouched as held-out apps for C.

**Real bugs with a public fix.** Build the fix and its parent commit:

| Pair | Tests |
|---|---|
| Loop [`b0a504d`](https://github.com/iSoron/uhabits/commit/b0a504d85d54), sorting by status, [#1508](https://github.com/iSoron/uhabits/issues/1508) | Order and stable data |
| Joplin [`012297d`](https://github.com/laurent22/joplin/commit/012297d52a80), blank note after Back closes search, [#12781](https://github.com/laurent22/joplin/issues/12781) | Several Backs, keyboard, a check on missing content |
| Joplin [`56b3cc3`](https://github.com/laurent22/joplin/commit/56b3cc3dc2d9), save icon not visible, [#12782](https://github.com/laurent22/joplin/issues/12782) | A visual bug that the tree may not show. It may be ineligible |

Freeze the ten pairs and success criteria before running G3. Use more public fixes first, then small patches made by the evaluator. For each pair record both commits, environment, reset procedure, observable defect, independent ground truth and why the chosen action sequence tests the fix. Include lost taps, unexpected errors and delayed results as negative controls. Report public and synthetic results separately. Patches exist only in the test copy, never as something Probe asks for. The answer key never reaches a prompt.

**Collect per app and commit:** build command, merged permissions, signer, `testOnly`, size, share of controls with a durable locator, share of actions with a completion rule, pictures withheld, restart time, start-screen stability over 5 launches, reasons for every refusal.

| Measure | A | C |
|---|---|---|
| Actions on scripted journeys with a valid completion rule | ≥ 70% per app | ≥ 80% per app |
| Defect pairs that end Verified on the old build and *No longer reproduces* on the fix, with no help | ≥ 6 of 10 | ≥ 8 of 10, held-out apps reported apart |
| Same, after at most one approved outcome | ≥ 8 of 10 | ≥ 9 of 10 |
| Correct build reported as buggy, or false fix | 0 | 0 |

Ineligible reports count as misses. If A falls short, more work on completion comes before B. These limits are product judgement, set in advance so that results cannot move them. Raise them once a baseline exists.

**Denominators.** Freeze the journeys before measuring. Count every intended UI action once, including unsupported or blocked actions in the denominator. Report per-app counts alongside percentages. A pair succeeds only when every required attempt has the expected verdict. Run automatic evaluation before the assisted pass. Never tune on the held-out apps. For 60 negative controls use ten each of lost tap, stale marker, delayed update, connection error, expired user and incomplete tree. Scale each category to 50 for release. Any false clearance anywhere blocks progression.

**Repeatability.** Development: 3 attempts per variant. A: 20 clean starts for the single and the two-add variants, over at least 3 cold boots. Release: 20 per supported defect and build on each supported setup, 20 of 20 reproduced on broken, 0 of 20 on corrected, and blocked attempts count as failures. 20 of 20 supports a true rate of about 86% or more, not certainty.

**Models** come after that, with both harnesses separately. Report precision, recall, duplicates, blocked steps, time and tokens, with [no AI judge](EVALUATION.md). Look into every verified finding on a clean build. Live tests stay opt-in with `PROBE_LIVE=1`, on subscription or free models.

## Milestones and gates

One engineer, with an SDK and this class of Mac. Estimates are judgement, not measurement.

| Milestone | Estimate | Result |
|---|---:|---|
| **A. Feasibility** | 2–4 weeks | A report with raw results and one decision. No product code changes |
| **B. Internal build** | 6–9 weeks, only if A passes | The whole loop inside Probe, on the fixture and one unmodified app |
| **A and B together** | **8–13 weeks, conditional** | Excludes a VPN component, a second driver and repairing a failed gate |
| **C. Developer preview** | Not estimated | Packaged preview, users, both harnesses, wider apps |
| **D. Broader support** | Not estimated | Parallel testers, profiles, more frameworks and sources |

### Milestone A, in order

Stop at the first failure that has no agreed way forward.

| Gate | Question | Pass | Otherwise |
|---|---|---|---|
| **G0. Manifests** (first) | What do real development builds declare? | Inspect the merged manifests of four apps and three fresh templates | Missing artifact means pending. Record the blocker and complete independent inspections. Never substitute source XML |
| **G1. Control** | Is ownership safe? | [Private ADB](#a-private-adb-in-both-directions), 3-minute pause, forced quit during boot and replay, no orphans, no change to the developer's devices | Stop |
| **G2. Network** | Can declared services be the only ones? | [Zero forbidden connections](#enforcement) with an unmodified networked app working | Offline only: **technical demo**, no B without a new decision. Neither: stop |
| **G3. Completion** | Can the engine tell when ordinary apps are done? | The [test table](#tests-this-design-must-pass) and the A thresholds, zero false fixes in 60 | Rework before B, or stop |
| **G4. Recording** | Useful and safe enough? | The [A targets](#quality-targets) | Stop on leakage. Rework performance and repeat before B |
| **G5. Sign-in** | Can private sign-in be reused? | Sequential password sessions, correct user, isolation, deletion and no traces. Record SSO, one-time code, upgrade and rotation separately | Disable unproven methods. Any leak stops work. If reuse fails, assess signed-out scope separately |
| **G6. Harnesses** | Can long restarts finish or time out safely? | Both harnesses pass [timing and cancellation tests](#clean-restarts-and-slow-tools) directly or through the tested two-step restart | Stop if neither route works on either harness |

Do G0 on the first day, and G2 before spending time on G4 and G5.

**Decision after A.** Require completed G0 and passing G1–G4 and G6 on one named setup. Advance with authenticated scope only if G5 passes. If reuse alone fails, advancing signed-out only needs an explicit scope decision. Any privacy or ownership failure stops progression. Offline-only remains an internal technical demo. A pass applies only to the tested image, emulator, driver and policy. Repeat affected gates on version changes.

### Milestone B demo

1. A scripted tester finds the two-add bug in the fixture, and later a pair in Loop.
2. The report waits, takes over the slot, and reproduces 3 of 3.
3. Restart Probe with no device running. Scrub the recording.
4. Check fix on the corrected build ends as No longer reproduces and Gone.
5. Save a regression check. It passes. Remove the button: Needs review, still Gone.
6. A build that fails 1 of 3 ends as Not verified and Returned.
7. The original APK compares without saving. Choosing to save names its digest.
8. A web session runs unchanged.

**C needs** B, the same gates repeated in the packaged app and CLI, both harnesses, C thresholds and held-out apps. **D** plans each capability on its own evidence.

**Withdrawal.** If an update breaks a gate, refuse new Android runs on that combination and keep recordings readable. Record shipped behaviour in [PRODUCT.md](PRODUCT.md), setup in the README and results in [EVALUATION.md](EVALUATION.md).

## Change sets

In order. Each can be reverted alone. "Real" needs an emulator and is opt-in through a proposed `PROBE_ANDROID=1`, which fails clearly when tools are missing. Everything else runs without an SDK.

| # | Change | Main paths | Tests | Undo |
|---:|---|---|---|---|
| 1 | **A.** Fixture, runner, gate experiments, report | `fixtures/android/`, `eval/android/` | Real, one JSON line per attempt | Delete folders |
| 2 | **B.** Contract, old rows, validation, fake Android target, mock screens | `packages/contract`, `engine/input-schemas.ts`, `storage/`, `projects/`, `apps/desktop/src/mock/` | Mock: old databases, mixed projects, bad input | Revert. No Android rows exist yet |
| 3 | **B.** Preview app with its own identity | `apps/desktop/package.json`, `electron/`, `findings/export-findings.ts`, `findings/agent-handoff.ts` | Packaged: both apps open | Remove preview app and folder |
| 4 | **B.** Pure completion, recipe and verdict code | `android/completion/`, `findings/` | Mock: recorded timelines, whole test table, exits, Gone rules | Unused until 7 |
| 5 | **B.** Build staging, slots, leases, ADB, emulator, watchdog, clock hold | `android/builds/`, `android/devices/`, `tester/tester-clock.ts`, `sessions/` | Mock: races between two processes. Real: G1 again | Android off, `probe devices --clean` |
| 6 | **B.** Network policy, driver session, observing, acting, capture | `android/driver/`, `android/network/`, `tester/step-executor.ts`, `tester/screen-recorder.ts`, `tester/tools/` | Mock: fake driver through the scripted harness. Real: G2, G4 again | Android off |
| 7 | **B.** Verification, history, regressions, CLI, desktop flow | `findings/`, `engine/regressions.ts`, `cli/`, `views/` | Mock and real: the B demo | Android off, recordings stay |
| 8 | **C.** Saved users | `sign-in/`, `android/sign-in/`, `SignInFields.tsx` | Mock: lifecycle. Real: G5 again, two users | Delete users, feature off |
| 9 | **C.** More tools, map, logs, exports, Gradle command, both harnesses | `tester/`, `exploration/`, `review/`, `projects/` | Before and after web evaluation, then the cohort | Per feature |
| 10 | **C.** Packaged gates and release samples | `docs/`, `eval/` | Everything, in packaged app and CLI | Preview not published |

Rules: `android/` never imports from `browser/`, or the reverse. A shared function moves to a neutral folder when both need it. Follow [the code rules](../AGENTS.md), one topic per file. Split `StepExecutor` by moving work out, not by adding platform branches throughout.

```sh
pnpm typecheck
pnpm lint
pnpm test
node apps/desktop/test/visual/shots.ts
pnpm --filter @probe/desktop package
# Before and after prompt, tool or report changes, set MODEL_REF to an eligible model.
PROBE_LIVE=1 pnpm eval --model "$MODEL_REF"
PROBE_LIVE=1 pnpm eval --model "$MODEL_REF" --clean
# G0 and G1 each have a runner. Tools and options are in eval/android/report.md:
PROBE_ANDROID=1 node eval/android/run.ts --gate G0
PROBE_ANDROID=1 node eval/android/ownership/run.ts --other-platform-tools "$OTHER_PLATFORM_TOOLS" --appium "$APPIUM"
# G2 to G6 have offline scoring and simulations. Neither can pass a gate:
node eval/android/gates/cli.ts cases --gate G2
```

| Covered by mocks | Only a real emulator shows |
|---|---|
| Contract, old data, form, states, completion logic, verdicts, handover races, handles, clock | ADB interference, boot and reset, trees per framework, real timing, network enforcement, pictures, sign-in reuse, teardown |

## Start here

**Next assignment to paste into a new session**

> Read AGENTS.md, docs/MOBILE-ANDROID.md and eval/android/report.md. G0 passed on run 2. G1 passed the private emulator trial. Continue with the disposable-account procedure in eval/android/report.md, using experiment-owned devices and private SDK copies only. A person must run both real Android Studio orders. Prove both directions of ADB isolation before other device work. Keep untested conditions pending. Record reproducible evidence, blockers and the next gate in the status record. Do not widen the source preview beyond local servers that the user names. Do not add a Probe SDK, hooks or app changes.

**Checklist for milestone A**

- [ ] Read [AGENTS.md](../AGENTS.md), this file, then [replay-verification.ts](../packages/engine/src/findings/replay-verification.ts), [verification-queue.ts](../packages/engine/src/findings/verification-queue.ts), [step-executor.ts](../packages/engine/src/tester/step-executor.ts) and [saved-sign-ins.ts](../packages/engine/src/sign-in/saved-sign-ins.ts).
- [x] Compare the current commit with `8d2cdae`, and recheck paths if they differ.
- [x] Run `pnpm install`, `pnpm test`, `pnpm typecheck` and `pnpm lint`. Record what already fails. *2026-12-28: nothing fails.*
- [ ] Prefer installed, pinned tools and isolated experiment directories. Keep the developer’s SDK, devices and server untouched. Never accept licences automatically. Inspect third-party build scripts and run them in an isolated build environment with no personal or harness credentials. G0 requires no emulator. Use only experiment-owned devices from G1 onward.
- [ ] Record versions of macOS, emulator, platform tools, image, Java, Node, Appium, driver, OpenCode and PI. The earlier harness checks used PI 1.11.0. This Mac now has 1.12.0.
- [x] **Do G0.** For Loop, Architecture Samples, Compass, Joplin and fresh React Native, Expo and Flutter projects, pin the revision or generator and dependency lock. Build each documented variant unchanged. Record whether JS is bundled or a development server is required. Use the final APK, including any permissions merged from dependencies. Keep failures visible. *Approved on 2026-12-28 after Antigravity reviewed run 2 and the lead reproduced the results. Compass's lock hash is lost, and Architecture Samples has no lock file.*
- [x] Save the sanitized G0 table in `eval/android/report.md`. Include date, Probe and app revisions, tool versions, variant, build command, SHA-256, package, signer fingerprint, merged permissions, `debuggable`, `testOnly`, launch activity and ABI. Distinguish lack of `INTERNET` from proven containment. If a build fails, record the failing step and remedy instead of inferring eligibility.
- [x] Create `fixtures/android/` with *broken*, *corrected*, *two adds delayed* and *dead button* first. All five were built and inspected. [One tap on the emulator](../eval/android/report.md#fixture) distinguished the broken and corrected builds. The delayed and dead-button variants still need device runs.
- [x] Create the opt-in runner in `eval/android/`. *G0 only. Later gates add theirs.* Write one sanitized JSON object per attempt to `eval/android/results.jsonl` with gate, case ID, setup ID, app revision, build digest, attempt number, expected and observed result, reason and timings in ms. Keep raw device data, credentials, personal paths and APKs out of the report and Git. A missing required observation cannot pass.
- [ ] Do G1, then G2. Do not start change set 2 before the decision on A.
- [ ] At each stop, update the gate record below with date, tested versions, report section, pass counts, failures and the next action. Keep the report as evidence and this file as the only plan.

**Run these G0 checks for each built artifact.** Set `APK` to its path and use the pinned SDK tools on PATH. `manifest permissions` leaves out `uses-permission-sdk-23`, so take permissions from `manifest print`. The runner does this. [Complete examples](../eval/android/report.md#repeat-it).

```sh
shasum -a 256 "$APK"
apkanalyzer manifest permissions "$APK"
apkanalyzer manifest print "$APK"
apkanalyzer files list "$APK"
apksigner verify --print-certs "$APK"
```

## Decision and status record

| Gate | Last result | Next action |
|---|---|---|
| G0 | **Approved 2026-12-28.** Antigravity passed [run 2](../eval/android/report.md#g0-what-real-development-builds-declare). The lead reproduced all 14 rows using private SDK tools. All 7 required builds matched the build record and 5 declare `INTERNET`. Run 1 remains historical. | Proceed to G1. Network containment requires separate G2 evidence. |
| G1 | **Pending Android Studio.** The [corrected emulator trial](../eval/android/report.md#corrected-emulator-trial) passed all 116 checks in seven automated cases on 2026-12-28. The lead and Antigravity verified the rows and cleared the Studio test. Physical devices remain unproven and out of scope. | In a disposable standard macOS account, run the automated cases again and [both Android Studio startup orders](../eval/android/report.md#the-part-that-needs-android-studio) with the same checkout and tools. Review the paired evidence before G2. |
| G2 | Pending. N1 [held in a first trial](#the-network-wall) with a real app, outside the scored cases. [Offline tools](../eval/android/report.md#g2-to-g6-offline-tools) are ready | Write the collector for the 249 cases on an isolated network with a second machine |
| G3 | Pending. [Offline tools](../eval/android/report.md#g2-to-g6-offline-tools) are ready, with no device evidence | Freeze pairs and run scripted replay against ground truth |
| G4 | Pending. [Offline tools](../eval/android/report.md#g2-to-g6-offline-tools) are ready, with no device evidence | Measure capture and search for planted secrets |
| G5 | Pending. [Offline tools](../eval/android/report.md#g2-to-g6-offline-tools) are ready, with no device evidence | Test private login, expiry, restore, upgrade and deletion |
| G6 | Pending. [Offline tools](../eval/android/report.md#g2-to-g6-offline-tools) are ready, with no device evidence | Run both harnesses through restart and interruption |

These are planning choices unless a row identifies a user requirement. Experimental choices remain conditional on their gates.

| Item | Status, 2026-12-28 |
|---|---|
| Android support | **A [source preview](#the-source-preview) without internet, off by default. Nothing packaged. Milestone A is in progress. G0 passed. G1 passed the private emulator trial and awaits both real Android Studio startup orders.** |
| No app changes for any Probe feature | Decided, by the user |
| Web and Android contract only, iOS later and separate | Decided |
| One tester, one slot, one profile at first | Decided |
| Appium 4.1.0 and UiAutomator2 10.12.4 | Decided for A. Recheck before shipping |
| Offline-only is a demo | Decided |
| Any valid reproduction ends Gone. Exit 1 | Decided |
| Older build: compare unless saved explicitly | Decided |
| Different outcome needs the developer's approval | Decided |
| Separate preview app and data | Decided |
| Network method N1, N2 or N3 | N1 in the source preview, by the [first trial](#the-network-wall). G2 decides |
| Reusable sign-in, disk or snapshot | Open hypothesis: G5 |
| Completion on ordinary apps | Open: G3 |
| Preview speed with safe capture | Open: G4. Early timings suggest risk |
| 60–90 s tool calls | Open: G6. PI needs an explicit timeout |
| Emulator ports beyond the scan range | Accepted by 36.1.9 on six ports from 5586 to 5682, with a warning. Its own help is wrong. Studio's view of them is open: G1 |
| Emulator's own discovery file, `netsimd` port, `adb -e` calls | New in G1. [Findings](../eval/android/report.md#what-this-adds-to-the-plan) |

### Where review points were resolved

| Review point | Resolution |
|---|---|
| Plan needed fixture markers, seeds or a login helper from the app | Removed. [Rules](#rules-that-do-not-bend), [Sign-in](#sign-in-without-an-sdk), [Completion](#completion-and-replay) |
| Stale marker and transient count gave a false fix | [Late results](#late-results-and-stale-markers), with recipe and tests |
| Error and success both end an action | [Bounded outcomes](#success-error-or-something-else) |
| Lost tap or no-op passed as fixed | Always inconclusive |
| Partial reproduction left a bug Gone | [Verdict table](#verdicts-and-history) |
| Older APK rewrote history silently | Compare by default, explicit save |
| File changed between check and install, or during a batch | [Frozen build and handle](#inspect-and-freeze-the-build) |
| Signer change, `testOnly`, tool paths | [Builds and devices](#builds-and-devices) |
| Another process took the device during handover | [One-transaction handover](#slots-and-device-leases) |
| Private ADB port treated as isolation | [Both directions](#a-private-adb-in-both-directions) |
| Quit after 5 s left emulators behind | Watchdog with verified ownership |
| Restart used tester time or hit harness timeouts | [Clock hold and explicit timeouts](#clean-restarts-and-slow-tools) |
| Preview shared identity with the installed app | [Separate app, links and data](#keep-the-preview-apart) |
| Web "added match" rule on Android | Not used |
| Launch defects | Stated as a limit until D |
| Trees treated as proof that pictures are safe | [Honest scope](#what-can-and-cannot-be-promised) |
| Offline result could advance as support | [G2](#milestone-a-in-order) |
| Estimate too low | A 2–4, B 6–9, together 8–13 weeks, conditional |

### Not verified in this research

- No emulator, app, driver or harness was run for this revision. All numbers under *Measured* come from the earlier experiment, whose raw files no longer exist.
- Whether a macOS sandbox profile can enforce the network rules of G2. In G1 one held emulator 36.1.9 away from the internet, with this Mac's ports still open and without `netsimd`, which could not be reached under that profile.
- Whether Keystore keys, sign-ins and SSO survive a disk copy or snapshot on an emulator.
- Whether Flutter exposes its semantics as soon as the driver connects. Its source ties this to the accessibility state.
- Whether the older platform tools and OpenCode 2.6.7 behave like the current source and docs that were read.
- Whether the on-device driver server checks its callers elsewhere. Only two files were read.
- Reproduction of the listed bugs in the evaluation apps. Builds and merged manifests are now in the [report](../eval/android/report.md).
