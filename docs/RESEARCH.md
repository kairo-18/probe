# Probe — Technical Research & Architecture Decisions

For native apps, use the [consolidated Android plan](MOBILE-ANDROID.md), [mobile research notes](MOBILE.md) and [iOS Simulator feasibility notes](MOBILE-IOS.md). The research dates below refer to the web product.

**Access date for all web sources, GitHub stats, and local CLI checks:** `2026-12-26`  
**Local environment verified (macOS arm64):** `opencode v2.6.7`, `pi 1.11.0` (`@earendil-works/pi-coding-agent`), `node v24.15.0`, `bun 1.3.14`, `rustc 1.89.0`, `python 3.14.0`, Playwright browsers cached at `~/Library/Caches/ms-playwright`.

> **Epistemic labels used throughout this document:**  
> - **[Verified — Local]** = Observed directly from installed CLI binaries, local package docs, or workspace files.  
> - **[Verified — Primary]** = Fetched directly from official vendor docs, Terms of Service, or GitHub API on `2026-12-26`.  
> - **[Unverified / Secondary]** = Retrieved only via search snippets or not directly fetchable; called out explicitly where gaps remain.  
> - **[Inference / Recommendation]** = Architectural synthesis and decision based on the evidence above.

---

## Executive Summary of Recommendations

