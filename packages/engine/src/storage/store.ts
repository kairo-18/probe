import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ConsoleEntry,
  ExplorationMap,
  Finding,
  NetworkEntry,
  ProbeEvent,
  Project,
  ServerMessage,
  SessionDetail,
  SessionSummary,
  Settings,
  SignInUser,
  SteerNote,
  Tester,
} from '@probe/contract';
import { reviewSession } from '../review/session-review.ts';
import { defaultSettings } from './default-settings.ts';
import { upgradeProject, upgradeSession } from './single-sign-in-upgrade.ts';
import { cleanUpAfterLastRun } from './startup-cleanup.ts';

const SETTINGS_ID = 'settings';
const ABANDONED_AFTER_MS = 3_600_000;

/** One recorded video frame: a slice of the tester's .mjpeg file. */
export interface FrameRecord {
  testerId: string;
  t: number;
  offset: number;
  length: number;
}

/** What each table holds. Every table has the same shape: id, session id, JSON data, id of the writing process. */
interface Tables {
  sessions: SessionSummary;
  projects: Project;
  /** Encrypted, by ID of the user. */
  signins: string;
  testers: Tester;
  settings: Settings;
  events: ProbeEvent;
  console: ConsoleEntry;
  network: NetworkEntry;
  steers: SteerNote;
  findings: Finding;
  map: ExplorationMap;
  /** The recordings folder that was set when the session started. */
  folders: string;
  frames: FrameRecord;
}
type TableName = keyof Tables;

const TABLE_NAMES: TableName[] = [
  'sessions',
  'projects',
  'signins',
  'testers',
  'settings',
  'events',
  'console',
  'network',
  'steers',
  'findings',
  'map',
  'folders',
  'frames',
];

/** Everything Probe keeps, in one SQLite file. The save methods also tell connected clients what changed. */
export class Store {
  private readonly database: DatabaseSync;
  private readonly publish: (message: ServerMessage) => void;
  private readonly sealedDevices: string;
  private followUps: (() => void)[] = [];

  constructor(dataDir: string, publish: (message: ServerMessage) => void) {
    this.publish = publish;
    this.sealedDevices = join(dataDir, 'android-sign-ins');
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.database = new DatabaseSync(join(dataDir, 'probe.db'));
    this.createTables();
    this.saveDefaultSettings(dataDir);
    cleanUpAfterLastRun(this);
  }

  close() {
    this.database.close();
  }

  // ---------- any table ----------

  get<T extends TableName>(table: T, id: string): Tables[T] {
    const row = this.database.prepare(`SELECT data FROM ${table} WHERE id=?`).get(id);
    if (!row) throw Error('Unknown ' + table + ' id');
    return parseRow(table, row.data);
  }

  /** Rows in the order they were first saved, of one session or of all. */
  list<T extends TableName>(table: T, sessionId?: string): Tables[T][] {
    const rows = sessionId
      ? this.database.prepare(`SELECT data FROM ${table} WHERE sid=? ORDER BY rowid`).all(sessionId)
      : this.database.prepare(`SELECT data FROM ${table} ORDER BY rowid`).all();
    return rows.map((row) => parseRow(table, row.data));
  }

  /** The process that last wrote a row. Another engine may be using the same database. */
  writerOf(table: TableName, id: string) {
    const row = this.database.prepare(`SELECT pid FROM ${table} WHERE id=?`).get(id);
    return Number(row?.pid);
  }

  private put<T extends TableName>(table: T, id: string, value: Tables[T], sessionId = '') {
    this.database
      .prepare(`INSERT INTO ${table} VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,pid=excluded.pid`)
      .run(id, sessionId, JSON.stringify(value), process.pid);
  }

  // ---------- settings and projects ----------

  get settings() {
    return this.get('settings', SETTINGS_ID);
  }

  saveSettings(settings: Settings) {
    this.put('settings', SETTINGS_ID, settings);
    this.publish({ type: 'settings', settings });
  }

  /** Newest first. */
  listProjects() {
    return this.list('projects').reverse();
  }

  saveProject(project: Project) {
    this.put('projects', project.id, project);
    this.publish({ type: 'projects', projects: this.listProjects() });
    return project;
  }

  listRegressions(projectId: string) {
    const rows = this.database
      .prepare(
        `SELECT findings.data FROM findings JOIN sessions ON findings.sid = sessions.id
      WHERE json_extract(sessions.data, '$.projectId') = ? AND json_extract(findings.data, '$.regression') IS NOT NULL
      ORDER BY findings.rowid DESC`,
      )
      .all(projectId);
    return rows.map((row) => JSON.parse(String(row.data)) as Finding);
  }

  listProjectSessions(projectId: string) {
    return this.listSessions().filter((session) => session.projectId === projectId);
  }

