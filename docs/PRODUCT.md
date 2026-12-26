# Probe: product

Probe is a local-first desktop app (macOS first) where developers launch autonomous AI testers against a web app. Testers explore, find bugs and record everything. Probe verifies each bug by replaying it, and the developer reviews, replays and exports it.

**User:** a developer running a web app locally who already pays for an AI subscription or has a model configured in OpenCode or PI.

**Promise:** no separate AI bill. Probe drives the harness the user already has, never reads its credentials, and never switches to paid usage by itself.

| In scope for v1 | Out of scope for v1 |
|---|---|
| Everything in [FEATURES.md](FEATURES.md) | Cloud sync, accounts, team features |
| OpenCode and PI harnesses | Codex, Claude Code, Antigravity, direct APIs as *testers* (the adapter allows them later) |
| Chromium, viewport emulation for tablet and phone | Real devices, Firefox, WebKit, native apps |
| Apps reachable without login, or via pages a tester can sign in to with details in the instructions | Stored test accounts (proposed, not in the design) |
| macOS packaging (unsigned) | Signing, notarization, auto update |

**Differences from the approved design**

| Design | Built | Why |
|---|---|---|
| Model picker: Claude API, Claude Code, Codex, Ollama | Same control, listing models found in OpenCode and PI | Harness-first requirement |
| Settings "AI providers" with API keys | Same section, listing providers read from the harnesses with billing type. No key entry | Credentials stay in the harness |
| Settings "Agent CLIs" | OpenCode and PI status, path, Locate | Same layout |
| Dollar budget always shown | Dollars only for pay-per-use models. Others show tokens, cached input included, and the Budget slider becomes a token limit (1 to 50 million, default 10) | Contradiction C-10; long runs used a plan without any cap |
| Findings shows bugs only | Below the bugs, "What limited this run" lists where testers got stuck or did not look | "0 bugs" looked the same for a clean app and a stuck run |
| Verification verdict | Interrupted and Verification error appear alongside the existing verdicts, with retry available | An incomplete replay cannot establish whether a bug still occurs |
