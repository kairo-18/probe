import { review } from './review.ts';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync, rmSync, statSync, readdirSync, existsSync } from 'node:fs';
import type {
  SessionSummary,
  SessionDetail,
  Finding,
  Tester,
  Settings,
  Project,
  ServerMessage,
  ProbeEvent,
  ConsoleEntry,
  NetworkEntry,
  SteerNote,
  ExplorationMap,
} from '@probe/contract';

interface Tables {
  sessions: SessionSummary;
  projects: Project;
  testers: Tester;
  settings: Settings;
  events: ProbeEvent;
  console: ConsoleEntry;
  network: NetworkEntry;
  steers: SteerNote;
  findings: Finding;
  map: ExplorationMap;
  folders: string;
  frames: { testerId: string; t: number; offset: number; length: number };
}
const tables: (keyof Tables)[] = [
  'sessions',
  'projects',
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
export function emptyMap(): ExplorationMap {
  return { nodes: [], edges: [], journeys: [], coverage: { pagesKnown: 0, pagesTested: 0 } };
}
export class Store {
  db: DatabaseSync;
  push: (m: ServerMessage) => void;
  constructor(dir: string, push: (m: ServerMessage) => void) {
    this.push = push;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dir, 'probe.db'));
    this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
    for (const table of tables)
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${table}(id TEXT PRIMARY KEY, sid TEXT, data TEXT, pid INTEGER);
      CREATE INDEX IF NOT EXISTS ${table}_sid ON ${table}(sid)`);
    this.db.prepare("INSERT OR IGNORE INTO settings(id,data) VALUES('settings',?)").run(
      JSON.stringify({
        harness: null,
        modelRef: null,
        fixAgent: 'claude-code',
        testers: 3,
        budgetUsd: 5,
        verifyReplays: 3,
        localOnly: true,
        notifyCritical: true,
        recordingsDir: join(dir, 'recordings'),
        keepRecordings: '30 days',
        recordVideo: true,
        saveBodies: true,
        maskSecrets: true,
        theme: 'dark',
        harnessPaths: {},
      } satisfies Settings),
    );
    for (const row of this.db.prepare("SELECT * FROM sessions WHERE json_extract(data,'$.endedAt') IS NULL").all()) {
      try {
        process.kill(Number(row.pid), 0);
        continue;
      } catch {}
      const s: SessionSummary = JSON.parse(String(row.data));
      s.endedAt = Date.now();
      s.endReason = 'error';
      for (const t of s.testers)
        if (['queued', 'running', 'paused'].includes(t.status)) {
          t.status = 'stopped';
          t.statusReason = 'Engine interrupted';
        }
      this.save(s);
    }
    for (const f of this.all('findings'))
      if (f.verification === 'Verifying' && this.get('sessions', f.sessionId).endedAt) {
        const owner = this.db.prepare('SELECT pid FROM findings WHERE id=?').get(f.id);
        try {
          process.kill(Number(owner?.pid), 0);
          continue;
        } catch {}
        f.verification = 'Not verified';
        f.verificationNote = 'Verification interrupted';
        this.put('findings', f.id, f, f.sessionId);
      }
    const retention = this.settings.keepRecordings;
    if (retention !== 'Forever')
      for (const s of this.all('sessions')) {
        if (
          s.endedAt &&
          Date.now() - s.endedAt > parseInt(retention) * 86400000 &&
          !this.all('findings', s.id).some((f) => f.triage === 'accepted' || f.verification === 'Verifying')
        )
          this.remove(s.id);
      }
  }
  put<T extends keyof Tables>(table: T, id: string, value: Tables[T], sid = '') {
    this.db
      .prepare(`INSERT INTO ${table} VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,pid=excluded.pid`)
      .run(id, sid, JSON.stringify(value), process.pid);
  }
  get<T extends keyof Tables>(table: T, id: string): Tables[T] {
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE id=?`).get(id);
    if (!row) throw Error('Unknown ' + table + ' id');
    return JSON.parse(String(row.data));
  }
  all<T extends keyof Tables>(table: T, sid?: string): Tables[T][] {
    return this.db
      .prepare('SELECT data FROM ' + table + (sid ? ' WHERE sid=?' : '') + ' ORDER BY rowid')
      .all(...(sid ? [sid] : []))
      .map((row) => JSON.parse(String(row.data)));
  }
  get settings() {
    return this.get('settings', 'settings');
  }
  save(s: SessionSummary) {
    this.put('sessions', s.id, s, s.id);
    for (const t of s.testers) this.put('testers', t.id, t, s.id);
    this.push({ type: 'session', session: s });
  }
  summary(s: SessionSummary, events = this.all('events', s.id), findings = this.all('findings', s.id)) {
    return {
      ...s,
      // Sessions recorded before the review existed get one from their stored steps.
      ...(s.endedAt && !s.review ? { review: review(s, events, this.get('map', s.id)) } : {}),
      bugCount: findings.filter((f) => f.triage !== 'dismissed').length,
      ticks: events.map(({ testerId, t, kind, findingId }) => ({
        testerId,
        t,
        kind,
        severity: findings.find((f) => f.id === findingId)?.severity,
      })),
    };
  }
  detail(id: string): SessionDetail {
    const s = this.get('sessions', id),
      events = this.all('events', id),
      findings = this.all('findings', id);
    return {
      ...this.summary(s, events, findings),
      events,
      findings,
      console: this.all('console', id),
      network: this.all('network', id),
      steers: this.all('steers', id),
      map: this.get('map', id),
    };
  }
  folder(id: string) {
    return join(this.get('folders', id), id);
  }
  bytes() {
    let total = 0;
    for (const s of this.all('sessions')) {
      const dir = this.folder(s.id);
      if (existsSync(dir)) for (const f of readdirSync(dir)) total += statSync(join(dir, f)).size;
    }
    return total;
  }
  remove(id: string) {
    if (!this.get('sessions', id).endedAt || this.all('findings', id).some((f) => f.verification === 'Verifying'))
      throw Error('Stop the session and wait for verification first');
    rmSync(this.folder(id), { force: true, recursive: true });
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of tables) this.db.prepare('DELETE FROM ' + table + ' WHERE sid=?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.push({ type: 'session.removed', id });
  }
}