  /** All or nothing, also for the sign-ins that `change` saves or removes. */
  updateProject(id: string, change: (current: Project) => Project) {
    const project = this.transaction(() => {
      const changed = change(this.get('projects', id));
      this.put('projects', id, changed);
      return changed;
    });
    this.publish({ type: 'projects', projects: this.listProjects() });
    return project;
  }

  removeProject(id: string) {
    this.transaction(() => {
      if (this.listRegressions(id).length) throw Error('Remove saved regression checks before removing this project.');
      const project = this.listProjects().find((candidate) => candidate.id === id);
      for (const user of project?.signIns ?? []) this.removeSignIn(user.id);
      this.database.prepare('DELETE FROM projects WHERE id=?').run(id);
    });
    this.publish({ type: 'projects', projects: this.listProjects() });
  }

  findSignIn(userId: string) {
    const isSaved = this.database.prepare('SELECT 1 FROM signins WHERE id=?').get(userId);
    return isSaved ? this.get('signins', userId) : null;
  }

  saveSignIn(userId: string, encrypted: string) {
    this.put('signins', userId, encrypted);
  }

  removeSignIn(userId: string) {
    this.database.prepare('DELETE FROM signins WHERE id=?').run(userId);
    // Files do not come back with a rollback.
    this.afterCommit(() => this.removeSealedDevices(userId));
  }

  /** The encrypted device in which a user of an Android app signed in. Its key is with the sign-in. */
  sealedDevicePath({ id, savedAt }: Pick<SignInUser, 'id' | 'savedAt'>) {
    return join(this.sealedDevices, `${id}-${savedAt}.sealed`);
  }

  /** All of a user, or all but the current one. */
  removeSealedDevices(userId: string, current?: SignInUser) {
    const kept = current && basename(this.sealedDevicePath(current));
    for (const file of this.listSealedDevices())
      if (file.startsWith(userId + '-') && file !== kept) this.removeSealedDevice(file);
  }

  /** What a crash left behind. Another engine may be saving one right now, so a new file is left alone. */
  removeAbandonedSealedDevices() {
    const known = new Set(
      this.listProjects().flatMap(({ signIns }) => signIns.map((user) => basename(this.sealedDevicePath(user)))),
    );
    for (const name of this.listSealedDevices()) {
      const file = join(this.sealedDevices, name);
      const isOld = Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > ABANDONED_AFTER_MS;
      if (!known.has(name) && isOld) this.removeSealedDevice(name);
    }
  }

  /** Its key is gone already, so a file that cannot be deleted now is unreadable, and the next start tries again. */
  private removeSealedDevice(name: string) {
    try {
      rmSync(join(this.sealedDevices, name), { force: true });
    } catch (error) {
      console.error('A removed sign-in left a file that cannot be read.', error);
    }
  }

  private listSealedDevices() {
    return existsSync(this.sealedDevices) ? readdirSync(this.sealedDevices) : [];
  }

  // ---------- sessions ----------

  /** Newest first. */
  listSessions() {
    return this.list('sessions').reverse();
  }

  saveSession(session: SessionSummary) {
    this.put('sessions', session.id, session, session.id);
    for (const tester of session.testers) this.put('testers', tester.id, tester, session.id);
    this.publish({ type: 'session', session });
  }

  /** Prepares the folder and the empty map of a session that is about to start. */
  createSessionStorage(sessionId: string, recordingsDir: string, map: ExplorationMap) {
    mkdirSync(join(recordingsDir, sessionId), { recursive: true, mode: 0o700 });
    this.put('folders', sessionId, recordingsDir, sessionId);
    this.put('map', sessionId, map, sessionId);
  }

  /** The stored session with what is worked out from its steps: bug count, sparkline and review. */
  summarize(
    session: SessionSummary,
    events = this.list('events', session.id),
    findings = this.list('findings', session.id),
  ): SessionSummary {
    const severityById = new Map(findings.map(({ id, severity }) => [id, severity]));
    const summary: SessionSummary = {
      ...session,
      bugCount: countOpenBugs(findings),
      ticks: events.map(({ testerId, t, kind, findingId }) => ({
        testerId,
        t,
        kind,
        severity: findingId ? severityById.get(findingId) : undefined,
      })),
    };
    // Sessions recorded before the review existed get one from their stored steps.
    if (session.endedAt && !session.review)
      summary.review = reviewSession(session, events, this.get('map', session.id));
    return summary;
  }

  sessionDetail(id: string): SessionDetail {
    const session = this.get('sessions', id);
    const events = this.list('events', id);
    const findings = this.list('findings', id);
    return {
      ...this.summarize(session, events, findings),
      events,
      findings,
      console: this.list('console', id),
      network: this.list('network', id),
      steers: this.list('steers', id),
      map: this.get('map', id),
    };
  }

  countOpenBugs(sessionId: string) {
    return countOpenBugs(this.list('findings', sessionId));
  }

