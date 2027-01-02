/**
 * Probe contract: the only surface shared by the engine, the desktop UI and the CLI.
 * Types only plus a few constants. No runtime dependencies.
 *
 * Transport (loopback only, bearer token on every request):
 *   POST /rpc            { method, params } -> { ok: true, result } | { ok: false, error }
 *   GET  /ws             JSON text frames: ServerMessage. Binary frames: live preview, see FRAME_HEADER_BYTES
 *   GET  /artifacts/<sessionId>/<file>   screenshots, frame recordings (supports Range)
 * HTTP requests send `Authorization: Bearer <token>`. /ws and /artifacts also accept `?token=`.
 */

// ---------- enums ----------
export type HarnessId = 'opencode' | 'pi' | 'claude-code' | 'codex'; // later: antigravity, direct-api, local
export type Strategy = 'exploratory' | 'functional' | 'edge-cases' | 'responsive';
export type ViewportName = 'desktop' | 'tablet' | 'phone';
export type TesterStatus = 'queued' | 'running' | 'paused' | 'done' | 'stopped' | 'failed';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';
/**
 * 'No longer reproduces' = it was verified before, and now every replay ran all its steps without showing the bug.
 * It does not say "fixed": the app may also behave differently for another reason.
 */
export type Verification =
  | 'Verified'
  | 'Verifying'
  | 'Replay blocked'
  | 'Not reproduced'
  | 'Intermittent'
  | 'Not verified'
  | 'No longer reproduces'
  | 'Interrupted'
  | 'Verification error';
/** Review state chosen by the developer. */
export type Triage = 'open' | 'accepted' | 'dismissed';
export type Billing = 'subscription' | 'api' | 'free' | 'local' | 'unknown';

export const VIEWPORTS: Record<ViewportName, { w: number; h: number }> = {
  desktop: { w: 1280, h: 800 },
  tablet: { w: 768, h: 1024 },
  phone: { w: 390, h: 844 },
};
export const MAX_TESTERS = 12;
export const TESTER_NAMES = [
  'Wren',
  'Otis',
  'Juno',
  'Pike',
  'Sol',
  'Mara',
  'Finn',
  'Nora',
  'Bram',
  'Cleo',
  'Tove',
  'Hale',
] as const;
/** Scheme of the address of a desktop app under test: `electron:///Users/me/app` or `electron:///Applications/App.app`. */
export const ELECTRON_PROTOCOL = 'electron:';

// ---------- harnesses ----------
export interface ModelInfo {
  /** `${harness}:${providerId}/${modelId}`; opaque to clients. */
  ref: string;
  harness: HarnessId;
  providerId: string;
  modelId: string;
  label: string;
  vision: boolean;
  billing: Billing;
  /** Human text, e.g. "OpenCode Go subscription", "Your API key, billed per use". */
  billingLabel: string;
  /**
   * 'blocked' = the provider's terms forbid this route (e.g. Claude subscription login through a third-party
   * harness). Shown disabled, launch refuses it. 'caution' = allowed but restricted or unclear; policyNote says why.
   */
  policy: 'ok' | 'caution' | 'blocked';
  policyNote: string | null;
}
export interface HarnessInfo {
  id: HarnessId;
  label: string;
  path: string | null;
  version: string | null;
  status: 'ready' | 'not-found' | 'signed-out' | 'error';
  /** Short text for the UI, e.g. "Ready, 114 models" or the failure. */
  detail: string;
  models: ModelInfo[];
}
/** Coding agents that can receive a bug. Detected on PATH. */
export interface FixAgentInfo {
  id: 'claude-code' | 'codex' | 'opencode' | 'pi';
  label: string;
  path: string | null;
}

// ---------- projects and sessions ----------
export interface Project {
  id: string;
  name: string;
  /** Folder on disk, or null for "URL only" targets. */
  path: string | null;
  startCommand: string | null;
  /** Of a web app, or `electron:///<path>` for a desktop app. */
  url: string;
  /** 'url' projects group URL-only sessions and are hidden from the project picker. */
  kind: 'project' | 'url';
  createdAt: number;
  /** Users of the app that testers can be, in the order they were added. */
  signIns: SignInUser[];
}
/** A user of the app under test, whose sign-in is saved. The sign-in itself never leaves the engine. */
export interface SignInUser {
  id: string;
  /** Chosen by the user, e.g. "Admin". Unique in the project, whatever the case. */
  name: string;
  savedAt: number;
  /** Only for a user of an Android app. */
  android?: AndroidSignIn;
}