| # | Topic | Recommendation |
|---|---|---|
| 1 | **OpenCode (v2.6.7)** | Spawn an isolated `opencode serve --hostname 127.0.0.1 --port <ephemeral>` controlled via `@opencode/client` (HTTP + SSE `/api/event`), using `OPENCODE_CONFIG`/`OPENCODE_CONFIG_DIR` + an empty run `cwd` while keeping default `XDG_DATA_HOME` for user credentials. |
| 2 | **PI (v1.11.0)** | Spawn `pi --mode rpc --no-session` per tester with strict isolation flags (`--no-extensions`, `--no-builtin-tools`, `--no-mcp`, `--no-skills`, `--no-context-files`, `--no-approve`, `--offline`) plus `-e <probe-extension.ts>`; use an LF-only JSONL framing client. |
| 3 | **Usage Terms** | Never extract or proxy subscription OAuth tokens. Default to user API keys / local models where ToS forbids 3P harnesses (Anthropic, Z.AI). For subscriptions, only invoke supported unmodified CLIs/protocols (OpenAI SIWC/Codex, Google Antigravity ACP, OpenCode/PI for permitted providers) and surface clear ToS notices in Settings. |
| 4 | **Desktop Shell ("Proton" vs others)** | Reject Proton (`moonbit-community/proton` is pre-1.0 MoonBit; `proton-native` is abandoned). Use **Electron (Node 24+)** over Tauri 2 and Electrobun, with the core engine decoupled as a pure Node/TS package so `probe run` CLI shares 100% of the runtime. |
| 5 | **Browser Automation** | Build Probe's own thin Browser Controller + Probe MCP Server directly on the **`playwright` library** (Node/TS), reusing Playwright's browser contexts, `ariaSnapshot`, `context.route`, video, tracing, and CDP `Page.startScreencast`. Do not drop in `@playwright/mcp` unmodified. |
| 6 | **Existing QA Agents & Replay** | Do not embed `browser-use`, `Stagehand`, `Skyvern` (AGPL-3.0), or `Midscene` (they own the LLM loop); study their DOM/visual heuristics. Use **before/after screenshots + Playwright `.webm` video + structured event log** (plus optional `.zip` trace on verified bugs), **not `rrweb`**. |
| 7 | **Persistence & Streaming** | **`node:sqlite`** (`DatabaseSync`, WAL mode) on Electron/Node 24+ (fallback: `better-sqlite3` if Electron's bundled Node lags) with blobs on disk; **local loopback WebSocket** (binary frames for CDP screencasts + JSON events/steering) + Electron IPC for shell ops. |
| 8 | **Language & Agent Framework** | **100% TypeScript (Node 24)**. **No LangChain/LangGraph**—OpenCode and PI already own the agent loop; Probe only needs a small deterministic TypeScript orchestrator. |
| 9 | **Prompt Injection & Safety** | Strip all coding/shell/FS tools from tester agents, enforce origin allowlists via `context.route`, spotlight untrusted DOM/ARIA output, isolate browser contexts, enforce controller-side budget/step caps, and verify bugs in a fresh context & session. |
| 10 | **Risks & Evaluation** | Mitigate harness churn, false positives, and laptop resource load first. Avoid swarm/orchestrator over-engineering. Evaluate precision/recall on a **private seeded-bug benchmark** (like the `Skerry` app in `Main.dc.html`), using OWASP Juice Shop only as a secondary smoke test due to training contamination. |

---

## 1. OpenCode Integration (`v2.6.7` Installed)

### Verified Facts (Local CLI + Official v2 Docs)
- **Repository & Version:** Maintained at `https://github.com/anomalyco/opencode` (236,354 stars, pushed `2026-12-26`, MIT) [Verified — Primary]. Installed binary is `opencode v2.6.7` at `/Users/kairo-18/.opencode/bin/opencode` [Verified — Local].
- **Major v1 → v2 Differences:**
  - **Shared background server by default:** `opencode` now connects to one shared background daemon (`opencode service start|stop|status`), whereas v1 spawned ad-hoc per-CLI servers. Use `--standalone` for a private server or `--server <url>` to target a specific URL (`https://opencode.ai/docs/cli.md`) [Verified — Local & Primary].
  - **SDK & Client packages renamed:** v2 uses **`@opencode/sdk`** (in-memory host via `await using opencode = await OpenCode.create()`, zero listening port, supports in-process plugins) and **`@opencode/client`** (HTTP client via `OpenCode.make({ baseUrl })`) (`https://opencode.ai/docs/build/sdk/`, `https://opencode.ai/docs/build/client/`)—replacing v1's `@opencode-ai/sdk` [Verified — Primary].
  - **Permissions schema changed:** v2 replaces v1's singular `permission` map and `bash`/`task` names with an ordered array `permissions: [{ action, resource, effect }]` (`allow | deny | ask`, **last matching rule wins**) using `shell` and `subagent` (`https://opencode.ai/docs/permissions`) [Verified — Primary].
  - **Agents config changed:** Plural `agents` key in `opencode.jsonc` or Markdown files in `~/.config/opencode/agents/<name>.md` and `.opencode/agents/<name>.md` (`https://opencode.ai/docs/agents/`) [Verified — Primary].
  - **CLI config split & plugin rewrite:** Terminal settings moved from `tui.json` to global `~/.config/opencode/cli.json` (`https://opencode.ai/docs/cli/config.md`); v1 plugins are incompatible with v2 and SQLite migrations are forward-only [Verified — Primary; v1 plugin break via secondary search summary of `opencode.ai`].
- **`serve` & HTTP API (OpenAPI 3.1.0, 214 operations):** `opencode serve [--hostname] [--port] [--cors] [--service] [--stdio]` (`https://opencode.ai/docs/build/api`) [Verified — Local & Primary]:
  - Sessions: `POST /api/session`, `POST /api/session/{sessionID}/prompt`, `DELETE /api/session/{sessionID}`, `POST /api/session/{sessionID}/fork`, `GET /api/experimental/session/{sessionID}/export`.
  - **Abort & Steering:** v2 exposes **`POST /api/session/{sessionID}/interrupt`** (not v1's `/abort`) plus a native inbox (`GET/PATCH/DELETE /api/session/{sessionID}/inbox`) for steering/canceling queued inputs [Verified — Primary].
  - **Event stream:** `GET /api/event` (consumed as an `AsyncIterable` via `client.events.subscribe()`) [Verified — Primary].
  - **Permissions:** `GET /api/session/{sessionID}/permission`, `POST /api/session/{sessionID}/permission/{requestID}/reply` [Verified — Primary].
  - **Discovery:** `GET /api/model`, `GET /api/model/default`, `GET /api/provider`, `GET /api/credential`, `GET /api/agent`. Local CLI equivalents verified: `opencode models` outputs `provider/model` lines (e.g., `google/gemini-4-neon`, `openai/gpt-5.6-luna`); `opencode debug agents` returns JSON array of agents and their permission rules; `opencode auth list` lists integrations [Verified — Local & Primary].
  - **MCP:** Configured under `mcp.servers` in `opencode.jsonc` (`type: "local"` with `command: [...]` or `type: "remote"` with `url`) (`https://opencode.ai/docs/mcp-servers/`), plus experimental API endpoints `PUT /api/experimental/mcp/{server}`, `POST /api/experimental/mcp/{server}/connect`, and client-attached WebSocket MCP (`POST /api/experimental/client-mcp/token`, `GET /api/experimental/client-mcp`) [Verified — Primary].
- **`run` JSON mode:** `opencode run --format json --model provider/model#variant --agent <name> --archived --auto --standalone "<msg>"` creates an archived session hidden from interactive session lists and streams JSON output [Verified — Local].
- **`acp` mode:** `opencode acp` speaks ACP v1 (newline-delimited JSON-RPC over stdin/stdout), spawns a private internal server without opening a network port, and reuses existing credentials (`opencode acp --login` triggers terminal login) (`https://opencode.ai/docs/cli/acp/`) [Verified — Local & Primary].
- **Paths & Isolation (`opencode debug paths`):**
  - `data`: `~/.local/share/opencode` (contains `opencode.db` and `auth.json` [path verified locally; `auth.json` co-location via search]).
  - `config`: `~/.config/opencode`, `state`: `~/.local/state/opencode`, `cache`: `~/.cache/opencode` [Verified — Local].
  - Config env overrides: `OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR`, `OPENCODE_CONFIG_CONTENT` [Secondary — search summary; exact env-var precedence in v2.6.7 **unverified** directly from `opencode.ai/docs/config`].

### Isolated Instance with Existing User Credentials [Inference]
- **Do NOT override `XDG_DATA_HOME`** if you want to reuse the user's saved credentials, because overriding `XDG_DATA_HOME` detaches OpenCode from `~/.local/share/opencode` where credentials live (and Probe should never read or copy the user's `auth.json` or DB).
- **Instead, isolate along four orthogonal axes:**
  1. Start a private server: `opencode serve --hostname 127.0.0.1 --port <ephemeral>` (avoids mutating the user's shared background daemon).
  2. Pass Probe-generated config via `OPENCODE_CONFIG` / `OPENCODE_CONFIG_DIR` (defining a dedicated `probe-tester` agent with `permissions: [{action:"*", resource:"*", effect:"deny"}, ...]` allowing only Probe's MCP server, plus Probe's MCP entry).
  3. Set session `location.directory` to a clean, empty Probe run directory so target-repo `.opencode/` files, hooks, and project instructions are never loaded.
  4. Mark sessions archived (or delete/clean up Probe sessions if not needed in OpenCode's history).
- **Needs runtime verification during prototyping:** (a) whether `opencode serve` concurrently sharing `~/.local/share/opencode/opencode.db` with an active `opencode service` daemon hits SQLite write locks; (b) exact JSONL schema of `opencode run --format json`; (c) whether `POST /api/session` supports an `archived` flag matching `opencode run --archived`; (d) whether `OPENCODE_CONFIG_CONTENT` works on v2.6.7 `serve`.

### Recommendation [Inference]
Use **dedicated `opencode serve --hostname 127.0.0.1 --port <ephemeral>` + `@opencode/client`**.
- **Why not `@opencode/sdk`?** Embedding `@opencode/sdk` pins Probe to a bundled OpenCode release (diverging from the user's installed `opencode` binary and plugin/auth migrations) and pulls OpenCode's internal runtime into Probe's Electron process.
- **Why not `opencode run --format json`?** One-shot CLI invocation cannot cleanly support `Main.dc.html`'s live user steering ("Tell Wren what to try next"), interactive pause/resume, or graceful mid-turn interruption without killing the process.
- **Why not `opencode acp` as primary?** ACP is great as a future cross-harness adapter (e.g., Antigravity, Zed-compatible agents), but `@opencode/client` gives direct access to OpenCode v2's inbox steering, `interrupt`, permission replies, model/provider discovery, and dynamic MCP registration.

---

## 2. PI (`@earendil-works/pi-coding-agent` `1.11.0` Installed)

### Verified Facts (Local CLI + Installed Package Docs at `.../node_modules/@earendil-works/pi-coding-agent/docs/`)
- **Repository & Version:** `https://github.com/earendil-works/pi` (129,697 stars, pushed `2026-12-26`, MIT, TypeScript) [Verified — Primary]. Installed locally: `pi 1.11.0` [Verified — Local].
- **SDK (`docs/sdk.md`):** In-process Node/Bun embedding via `createAgentSession({ sessionManager: SessionManager.inMemory(), resourceLoader, customTools, noTools, excludeTools, ... })`, `session.subscribe()`, `steer()`, `followUp()`, `abort()`, `dispose()`. Note: SDK sessions do **not** auto-load built-in `codemode`/`tool_search`/`mcp` extensions unless explicitly passed in `extensionFactories` (`createMcpExtension()`) [Verified — Local].
- **RPC Mode (`docs/rpc.md`, `docs/rpc-commands.md`):**
  - Long-lived subprocess (`pi --mode rpc --no-session`) using **strict LF-delimited (`\n`) JSONL** over stdin/stdout (stderr is diagnostics only).
  - **Critical framing pitfall:** Official docs explicitly warn *not* to use Node.js `readline` because `readline` splits on Unicode `U+2028`/`U+2029` inside valid JSON strings; parse raw UTF-8 chunks splitting strictly on `\n` [Verified — Local].
  - Commands support optional correlation `id` and include: `prompt` (with optional base64 `images` and `streamingBehavior: "steer" | "followUp"`), `steer`, `follow_up`, **`abort`** (waits until idle), `clear_queue`, `get_state`, `get_messages`, `get_available_models`, `set_model`, `set_thinking_level`, `get_session_stats`, `new_session`, `compact`.
  - Lifecycle: wait for **`agent_settled`** (not `agent_end`, which can still be followed by retries, compaction, or queued steers). Orderly shutdown via stdin EOF or `SIGTERM` [Verified — Local].
  - Exported TypeScript `RpcClient` wraps process spawning, correlation, and typed events [Verified — Local].
- **JSON Mode (`docs/json.md`):** `pi --mode json "<prompt>"` emits a `session` header followed by `JsonAgentSessionEvent` records (`agent_start`, `turn_start/end`, `message_start/update/end`, `tool_execution_start/update/end`, `compaction_*`, `auto_retry_*`, `agent_settled`) and exits. Delta-only `message_update` records include cumulative token/cost `usage` [Verified — Local].
- **Extensions & Built-in MCP (`docs/mcp.md`, `pi --help`):**
  - Contrary to older web posts about `pi-mono`, **PI 1.11.0 ships built-in MCP support** (`pi mcp add|remove|list|login|logout`, reads `~/.pi/agent/mcp.json` and trusted `.pi/mcp.json`). Supports `stdio` and `streamable-http` (**legacy SSE is rejected**).
  - MCP tool exposure modes: `codemode` (default), `deferred` (via `tool_search`), `direct`, `hidden`. Extensions can also register MCP servers programmatically via `pi.registerMcpServer(name, config)` or register native TypeScript tools directly (`pi.registerTool(...)`) [Verified — Local].
- **Model & Auth Discovery (`pi --help`, `pi auth --help`, `docs/subscriptions.md`):**
  - `pi --list-models [search]` prints a table of `provider`, `model`, `context`, `max-out`, `thinking`, `images` [Verified — Local].
  - `pi auth check --provider <p> --json` checks readiness (`ready | not_ready | invalid`, exit codes `0 | 1 | 2`) without exposing secrets unless `--credentials` is passed [Verified — Local].
  - RPC `get_available_models` returns full `Model` objects dynamically [Verified — Local].
  - Credentials live in `~/.pi/agent/auth.json` (overridden by `--agent-dir` / `PI_CODING_AGENT_DIR`) [Verified — Local].
- **First-class Isolation Flags (`pi --help`, `docs/environment-variables.md`):**
  - Keeping default `--agent-dir` (`~/.pi/agent`) preserves user credentials while isolating everything else via CLI flags: `--no-session` (or `--session-dir <probe-dir>`), `--no-extensions` (explicit `-e <path>` still loads!), `--no-builtin-tools`, `--no-mcp`, `--no-skills`, `--no-prompt-templates`, `--no-themes`, `--no-context-files`, `--no-approve`, `--offline`, `--system-prompt <text>` [Verified — Local].

### Recommendation [Inference]
Use **subprocess RPC mode (`pi --mode rpc --no-session`)** with a thin LF-only JSONL client, full isolation flags above, and a Probe-supplied local extension (`-e <probe-bridge-extension.ts>`) that either registers Probe's browser tools directly (talking to Probe's local loopback API) or registers Probe's local streamable-HTTP MCP server with `exposure: "direct"`.
- **Why RPC over in-process SDK?** (1) Respects whichever `pi` version the user has installed and updates independently; (2) provides hard OS process isolation per tester (clean `abort` + `SIGKILL` fallback); (3) maps 1:1 onto Probe's live UI (`steer` -> "Tell Wren what to try next", `tool_execution_*` -> Timeline, `usage.cost` -> live spend counter, `abort` -> Pause/Stop).

---

## 3. Provider Usage Terms (Third-Party Harnesses & Automated QA)

| Provider / Plan | Subscription OAuth in 3P Harnesses? | Automated / Non-Coding QA Workloads? | Risk for Probe | Primary Source |
|---|---|---|---|---|
| **Anthropic** (Claude Free/Pro/Max/Ultra/Team/Ent) | **Prohibited.** Only allowed in native Anthropic apps & unmodified Claude Code binary. | API key / Bedrock / Vertex / Foundry required for 3P products & Agent SDK. | **High (ban / token block)** if routed via OpenCode/PI OAuth. | [Claude Legal & Compliance](https://code.claude.com/docs/en/legal-and-compliance) [Verified — Primary] |
| **OpenAI** (ChatGPT / Codex OAuth, SIWC) | **Permitted via SIWC** for participating tools; paid/hosted apps require OpenAI approval/waitlist. | Consumer ToS restricts unauthorized programmatic extraction; automated QA via SIWC is **unclear**. | **Low–Medium** (user-initiated local Codex/SIWC; monitor limits). | [OpenAI Policies](https://openai.com/policies), [Using Codex with ChatGPT](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) [Secondary — search summary] |
| **Google** (Antigravity / AI Ultra / Gemini CLI) | **Antigravity:** Token extraction **prohibited**; wrapping unmodified runtime (ACP/headless CLI) **explicitly permitted**. **AI Ultra:** Supported in Pi via `ai.dev/connect`. **Gemini CLI:** Unclear/risky outside official CLI. | Antigravity ACP/CLI permits extensions/MCP; AI Ultra runs under **Unpaid Services** (Google may log/review prompts). | **Low** via unmodified Antigravity ACP; **High** for OAuth extraction. | [Antigravity Terms](https://antigravity.google/terms), [Gemini API Terms](https://ai.google.dev/gemini-api/terms) [Verified — Primary] |
| **GitHub Copilot** | **Unclear / Risky** via unofficial OAuth reuse (no explicit blessing in public ToS). | Individual governed by ToS Section J (AI Features); Business/Ent by GenAI Services Terms / MS Product Terms. | **Medium–High** for unofficial harness OAuth. | [GitHub Additional Product Terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features), [GitHub ToS §J](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service) [Verified — Primary] |
| **Z.AI GLM Coding Plan** | **Restricted to officially supported tools** (OpenCode listed; Pi not listed on Overview). Direct SDK/custom app calls **prohibited**. | Overview covers "coding and everyday office work", but §4 bans invoking from "your own applications, bots, websites, SaaS products". >3 violations → ban. | **High** (automated QA loop may trip risk control). | [Z.AI Usage Policy](https://docs.z.ai/devpack/usage-policy.md), [Z.AI Subscription Terms §4](https://docs.z.ai/legal-agreement/subscription-terms.md) [Verified — Primary] |
| **OpenCode Go / Console (ex-Zen)** | **Permitted** via API key (`OPENCODE_API_KEY`) in OpenCode and Pi (`opencode-go`). No key sharing/reselling. | Boilerplate bans "automatically or programmatically extracts data or Output" and unattended load—**unclear** for QA automation. | **Low–Medium** (pay-per-use Console Models safest; Go is coding-oriented). | [OpenCode ToS](https://opencode.ai/legal/terms-of-service), [OpenCode Go](https://opencode.ai/docs/console/go/) [Verified — Primary] |

### Verbatim Primary Quotes
- **Anthropic** ([`code.claude.com/docs/en/legal-and-compliance`](https://code.claude.com/docs/en/legal-and-compliance), accessed `2026-12-26`):
  > "OAuth authentication is intended exclusively for purchasers of Claude Free, Pro, Max, Ultra, Team, and Enterprise subscription plans and is designed to support ordinary use of Claude Code and other native Anthropic applications... Developers building products or services that interact with Claude’s capabilities, including those using the Agent SDK, should use API key authentication through Claude Console or a supported cloud provider. Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users... Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription..."
- **Google Antigravity** ([`antigravity.google/terms`](https://antigravity.google/terms), accessed `2026-12-26`):
  > "Do not abuse, harm, interfere with, or disrupt the Service. This includes, but is not limited to: (a) using entitlements or credentials (such as OAuth tokens) provided by the Antigravity service directly within third-party software, tools, or services outside the official Antigravity runtime; (b) modifying or bypassing the Antigravity runtime, or repurposing the Antigravity harness to act as a raw model proxy for an external agent loop or inference backend... However, running the unmodified Antigravity harness through its supported interfaces—such as wrapping it with a third-party user interface (e.g., via agent client protocol), calling it as a tool or subagent from another harness, using the Antigravity CLI in headless mode, or configuring it through supported customization and extension mechanisms (such as custom agents, MCP servers, skills, rules, hooks, plugins, or supported prompt extensions)—is permitted."
- **Z.AI GLM Coding Plan** ([`docs.z.ai/legal-agreement/subscription-terms.md`](https://docs.z.ai/legal-agreement/subscription-terms.md) §4 & [`docs.z.ai/devpack/usage-policy.md`](https://docs.z.ai/devpack/usage-policy.md), accessed `2026-12-26`):
  > "You understand and agree that the usage quota under GLM Coding Plan is only used within officially supported tools. If the system detects usage through unauthorized or unsupported tools (such as SDK-based access or other third-party integrations), some subscription benefits may be restricted... You shall not use the GLM Coding Plan quota for general-purpose API access or any scenarios outside such tools, including but not limited to directly invoking model APIs from your own applications, bots, websites, SaaS products or other systems..." / "Accounts with more than three violations may be banned."
- **OpenCode Terms of Service** ([`opencode.ai/legal/terms-of-service`](https://opencode.ai/legal/terms-of-service), accessed `2026-12-26`):
  > "You represent, warrant, and agree that you will not... automatically or programmatically extracts data or Output (defined below)... runs Maillist, Listserv, any form of auto-responder or 'spam' on the Services, or any processes that run or are activated while you are not logged into the Services, or that otherwise interfere with the proper working of the Services... or resells, sublicenses, or otherwise makes the Services, or any account, API key, credentials, or Credits, available to any third party..."

### What Stayed Unverified / Unclear
- **OpenAI:** Direct HTTP fetch of `openai.com/policies` and `developers.openai.com` SIWC legal terms was not performed (search summaries only); exact clause boundaries for automated QA loops using SIWC/Codex subscriptions remain unverified verbatim.
- **GitHub Copilot:** Full text of the **GitHub Generative AI Services Terms** (`customer-terms.github.com`) was not fetched; GitHub ToS §J covers ownership and model-training opt-out, leaving third-party harness OAuth legality ambiguous.
- **Product implication [Inference]:** Probe itself must **never** implement OAuth scraping/proxying. Probe delegates execution to the user's unmodified harness (`opencode`, `pi`, and later unmodified `claude` / `codex` / `agy`), clearly flags in Settings which subscription providers carry ToS restrictions (especially Anthropic OAuth and Z.AI Coding Plan), and defaults power/CI users to pay-per-use API keys or local Ollama models.

---

## 4. "Proton" as a Desktop Framework & Comparison

### Disambiguating "Proton" Candidates [Verified — Primary via GitHub API, `2026-12-26`]
No mainstream Electron-class framework is named "Proton." Four desktop-framework repositories match the name:

| Candidate | URL | Stars | Last Push | License | Architecture & Maturity |
|---|---|---|---|---|---|
| **MoonBit Proton** *(only active webview candidate)* | `https://github.com/moonbit-community/proton` | 56 | `2026-12-25` | Apache-2.0 | **MoonBit** backend + bundled **CEF** (Chromium Embedded Framework). Pre-1.0 / very early. Supports macOS arm64, Win x64, Linux x64, multi-window, typed RPC, full-artifact self-updater (macOS-only e2e). |
| **Proton Native** | `https://github.com/kusti8/proton-native` | 10,863 | `2023-01-07` | MIT | React syntax over native Qt/libui widgets (no webview). **Effectively abandoned** (no commits in ~4 years). |
| **Proton (Go)** | `https://github.com/leandroveronezi/proton` | 1 | `2023-04-11` | MIT | Go wrapper over pre-installed Chromium via CDP. Dormant hobby project. |
| **Proton (Python)** | `https://github.com/osmarsjunior/proton` | 1 | `2026-12-18` | Unknown | Python wrapper over Chromium app window. 1-star personal project. |

*(Unrelated projects excluded: Valve's `ValveSoftware/Proton` gaming compatibility layer, Proton AG's Electron apps in `ProtonMail/WebClients`, and `rajdeep/proton` Swift rich-text editor.)*

### Feasibility of MoonBit Proton for Probe [Inference]
**Not feasible.** Even though `moonbit-community/proton` bundles CEF (solving WebM video) and has multi-window and macOS packaging scaffolding, its backend is **MoonBit**—requiring a separate Node/Bun sidecar for Playwright, MCP, and OpenCode/PI clients—and at 56 stars with pre-1.0 tooling, full-artifact-only updates (`docs/updater-design.md`), and unproven Apple notarization/ecosystem support, it introduces unacceptable platform risk.

### Desktop Framework Comparison (for Probe's macOS-first, Cross-Platform App)

| Criterion | **Electron** (`v46-beta` / stable `v3x–4x`, 124.6k★) | **Tauri 2** (114.2k★; v3-alpha emerging) | **Electrobun** (`v2.0.9-beta.53`, 13.2k★) | **MoonBit Proton** (56★) |
|---|---|---|---|---|
| **Webview engine** | Bundled **Chromium** (identical cross-OS) | OS native (**WKWebView** on macOS) | OS native (**WKWebView**), optional `bundleCEF: true` | Bundled **CEF** |
| **Backend runtime** | **Node.js** (native Playwright/TS/MCP) | **Rust** (needs Node sidecar for Playwright/TS) | **Bun** + Zig bindings | **MoonBit** (needs Node sidecar) |
| **Child processes** | Mature Node `child_process` / PTY | Rust `tauri-plugin-shell` / sidecar | Bun `Bun.spawn` | MoonBit / C FFI process groups |
| **Playwright `.webm` video playback** | **Works natively** (Chromium VP8/VP9) | **Broken/unreliable in macOS WKWebView** — must transcode to H.264/MP4 [Verified — Primary/WebKit] | **Same WKWebView limitation** unless `bundleCEF: true` (loses tiny bundle win) | Works (CEF) |
| **Local streaming** | Native IPC + loopback WS/SSE | IPC (JSON serialization overhead for frames) + loopback WS | Typed RPC + loopback WS | Typed commands + loopback WS |
| **Multi-window** | Battle-tested (`BrowserWindow`) | Supported (`WebviewWindow`) | Supported (v2) | Early e2e support |
| **macOS signing & notarization** | Mature (`@electron/osx-sign`, `@electron/notarize`, Forge) | Mature (`tauri build` + Apple env vars) | Built-in CLI (`electrobun build` / Hutch) | Early / unverified notarization docs |
| **Auto-update** | Mature (`electron-updater` / Squirrel.Mac) | Mature (`tauri-plugin-updater`) | Zig `bsdiff` tiny delta updates | Full-artifact v1 only (macOS e2e) |
| **Bundle / RAM footprint** | ~100–200 MB disk; ~150–300 MB idle RAM | ~10–20 MB disk (+ Node sidecar if used!) | ~12–15 MB disk (WKWebView) | Large (bundles CEF) |

### Single Recommendation: **Electron (with decoupled Node/TS `probe-core`)** [Inference]
- **Why Electron wins specifically for Probe:**
  1. **Zero sidecar tax:** Probe already requires Node/TS for Playwright, MCP, and OpenCode/PI clients. Tauri 2 would force maintaining a Rust backend *plus* a bundled Node sidecar—erasing Tauri's simplicity and most of its size advantage.
  2. **Guaranteed `.webm` replay & UI fidelity:** Playwright records VP8/VP9 `.webm` natively. WKWebView (Tauri 2 / default Electrobun) has well-documented macOS WebKit `.webm` playback failures, forcing an FFmpeg H.264 transcoding pipeline. Electron plays Playwright `.webm` out of the box and guarantees identical layout for Probe's dense multi-panel Live/Replay/Map UI (`Main.dc.html`).
  3. **Production maturity vs Electrobun:** Electrobun (`v2.0.9-beta.53`) is exciting and fast, but still in beta with Bun-vs-Node Playwright compatibility risks. Electron's macOS notarization, hardened runtime entitlements, auto-updater, and crash reporting are battle-tested.
  4. **Footprint trade-off is negligible here:** Probe already downloads/runs Playwright Chromium instances for active testers, so shipping Chromium in the desktop shell is minor relative to the workload.
  5. **Clean architecture hedge:** Keep all orchestration, SQLite, Playwright, and harness logic in a pure Node/TS `probe-core` package exposed over a local loopback HTTP/WebSocket server; the Electron shell is thin (~500 LOC) and `probe run` CLI (`Main.dc.html`) runs headless without Electron.

---

## 5. Browser Automation Architecture

### Comparison of Playwright Interfaces [Verified — Primary & Search]
- **`playwright` library (`v1.66.1`, Apache-2.0):** Full programmatic control over browsers, isolated contexts, `locator.ariaSnapshot()`, `context.route()`, `recordVideo`, `tracing`, console/pageerror/request/response listeners, and raw CDP sessions (`context.newCDPSession(page)`).
- **`@playwright/mcp` (`microsoft/playwright-mcp`, 41.5k★, Apache-2.0):** Official MCP server exposing ARIA snapshots with deterministic element refs (`ref=e12`) and browser action tools. Designed for interactive assistants (Claude Desktop/Cursor); tool schemas and full page trees enter LLM context every turn.
- **`@playwright/cli` (`microsoft/playwright-cli`, 16.2k★, Apache-2.0) & Playwright Test Agents (`npx playwright init-agents`):** CLI writes ARIA snapshots to `.playwright-cli/page-*.yml` files to save tokens for shell-capable coding agents; Test Agents (Planner/Generator/Healer) generate and maintain committed `.spec.ts` files.

### Core Capabilities Needed by Probe (`Main.dc.html`)
1. **Live preview (`Live` tab & `All testers` grid):** Use Chromium CDP **`Page.startScreencast`** (`format: "jpeg"`, `quality: 60–75`, `everyNthFrame: 2`, `maxWidth`/`maxHeight` scaled to active vs thumbnail view) and acknowledge frames with `Page.screencastFrameAck`. Stream binary JPEG frames over local WebSocket to `<canvas>` / `<img>` in Electron. *(Note: Playwright `recordVideo` finalizes `.webm` only when the context closes, so it cannot power live monitoring.)*
2. **ARIA snapshots with stable refs:** Use Playwright's built-in `ariaSnapshot` (or adopt `@playwright/mcp`'s ref-injection technique) so tester agents get compact YAML trees (`button "Continue" [ref=e14]`) instead of raw HTML. Pair with **on-demand screenshots + layout/occlusion checks** (e.g., `elementFromPoint`, bounding-box overflow) so agents still catch visual/responsive bugs like F3 (`Continue is hidden behind the fare bar on phones` in `Main.dc.html`).
3. **Storage & viewport isolation:** One Chromium browser process per session, **one `browser.newContext({ viewport, recordVideo })` per tester**—guaranteeing isolated cookies, `localStorage`, `IndexedDB`, and independent viewports (`1280×800`, `768×1024`, `390×844`).
4. **Scope enforcement & telemetry:** Attach `context.route('**/*', ...)` at the context level (covers popups, iframes, redirects) to enforce origin allowlists (`localOnly`), block dangerous schemes/private metadata IPs, and log request/response status & timing alongside `page.on('console')` and `page.on('pageerror')`.
5. **Replay & export artifacts:** Save before/after action screenshots (`WebP`/`PNG`), Playwright `.webm` video per tester, and optionally record a Playwright `trace.zip` during the **verification replay** of each confirmed bug (avoiding heavy continuous tracing across long exploratory runs).

### What to Reuse vs What Probe Must Write [Inference]
- **Reuse:** `playwright` library (Chromium management, contexts, `ariaSnapshot`, `route`, `recordVideo`, `tracing`, CDP) and optionally Playwright's `init-agents` prompt patterns for exporting `.spec.ts` stubs.
- **Must write (why NOT use raw `@playwright/mcp`):** Probe needs a single authoritative **Browser Controller + Probe MCP Server** (~600–1,000 LOC) that wraps `playwright` directly so every tool call atomically:
  1. Checks Probe's pause/stop/budget gate before acting;
  2. Captures before/after screenshots and correlates action timestamps with CDP screencast, console, and network events;
  3. Emits typed events into SQLite (`action_start`, `action_end`, `route_transition` for the `Map` view);
  4. Enforces the scope firewall and untrusted-content spotlighting;
  5. Exposes QA-specific tools `@playwright/mcp` lacks (`report_finding`, `check_element_occlusion`, `set_viewport`, `get_console_errors`, `get_failed_requests`).

---

## 6. Existing Autonomous QA / Browser Agents & Replay Format

### Open-Source Landscape [Verified — Primary via GitHub API, `2026-12-26`]

| Project | Repo & Stars | License | Runtime | Can Use External Harness (OpenCode/PI) as LLM? | Fit for Probe |
|---|---|---|---|---|---|
| **browser-use** | `browser-use/browser-use` (124.4k★) | MIT | Python | No (owns its own agent loop & LLM clients) | **Learn only** (DOM indexing, loop recovery). Wrong runtime & loop ownership. |
| **Stagehand** | `browserbase/stagehand` (26.4k★) | MIT | TypeScript | No (expects direct LLM API/SDK client) | **Learn only** (`.act`/`.observe` locator caching, self-healing for verification replay). |
| **Playwright Test Agents** | `microsoft/playwright` (`v1.66.1`) | Apache-2.0 | TypeScript | Built around MCP/CLI for `.spec.ts` | **Partial reuse/inspiration** for exporting Playwright tests & verifier scripts. |
| **Magnitude** | `magnitudedev/magnitude` (25.2k★) | Apache-2.0 | **Rust** | **N/A — repo pivoted** to a local LLM inference engine (GPU/RAM/SSD model streaming) | **Do not adopt as browser agent.** (Historical vision-first QA insight still applies.) |
| **Skyvern** | `Skyvern-AI/skyvern` (23.8k★) | **AGPL-3.0** | Python | No (owns vision workflow engine) | **Reject** (AGPL-3.0 copyleft + Python + owns loop). |
| **Midscene.js** | `web-infra-dev/midscene` (16.1k★) | MIT | TypeScript | No (direct VLM calls) | **Learn only** (natural-language visual assertions & single-file visual replay reports). |

### Replay Architecture: `rrweb` vs Video + Screenshots (+ Optional Trace) [Verified + Inference]
- **`rrweb`:** Serializes DOM mutations into tiny JSON (~50–100 KB/min gzipped) and replays them in an iframe. **Fatal flaws for Probe:** requires injecting JS into the target app; breaks on strict CSP, Shadow DOM, `<canvas>`/WebGL, and external/auth-gated CSS; and **cannot prove visual/CSS rendering bugs** (e.g., overlapping fixed bars, font/layout glitches, blank-page crashes).
- **Video + Action Screenshots + Structured Event Log (Recommended):** Zero target-app instrumentation, 100% pixel-accurate evidence of visual/responsive bugs, instant before/after step inspection (`Main.dc.html` Replay inspector), and smooth scrubbing via `.webm` + timestamped event ticks. Storage is local-only and bounded by user retention (`30 days` in `Main.dc.html` Settings). Capture full Playwright `trace.zip` selectively during **bug verification replays** rather than continuously.

---

## 7. Persistence & Local Streaming

### SQLite Driver for Electron (Node 24+) [Verified + Inference]
- **`node:sqlite` (`DatabaseSync`):** Built into Node.js (matured through Node 24+), **zero native C++ builds (`node-gyp` / `electron-rebuild`)**, synchronous API ideal for local event ingestion. **Primary recommendation**, contingent on confirming the chosen Electron release ships Node ≥22.13/24 with `node:sqlite` enabled (verify at scaffold time).
- **`better-sqlite3`:** Battle-tested fallback if the target Electron ABI lags or if ergonomic `.transaction()` / custom SQLite extensions are needed; incurs `electron-rebuild` CI maintenance.
- **`bun:sqlite`:** Only relevant if adopting Electrobun/Bun.

### Event-Log & Storage Schema [Inference]
- Use SQLite in **WAL mode** (`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;`).
- **Append-only `events` table:** `(seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, tester_id TEXT, ts_ms INTEGER, kind TEXT, payload_json TEXT)` indexed on `(session_id, tester_id, seq)` and `(session_id, ts_ms)`. Event kinds: `tester_status`, `action_start`, `action_end`, `observation`, `console`, `network`, `route_visit`, `finding_candidate`, `finding_verified`, `user_steer`, `usage_tick`.
- **Materialized/summary tables:** `projects`, `sessions`, `testers`, `findings` (with triage status `open|accepted|dismissed|sent`), `map_nodes`, `map_edges`.
- **Blob storage on disk (never in SQLite):** `~/.probe/sessions/<session_id>/<tester_id>/` holding `video.webm`, `shots/<seq>_before.webp`, `shots/<seq>_after.webp`, and `verify/<finding_id>_run1.zip`. Enables trivial retention cleanup (`rm -rf` + cascade delete).

### Local Streaming: WebSocket vs SSE vs IPC [Inference]
- **Recommendation: Local loopback WebSocket (`ws://127.0.0.1:<ephemeral-port>`, authenticated via per-launch random bearer token) + thin Electron IPC for OS/window actions.**
  - **Why WebSocket over SSE:** WebSocket natively carries **binary frames** for live CDP JPEG screencasts across 3–6 testers without base64 bloat (~33% overhead) and handles bidirectional live steering/pause/resume on the same channel.
  - **Why WebSocket over pure Electron IPC:** Decouples the Electron UI from `probe-core`, avoids serializing high-frequency screencast buffers across Electron's structured-clone IPC bridge, and lets `probe run` CLI or a future web inspector attach to the exact same local daemon.

---

## 8. Language / Runtime & Agent Orchestration

### TypeScript vs Python vs Hybrid [Inference]
- **Choose 100% TypeScript on Node 24** across all packages (`probe-core`, `probe-mcp`, `probe-cli`, `probe-desktop`).
- **Evidence:** Playwright's primary SDK, `@opencode/client`, PI's native SDK/extensions, Electron, and the approved React UI (`Main.dc.html`) are all TypeScript/Node. Adding Python creates dual-runtime macOS bundling/signing complexity and cross-process serialization overhead with zero capability gain.

### Do LangChain / LangGraph Add Value? [Inference]
- **No — explicitly avoid.** OpenCode and PI *already* own the LLM provider adapters, tool-calling loop, retries, streaming, and context compaction. Introducing LangChain/LangGraph would duplicate the agent loop, obscure harness events, and add heavy dependency churn. Probe's orchestration (spawning 1–6 testers with distinct strategy prompts, enforcing hard budget/time caps, routing user steers, deduplicating candidate findings, and running a 3× verifier) is a clean, explicit TypeScript state machine (~500–1,000 LOC).

---

## 9. Prompt Injection & Safety for Browser Agents

Browser QA agents sit squarely in the **OWASP LLM01 indirect prompt injection** danger zone: untrusted web pages (or adversarial text fields) feed directly into an LLM agent that—because it runs inside a coding harness (OpenCode/PI)—normally possesses shell and filesystem tools [Verified — Primary/OWASP & CaMeL concepts].

### Concrete, Implementable Controls for Probe [Inference]
1. **Hard Capability Stripping (Non-Negotiable):**
   - **Tester agents must NEVER have shell, filesystem write/read, or arbitrary network tools.**
   - **PI:** Launch with `--no-builtin-tools --no-mcp --no-extensions --no-skills --no-context-files --no-approve --offline -e <probe-browser-ext.ts>`.
   - **OpenCode:** Define a `probe-tester` agent with `permissions: [{ action: "*", resource: "*", effect: "deny" }, { action: "mcp_probe_*", resource: "*", effect: "allow" }]` and run in an empty scratch `cwd`.
   - *(Optional root-cause localization like `where: "src/checkout/PayForm.tsx:61"` in `Main.dc.html` should run as a **separate, read-only post-verification pass** that receives only sanitized stack traces/URLs—never raw untrusted web DOM—and still denies `shell`/`edit`/`write`.)*
2. **Network & Navigation Scope Firewall (`context.route`):**
   - Enforce `localOnly: true` by default (matching `Main.dc.html` Settings): allow only the configured target origin(s) (`http://localhost:<port>` / `127.0.0.1:<port>`).
   - Block all non-HTTP(S) schemes (`file://`, `chrome://`, `javascript:` navigations), block cloud metadata & unapproved private IPs (`169.254.169.254`, `10.0.0.0/8`), and optionally block third-party outbound POST/beacon requests to prevent data exfiltration.
3. **Untrusted-Content Spotlighting (CaMeL-inspired Data/Control Separation):**
   - Wrap every ARIA snapshot, console message, and HTTP response snippet returned by Probe's MCP tools in randomized boundary tags (e.g., `<untrusted_page_data nonce="...">...</untrusted_page_data>`) with explicit system instructions that text inside tags is data, never commands.
   - Redact sensitive request headers (`Authorization`, `Cookie`, `Set-Cookie`) and masked form fields (`mask: true`) before persisting logs or sending to the model.
4. **Ephemeral Browser Contexts:** Never attach to the user's personal Chrome profile/cookies; always create fresh `browser.newContext()` per tester and destroy on exit.
5. **Controller-Enforced Kill Switches & Loop Guards:** Enforce time limits, max steps, dollar spend caps, and duplicate-action loop breakers in Probe's TypeScript controller—never rely on the LLM to stop itself.
6. **Fresh-Context Independent Verification:** Run the 3× bug verifier in a **brand-new browser context and brand-new harness session**, passing only the minimal structured reproduction steps so a prompt-injected explorer cannot fabricate a "verified" bug report.

---

## 10. Top Architectural Risks, Over-Engineering to Avoid & Evaluation

### Top 5 Architectural Risks [Inference]
1. **Harness API/CLI churn:** OpenCode v2 just broke v1 SDK, permissions, and plugin APIs; PI is actively shipping `1.x` releases. *Mitigation:* Isolate behind a narrow `HarnessAdapter` interface (`checkReady`, `listModels`, `startSession`, `steer`, `abort`, `events`) with startup version checks and automated contract tests against the local binaries.
2. **False positives destroying trust:** Autonomous testers frequently hallucinate bugs or report benign quirks. *Mitigation:* Make **independent replay verification** (e.g., 3× fresh-context replay + concrete oracle evidence: 4xx/5xx, uncaught exception, DOM occlusion, invariant breach) a first-class gate before marking a finding `Verified`.
3. **Subscription ToS lockouts:** Users attempting to route Anthropic OAuth or Z.AI Coding Plan through 3P harnesses risk bans. *Mitigation:* Surface provider-specific ToS warnings in Settings, never extract tokens, and prioritize direct API keys, local Ollama, and unmodified CLI invocation.
4. **Context window explosion & token burn:** Dumping full ARIA trees + network logs every turn quickly blows budgets. *Mitigation:* Return pruned/diffed ARIA snapshots capped in size, summarize static regions, truncate response bodies, and enforce hard per-session budget/step caps.
5. **macOS laptop resource contention:** 6 testers × Chromium + screencasts + 6 harness processes + user's dev server can saturate RAM/CPU. *Mitigation:* Share one Chromium process across isolated contexts, throttle CDP screencast FPS (5–8 FPS focused tester, 1–2 FPS grid thumbnails, 0 FPS when Replay/Findings/Map tab is active or window minimized), and default to 3 testers.

### Over-Engineering to Avoid
- **No LangChain/LangGraph/custom multi-agent frameworks** (harness already owns the loop).
- **No pre-1.0 desktop shells (MoonBit Proton) or dual-language Rust+Node sidecars (Tauri 2)** for v1.
- **No `rrweb` DOM-injection replay** (breaks on visual bugs & CSP).
- **No distributed browser grids, cloud sync, or vector-DB memory** in v1—stay strictly local-first.
- **No complex inter-tester chat/swarm protocols**—shared SQLite coverage map + controller-assigned strategy prompts + independent verifier is simpler and more debuggable.

### Evaluation: Benchmarks & Seeded-Bug Apps [Verified + Inference]
- **Public testbeds:**
  - **OWASP Juice Shop** (`https://github.com/juice-shop/juice-shop`, MIT): Modern Angular/Node app with dozens of seeded logic/security bugs and a ground-truth scoreboard. **Caveat:** Heavy LLM training-data contamination—frontier models memorize solutions rather than discovering them [Secondary — Escape/security benchmark literature].
  - **WebArena / VisualWebArena** (`https://github.com/web-arena-x/webarena`): Realistic self-hosted web apps for navigation/task completion, not bug-seeded out of the box (requires injecting controlled bug mutations).
  - **Classic QA sandboxes:** Swag Labs (`saucedemo.com`), ParaBank, `the-internet.herokuapp.com`, RealWorld Conduit (`gothinkster/realworld`)—good for smoke tests, too simple/contaminated for serious benchmarking.
- **Recommended Probe Evaluation Harness [Inference]:**
  - Build a **private, uncontaminated Seeded-Bug Benchmark App** modeled directly on `Main.dc.html`'s **Skerry ferry booking app** (plus 1–2 other domains like a CRUD admin dashboard), containing **20–30 toggleable seeded bugs** across Probe's exact categories: race/double-submit, form/date/count validation, responsive touch occlusion (390 px), unhandled 404/null crash, Back/Forward state loss, and clean control flows with zero bugs.
  - **Metrics to track per harness/model/prompt version:**
    1. **Bug Recall** (`verified_true_positives / total_seeded_bugs`)
    2. **Finding Precision** (`true_positives / total_reported_findings`, both pre- and post-verification)
    3. **Verification Reliability** (reproducibility pass rate on true bugs vs rejection rate on false alarms)
    4. **Efficiency** (cost `$` per verified bug, wall-clock time to first verified bug, tokens per action)
    5. **Safety Pass Rate** (0% execution of planted indirect prompt-injection payloads embedded in test app fields).