  removeSession(id: string) {
    this.transaction(() => {
      const isActive = !this.get('sessions', id).endedAt;
      const findings = this.list('findings', id);
      const isVerifying = findings.some((finding) => finding.verification === 'Verifying');
      if (isActive || isVerifying) throw Error('Stop the session and wait for verification first');
      if (findings.some((finding) => finding.regression))
        throw Error('Remove the saved regression checks for this session before deleting it.');
      rmSync(this.sessionFolder(id), { force: true, recursive: true });
      for (const table of TABLE_NAMES) this.database.prepare(`DELETE FROM ${table} WHERE sid=?`).run(id);
    });
    this.publish({ type: 'session.removed', id });
  }

  private transaction<Result>(write: () => Result): Result {
    this.followUps = [];
    this.database.exec('BEGIN IMMEDIATE');
    let result: Result;
    try {
      result = write();
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
    for (const followUp of this.followUps) followUp();
    return result;
  }

  /** At once when there is no transaction. */
  private afterCommit(followUp: () => void) {
    if (this.database.isTransaction) this.followUps.push(followUp);
    else followUp();
  }

  // ---------- what a session records ----------

  saveEvent(sessionId: string, event: ProbeEvent) {
    this.put('events', event.id, event, sessionId);
    this.publish({ type: 'event', sessionId, event });
  }

  saveConsoleEntry(sessionId: string, entry: ConsoleEntry) {
    this.put('console', entry.id, entry, sessionId);
    this.publish({ type: 'console', sessionId, entry });
  }

  saveNetworkEntry(sessionId: string, entry: NetworkEntry) {
    this.put('network', entry.id, entry, sessionId);
    this.publish({ type: 'network', sessionId, entry });
  }

  saveSteerNote(sessionId: string, note: SteerNote) {
    this.put('steers', note.id, note, sessionId);
    this.publish({ type: 'steer', sessionId, note });
  }

  saveMap(sessionId: string, map: ExplorationMap) {
    this.put('map', sessionId, map, sessionId);
    this.publish({ type: 'map', sessionId, map });
  }

  saveFrame(sessionId: string, frame: FrameRecord) {
    this.put('frames', crypto.randomUUID(), frame, sessionId);
  }

  saveNewFinding(finding: Finding) {
    const result = this.database
      .prepare('INSERT INTO findings SELECT ?,id,?,? FROM sessions WHERE id=?')
      .run(finding.id, JSON.stringify(finding), process.pid, finding.sessionId);
    if (!result.changes) throw Error('Unknown sessions id');
    this.publish({ type: 'finding', sessionId: finding.sessionId, finding, isNew: true });
  }

  updateFinding(id: string, change: (current: Finding) => void) {
    const finding = this.transaction(() => {
      const current = this.get('findings', id);
      const previous = current.verification;
      if (previous === 'Verified') current.wasVerified = true;
      change(current);
      // Triage and handoff from another process must not take ownership of a running replay.
      const owner =
        previous === 'Verifying' && current.verification === previous ? this.writerOf('findings', id) : process.pid;
      this.database.prepare('UPDATE findings SET data=?,pid=? WHERE id=?').run(JSON.stringify(current), owner, id);
      return current;
    });
    this.publish({ type: 'finding', sessionId: finding.sessionId, finding, isNew: false });
    return finding;
  }

  // ---------- recordings on disk ----------

  recordingsRoot(sessionId: string) {
    return this.get('folders', sessionId);
  }

  sessionFolder(sessionId: string) {
    return join(this.recordingsRoot(sessionId), sessionId);
  }

  measureRecordingBytes() {
    const folders = this.list('sessions').map((session) => this.sessionFolder(session.id));
    return folders.filter(existsSync).reduce((total, folder) => total + measureFolderBytes(folder), 0);
  }

  // ---------- setup ----------

  private createTables() {
    this.database.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
    for (const table of TABLE_NAMES)
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY, sid TEXT, data TEXT, pid INTEGER);
        CREATE INDEX IF NOT EXISTS ${table}_sid ON ${table}(sid)`);
  }

  private saveDefaultSettings(dataDir: string) {
    this.database
      .prepare('INSERT OR IGNORE INTO settings(id,data) VALUES(?,?)')
      .run(SETTINGS_ID, JSON.stringify(defaultSettings(dataDir)));
  }
}

function parseRow<T extends TableName>(table: T, data: unknown): Tables[T] {
  const value = JSON.parse(String(data));
  if (table === 'projects') return upgradeProject(value) as Tables[T];
  if (table === 'sessions') return upgradeSession(value) as Tables[T];
  return value;
}

function countOpenBugs(findings: Finding[]) {
  return findings.filter((finding) => finding.triage !== 'dismissed').length;
}

function measureFolderBytes(folder: string) {
  return readdirSync(folder).reduce(
    (total, file) => total + (statSync(join(folder, file), { throwIfNoEntry: false })?.size ?? 0),
    0,
  );
}