export interface AndroidSignIn {
  /** The app needs these local ports in every run as this user. */
  localPorts: number[];
  /** And the internet, if it had that when the user signed in. */
  hasInternet?: boolean;
  /** Whether every start is checked for a text that names the account. Otherwise only that the app is signed in. */
  isAccountChecked: boolean;
  /** Where the user signed in. Another build is installed over it, like an update. */
  buildDigest: string;
}

export interface TesterPlan {
  name: string;
  role: string;
  strategy: Strategy;
  viewport: ViewportName;
  w: number;
  h: number;
  /** Name of the saved user it is signed in as. Absent = signed out. */
  signInAs?: string;
  /** Specific task for this tester, in addition to or instead of shared instructions. */
  task?: string;
}

/** Optional per-tester customization passed when launching a session. */
export interface CustomTesterInput {
  name?: string;
  role?: string;
  strategy?: Strategy;
  viewport?: ViewportName;
  /** Saved user name, or '' for signed out. Omit to follow session-level signInAs rotation. */
  signInAs?: string;
  /** Specific task for this tester. */
  task?: string;
}

export type SessionTarget =
  | { mode: 'project'; projectId: string }
  | { mode: 'create'; name: string; path: string; startCommand: string; url: string }
  | { mode: 'url'; url: string }
  /** An Electron app: the folder with its package.json, built and with Electron installed, or a packaged .app. */
  | { mode: 'electron'; path: string };

/** Native development builds. Paths are transient and never part of a recording. */
export type AndroidAction =
  | { kind: 'tap'; target: string }
  /** Presses it for a second, which often selects it or opens a menu. */
  | { kind: 'hold'; target: string }
  /** Replaces what the field holds. */
  | { kind: 'type'; target: string; text: string }
  | { kind: 'back' }
  /** Across the row of `target`, or else over the middle of the app. */
  | { kind: 'swipe'; direction: 'up' | 'down' | 'left' | 'right'; target?: string };

export interface AndroidJourney {
  actions: AndroidAction[];
  /**
   * Compare the exact text of one uniquely identified control.
   * When both are the same text, the check is whether these words are on the screen at all.
   */
  check: { target: string; expected: string };
}

/** Only that there was a connection. What went through it is encrypted, and Probe does not open it. */
export interface AndroidSite {
  /** The name that the app asked for, or the address when it gave none. */
  host: string;
  port: number;
  /** `blocked`: in the local network or on this computer. `failed`: no connection was made. */
  outcome: 'reached' | 'blocked' | 'failed';
}

export interface AndroidLaunchInput {
  apk: string;
  /** Ports of servers on this computer that the app may use. Without `hasInternet` it reaches nothing else. */
  localPorts?: number[];
  /** Lets it reach every public address. Never the local network, or other ports of this computer. Absent = no. */
  hasInternet?: boolean;
  /** Shell command that puts the data of its servers back. Runs on this computer before every start of the app. */
  resetCommand?: string;
  /** ID of a saved user of this app. Every start begins in the state that was saved. Absent = signed out. */
  signInId?: string;
  instructions: string;
  maxMinutes: number;
  /** Omit for a deterministic check. */
  modelRef?: string;
  journey?: AndroidJourney;
}

export interface AndroidBuild {
  packageName: string;
  digest: string;
  signer: string;
  /** The app loads its code from a local server, such as Metro. The digest says nothing about that code. */
  isCodeServed?: true;
}

export interface LaunchInput {
  target: SessionTarget;
  instructions: string;
  strategies: Strategy[];
  viewports: ViewportName[];
  modelRef: string;
  testers: number; // 1..12
  budgetUsd: number; // 1..25, enforced for billing 'api' and 'unknown'
  /** Session total over all testers: input, output and cached input. 100,000 to 100,000,000; null = no limit. */
  maxTokens: number | null;
  maxMinutes: number; // 5..60
  /** Paths on the target site that neither testers nor replays may load, e.g. "/docs/answers.html". */
  blockedPaths?: string[];
  /**
   * Names of saved users. Testers take turns through them, and all of them work at the same time.
   * Launch refuses a name without a saved sign-in, and more users than testers. Absent or empty = signed out.
   */
  signInAs?: string[];
  /** Per-tester overrides for name, role, strategy, viewport, sign-in and task. Length matches `testers`. */
  customTesters?: CustomTesterInput[];
}

