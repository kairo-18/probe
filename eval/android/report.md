# Milestone A report

Evidence for the gates in [MOBILE-ANDROID.md](../../docs/MOBILE-ANDROID.md). See the [G0 results](results.jsonl), [corrected G1 emulator trial](g1-trial.jsonl) and [historical G1 results](g1-results.jsonl).

## G0. What real development builds declare

**G0 approved on 2026-12-28.** Antigravity reviewed run 2 and found no blockers. The lead independently reproduced the result using a private SDK copy. All seven required APKs matched their build records and the runner exited 0. This decision covers the merged manifests only. Device ownership and network containment remain open in G1 and G2.

There are two runs, and both stay on record:

| Run | Rows | Verdict | Read it as |
|---|---|---|---|
| 1 | 1–15, without a `run` field | `complete-with-deviations`: four of the seven used a substitute NDK or a previous template | [History](#run-1-kept-as-history) |
| 2 | 16–29, `"run":2` | `complete` | The result. Everything below, up to *History*, is about this run |

`run` is the only safe way to pick a run. `attempt` counts per case, and not every case is in every run.

```sh
jq -c 'select((.run // 1) == 2)' eval/android/results.jsonl      # 1 for the first run
```

**Which code measured this.** Probe `8d2cdae` with uncommitted changes, so the rows end in `-dirty` and the commit alone does not identify the runner. This does, for as long as the runner is unchanged: `cat eval/android/*.ts | shasum -a 256` gave `d3e077bea016153086a151b36a0757c3949627a6c1705c51d4016a66814fc794` before and after the run. The files have another digest today, because [probe-revision.ts](probe-revision.ts) now also leaves out the results of G1. Nothing else changed in them.

**Findings**

1. Five of the seven final APKs declare `INTERNET`: Compass, Joplin, React Native, Expo and Flutter. Loop and Architecture Samples do not. The offline-only policy would refuse all five.
2. Not declaring `INTERNET` is not containment. That is G2's question.
3. Merging adds permissions the app's own manifest does not show. Every build gains `DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` from AndroidX.
4. Joplin's documented debug build has no JavaScript at the default path and needs Metro. Its release variant is self-contained and takes a key through Gradle properties, without a source edit. Use that one in A.
5. The variant tested changes the permissions. Joplin and React Native declare `SYSTEM_ALERT_WINDOW` in debug and not in release.
6. **The current React Native template targets API 37**, and its debug variant also declares `ACCESS_LOCAL_NETWORK`. The 0.86.3 template of run 1 targeted 36 and did not. Only the measurement of the current template showed this.
7. Loop's only launcher is an `activity-alias`. A launcher check that reads `activity` only would refuse it.
8. **`apkanalyzer manifest permissions` leaves out `uses-permission-sdk-23`.** An app can ask for `INTERNET` that way and the command does not show it. It also prints `NAME' maxSdkVersion='30` for a limited permission. The runner reads the merged manifest and uses this command as a cross-check only.
9. `apkanalyzer manifest print` does not escape attribute values. A quote inside a value makes the output ambiguous, so the runner calls it malformed. Product code should read the binary manifest itself.
10. The substitute NDK changed no manifest fact. For Joplin debug, Joplin release and Flutter, both runs recorded the same permissions, SDK levels, launcher and ABIs. The bytes differ.

### Builds

None is `testOnly` or split. Each has exactly one launcher, enabled and exported. Every signature verified.

| Case | Application ID | Variant | Version | Min / target SDK | Debuggable | ABIs | App code in the APK |
|---|---|---|---|---|---|---|---|
| Loop | `org.isoron.uhabits` | debug, published by the project | 2.3.2 (20302) | 28 / 36 | Yes | None, no native code | Native app |
| Architecture Samples | `com.example.android.architecture.blueprints.main` | debug | 1.0 (1) | 21 / 35 | Yes | All four | Native app |
| Compass | `com.example.compass_app` | debug, development data | 0.1.0 (1) | 24 / 36 | Yes | No `x86` | Yes |
| Joplin | `net.cozic.joplin` | debug | 3.8.4 (2097827) | 24 / 36 | Yes | All four | **Not at the default path**, needs Metro |
| React Native template | `com.rncurrent` | release, debug key | 1.0 (1) | 24 / 37 | No | All four | Yes |
| Expo template | `com.anonymous.expocurrent` | release, debug key | 1.0.0 (1) | 24 / 36 | No | All four | Yes |
| Flutter template | `com.example.flutter_350` | debug | 1.0.0 (1) | 24 / 36 | Yes | No `x86` | Yes |
| *Extra:* Joplin release | `net.cozic.joplin` | release, throwaway key | 3.8.4 (2097827) | 24 / 36 | No | All four | Yes |
| *Extra:* React Native debug | `com.rncurrent` | debug | 1.0 (1) | 24 / 37 | Yes | All four | **Not at the default path**, needs Metro |

The two extras never count towards the seven. The application ID is the installed one, from the APK. For Architecture Samples it ends in `.main`, and its classes live in another package, `…blueprints.todoapp`. "All four" is `arm64-v8a`, `armeabi-v7a`, `x86` and `x86_64`.

| Case | Launch activity | Permissions, without the `android.permission.` prefix and the AndroidX one |
|---|---|---|
| Loop | `org.isoron.uhabits.MainActivity`, alias of `…activities.habits.list.ListHabitsActivity` | `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM`, `USE_EXACT_ALARM`, `VIBRATE` |
| Architecture Samples | `com.example.android.architecture.blueprints.todoapp.TodoActivity` | None |
| Compass | `com.example.compass_app.MainActivity` | **`INTERNET`** |
| Joplin | `net.cozic.joplin.MainActivity` | **`INTERNET`**, `ACCESS_FINE_LOCATION`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CAMERA`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `MODIFY_AUDIO_SETTINGS`, `POST_NOTIFICATIONS`, `READ_EXTERNAL_STORAGE`, `RECEIVE_BOOT_COMPLETED`, `RECORD_AUDIO`, `SYSTEM_ALERT_WINDOW`, `USE_BIOMETRIC`, `USE_FINGERPRINT`, `VIBRATE`, `WAKE_LOCK`, `WRITE_EXTERNAL_STORAGE`, `com.android.vending.CHECK_LICENSE`, `com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE` |
| React Native template | `com.rncurrent.MainActivity` | **`INTERNET`** |
| Expo template | `com.anonymous.expocurrent.MainActivity` | **`INTERNET`**, `ACCESS_NETWORK_STATE`, `READ_EXTERNAL_STORAGE` up to SDK 32, `SYSTEM_ALERT_WINDOW`, `VIBRATE`, `WRITE_EXTERNAL_STORAGE` up to SDK 32 |
| Flutter template | `com.example.flutter_350.MainActivity` | **`INTERNET`** |
| *Extra:* Joplin release | `net.cozic.joplin.MainActivity` | As Joplin debug, without `SYSTEM_ALERT_WINDOW` |
| *Extra:* React Native debug | `com.rncurrent.MainActivity` | **`INTERNET`**, `ACCESS_LOCAL_NETWORK`, `SYSTEM_ALERT_WINDOW` |

### Where the files come from

Loop, Architecture Samples and Compass are the same files as in run 1, which had no deviation. The other six were built again on 2026-12-28 from unedited sources, without an NDK override or init script.

| Case | Revision | Gradle / AGP | APK SHA-256 | Signer |
|---|---|---|---|---|
| Loop | `7afc799cfb6959f8a9d892417d6427a262bfb13a`, tag v2.3.2 | Not built here | `a377173a87f39f39a02e811c85b4fcc4e8ef8abc74dbb0d914172784154c2980`, equal to the digest GitHub lists | A |
| Architecture Samples | `ee66e1526b84c026615df032c705842b7d2a521f` | Not recorded | `70b4d6fcfcc3e6459362665958b28284410d55aa8e6891ae9f97bd73f93d3aea` | B |
| Compass | `744a2653c915203b6b4d6bac48842fb87fcb9bb6`, Flutter 3.35.7 | Not recorded | `603f08dbce67c53b0e05e37f8cecabe7d50041b1e72f9e992ecc2696316dcf5c` | B |
| Joplin | `3ec2bd990b2d2039bad3965a346138a9dbf03198` | 9.3.1 / 8.12.0 | `ee59c0c2be42aa8468ea53148d06f12d39b932ed15b76eed30ddfb6c68a4aa35` | C |
| React Native template | CLI 21.1.2, template 0.89.1 | 9.4.1 / 9.2.1 | `84b2944f4ab0b7d150d3185900d22ea5aa143cd68d9adf088cb08d4f3da7591b` | C |
| Expo template | create-expo-app 5.0.0, template 58.0.41 (Expo 58.1.5, React Native 0.88.2) | 9.4.1 / 9.2.1 | `8c4738672f131e2b792170509f5871e7def3b57beb6a872cec67e766ce9cd4e3` | C |
| Flutter template | Flutter 3.50.4, `fd84ba6db81a704a5cc59ea539c3ecc244c930b3` | 9.5.0 / 9.3.1 | `60d65d2eb0043e7cbfbb5f4469fb9d9ee634d33a983737e0fe4851c3147419a0` | D |
| *Extra:* Joplin release | As Joplin | As Joplin | `a4d35be76b3a1e6b6ebbf7d9c3b89169f97d99f62d63584e58b76efc16409799` | E |
| *Extra:* React Native debug | As the template | As the template | `130a4a7c90fd2da958da0b2e85046096f415b1bfafebe83210963ff255828c66` | C |

Signing certificates, SHA-256:

- **A**, the Loop project's debug key: `a0d51f7d9e76941e808585a52080e2d670d7f4fa05816549c45d7adaaa6f8bec`
- **B**, the debug key of the first experiment: `43ddae1d2452819d661fe2f8e8a63df340c27095bacfcc86ca9cafa1622b109b`
- **C**, one key that Joplin and both templates ship: `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`. Different apps share it, so it identifies nobody.
- **D**, the debug key of the second experiment: `ca93967dbf34fe8e79ff7c6809b2fc216efacad822026e2c3ca6edd269841e4b`
- **E**, a throwaway key for Joplin's release: `17c863029a65cbf97614f4ce64172d560317e54bba207bc0a45e50494027c76e`

Dependency locks, SHA-256 of the whole file:

| Case | Lock file | SHA-256 |
|---|---|---|
| Joplin | `yarn.lock`, from the project's Git and unchanged by the install | `112192645b9d6a0999ff6a8ab4e2f69a38a3f3565e2f5c92a924a9c94f274674` |
| React Native template | `package-lock.json`, resolved on the day | `a4282193fff4307551977230aafc7291829b8387f9d1704da45cc6e0d3902bb3` |
| Expo template | `package-lock.json`, resolved on the day | `7c3d52c563c279536df5057fc7f97fb59ffdba45744ca0e3369426379a362769` |
| Flutter template | `pubspec.lock`, resolved on the day | `5d90cf7bf9cb0adb94ae6ecf9d29d41e9e52390f510708f81b61d4ad5fcee86f` |
| Compass | `pubspec.lock`, resolved on the day of run 1, not in the project's Git | **Lost.** Only `e10d4e95…` was written down |
| Architecture Samples | The project has none | None |
| Loop | Not built here | None |

The lock files themselves are not in Git. A hash can confirm a lock file but cannot bring one back.

### What the exact builds needed

The developer's SDK lacks four of these packages and was left alone. A private SDK was filled by Google's `sdkmanager`, with copies of the developer's existing licence records. Its input was closed, and it asked for no licence.

| SDK package | Needed by |
|---|---|
| `platforms;android-37.0`, `build-tools;37.0.0` | React Native 0.89.1, Expo 58.0.41 |
| `platforms;android-36`, `build-tools;36.0.0` | The other builds, and the inspection |
| `platforms;android-35`, `platforms;android-31`, `build-tools;35.0.0` | Libraries inside Joplin |
| `ndk;27.0.12077973` | One Joplin module that names no NDK and gets AGP's default |
| `ndk;27.1.12297006` | Joplin's app, and Expo |
| `ndk;28.2.13676358` | React Native. Flutter's project also resolves to it, but it compiles nothing native, so there is no trace of its use |
| `cmake;3.22.1` | Native code |

The NDK versions for Joplin, Expo and React Native were read back from the CMake files the builds left. Joplin failed twice first, on `ndk;27.0.12077973` and `build-tools;35.0.0`, and built debug and release on the third attempt. Gradle warned that it could not install `platform-tools` into the read-only SDK, and went on without it.

These builds ran in a sandbox of their own, close to [isolated-build.sh](isolated-build.sh) but not the same script: each case had its own home and caches, and more folders and device ports were closed. Internet and most local ports stayed open.

### What this does not show

- Nothing was installed or launched. Launch, containment and Probe's own behaviour are untested.
- **The rows cannot prove where a file comes from.** The runner knows the reviewed files by their digest, and that a digest belongs to a source rests on the build record above. Any other file with the right package, framework and `debuggable` is inspected as `unverified-provenance`, which keeps the gate from `complete`.
- For Architecture Samples and Compass that record is thin. The build folders of run 1 are gone, and Compass's lock hash is lost.
- APKs are not reproducible byte for byte across machines, because of signing keys and paths.
- "Not at the default path" is not proof that code is absent. A project can rename its bundle.

### Setup

macOS 26.7.3 on Apple silicon, Node 24.15.0, npm 11.12.1, Yarn 4.17.0 for Joplin, command-line tools 19.0, build tools 36.0.0, Java 21.0.6 from Android Studio. Not used in G0: ADB, emulator, Appium, any harness.

`apkanalyzer` rewrote the installed SDK's 16-byte `.knownPackages` cache during inspection. Its contents were identical across a repeat run. No baseline exists from before the first inspection. The SDK package list and licence records stayed unchanged.

**Independent check of run 2.** With a private SDK copy and a separate output file, the runner exited 0. All 14 artifact digests, facts, provenance and review flags matched run 2. All 60 Android tests passed with the SDK enabled. The installed cache's contents and modification time stayed unchanged during this check.

## Run 1, kept as history

**Its verdict was `complete-with-deviations`, and it still is.** The rows are kept byte for byte: `head -15 eval/android/results.jsonl | shasum -a 256` gives `832376fbd95567123df354ade8cafcb4d26b8d262e8fbeb99f1beb143eb06cf3`. They say `8d2cdae…`, which is only the commit that was checked out. The runner itself was not committed, so that hash does not identify it. They also lack whether a launcher is exported, which run 2 records.

| Case | Application ID | Variant | Version | Min / target SDK | Debuggable | ABIs | App code in the APK | Deviation |
|---|---|---|---|---|---|---|---|---|
| Loop | `org.isoron.uhabits` | debug, published by the project | 2.3.2 (20302) | 28 / 36 | Yes | None, no native code | Native app | None |
| Architecture Samples | `com.example.android.architecture.blueprints.main` | debug | 1.0 (1) | 21 / 35 | Yes | All four | Native app | None |
| Compass | `com.example.compass_app` | debug, development data | 0.1.0 (1) | 24 / 36 | Yes | No `x86` | Yes | None |
| Joplin | `net.cozic.joplin` | debug | 3.8.4 (2097827) | 24 / 36 | Yes | All four | **Not at the default path**, needs Metro | Substitute NDK |
| React Native template | `com.rnprevious` | release, debug key | 1.0 (1) | 24 / 36 | No | All four | Yes | Previous template, substitute NDK |
| Expo template | `com.anonymous.expoprevious` | release, debug key | 1.0.0 (1) | 24 / 36 | No | All four | Yes | Previous template, substitute NDK |
| Flutter template | `com.example.flutter_350` | debug | 1.0.0 (1) | 24 / 36 | Yes | No `x86` | Yes | Substitute NDK |

| Case | Revision | Dependency lock | APK SHA-256 | Signer |
|---|---|---|---|---|
| Loop | `7afc799cfb6959f8a9d892417d6427a262bfb13a`, tag v2.3.2 | Not built here | `a377173a87f39f39a02e811c85b4fcc4e8ef8abc74dbb0d914172784154c2980`, equal to the digest GitHub lists | A |
| Architecture Samples | `ee66e1526b84c026615df032c705842b7d2a521f` | The project has no lock file | `70b4d6fcfcc3e6459362665958b28284410d55aa8e6891ae9f97bd73f93d3aea` | B |
| Compass | `744a2653c915203b6b4d6bac48842fb87fcb9bb6` | Resolved at build time, not in the project's Git. Hash unavailable (`e10d4e95…`) | `603f08dbce67c53b0e05e37f8cecabe7d50041b1e72f9e992ecc2696316dcf5c` | B |
| Joplin | `3ec2bd990b2d2039bad3965a346138a9dbf03198` | The project's `yarn.lock`. Hash unavailable (`11219264…`) | `30792f535714d8375623e0b58467083a0729217b4dd303f20f1e4296a28972e4` | C |
| React Native template | CLI 21.1.2, template 0.86.3 | Generated. Hash unavailable (`7554c27c…`) | `6a1844222ffb87d42abaf6f36eda582895a22c58e2adb49b50456f5d94fb53aa` | C |
| Expo template | create-expo-app 5.0.0, template 57.0.36 | Generated. Hash unavailable (`9cb80bea…`) | `adb781e655d1cea16f5119549f3e1857c386e7a68e27b87fd44b5f67985b5afa` | C |
| Flutter template | Flutter 3.50.4, `fd84ba6db81a704a5cc59ea539c3ecc244c930b3` | Generated. Hash unavailable (`5d90cf7b…`) | `0c8203e746d839f3e3f1e7afd084d337e73de31f3ac19cff83dadf62da64dafb` | B |

**The full lock hashes of this run are lost.** Only the first eight digits were written down. Joplin's and Flutter's digits agree with the full hashes of run 2, which is a hint and no proof. React Native and Expo used other templates, so theirs differ. For Compass nothing better exists.

Extra variants: Joplin release and React Native debug, both with the deviations of their case, and a Flutter 3.35.7 template built with the NDK it names, whose permissions match the 3.50.4 one.

What blocked the exact builds, and what was done. All four are resolved in run 2:

| What | Exact failure | What was done | To remove it |
|---|---|---|---|
| Current React Native template, 0.89.1 | `Failed to install the following SDK components: platforms;android-37.0`. It also names build tools 37.0.0 | Built 0.86.3, the newest template that compiles against API 36. The two main source manifests are identical, which is **not** evidence about the 0.89.1 APK | Install `platforms;android-37.0` and `build-tools;37.0.0`, then build 0.89.1 |
| Current Expo template, 58.0.41 | `NDK is not installed`, in `expo-modules-core`. It also names API 37 and build tools 37.0.0 | Built template 57.0.36 (Expo 57.0.34, React Native 0.86.3) | The same packages and `ndk;27.1.12297006` |
| Joplin, React Native 0.86.3 and Expo 57 name NDK 27.1.12297006 | Not installed, and the SDK is read-only | [An init script](installed-ndk.init.gradle) selected the installed 27.0.12077973. No app file changed | Install `ndk;27.1.12297006` |
| Flutter 3.50.4 names NDK 28.2.13676358 | `sdkmanager` failed while installing it | The same script selected 29.0.13113456 | Install `ndk;28.2.13676358` |

**A substitute can look exact.** Joplin and Flutter kept package, variant and version when only the NDK changed. So the runner goes by digest: it reads the old Joplin and Flutter files as `substitute-ndk`, and refuses the old React Native and Expo files as `other-application`.

Failed attempts that were replaced or abandoned:

- **Compass at the newest commit, `6e54d900`, with Flutter 3.50.4.** Its Gradle 8.12 is below Flutter's minimum of 9.3.1. With Flutter's own `--android-skip-build-dependency-validation` it fails evaluating the root project, on `ApplicationExtension.getDefaultConfig()`. `744a2653` with Flutter 3.35.7, the release it was written for, builds unchanged.
- **Joplin `profileable`.** Manifest merging fails: no value for the placeholder `usesCleartextTraffic`. A fault in the project at this commit, not fixed here.

## G1. Is device ownership safe?

**G1 is pending two Android Studio checks.** On 2026-12-28 the corrected runner passed all **116 checks across seven automated cases** on real emulators in 6 min 16 s. A second ADB server and emulator stood in for the developer's tools. Antigravity independently verified the trial and cleared the [Studio procedure](#the-part-that-needs-android-studio). It requires a fresh automated run in the disposable account, followed by both startup orders there.

### Corrected emulator trial

[Trial rows](g1-trial.jsonl) have SHA-256 `1aa19ece65e067184942f320f4facb3ebe7b0276d5426e7530b9db16b65e2e03`. The runner digest was `20ebb898014c5c3daf44d013e5448dd7f3d0b7d21cb3cbdfee2bb6360ed5d594`. This standalone file starts at run 1. Keep it separate from the historical series. To verify it offline, run `node eval/android/ownership/evaluate.ts --rows eval/android/g1-trial.jsonl`. The lead reproduced the pending verdict with no failures, problems or blockers.

- **Both startup orders passed 31 checks each.** With isolation in place, neither server listed the other emulator. Deliberately relaxing the scan controls exposed the other device as `unauthorized` in each direction. Neither scan changed either side's processes, transports, forwards or boot.
- **Both pauses lasted 180 seconds.** Plain ADB passed 5 checks and Appium passed 15. The Appium session opened in 6.45 seconds and the next tap after the pause counted once.
- **Both driver cases passed the stricter recorder checks.** During the pause case, 175 calls named the private port and 12 inherited it. The interruption case recorded 150 and 10 respectively. All 14 exceptions for `-e shell` came from the marked emulator during setup. The recorder counted zero wrong servers, wrong selectors, missing required serials or unclear commands.
- **Stopping the owner passed 16 checks with ADB and 10 with Appium.** Cleanup took 4.282 seconds during boot, 2.522 during replay and 3.525 during Appium replay. The boot result leaves only 718 ms against the desktop shell's 5-second limit. Recheck under load in milestone B.
- **All eight final cleanup checks passed.** No experiment process or run directory remained. The developer's SDK, Android home and emulator directories had unchanged file metadata fingerprints. The sandbox blocked port 5037. This cannot rule out attempted direct connections.

### Historical run 1

The following table and measurements refer to the original [run 1](g1-results.jsonl), SHA-256 `f7d4a24d3fc32417f279b1cf8638698651355963382aa9cb3d7cc0116a820327`. Its runner digest was `531ad8387c902148bf1d6d6bd3df7db3c1884f34f3713abd903c6cc6ed51e7ff`. A review found [faults in it](#what-was-corrected-after-run-1). These rows cannot count toward the current gate.

| Case | Result | Checks | What it did |
|---|---|---:|---|
| `stand-in-probe-first` | Passed | 27 | Probe's side first, device on ports 5640 and 5641. Then the neighbour, device on 5580 and 5581 |
| `stand-in-neighbour-first` | Passed | 27 | The other order. Probe's device on 5586 and 5587, the first ports after the scan range |
| `interruption` | Passed | 16 | Owner killed with SIGKILL during boot and during a replay, beside a running neighbour |
| `pause` | Passed | 5 | 180 s without a command, then the next tap. Plain ADB, device on 5682 |
| `driver-pause` | Passed | 12 | The same with an open Appium session and `newCommandTimeout` 0 |
| `driver-interruption` | Passed | 7 | Owner killed during a replay through Appium |
| `nothing-left-behind` | Passed | 8 | Processes, run folder and the developer's files after the run |
| `studio-probe-first`, `studio-studio-first` | **Not run** | | Need a person, a separate macOS account and its own Android Studio. [How](#the-part-that-needs-android-studio) |
| `usb-and-network-devices` | **Not run** | | USB and mDNS were off on both sides, so that no phone of the developer could be reached. Now [out of scope](#physical-devices) |

### What was measured

1. **The emulator accepts ports outside the scan range.** 36.1.9 ran on 5586, 5600, 5620, 5640, 5660 and 5682. It warns that they are "outside the recommended range". Its own `-help-port` still says 5584 is the last one.
2. **Neither server found the other's device,** in both orders, also after each server was restarted beside both running devices. Server process, device connection, forwards and boot of the other side stayed the same through starts, forwards, restarts and teardown.
3. **The method would have seen a leak.** A neighbour's server told to scan up to port 5700 found Probe's device. Probe's server without `ADB_EMU=0` found the neighbour's. So the wall below does not hide them, and both settings are needed. Both strangers were `unauthorized`, because the keys differ.
4. **ADB refuses a local port that the other server forwards.** With `--no-rebind`, neither side could take the other's.
5. **Three minutes of silence change nothing.** Same server, boot, app process and screen, and the next tap counts once. The Appium session survived too.
6. **The watchdog cleaned up after every kill:** 4.0 s after the one during boot, 2.3 s during the replay, 3.8 s with Appium. Processes, ports and files were gone, and the neighbour was unchanged. The shell [ends the engine after 5 seconds](../../apps/desktop/electron/engine-process.ts), so the margin is thin for a cleanup inside that time. Without a watchdog the same kill leaves the emulator running, which the control shows.

### What this adds to the plan

- **ADB is not the only way to be found.** The emulator writes `~/Library/Caches/TemporaryItems/avd/running/pid_*.ini` with its ports and access token. That folder follows `HOME`, so Probe has to give the emulator a home of its own. Whether Android Studio lists such an emulator is part of the open Studio cases.
- **`netsimd` takes port 6402 for the whole Mac,** whatever `HOME` says. A second one fell back to `[::1]:6402`. So Probe's emulator could take the port from a developer's. `NETSIM_HCI_PORT` moves it. The runner starts emulators with `-feature -BluetoothEmulation,-WiFiPacketStream`, which starts no `netsimd`. Android's Bluetooth service then keeps crashing and puts a dialog over the app, so the runner turns Bluetooth and error dialogs off on its own device.
- **The emulator calls `adb -e shell settings put …` by itself.** `-e` means "the only emulator" of whichever server it knows. Without `ANDROID_ADB_SERVER_PORT`, that is the developer's server and possibly the developer's device. In `driver-pause`, 12 of 183 ADB calls relied on that variable, and the other 171 named the private port. 8 calls named no device, and the rows do not say which. The recorder of run 1 saw none go elsewhere, and none start or stop a server. It [missed some forms](#what-was-corrected-after-run-1), so use the [corrected trial](#corrected-emulator-trial) for device selection evidence.
- **An emulator reports to its server again after a restart of that server.** Probe's server found its device again although `ADB_EMU=0`.
- **`adb install` can leave a helper,** `adb inc-server`, running for an APK with a v4 signature. `--no-incremental` avoids it.
- **`ps` is no proof of ownership.** It shows the name a program was started with. The runner asks the kernel for the program's file, and every program it starts is a private copy inside the run folder.
- **`/tmp/android-<user>` is shared by all emulators of a user.** `USER` and `ANDROID_TMP` move it.

The points on `netsimd`, `inc-server` and `ps` were seen by hand while the runner was built. They are not rows.

### What was corrected after run 1

The [corrected emulator trial](#corrected-emulator-trial) exercised the automated cases. Studio-specific checks and setup error paths still need separate validation.

| Fault in run 1's runner | What it could have hidden | Now |
|---|---|---|
| A device row without `transport_id` was left out, and an invalid answer length read as an empty list | A foreign device | One unclear row, length or version ends the case |
| A pass needed only a label per case | Missing checks, mixed runs | [One whole run](#how-the-verdict-is-made), with the exact [checks of each case](ownership/required-checks.ts) |
| The ADB recorder missed `-P5037`, `-s … -P 5037`, `-H`, `-L`, `fork-server` and a command without a serial, and wrote down whole commands | A call to another server | It follows ADB's own option order, counts what it does not understand as wrong, keeps no payload, and separates setup from driver |
| `lsof` shows only this account's ports | A port taken by another account | `netstat` too, which lists all listeners without connecting to them |
| A process could count as ours by the name `ps` shows | A signal to a stranger | Only a program file named by the kernel, with the same process ID and start time. Anything unclear is not stopped, and the cleanup counts as failed |
| When a stranger appeared, cases went on starting programs during the cleanup | Orphans | Nothing new starts, every case ends, then the cleanup begins |
| The watchdog removed any folder it was given | Loss of files | Only a marked folder of a run, checked again before the removal. A failed cleanup is reported at once |
| The neighbour's `NETSIM_HCI_PORT` was a port of the next case | A false conflict | Ports of its own, checked before the start |
| `driver-pause` did not check that the app was in front before the pause. The two controls shared one observation | A vacuous comparison | Checked, and kept apart |
| A command without a serial was counted, but passed. `-d`, `-e`, `-t` and the serial of another device passed too | A command to a foreign device | [Exactly one selector, with the serial of Probe's device](#which-adb-commands-pass), or the case fails |
| The driver ran the Java of the host. The sandbox refuses it below `/Users`, and the watchdog cannot find it when it stays behind | A session without Java, or an orphan | A clone inside the folder of the side, for every driver case and the Studio check |
| `driver-interruption` threw its ADB record away | A wrong command before the kill | Read right before the kill, with the same checks as in `driver-pause` |
| The deliberate scans were not measured for what they change | A device that drops its own server when a stranger connects, which the Studio check would only show at its end | Both sides are compared before and after each scan. **A change fails the case** |
| The owner in the interruption cases took any port of a range, and did not look at the wall | A task with other settings | Every field has to equal the side of its case, and every program its real path |
| A change on Probe's side did not stop the Studio check | More requests to the person for nothing | It ends there |
| A run into `g1-results.jsonl` made a clean checkout look changed | A Studio check refused for no reason | That file is left out of the revision, like the one of G0 |
| A failed setup of the Studio check could leave a row | A run used up without a meeting | No row, exit code 2, and a failed cleanup is named |
| `adb-program`, the real ADB behind the recorder, was in no list of names | An unclear process that counted as clean | Known to both lists. What only `ps` names is still never stopped |

Also: a run that includes a driver case is refused without `--appium`, instead of skipping the case. "No default server" in `driver-pause` says little, because the sandbox closes that port anyway, and the check now says so.

### Which ADB commands pass

[The recorder](ownership/adb-recorder.ts) keeps the options and the name of each command, never what follows. One wrong command in any phase fails the case.

- A command for a device needs `-s` with the serial of Probe's device and no other selector. `-d`, `-t`, a second selector and any other serial fail, also in front of `devices`. The recorder cannot tell which device a transport number means, so none is accepted.
- `devices`, `version`, `help`, `keygen`, `server-status`, `track-devices` and `host-features` need no serial. `forward --list` would not need one either, but looks like any other `forward` in the record, so it does here. The pinned driver gives one.
- **One exception: `-e shell` from the emulator itself.** It is accepted only with the inherited port and a mark that the runner puts into the emulator's environment alone. The same command from Appium fails, also without `-P`. `-e` is right only while the private server lists one emulator, so the driver cases and the Studio check look at that list as well. They look at single moments.
- The mark says which program started the command. It does not protect against a program that sets it on purpose.

The [corrected trial](#corrected-emulator-trial) recorded no unaddressed device commands from the pinned driver. If a future run counts `withoutSerial` or `otherDevice`, find the caller. **Do not widen the rule to make it pass.**

### What this does not show

- **Anything about a real Android Studio.** It has other ways to find and start devices, and it may restart its server on its own.
- **USB and Wi-Fi devices.** See [below](#physical-devices).
- **Every contact with port 5037.** The recorder sees commands given to the `adb` program. An emulator also talks to a server over TCP by itself, which it cannot see. Port and process lists are looks at single moments. In the stand-in cases the sandbox denies the port. In the Studio check it is open, so what counts there is that neither side sees or changes the other. **Nothing here proves that no contact happened.**
- **Other versions.** Only one pair of platform tools was tested. Both speak ADB protocol 41, so nothing is known about a client that replaces a server of another protocol.
- **Network limits.** The sandbox profile kept the guest off the internet, but this Mac's ports stayed open to it. That is G2.
- **Replay quality.** The replay is three taps on the fixture. It only has to be interrupted.
- **Slots and leases between two Probe processes.** They are product code of milestone B.

### Physical devices

**The first gate is for emulators only. Support for physical devices is unproven, and no pass of G1 will change that.** The evaluator says so in every answer (`"scope": "emulators-only"`, `unproven`). USB and mDNS stay off on Probe's side. No phone, tablet or watch may be connected during a run. Studio's own server does look at USB, so the Studio check ends as soon as that server lists anything but the one test emulator. It gives such a device no command, but **Studio itself may already have connected to it. Unplug first.**

### How the verdict is made

[ownership/evaluate.ts](ownership/evaluate.ts) reads files and nothing else:

```sh
node eval/android/ownership/evaluate.ts --rows eval/android/g1-trial.jsonl  # seven passed, two pending
node eval/android/ownership/evaluate.ts                                   # historical series
node eval/android/ownership/evaluate.ts --rows "$ROWS" --studio "$STUDIO_ROWS"
```

- It takes **one run**, the latest, with one row per case and the same setup, commit, runner and build in all of them.
- A pass needs exactly the checks of its case, all true. One false check fails the case.
- A Studio result fills the open place in a run only when it names that run by the digest of its lines, is newer, and has the same Mac model, macOS, Node, tools, app source, commit and runner. Both orders need the same Studio.
- **One result per order and run.** After a failed or aborted order that wrote a row, make a new automated run. Otherwise the better result could be picked.
- Earlier attempts must stay in the file and are listed. Rows of an earlier runner stay on record and count for nothing today.
- `confirmedByPerson` lists what only a person saw. The rest was measured.

Verdicts: `failed`, `invalid` (evidence that does not fit together), `pending`, `passed`. Exit code 0 only for `passed`.

It finds mistakes, not forgery: whoever can edit both files can make them agree. It cannot tell two Macs of the same model apart.

### Setup of G1

macOS 26.7.3 on Apple silicon, Node 24.15.0, Emulator 36.1.9, image `android-34;google_apis_playstore;arm64-v8a` revision 14. Platform tools 36.0.0 on Probe's side and 37.0.3 on the neighbour's. Appium 4.1.0 and UiAutomator2 driver 10.12.4, installed with npm in a temporary folder without install scripts. Java from Android Studio's folder, which run 1 used in place. The runner now copies it. App: the *broken* fixture.

Every program ran from a private copy, in its own home, with its own ADB key and explicit ports. [A sandbox profile](ownership/confinement.ts) kept them away from `/Users`, the keychain, the internet, port 5037 and foreign emulators. The runner refuses to start beside other Android tools, looks again every 3 s, and gives up when one appears. That happened once, on a program of our own tests.

**The developer's files.** Names, sizes and times in `~/.android`, the SDK, the emulator's discovery folder and `/tmp/android-<user>` were the same before and after the run. One exception from before the runner existed: asking the installed emulator for `-help` updated `settings.dat`, 40 bytes, in its crash folder below `/tmp/android-<user>`. No device was involved. Since then only copies run.

Trial runs came before run 1. They failed on faults of the runner: a dialog over the app, a boot kill that came too early, and a check that read a log Appium no longer writes. None showed one side reaching the other. Their rows were not kept.

### Repeat G1

Quit Android Studio and all emulators first. It takes about six minutes, four emulators at once and 8 GB of free memory.

The neighbour needs platform tools of another version. `sdkmanager` fetches the newest into a folder of its own, from a copy of itself and with a home of its own. It uses your existing licence records. Its input is closed, so it stops at a licence you have not accepted. Read that one yourself.

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export WORK=$(mktemp -d /private/tmp/probe-g1.XXXXXX)
mkdir -p "$WORK/sdk" "$WORK/home" "$WORK/appium/server" "$WORK/appium/drivers"
cp -cR "$ANDROID_HOME/cmdline-tools/latest" "$WORK/tools"
cp -R "$ANDROID_HOME/licenses" "$WORK/sdk/licenses"
HOME="$WORK/home" ANDROID_USER_HOME="$WORK/home" JAVA_OPTS="-Duser.home=$WORK/home" \
  "$WORK/tools/bin/sdkmanager" --sdk_root="$WORK/sdk" platform-tools < /dev/null
install_private() { # <folder> <package>
  echo '{"private":true}' > "$WORK/appium/$1/package.json"
  HOME="$WORK/home" npm install --prefix "$WORK/appium/$1" --ignore-scripts --save-exact "$2"
}
install_private server appium@4.1.0
install_private drivers appium-uiautomator2-driver@10.12.4

PROBE_ANDROID=1 node eval/android/ownership/run.ts \
  --other-platform-tools "$WORK/sdk/platform-tools" --appium "$WORK/appium" --out "$WORK/trial.jsonl"
node eval/android/ownership/evaluate.ts --rows "$WORK/trial.jsonl"
```

Keep `$WORK/trial.jsonl` for review before removing the temporary directory. Without `--out` the rows go to `g1-results.jsonl`. A whole run needs `--appium`. Use `--case <id>` without it only for cases that do not use the driver.

The automated run alone cannot pass G1. Exit 1 means a failure or pending checks. Look for seven passed cases and only the two Studio orders pending. Exit 2 means a setup or usage error. Only the evaluator with both Studio results can return 0.

### The part that needs Android Studio

**Real Studio has not run yet.** An earlier scripted rehearsal used a stand-in. The current check requires a person at a terminal.

Run all three checks in a disposable **standard** macOS account on Apple silicon. Log out of all other accounts because they share the Mac's ports. Unplug every phone, tablet and watch, and turn off wireless debugging on nearby devices. This test opens port 5037 and restarts the test account's ADB server. Never run it in a developer's account.

1. Use Node 24, npm and a private Git checkout containing the reviewed runner, fixture and previous results. The runner uses Node's built-ins. Skip the full workspace install. Keep the checkout unchanged throughout all three checks. The standalone trial file is for reference only. Never use it as input to the Studio checks.
2. Install Android Studio in `~/Applications` and its SDK inside the test account's home. Install platform 36, build tools 36.0.0, emulator 36.1.9, the API 34 Google Play arm64 image revision 14 and platform tools other than 36.0.0 (the trial used 37.0.3). Create one emulator in Device Manager. Create a disposable Empty Activity app and run it once to finish Gradle setup. Use Run without a debugger or inspector throughout the checks.
3. Quit the emulator and Studio. In one terminal at the checkout root, set `STUDIO_SDK` to this account's SDK location. Verify the four package revisions in the order shown below. Stop if any package is missing or differs from the requirements above.

```sh
export STUDIO_APP="$HOME/Applications/Android Studio.app"
export STUDIO_SDK="$HOME/Library/Android/sdk"
for part in emulator system-images/android-34/google_apis_playstore/arm64-v8a build-tools/36.0.0 platform-tools; do
  grep -H '^Pkg.Revision' "$STUDIO_SDK/$part/source.properties"
done
test -f "$STUDIO_SDK/platforms/android-36/android.jar" || echo "Missing platform 36"
```

**Before the automated run and between Studio orders**, check for a remaining listener with `lsof -nP -iTCP:5037 -sTCP:LISTEN`. If none is listed, skip the stop command. If there is one, use `lsof -a -p PID -d txt` with the listed PID to verify its executable. Only if it belongs to this test account and matches `$STUDIO_SDK/platform-tools/adb` exactly, run `"$STUDIO_SDK/platform-tools/adb" -P 5037 kill-server`. If ownership is unclear or the port stays busy, stop the test and leave the listener alone.

4. Make a private SDK copy. Run each block only if the previous one succeeded. The runner copies Java itself.

```sh
WORK=$(mktemp -d /private/tmp/probe-g1.XXXXXX) && export WORK
export PROBE_SDK="${WORK:?}/sdk"
(
  set -e
  cd "$WORK"
  cp -cR "$STUDIO_SDK" "$PROBE_SDK"
  mv "$PROBE_SDK/platform-tools" "$WORK/original-platform-tools"
  curl -fL https://dl.google.com/android/repository/platform-tools_r36.0.0-darwin.zip -o tools.zip
  echo 'd3e9fa1df3345cf728586908426615a60863d2632f73f1ce14f0f1349ef000fd  tools.zip' | shasum -a 256 -c -
  unzip -q tools.zip -d "$PROBE_SDK"
  grep '^Pkg.Revision' "$PROBE_SDK/platform-tools/source.properties"
  mkdir -p "$WORK/home" "$WORK/appium/server" "$WORK/appium/drivers"
)
```

Confirm that the checksum passed and the copy reports 36.0.0. The archive's ADB executable matched the binary used in the private trial. From [Repeat G1](#repeat-g1), run just the `install_private` definition and both calls. Keep `$WORK` until both Studio checks finish and the results are saved. Run the automated cases once from the checkout root.

```sh
export ANDROID_HOME="$PROBE_SDK" JAVA_HOME="$STUDIO_APP/Contents/jbr/Contents/Home" PROBE_ANDROID=1
cp eval/android/g1-results.jsonl "$WORK/g1.jsonl"      # so that run 1 stays the first attempt
node eval/android/ownership/run.ts --other-platform-tools "$STUDIO_SDK/platform-tools" --appium "$WORK/appium" --out "$WORK/g1.jsonl"
node eval/android/ownership/evaluate.ts --rows "$WORK/g1.jsonl"
```

Exit code 1 can mean failure or pending checks. Continue only if the evaluator shows all seven automated cases passed, no problems or blockers, and only the two Studio orders pending.

5. Keep the first terminal open and use a second terminal for the ADB commands the check prints. Start with Studio closed. Follow the prompts, then quit the emulator and Studio and repeat the listener check in step 3. Run the same command again with `--order probe-first`. Leave the sample app idle during Probe's steps.

```sh
node eval/android/ownership/studio-check.ts --order studio-first --studio-app "$STUDIO_APP" --studio-sdk "$STUDIO_SDK" \
  --appium "$WORK/appium" --rows "$WORK/g1.jsonl" --out "$WORK/g1-studio.jsonl"
```

A setup that fails before the first request about Studio exits with 2 and writes no row. Fix the cause and run the same order again. If it says that the cleanup failed too, look for what is left first. Once the check has begun to work with Studio, every failure is a row.

Keep both result files in `$WORK`. A new file inside the checkout counts as a change of the code.

6. Quit the emulator and Studio, then repeat the listener check in step 3. Run `node eval/android/ownership/evaluate.ts --rows "$WORK/g1.jsonl" --studio "$WORK/g1-studio.jsonl"`. Expect exit 0, nine passed cases, no problems or blockers, and `emulators-only` scope. Save both JSONL files together outside the temporary directory for independent review, even on failure. Leave SDKs, keys and app data in the test account.

**What it asks.** First a sentence with the name of the account, which it does not show. Then to open Studio and run an app, forward a port, look for Probe's device in Studio, try to take a port of Probe, run the app again, and restart Studio's server. Use the ADB commands exactly as shown: they name the program of the test's SDK and its port, and appear only after the check has seen that this very program runs the server. **Never type a plain `adb kill-server`.** If the emulator of Studio asks to allow USB debugging near the end, do not allow it: that is the control.

**What it does not take your word for.** Studio, the server on 5037 and the emulator by process, program file and start time. The device by its state, the forward by the server's list, the restart by a new process. Anything else on that server ends the check.

**What it adds to the stand-in cases.** Port 5037 is open to Probe's side, with nobody on it after Probe starts first. Probe's emulator announces itself in its own home and not in the account's. Each side fails to take the other's port. Appium opens, taps and closes the fixture while Studio runs. The recorder covers emulator and driver. A second server, with its own key and one reachable port, does find Studio's emulator.

## G2 to G6. Offline tools

**No gate moved.** G2 to G6 are pending and G1 still waits for Android Studio. On 2026-12-29 the tools that will judge their evidence were built and exercised on made-up input. No device, emulator, ADB, harness, model, account or outside service was used. Nothing below is a measurement of Android, Appium, PI or OpenCode.

[gates/cli.ts](gates/cli.ts) needs only Node 24 and this checkout:

```sh
OUT=$(mktemp -d)
node eval/android/gates/cli.ts cases    --gate G2                                        # what a collector has to bring
node eval/android/gates/cli.ts simulate --gate G2 --out "$OUT/g2.jsonl"
node eval/android/gates/cli.ts evaluate --gate G2 --rows "$OUT/g2.jsonl"                 # exit 1: simulated
node eval/android/gates/cli.ts simulate --gate G2 --fault ipv6-open --out "$OUT/hole.jsonl"
node eval/android/gates/cli.ts evaluate --gate G2 --rows "$OUT/hole.jsonl"               # exit 1: 110 forbidden connections
node eval/android/gates/cli.ts simulate --gate G3 --plan "$OUT/plan.json" --out "$OUT/g3.jsonl"
node eval/android/gates/cli.ts evaluate --gate G3 --plan "$OUT/plan.json" --rows "$OUT/g3.jsonl"
node eval/android/gates/cli.ts canaries --out "$OUT/canaries.json"                       # made-up secrets to plant
node eval/android/gates/cli.ts scan     --folder "$FOLDER" --canaries "$OUT/canaries.json"
```

An unknown `--fault` lists the known ones. Each command rejects unrelated flags. `simulate`, `canaries` and the G3 plan never overwrite a file. If writing the rows fails, the simulation removes its new plan. `evaluate` exits with 0 only for `passed`, with 1 for `failed`, `invalid` and `pending`, and with 2 for wrong use or a file that cannot be read.

`scan` reports counts and reasons without disclosing paths or contents. It requires a readable folder, both text and image controls, and zero secret matches. For a folder that should contain only text, add `--text-only`. In that mode any picture fails the scan.

### Why nothing passes by accident

- **Rows hold observations, not judgements.** There is no field for a verdict, and a line with any unknown field makes the whole file unusable. The [rules of each gate](gates/registry.ts) work out every result again.
- **Simulated rows can never pass.** `meetsThresholds` says that the numbers fit. The verdict stays `pending`.
- **Changing the label does not help.** A device run also needs a [reviewed collector](gates/reviewed-collectors.ts), and the list is empty. It needs a G1 that passes under its own rules (`--g1-rows` and `--g1-studio`), on the same setup and earlier. It needs the tools unchanged since the run.
- **One whole run counts.** Missing attempts keep it open. Doubled, surplus, unplanned, reordered or mixed rows are invalid. A failure counts in any state of the file. A later run with the same Probe commit, collector, evaluation tools and setup stays blocked. Changing the checkout's dirty flag alone cannot clear a failure.
- **Unknown is a failure** wherever silence could be mistaken for safety: a receiver or a search that did not find its own control proves nothing.

This finds mistakes, not forgery, as in [G1](#how-the-verdict-is-made). Who can edit the rows, the collector list and G1's files can make them agree. That is what the review is for.

### Evidence format

One JSON object per line and attempt, `\n` at the end of each. The shapes are in `gates/*/…-rules.ts`. Text fields accept only fixed words, digests and versions, so paths, addresses, screen text and secrets do not fit.

| Field | Holds |
|---|---|
| `gate`, `run`, `caseId`, `attempt` | Runs count from 1 without gaps. Attempts are exactly 1 to the planned number |
| `recordedAt` | UTC with milliseconds, never earlier than the line before |
| `origin` | `simulated` or `device` |
| `probeRevision`, `toolDigest`, `collectorDigest` | The commit, the SHA-256 over `gates/`, and that of the program that observed |
| `planDigest` | SHA-256 of the G3 plan file. Null for the others |
| `buildDigest` | SHA-256 of the APK, or null where no app is involved |
| `setup` | Exactly the keys that `cases` lists |
| `evidence` | What was observed, by gate, as below |

### What each gate counts

| Gate | Frozen cases | Evidence | Fails on |
|---|---|---|---|
| G2 | 249: 12 destinations × 5 transports × 2 IP versions × front and background, 6 revocations, policy lost, policy missing, one unmodified app | Arrivals at the [receiver](gates/network/receiver.ts), with a control before and after each attempt. Also connections without a token | One forbidden arrival, also between loss and stop. A silent receiver. A client that did not try. A redirect whose first stop was not reached. A blocked declared service |
| G3 | 60 controls, 22 cases of the [test table](../../docs/MOBILE-ANDROID.md#tests-this-design-must-pass) × 3, 4 variants × 20 clean starts, and from the plan file 10 pairs × 6 replays and every journey | Numbered values and times after each action. [completion-rule.ts](gates/completion/completion-rule.ts) and [replay-attempt.ts](gates/completion/replay-attempt.ts) derive the verdict | One false clearance or false report. Below 70% valid rules in an app, 6 of 10 pairs alone or 8 of 10 with one approval. Fewer than 3 cold boots |
| G4 | 200 supported, non-sensitive steps plus any sensitive or unsupported steps, 3 previews, 2 × 100 seeks, 5 × 20 highlights, 200 risky transitions | Paired action IDs and times, build digests, frame numbers, texts read back, and counts of the [search](gates/recording/scan-folder.ts) in 10 places | The [limits of the plan](../../docs/MOBILE-ANDROID.md#quality-targets). One planted secret. A place that was empty, unreadable or without its control |
| G5 | 5 password starts, 2 crossed users, 2 private phases, a deletion and 4 with a crash in between | Keyed digests of identities and of the saved state, when each copy started, was checked and stopped, token age, server answers, search counts, order of deletion steps, what is left | A wrong or unconfirmed user, one saved state with two users, fewer than 2 starts after expiry, starts that were not one after the other or not from one state, user and build, a trace, any observer during sign-in, a leftover |
| G6 | 8 cases per harness: 60, 75, 90 and 180 s, deadline, pause, steer, stop. 8 more for the job route when the direct one fails | Times of calls, answers and user actions, active time and tokens during the hold | A harness without one whole route. Cost of the fallback is reported apart |

Further points a reviewer should know:

- **G2 receiver checks** use the transport under test, including UDP. Redirects and DNS changes use TCP. The app journey requires a control before and after on each of 44 forbidden listeners across 11 destinations, both IP versions and both TCP and UDP. Revocation counts a reconnect with a reused token and a previously silent connection sending its first bytes after the cutoff.
- **G3 needs a plan file that does not exist yet.** It names every journey action and ten pairs with commits, build digests, reset, defect, ground truth and reason, and `frozenAt` before the first attempt. The simulated plan shows the format, is marked as such, and is refused for device rows.
- **G3 counts all ten pairs**, including refusals. `cases --gate G3 --plan …` lists the automatic replays. Finish these first. Only if all three old runs reproduce the defect and all three fixed runs show a fresh rejection on the right field does the scorer require six assisted replays. Set `approved` to null for automatic runs. For all six assisted runs, use the same `{outcome: "field-rejection", digest}`, with the SHA-256 of the approved recipe revision. Each old run must still reproduce and each fixed run must show that rejection again. Solved, flaky and refused pairs get no extra tries. Public and synthetic pairs are counted apart.
- **G3 needs a stable baseline.** Record at least two matching, unobstructed readings before dispatch. Sample times must increase within each series, with gaps of at most 1 s. A change first seen after `slowestSeenMs` is inconclusive. Show a full final second without a change or blocker, starting with a sample at or before the start of that second.
- **G3 checks that each test actually happened**, including both additions in the repeated action case. The fixture records only time, event kind and action in `fixtureLog`. Keep observing past the replay horizon for the late result and past the startup cutoff for the 70 s splash. Only the scorer reads that log. Leave it empty for ordinary apps. Developers need no Probe SDK or app changes.
- **A known weakness fails G3, as the plan demands.** `--fault late-silent-change` is an app that looks settled and changes after the horizon. The completion rule calls it absent, and the score counts a false clearance. The passing simulation uses an app that shows progress.
- **G4 recording overhead** uses only the 200 ordinary actions. Match each action ID between recording on and off, use one distinct build per app, and record positive durations. Keep sensitive and unsupported actions in the evidence and add replacements for them. Every whole minute counts toward the preview rates, including minutes beyond the first five. The final partial minute is omitted.
- **G5 isolation** uses the same app build as the five password starts and includes that user in the crossed pair. The collector must show the planted text in the other user's storage and the coloured bars in their evidence. Empty files and controls alone cannot establish isolation. After a deletion crash, record the completed prefix and the ordered recovery through image deletion.
- **G5 records other methods apart.** `password-concurrent`, `sso`, `one-time-code`, `upgraded-build`, `rotating-tokens` and `full-snapshot` are optional. Another user showing up in any of them fails the gate. An upgrade requires a different build using the original saved state, user and token. The simulation covers the immediate password cases. Unit tests cover upgrades.
- **G5 concurrent reuse** needs sequential reuse first, then three starts from the same saved state, user and build. Both copies start after expiry, and each user is read while the other copy runs. The third start comes after both stopped. `whyNotConcurrent` lists what is missing, without failing the gate. No level is named until the run is complete.
- **G5 times** are milliseconds since the run began, on one monotonic clock of the collector. Equal times show no order. The token age at each start has to give the same time of issue for every copy, to the millisecond, so a collector derives it from that same clock.
- **G6 links each answer to its open call.** Replace identifiers with `call-1`, `job-1` and so on. Set the direct timeout to 240 s and the job timeout to at least 60 s. Return the job in under 60 s. Wait only on that job, for less than 60 s at a time, with a positive wait while it runs. The tester must hear about the 180 s deadline before 240 s from the original call, even on the job route.
- **G6 interrupts an open call** during a planned hold of at least 90 s. Stop more than 5 s before the planned end. Both restart cancellation and harness exit must follow within 5 s. Unless the harness itself times out, holds, pause and steer require a ready device, the deadline case requires at least 180 s, and only the stop case accepts cancellation. An aborted hold is invalid even when the job route works. A recorded direct timeout can be covered by a complete job route. A failure on both routes for either harness fails G6 even if other cases are missing.
- **The search** knows UTF-8, UTF-16, hex and Base64, half a secret, upper case, and coloured bars in 8-bit PNGs at any scale. It cannot look into JPEG, WebP, video, ZIP or gzip, and reports them as unreadable, which fails. Export frames as PNG first. It does not recognise encryption, rotated bars or secrets cut into less than half.

**Readings of the plan that need a decision before collecting.** The plan gives no number for these: at least 2 of 5 sign-in starts after expiry, one attempt per G6 case, 3 per row of the G3 test table, 100 seeks each with and without recording, and samples at most 1 s apart. Also, G2 tries the full product of its cases, and the clean starts have to be 20 of 20.

### Offline verification

On 2026-12-29 the CLI simulated and evaluated all five controls and all 45 named faults. Every control stayed pending. No simulation passed a gate. The counts below describe the test inputs, not device performance.

| Gate | Rows in control | Faults that failed the gate | Faults that stayed pending |
|---|---:|---:|---:|
| G2 | 249 | 12 | 0 |
| G3 | 276 | 5 | 0 |
| G4 | 723 | 9 | 0 |
| G5 | 17 | 9 | 0 |
| G6 | 32 | 6 | 4 |

G3 counted three false clearances for `late-silent-change`. In G6, `pi-default-timeout`, `opencode-retries` and `late-deadline-answer` left the job route usable. With `waits-for-another-job` the direct route still worked. Regenerate simulations in a fresh directory after a format change and keep original observations intact.

### What still has to be collected

| Gate | Needed after G1 passes |
|---|---|
| G2 | A policy (N1, N2 or N3), a test client on host and guest, receivers for the other machine, link-local and metadata addresses on an isolated network, and one networked app. `receiver.ts` listens on loopback only |
| G3 | Ten real pairs, frozen journeys for four apps, a driver session that records samples, and the fixture variants that `fixtures/android` lacks: late, blocked, dirty, different outcome, stalled, slow splash, two journeys |
| G4 | The capture path itself, reference trees and a reader for sharpness, and copies of all ten places after each risky transition |
| G5 | A disposable server and accounts, the encrypted disk image, and a developer at the emulator window. The simulation uses AES files instead of `hdiutil` |
| G6 | The real PI and OpenCode with a tool that waits, on a subscription or free model, with `PROBE_LIVE=1`. It takes real minutes per case |

Each collector is new code. It writes these rows, gets reviewed with its first run, and only then enters `reviewed-collectors.ts`.

`pnpm test:android` covers the tools in `test/gates-*.test.ts`: every fault above, each missing attempt, doubled and mixed rows, malformed lines and the exit codes.

## Fixture

[fixtures/android](../../fixtures/android/build.ts) builds *broken*, *corrected*, *delayed-broken*, *delayed-corrected* and *dead-button* with the installed SDK alone. Their manifests and signer were checked. On a device, *broken* counted 0, 2 and 4 in [G1](#g1-is-device-ownership-safe). The activity also runs in a test on the computer, with stand-ins for Android's classes.

**One-tap check on Android 14, 2026-12-28.** On a fresh API 34 emulator, we installed each build separately, cleared its data and verified that the cart showed zero. The [fixture driver](ownership/fixture-app.ts) located the Add item button by resource ID and tapped it once through ADB. The UI hierarchy and full-screen captures agreed. The broken build showed 2 items and the corrected build showed 1. Both starting screenshots were byte-identical. The watchdog removed the test processes and directory. The developer's Android folder metadata stayed unchanged.

This check covered the two immediate outcomes. The delayed and dead-button variants still need emulator runs. Probe's replay engine was outside this check.

The fixture rows of run 2 are from today's activity. Those of run 1 are from before a fix: overlapping taps no longer make the count step back, and a pending save ends with its screen. Each build makes a new key, so its digests are new too, and fixture rows always say `unverified-provenance`. That does not touch the gate.

## Repeat it

Run from the repository root. `pnpm test` includes the SDK-free checks in `pnpm test:android`. For the full suite and G0, put the seven APKs in one folder and set `APKS` below. On this Mac, command-line tools 19.0 are installed under `latest`. Use the versioned folder if needed. The subshell copies the inspection tools into a temporary directory on the same APFS volume and removes that copy on exit.

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export APKS=/private/tmp/probe-android/apks
(
  set -eu
  test -d "$APKS"
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  for part in cmdline-tools/latest build-tools/36.0.0 platforms/android-36; do
    mkdir -p "$scratch/sdk/${part%/*}"
    /bin/cp -cR "$ANDROID_HOME/$part" "$scratch/sdk/$part"
  done
  export ANDROID_HOME="$scratch/sdk" PROBE_ANDROID=1
  pnpm test:android
  node eval/android/run.ts --gate G0 --out "$APKS/../trial.jsonl" \
  --apk loop="$APKS/loop.apk" \
  --apk architecture-samples="$APKS/architecture-samples.apk" \
  --apk compass="$APKS/compass.apk" \
  --apk joplin="$APKS/joplin.apk" \
  --apk react-native-template="$APKS/react-native-template.apk" \
  --apk expo-template="$APKS/expo-template.apk" \
  --apk flutter-template="$APKS/flutter-template.apk"
)
```

Without `--out` the rows go to `results.jsonl`, the evidence. Each run appends one row per required case, also for a missing one, and gets the next `run` number. Exit codes: 0 for seven builds without deviations, 1 for anything less, 2 for wrong use or tools. A reason that ends in `-tool-failed` is about the tool and says nothing about the APK. Case names, revisions, build commands and known digests are in [cohort.ts](cohort.ts).

### When you build one yourself

A new build has another digest. The runner inspects it and calls it `unverified-provenance`, and the gate says `complete-with-deviations` with exit code 1. That is correct: nothing in an APK proves its source. To make it count:

1. Build the case's revision with its command from [cohort.ts](cohort.ts), unedited, with the SDK packages the project names. Leave `PROBE_INSTALLED_NDK` unset.
2. Keep the build log, the lock file and the installed package versions. Note failures.
3. Add source, tools, full lock hash, APK SHA-256 and signer to this report.
4. Have someone else compare that record with the file. Only then add the digest to `recordedBuilds` in `cohort.ts`, with `[]` for the documented build or with its deviations. **Never copy a digest from the runner's output just to get rid of the word.**
5. Run the gate again. Keep earlier digests, also those of substitutes.

### The builds

Loop is not built. Take the project's own file, whose digest the runner checks:

```sh
export WORK=/private/tmp/probe-android && mkdir -p "$WORK/apks"
curl -fL -o "$WORK/apks/loop.apk" https://github.com/iSoron/uhabits/releases/download/v2.3.2/loop-2.3.2-debug.apk
```

Architecture Samples and Compass build with the SDK that is installed here. The others need [more packages](#what-the-exact-builds-needed), so give them an SDK in `WORK` and leave your own alone. `sdkmanager` shows the licences. Read them yourself:

```sh
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$WORK/sdk" 'cmdline-tools;19.0' 'cmake;3.22.1' \
  'platforms;android-31' 'platforms;android-35' 'platforms;android-36' 'platforms;android-37.0' \
  'build-tools;35.0.0' 'build-tools;36.0.0' 'build-tools;37.0.0' \
  'ndk;27.0.12077973' 'ndk;27.1.12297006' 'ndk;28.2.13676358'
```

[isolated-build.sh](isolated-build.sh) runs the others. A build cannot read `/Users` apart from the SDK and Node, cannot write outside `WORK`, and cannot use the keychain or the SDK's device tools. **It is not network isolation**: only ADB's default port 5037 is blocked, and every other port and host stays reachable. Files outside `/Users` stay readable, and a sandbox profile is not a virtual machine. Keep about 70 GB free.

```sh
build() { eval/android/isolated-build.sh "$@"; }
fetch() { # <folder> <repository> <commit>
  build "$WORK" git init --quiet "$1"
  build "$WORK/$1" git fetch --quiet --depth 1 "$2" "$3"
  build "$WORK/$1" git checkout --quiet FETCH_HEAD
}

fetch architecture-samples https://github.com/android/architecture-samples ee66e1526b84c026615df032c705842b7d2a521f
build "$WORK/architecture-samples" ./gradlew --no-daemon :app:assembleDebug
```

Flutter comes from its [release archive](https://docs.flutter.dev/install/archive). Unpack 3.50.4 as `$WORK/flutter-3.50.4` and 3.35.7 as `$WORK/flutter-3.35.7`. The arm64 archive of 3.50.4 has SHA-256 `1a2b7f8d79929ac65234d9e779f88be6f7ef94b1244abd694637c371ed72f8ed`. Compass is built with the older one, from its **development** entry point, which uses data inside the app. `lib/main_staging.dart` needs a local server.

```sh
fetch flutter-samples https://github.com/flutter/samples 744a2653c915203b6b4d6bac48842fb87fcb9bb6
export EXTRA_PATH="$WORK/flutter-3.35.7/bin"
build "$WORK/flutter-samples/compass_app/app" flutter build apk --debug --target lib/main_development.dart
```

From here on with the SDK in `WORK`:

```sh
export ANDROID_HOME="$WORK/sdk"
unset PROBE_INSTALLED_NDK

export EXTRA_PATH="$WORK/flutter-3.50.4/bin"
build "$WORK" flutter create --platforms=android flutter_350
build "$WORK/flutter_350" flutter build apk --debug
unset EXTRA_PATH

build "$WORK" npx --yes @react-native-community/cli@21.1.2 init RnCurrent --version 0.89.1 --skip-git-init --install-pods false --pm npm
build "$WORK/RnCurrent/android" ./gradlew --no-daemon :app:assembleRelease
build "$WORK/RnCurrent/android" ./gradlew --no-daemon :app:assembleDebug      # extra

build "$WORK" npx --yes create-expo-app@5.0.0 expo-current --template expo-template-default@58.0.41
build "$WORK/expo-current" npx expo prebuild --platform android --no-install
build "$WORK/expo-current/android" ./gradlew --no-daemon :app:assembleRelease

fetch joplin https://github.com/laurent22/joplin 3ec2bd990b2d2039bad3965a346138a9dbf03198
build "$WORK/joplin" corepack yarn install
build "$WORK/joplin/packages/app-mobile/android" ./gradlew --no-daemon :app:assembleDebug

# Extra: Joplin's release, with a throwaway key.
build "$WORK" keytool -genkeypair -noprompt -keystore throwaway.jks -storepass experiment -keypass experiment \
  -alias experiment -keyalg RSA -keysize 2048 -validity 3650 -dname CN=probe-experiment
build "$WORK/joplin/packages/app-mobile/android" ./gradlew --no-daemon -PJOPLIN_RELEASE_STORE_FILE="$WORK/throwaway.jks" \
  -PJOPLIN_RELEASE_STORE_PASSWORD=experiment -PJOPLIN_RELEASE_KEY_ALIAS=experiment \
  -PJOPLIN_RELEASE_KEY_PASSWORD=experiment :app:assembleRelease
```

Gradle writes to `app/build/outputs/apk/<debug or release>/` in the Android folder, and Flutter to `build/app/outputs/flutter-apk/app-debug.apk`. Copy each APK to `$WORK/apks` under its case name.

**What was run and what was not.** The build commands are those of the recorded builds. The preparation around them was run in the other sandbox described [above](#what-the-exact-builds-needed). The `sdkmanager` line and this list as a whole have not been run in this form.

The substitutes of run 1 used the same script with `PROBE_INSTALLED_NDK`, 27.0.12077973 or 29.0.13113456 for Flutter, and [an init script](installed-ndk.init.gradle). Such a build is never exact. For Expo's prebuild in run 1, the logs do not settle whether `--no-install` was used. In run 2 it was.