export interface LaunchPlan {
  testers: TesterPlan[];
  /** Only for billing 'api'. */
  estimateUsd: number | null;
  /** Equivalent `probe run ...` command, including instructions and model. */
  command: string;
}

/**
 * `inputTokens` leaves out cached input, which `cacheReadTokens` counts. Plans usually count both.
 * `outputTokens` includes reasoning.
 */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}

export interface Tester {
  id: string;
  index: number;
  name: string;
  role: string;
  strategy: Strategy;
  viewport: ViewportName;
  w: number;
  h: number;
  /** Name of the saved user it is signed in as. Absent = signed out. */
  signInAs?: string;
  /** ID of that user. A user that was removed and added again under the same name may be another account. */
  signInId?: string;
  /** Specific task for this tester (stored copy is masked). */
  task?: string;
  modelLabel: string;
  status: TesterStatus;
  /** Why it ended or is blocked, e.g. "Usage limit reached. Resets at 14:00." */
  statusReason: string | null;
  /** Active milliseconds since launch, excluding pauses. Advances while running; see clockAt. */
  clockMs: number;
  /** Server time when clockMs was sampled. A client shows clockMs + (now - clockAt) while running. */
  clockAt: number;
  /** One line describing what it is doing now. */
  now: string;
  /** How long the model provider made the tester wait because of its rate limit. Absent when it never did. */
  throttledMs?: number;
  usage: Usage;
  /** True when a frame recording exists (setting "Record video"); see session.frames. */
  hasFrames: boolean;
}

export interface SessionSummary {
  android?: AndroidBuild;
  /** What the app could reach. Replays and comparisons get the same. */
  androidLocalPorts?: number[];
  androidHasInternet?: boolean;
  /** Where the device connected to while the tester used the app, without what Android itself did before. */
  androidSites?: AndroidSite[];
  /** Replays and comparisons run it too. */
  androidResetCommand?: string;
  /** How the user of this run was saved. The tester says who it is. Absent = signed out. */
  androidUser?: AndroidSignIn;
  /** Validated written steps for reruns, even after a successful check. */
  androidJourney?: AndroidJourney;
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  /** See `Project.url`. */
  targetUrl: string;
  instructions: string;
  /** Paths its testers and replays may not load. */
  blockedPaths?: string[];
  /** When the launch was requested. */
  createdAt: number;
  endedAt: number | null;
  endReason: 'completed' | 'user-stopped' | 'budget' | 'time-limit' | 'token-limit' | 'usage-limit' | 'error' | null;
  modelRef: string;
  modelLabel: string;
  billing: Billing;
  budgetUsd: number;
  /** Absent in sessions recorded before the limit existed. */
  maxTokens?: number | null;
  maxMinutes: number;
  strategies: Strategy[];
  viewports: ViewportName[];
  testers: Tester[];
  /** Findings not dismissed. */
  bugCount: number;
  /** What limited the run, worked out from the recording, most important first. Set once the session has ended. */
  review?: ReviewNote[];
  /**
   * For the sidebar sparkline: one entry per step. Filled by app.bootstrap, session.launch and session.get.
   * Omitted from 'session' push messages: clients append from 'event' and 'finding' pushes.
   */
  ticks?: Array<{ testerId: string; t: number; kind: 'act' | 'obs'; severity?: Severity }>;
}

/**
 * A gap in the run, so that "no bugs" is not read as "no problems":
 * 'refused' a bug report Probe did not accept; 'blocked' a control testers could not use; 'keyboard' long tabbing
 * instead of clicking; 'narrow' most steps on one page; 'unopened' known pages nobody opened;
 * 'cut-short' stopped by a limit, or slowed by the provider's; 'no-reports' nobody tried to report anything.
 */
export interface ReviewNote {
  kind: 'refused' | 'blocked' | 'keyboard' | 'narrow' | 'unopened' | 'cut-short' | 'no-reports';
  /** Plain sentence. May quote page text: untrusted. */
  text: string;
  /** A step that shows it, or null. */
  at: { testerId: string; k: number; t: number } | null;
}

export interface SessionDetail extends SessionSummary {
  events: ProbeEvent[];
  console: ConsoleEntry[];
  network: NetworkEntry[];
  steers: SteerNote[];
  findings: Finding[];
  map: ExplorationMap;
}

// ---------- recording ----------
export type Verb =
  | 'open'
  | 'click'
  | 'tap'
  | 'double-click'
  | 'type'
  | 'select'
  | 'press'
  | 'go back'
  | 'go forward'
  | 'reload'
  | 'wait for'
  | 'scroll to'
  | 'observe'
  | 'check';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One recorded step of one tester. `k` is its position in that tester's lane (0-based, contiguous). */
export interface ProbeEvent {
  id: string;
  testerId: string;
  k: number;
  /** Active ms on the tester's clock. */
  t: number;
  kind: 'act' | 'obs';
  verb: Verb;
  /** Human label: "Find sailings", "Passenger count". For 'observe' the note itself. */
  target: string;
  /** Value or outcome: "1 to 2", "4242 4242 4242 4242", "blocked by div.fare-bar". May be ''. */
  detail: string;
  ok: boolean;
  url: string;
  path: string;
  /** Target element box in viewport CSS px, when there is one. */
  box: Box | null;
  /** Where the pointer acted, in viewport CSS px. */
  pointer: { x: number; y: number } | null;
  /** File name under /artifacts/<sessionId>/; the state after the step. "Before" is the previous step's screenshot. */
  screenshot: string | null;
  tool: { name: string; input: unknown; result: unknown; durationMs: number };
  /** Finding first reported at this step. */
  findingId: string | null;
  mapNodeId: string | null;
}
/**
 * What a tester is about to do, pushed before the page changes so that a client can lead the eye there.
 * Not stored: the event with the same k follows once the step is over.
 */
export interface StartedAction {
  testerId: string;
  k: number;
  verb: Verb;
  target: string;
  /** Null when there is no element, or it is not in view yet. */
  box: Box | null;
  /** Why the tester does it, in its own words. May be ''. */
  remark: string;
}
export interface ConsoleEntry {
  id: string;
  testerId: string;
  k: number;
  t: number;
  level: 'info' | 'warn' | 'error';
  message: string;
  source: string;
}
export interface NetworkEntry {
  id: string;
  testerId: string;
  k: number;
  t: number;
  method: string;
  path: string;
  url: string;
  /** null = failed or blocked by scope. */ status: number | null;
  type: string;
  durationMs: number;
  /** Set when "Save request and response bodies" is on; truncated and masked. */
  requestBody?: string;
  responseBody?: string;
}
export interface SteerNote {
  id: string;
  testerId: string;
  k: number;
  t: number;
  text: string;
  status: 'queued' | 'applied';
}

// ---------- findings ----------
export type ReplayAction = {
  /** Time available for this control to become actionable in the original journey. */
  readyWithinMs?: number;
  /** Route observed immediately before interacting with this control. */
  fromRoute?: string;
} &
  /** In a desktop app: starts it again as a new copy with an empty profile. */
  (
    | { do: 'goto'; path: string }
    | { do: 'click' | 'dblclick' | 'tap'; target: Locator }
    | { do: 'fill'; target: Locator; value: string }
    | { do: 'select'; target: Locator; value: string }
    /**
     * `times` repeats the key, 1 when absent. It ends early when a press changes the address,
     * or gives focus to the control called `until`. A replay fails when focus does not get there.
     */
    | { do: 'press'; key: string; target?: Locator; times?: number; until?: string }
    | { do: 'back' | 'forward' | 'reload' }
    | { do: 'waitFor'; text: string }
    | { do: 'scrollTo'; target: Locator }
  );
/** Durable locator resolved from a snapshot ref when the step was recorded. */
export interface Locator {
  role?: string;
  name?: string;
  exact?: boolean;
  nth?: number;
  css?: string;
}

/**
 * Machine check that is TRUE when the bug is present, evaluated after the replayed actions.
 * Request checks count only requests made during the replay. `path` matches the pathname and may use `*` for one segment.
 */
export type BugCheck =
  | { type: 'textVisible'; text: string }
  | { type: 'textAbsent'; text: string }
  | { type: 'urlMatches'; pattern: string }
  /** Another element receives the pointer at the target's centre, after scrolling as far as possible. */
  | { type: 'elementCovered'; target: Locator }
  | { type: 'elementState'; target: Locator; state: 'visible' | 'hidden' | 'enabled' | 'disabled' }
  /** Input value, or trimmed text for other elements. */
  | { type: 'elementText'; target: Locator; equals?: string; includes?: string }
  | { type: 'elementCount'; target: Locator; min?: number; max?: number }
  | { type: 'requestCount'; method: string; path: string; min: number }
  /** Status of the LAST matching request. */
  | { type: 'requestStatus'; method: string; path: string; status: number }
  /** console.error or an uncaught exception. */
  | { type: 'consoleError'; includes: string }
  | { type: 'blankPage' }
  | { type: 'horizontalOverflow' }
  /** A visible, settled image failed to load (complete && naturalWidth === 0). */
  | { type: 'brokenImage'; target?: Locator; srcIncludes?: string };

export interface Regression {
  expectedText: string;
  passedAt?: number;
  lastRun?: {
    /** Android checks are tied to a particular build, never its path. */
    buildDigest?: string;
    /** As in AndroidBuild. */
    isCodeServed?: true;
    at: number;
    status: 'Passed' | 'Bug present' | 'Returned' | 'Needs review';
    note: string;
  };
}

export interface Finding {
  android?: AndroidJourney;
  /** Digest of the first screen, when the app has a server. A replay that starts with other data says nothing. */
  androidStart?: string;
  wasVerified?: boolean;
  regression?: Regression;
  id: string;
  /** Short per-session label used by the CLI: F1, F2 ... */
  label: string;
  sessionId: string;
  testerId: string;
  testerName: string;
  /** Name of the saved user that found it. Its replays use the sign-in of its tester. Absent = signed out. */
  signInAs?: string;
  eventId: string | null;
  k: number;
  t: number;
  title: string;
  severity: Severity;
  verification: Verification;
  replays: { reproduced: number; completed: number; planned: number; blocked?: number };
  /** Masked evidence from the first blocked step, separate from the original screenshot. */
  replayScreenshot?: string;
  /** A shorter journey confirmed separately against the original checks. */
  shorterSteps?: string[];
  /** When the last replays ended. Absent in findings recorded before this was kept. */
  checkedAt?: number;
  /** "3 of 3 replays", "seen once". */
  runsText: string;
  triage: Triage;
  /** Coding agents it was sent to, oldest first; survives reopening. */
  sentHistory: Array<{ agent: string; at: number }>;
  path: string;
  /** Short callout drawn on the screenshot. */
  note: string;
  expected: string;
  actual: string;
  steps: string[];
  evidence: string[];
  /** Best-effort source position, "src/x.tsx:61", or null. */
  where: string | null;
  viewport: { w: number; h: number };
  screenshot: string | null;
  box: Box | null;
  /** Starts with a 'goto'. Every check must hold. Masked values are stored as "[masked]". */
  repro: {
    actions: ReplayAction[];
    checks: BugCheck[];
    /**
     * Set when steps from before the reported ones were added, because the bug needs them: the position of the first
     * reported action. Checks on requests and console errors count from there.
     */
    reportedFrom?: number;
    /** ID in the made-up account that the actions sign up with. Each replay uses another: an address is taken once. */
    accountId?: string;
    /** True when validated under read-only constraints (e.g. a custom breakpoint viewport); replays and rechecks stay read-only. */
    readOnly?: true;
  };
  /** Why it is not verified, for people. */
  verificationNote: string | null;
  mapNodeId: string | null;
  createdAt: number;
  /** When its replays first confirmed it. Absent or null = never, or verified before this was recorded. */
  verifiedAt?: number | null;
}

/** How a bug stands after the latest finished run of its project. */
export type BugStanding =
  /** Reported by one run only, the latest. */
  | 'New'
  | 'Still there'
  /** The latest run did not report it. That run may not have looked. */
  | 'Not in last run'
  /** Its replay, or its regression check, no longer shows it. */
  | 'Gone'
  /** It was gone, and was seen again. */
  | 'Returned';

/** One defect of a project, with every run that reported it. */
export interface ProjectBug {
  /** As the newest run reported it. */
  finding: Finding;
  standing: BugStanding;
  /** Newest first. The first is `finding`. */
  sightings: Array<{ findingId: string; sessionId: string; sessionName: string; at: number }>;
}

// ---------- map ----------
export interface MapNode {
  id: string;
  /** 'page' = square corners and a route; 'state' = rounded. */
  kind: 'page' | 'state';
  name: string;
  path: string;
  status: 'tested' | 'unexplored' | 'failed';
  description: string;
  findingIds: string[];
  /** Layout is computed by the engine so it is stable: node box is 150 x 46. */
  x: number;
  y: number;
}
export interface MapEdge {
  from: string;
  to: string;
  kind: 'link' | 'action';
}
export interface Journey {
  name: string;
  nodeIds: string[];
}
export interface ExplorationMap {
  nodes: MapNode[];
  edges: MapEdge[];
  journeys: Journey[];
  coverage: { pagesTested: number; pagesKnown: number };
}

// ---------- settings ----------
export interface Settings {
  harness: HarnessId | null;
  modelRef: string | null;
  fixAgent: FixAgentInfo['id'];
  testers: 1 | 3 | 5;
  budgetUsd: 2 | 5 | 10;
  verifyReplays: 1 | 3 | 5;
  localOnly: boolean;
  /** Critical bugs and finished runs. */
  notifyCritical: boolean;
  recordingsDir: string;
  keepRecordings: '7 days' | '30 days' | 'Forever';
  recordVideo: boolean;
  saveBodies: boolean;
  maskSecrets: boolean;
  theme: 'dark' | 'light';
  /** Opens source files. Absent = vscode. */
  editor?: 'vscode' | 'cursor' | 'zed';
  /** Manual binary locations, when a harness is not on PATH. */
  harnessPaths: Partial<Record<HarnessId, string>>;
}

export type ExportFormat = 'Markdown' | 'JSON' | 'Playwright stub';

// ---------- rpc ----------
export interface RpcMethods {
  'android.launch': { params: AndroidLaunchInput; result: SessionSummary };
  /**
   * Opens a visible emulator with the app, in which the user signs in. Nothing reads, records or logs it.
   * Creates the project of a new app. `name` as in `signIn.open`. Answers when the window is open.
   */
  'android.signIn.open': {
    params: { apk: string; localPorts?: number[]; hasInternet?: boolean; name?: string };
    result: Project;
  };
  /** Answers when the window has closed for good, saved or not. At once when there is none. */
  'android.signIn.closed': { params: {}; result: null };
  /**
   * Shuts the emulator down, starts copies of it twice to see that the app is still signed in, and saves the user.
   * `accountText` is on the first screen, such as an email address. It is checked at every start, and hidden from
   * testers and recordings. After a refusal the window opens again as it was.
   */
  'android.signIn.save': { params: { accountText?: string }; result: Project };
  /** Closes the window without saving. */
  'android.signIn.cancel': { params: {}; result: null };
  /** Replay on a supplied build without overwriting the original evidence. */
  'android.verify': { params: { id: string; apk: string }; result: Finding };
  /** Run a saved Android check and persist the result separately from the finding. */
  'android.regression': { params: { id: string; apk: string }; result: Finding };
  'app.bootstrap': {
    params: {};
    result: {
      version: string;
      projects: Project[];
      sessions: SessionSummary[];
      settings: Settings;
      storageBytes: number;
      androidEnabled?: boolean;
    };
  };
  /** Detection can take seconds; the UI calls it after bootstrap. `refresh` re-probes. */
  'harness.list': { params: { refresh?: boolean }; result: { harnesses: HarnessInfo[]; fixAgents: FixAgentInfo[] } };
  'project.create': {
    params: { name: string; path: string | null; startCommand: string | null; url: string };
    result: Project;
  };
  'project.update': {
    params: { id: string; patch: Partial<Pick<Project, 'name' | 'path' | 'startCommand' | 'url'>> };
    result: Project;
  };
  'project.remove': { params: { id: string }; result: null };
  /** The bugs of all runs, each defect once, most severe first. */
  'project.bugs': { params: { projectId: string }; result: ProjectBug[] };
  /**
   * Opens a browser window on the app, in which the user signs in, or signs up. Creates the project of a new target.
   * `name` says as whom: a new user, or a saved one to renew. Absent = the next free "User 1", "User 2" ...
   * Answers when the window is open. One window at a time: an open one is closed first.
   */
  'signIn.open': { params: { target: SessionTarget; name?: string }; result: Project };
  /** Answers when the window of `signIn.open` has closed, saved or not. At once when there is none. */
  'signIn.closed': { params: {}; result: null };
  /** Saves the sign-in of the open window, and closes it. Refused while the page still asks for a password. */
  'signIn.save': { params: {}; result: Project };
  /** Closes the window without saving. */
  'signIn.cancel': { params: {}; result: null };
  /** Forgets a saved user. */
  'signIn.remove': { params: { projectId: string; userId: string }; result: Project };
  'session.plan': { params: LaunchInput; result: LaunchPlan };
  'session.launch': { params: LaunchInput; result: SessionSummary };
  'session.get': { params: { id: string }; result: SessionDetail };
  /** Frame recording of one tester: JPEGs concatenated in `file`; frame i covers [t[i], t[i+1]) on the tester clock. */
  'session.frames': {
    params: { id: string; testerId: string };
    result: { file: string | null; frames: Array<{ t: number; offset: number; length: number }> };
  };
  'session.rename': { params: { id: string; name: string }; result: SessionSummary };
  'session.remove': { params: { id: string }; result: null };
  /** testerId omitted = every tester. */
  'session.pause': { params: { id: string; testerId?: string }; result: null };
  'session.resume': { params: { id: string; testerId?: string }; result: null };
  'session.stop': { params: { id: string; testerId?: string }; result: null };
  'session.steer': { params: { id: string; testerId: string; text: string }; result: SteerNote };
  'regression.list': { params: { projectId: string }; result: Finding[] };
  'regression.save': { params: { id: string; expectedText: string | null }; result: Finding };
  'regression.run': { params: { id: string }; result: Finding };
  'finding.triage': { params: { id: string; triage: Triage }; result: Finding };
  /**
   * Replays the finding. With `url`, replays against another deployment and returns the outcome WITHOUT saving it.
   * `url` is of the same kind as the target: a web address, or `electron:///<path>`.
   * `values` supplies masked inputs in order. Resolves when the replays finish.
   */
  'finding.verify': { params: { id: string; url?: string; values?: string[] }; result: Finding };
  'finding.export': { params: { ids: string[]; format: ExportFormat }; result: { text: string } };
  /** Opens `where` in the user's editor. Refused when it is not a file inside the project folder. */
  'finding.openSource': { params: { id: string }; result: null };
  /** The prompt offered for editing before sending. */
  'finding.agentPrompt': { params: { ids: string[] }; result: { text: string } };
  /** Opens an interactive terminal session of the agent in the project folder. */
  'finding.send': { params: { ids: string[]; agent: FixAgentInfo['id']; prompt: string }; result: Finding[] };
  'storage.stats': { params: {}; result: { recordingsDir: string; bytes: number } };
  'settings.update': { params: { patch: Partial<Settings> }; result: Settings };
}
export type RpcMethod = keyof RpcMethods;
export type RpcParams<M extends RpcMethod> = RpcMethods[M]['params'];
export type RpcResult<M extends RpcMethod> = RpcMethods[M]['result'];
export type RpcResponse<M extends RpcMethod = RpcMethod> =
  { ok: true; result: RpcResult<M> } | { ok: false; error: { code: string; message: string } };

// ---------- push ----------
export type ServerMessage =
  | { type: 'session'; session: SessionSummary } // created or changed; replaces the summary by id
  | { type: 'session.removed'; id: string }
  | { type: 'event'; sessionId: string; event: ProbeEvent } // insert, or replace by id
  | { type: 'action'; sessionId: string; action: StartedAction }
  | { type: 'console'; sessionId: string; entry: ConsoleEntry }
  | { type: 'network'; sessionId: string; entry: NetworkEntry }
  | { type: 'steer'; sessionId: string; note: SteerNote }
  | { type: 'finding'; sessionId: string; finding: Finding; isNew: boolean }
  | { type: 'map'; sessionId: string; map: ExplorationMap }
  | { type: 'settings'; settings: Settings }
  | { type: 'projects'; projects: Project[] };

/** Client to server on /ws. Preview frames are sent only for subscribed testers. */
export type ClientMessage = { type: 'preview'; testerIds: string[] };

/**
 * Binary /ws frame: 36 ASCII bytes of tester id (a UUID) followed by a JPEG of that tester's viewport.
 */
export const FRAME_HEADER_BYTES = 36;
