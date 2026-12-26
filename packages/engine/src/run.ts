import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import type {
  Box,
  Finding,
  ModelInfo,
  ProbeEvent,
  ReplayAction,
  SessionSummary,
  Settings,
  SteerNote,
  Tester,
  ExplorationMap,
} from '@probe/contract';
import type { HarnessAdapter, HarnessSession } from './harness.ts';
import { box, covered, explain, openTab, type Tab } from './browser.ts';
import { actionFor, compact, systemPrompt, verbOf, type Finish, type Report } from './tools.ts';
import { visit, duplicate, similar, weakness, evidenceFor } from './findings.ts';
import { untrusted, card, routeKey, pagePath } from './safety.ts';
import type { Store } from './store.ts';

const a11yEmpty = (snapshot: string) => !snapshot.replace(/- generic|\[[^\]]*\]|[-:\s]/g, '');
interface RunOptions {
  s: SessionSummary;
  t: Tester;
  db: Store;
  map: ExplorationMap;
  settings: Settings;
  /** Instructions as typed. `s.instructions` is the masked copy that is stored. */
  brief: string;
  adapter: HarnessAdapter;
  model: ModelInfo;
  url: string;
  browser(): Promise<Browser>;
  frame(id: string, jpeg: Buffer): void;
  changed(reason?: SessionSummary['endReason']): void;
  /** Every run of the session, this one included. */
  peers(): Run[];
  verify(f: Finding, actions: ReplayAction[]): Promise<Finding>;
}
export class Run {
  o: RunOptions;
  t: Tester;
  controller = new AbortController();
  token = crypto.randomUUID();
  tab?: Tab;
  harness?: HarnessSession;
  events: ProbeEvent[] = [];
  actions = new Map<number, ReplayAction>();
  notes: SteerNote[] = [];
  verdicts: string[] = [];
  snapshot = '';
  nudges = 0;
  guard = new Map<string, number>();
  symptoms = new Map<string, string>();
  offset = 0;
  /** Route the tester is on. */
  route = '';
  stay = new Map<string, number>();
  /** Clicks per control that another element caught. */
  covered = new Map<string, number>();
  timer?: NodeJS.Timeout;
  busy = false;
  capturing = false;
  paused = false;
  chain = Promise.resolve();
  stopped?: Promise<void>;
  constructor(o: RunOptions) {
    this.o = o;
    this.t = o.t;
  }
  time() {
    return this.t.clockMs + (this.t.status === 'running' ? Date.now() - this.t.clockAt : 0);
  }
  status(status: Tester['status'], now: string) {
    this.t.clockMs = this.time();
    this.t.clockAt = Date.now();
    this.t.status = status;
    this.t.now = now;
  }
  stamp() {
    return {
      id: crypto.randomUUID(),
      testerId: this.t.id,
      k: Math.max(0, this.events.length - (this.busy ? 0 : 1)),
      t: this.time(),
    };
  }
  async start() {
    const { s, t, settings, adapter, model, url, db } = this.o;
    const signal = this.controller.signal;
    const browser = await this.o.browser();
    if (signal.aborted) return;
    this.tab = await openTab(browser, s.targetUrl, t, settings.localOnly, s.instructions, {
      saveBodies: settings.saveBodies,
      mask: settings.maskSecrets,
      network: (data) => {
        if (signal.aborted || this.paused) return;
        const entry = { ...data, ...this.stamp() };
        db.put('network', entry.id, entry, s.id);
        db.push({ type: 'network', sessionId: s.id, entry });
      },
      console: (data) => {
        if (signal.aborted || this.paused) return;
        const entry = { ...data, ...this.stamp() };
        db.put('console', entry.id, entry, s.id);
        db.push({ type: 'console', sessionId: s.id, entry });
      },
    });
    if (signal.aborted) return this.tab.close();
    this.harness = await adapter.start({
      model,
      system: systemPrompt(t),
      title: 'Probe ' + t.name,
      mcpUrl: url + '/mcp/' + this.token,
      mcpToken: this.token,
      signal,
      onUsage: (usage) => {
        if (!signal.aborted) {
          t.usage = usage;
          this.o.changed();
        }
      },
      idle: () => {
        if (!signal.aborted && !this.paused) void this.nudge().catch((e) => this.fail(String(e)));
      },
      fail: (reason) => this.fail(reason),
    });
    if (signal.aborted) return this.harness.dispose();
    this.timer = setInterval(() => {
      if (!this.busy && !this.paused && !this.capturing && this.events.length) {
        this.capturing = true;
        void this.capture()
          .catch(() => {})
          .finally(() => {
            this.capturing = false;
          });
      }
    }, 450);
    if (!this.paused) await this.begin();
  }
  async begin() {
    this.status('running', 'Starting exploration');
    this.o.changed();
    await this.harness!.prompt(`Open ${this.o.s.targetUrl}. ${this.o.brief}
After completing the journey you MUST try a negative case for every limit mentioned in the task. Enter conflicting field values, exceed a stated quantity limit, and submit a nonexistent identifier in lookup forms if present. If invalid input succeeds, report immediately using the evidence on that screen. Do not finish until you have exercised the negative cases.\n${this.knowledge()} ${this.queued()}`);
  }
  knowledge() {
    const { map, s, db } = this.o;
    const links = map.nodes
      .filter((n) => n.status === 'unexplored')
      .map((n) => n.path)
      .slice(0, 15);
    const known = db
      .all('findings', s.id)
      .map((f) => f.title)
      .slice(0, 15);
    const others = this.others().map((r) => r.t.name + ' on ' + r.route);
    return untrusted(
      'Unvisited: ' + links.join(', ') + ' Known bugs: ' + known.join(', ') + (others.length ? ' Other testers: ' + others.join(', ') : ''),
    );
  }
  others() {
    return this.o.peers().filter((r) => r !== this && r.route && !r.stopped);
  }
  /** Long stays on one page, while others are there too or other pages wait, waste the session. */
  crowding() {
    const steps = (this.stay.get(this.route) ?? 0) + 1;
    this.stay.set(this.route, steps);
    if (steps < 40 || (steps - 40) % 25) return '';
    const here = this.others().filter((r) => r.route === this.route);
    if (!here.length && !this.o.map.nodes.some((n) => n.status === 'unexplored')) return '';
    return `Probe noticed: ${steps} steps on this page${here.length ? ', and ' + here.map((r) => r.t.name).join(' and ') + ' tests it too' : ''}. Report what you have found. Unless the task is only about this page, open one nobody has tested. ${this.knowledge()}\n`;
  }
  async nudge() {
    if (this.nudges++ >= 3) return this.stop('completed');
    await this.harness?.prompt('Continue testing, or call finish. ' + this.knowledge());
  }
  async pause() {
    if (this.paused || this.controller.signal.aborted || this.stopped) return;
    this.paused = true;
    await this.chain;
    if (this.controller.signal.aborted || this.stopped) return;
    this.status('paused', 'Paused');
    this.o.changed();
    await this.harness?.abort();
  }
  async resume() {
    if (!this.paused || this.controller.signal.aborted || this.stopped) return;
    this.paused = false;
    this.status('running', 'Continuing');
    this.o.changed();
    if (!this.harness) return;
    if (!this.events.length) return this.begin();
    await this.harness.prompt('Continue from the current page. ' + this.queued());
  }
  saveNote(note: SteerNote) {
    const { db, s } = this.o;
    db.put('steers', note.id, note, s.id);
    db.push({ type: 'steer', sessionId: s.id, note });
  }
  queued() {
    return this.notes
      .splice(0)
      .map((n) => {
        n.status = 'applied';
        this.saveNote(n);
        return n.text;
      })
      .join('\n');
  }
  async steer(text: string) {
    if (this.controller.signal.aborted || this.stopped) throw Error('Tester has stopped');
    const note: SteerNote = { ...this.stamp(), text: this.tab?.mask.text(text) ?? text, status: 'queued' };
    if (this.paused || !this.harness) this.notes.push(note);
    else {
      await this.harness.steer(note.text);
      note.status = 'applied';
    }
    this.saveNote(note);
    return note;
  }
  fail(reason: string) {
    const message = this.tab?.mask.text(reason) ?? reason;
    const limit = /quota|usage.limit|limit.reached|insufficient.credit/i.test(message);
    const auth = /401|auth|sign.in|unauthorized/i.test(message);
    return this.stop(
      limit ? 'usage-limit' : 'error',
      (limit ? 'Usage limit reached. ' : auth ? 'Authentication failed. ' : '') + message.split('\n')[0]!.slice(0, 300),
    );
  }
  stop(reason: NonNullable<SessionSummary['endReason']>, message?: string) {
    if (this.stopped) return this.stopped;
    clearInterval(this.timer);
    this.paused = true;
    this.status(
      reason === 'completed' ? 'done' : reason === 'error' || reason === 'usage-limit' ? 'failed' : 'stopped',
      message || reason,
    );
    this.t.statusReason = message ?? (reason === 'completed' ? null : reason);
    this.stopped = (async () => {
      const dispose = this.harness?.dispose();
      if (!this.harness) this.controller.abort();
      await Promise.allSettled([dispose, this.tab?.close()]);
      this.controller.abort();
      this.o.changed(reason);
    })();
    return this.stopped;
  }

  async capture(k?: number) {
    const { t, s, settings, db } = this.o;
    const { page, mask } = this.tab!;
    const masks = mask.enabled ? [page.locator('input[type=password]')] : [];
    const inputs = page.locator('input:not([type=password]),textarea');
    const values = await inputs.evaluateAll((elements) => elements.map((e) => (e as HTMLInputElement).value));
    for (const [i, value] of mask.enabled ? values.entries() : []) if (card(value) || mask.values.has(value)) masks.push(inputs.nth(i));
    const content = await page.locator('body').innerText({ timeout: 500 });
    for (const digits of content.match(/\b(?:\d[ -]?){12,18}\d\b/g) || [])
      if (mask.enabled && card(digits)) masks.push(page.getByText(digits));
    for (const value of mask.enabled ? mask.values : [])
      if (value) {
        masks.push(page.getByText(value));
      }
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 65, mask: masks, maskColor: '#333', timeout: 1600 });
    if (this.stopped || ((this.paused || this.busy) && k === undefined)) return null;
    this.o.frame(t.id, jpeg);
    const folder = db.folder(s.id);
    if (settings.recordVideo) {
      appendFileSync(join(folder, t.id + '.mjpeg'), jpeg);
      db.put(
        'frames',
        crypto.randomUUID(),
        { testerId: t.id, t: this.time(), offset: this.offset, length: jpeg.length },
        s.id,
      );
      this.offset += jpeg.length;
      t.hasFrames = true;
    }
    if (k === undefined) return null;
    const file = t.id + '-' + k + '.jpg';
    writeFileSync(join(folder, file), jpeg);
    return file;
  }
  call(name: string, args: Record<string, unknown>) {
    const result = this.chain.then(async () => {
      if (this.paused || this.stopped || !this.tab || this.t.status !== 'running') throw Error('Paused or stopped');
      if (this.time() >= this.o.s.maxMinutes * 60000) {
        void this.stop('time-limit');
        throw Error('Time limit reached');
      }
      this.busy = true;
      try {
        return await this.step(name, args);
      } finally {
        this.busy = false;
      }
    });
    this.chain = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async report(r: Report, k: number, path: string) {
    const { db, s, t, settings } = this.o;
    const { page, mask } = this.tab!;
    if (this.actions.get(r.from_step)?.do !== 'goto') throw Error('from_step must be a successful open step');
    if (/^placeholder( journey)?$/i.test(r.title.trim()) || r.expected === r.actual)
      throw Error('Report only actual defects, not a journey. Use finish to list journeys.');
    const start = this.events[r.from_step]!;
    const network = db.all('network', s.id).filter((n) => n.testerId === t.id && n.k >= start.k);
    const errors = db.all('console', s.id).filter((n) => n.testerId === t.id && n.k >= start.k && n.level === 'error');
    const failing = await explain(page, r.checks, { network, console: errors });
    if (failing) throw Error(failing);
    const dismissed = db
      .all('findings')
      .filter((f) => f.triage === 'dismissed' && db.get('sessions', f.sessionId).projectId === s.projectId);
    const known = dismissed.find((f) => duplicate(f, r.title, path, r.checks));
    if (known) throw Error('Already known: ' + known.title);
    const like = r.distinct ? undefined : db.all('findings', s.id).find((f) => similar(f, r.title, path));
    if (like)
      throw Error(`Similar to ${like.label} "${like.title}". If that is the same defect, move on. If yours is different, report again with distinct: true.`);
    const actions = [...this.actions].filter(([i]) => i >= start.k).map(([, a]) => a);
    const weak = weakness(r.checks, actions);
    if (weak) throw Error(weak);
    const prior = this.events.at(-1);
    const finding: Finding = {
      id: crypto.randomUUID(),
      label: '',
      sessionId: s.id,
      testerId: t.id,
      testerName: t.name,
      eventId: null,
      k,
      t: this.time(),
      title: r.title,
      severity: r.severity,
      verification: 'Verifying',
      runsText: 'Verifying',
      replays: { completed: 0, planned: settings.verifyReplays, reproduced: 0 },
      triage: 'open',
      sentHistory: [],
      path,
      note: r.note || r.title,
      expected: r.expected,
      actual: r.actual,
      steps: r.steps,
      evidence: evidenceFor(r.checks, network, errors),
      where: errors.findLast((e) => /\.[cm]?[jt]sx?:\d+$/.test(e.source))?.source ?? null,
      viewport: { w: t.w, h: t.h },
      screenshot: null,
      box: prior?.box ?? null,
      repro: { actions, checks: r.checks },
      verificationNote: null,
      mapNodeId: null,
      createdAt: Date.now(),
    };
    return {
      finding: {
        ...finding,
        ...mask.clean({
          title: finding.title,
          expected: r.expected,
          actual: r.actual,
          note: finding.note,
          steps: r.steps,
          evidence: finding.evidence,
          path,
          where: finding.where,
          repro: finding.repro,
        }),
      },
      actions,
    };
  }
  /** A first-person remark that came with an action becomes its own timeline note, at no extra model turn. */
  remark(text: string) {
    const last = this.events.at(-1);
    if (!last || !this.tab) return;
    // Keep the timeline readable: a remark per new page, otherwise at most every fourth step.
    const note = this.events.findLast((e) => e.kind === 'obs' && e.tool.name === 'note');
    if (note && note.mapNodeId === last.mapNodeId && last.k - note.k < 4) return;
    const event: ProbeEvent = {
      ...last,
      id: crypto.randomUUID(),
      k: this.events.length,
      t: this.time(),
      kind: 'obs',
      verb: 'observe',
      target: this.tab.mask.text(text),
      detail: '',
      ok: true,
      tool: { name: 'note', input: {}, result: null, durationMs: 0 },
      findingId: null,
    };
    this.events.push(event);
    this.o.db.put('events', event.id, event, this.o.s.id);
    this.o.db.push({ type: 'event', sessionId: this.o.s.id, event });
  }
  async step(name: string, { saw, ...args }: Record<string, unknown>) {
    if (typeof saw === 'string' && saw.trim()) this.remark(saw.trim());
    const { db, s, t, map } = this.o;
    const { page, mask, act, logs } = this.tab!;
    const k = this.events.length,
      start = Date.now(),
      verb = verbOf(name);
    const n = logs.network.length,
      c = logs.console.length;
    let target = name,
      detail = '',
      ok = true,
      rect: Box | null = null,
      report: Awaited<ReturnType<Run['report']>> | undefined;
    let extra = '';
    const path = () => pagePath(page.url());
    try {
      const a = await actionFor(this.tab!, name, args, this.snapshot, s.instructions, s.targetUrl);
      target = a.label;
      detail = a.detail;
      rect = a.box;
      const key = JSON.stringify([name, a.action ?? args, page.url(), this.snapshot.replace(/\[ref=(?:f\d+)?e\d+\]/g, '')]);
      const count = (this.guard.get(key) || 0) + 1;
      this.guard.set(key, count);
      if (count >= 5) throw Error('Repeated action refused. Choose a different test.');
      if (count >= 3) extra += 'Repeated action. Change approach.\n';
      if (a.action) {
        const from = path();
        await act(a.action, a.el);
        // The screenshot shows the state after the step: drop the highlight when it moved to another page.
        if (rect && a.el) rect = (await box(a.el)) ?? (path() === from ? rect : null);
        this.actions.set(k, a.action);
      }
      if (name === 'coverage' || (name === 'open' && s.testers.length > 1)) extra += this.knowledge();
      if (name === 'report_bug') {
        report = await this.report(args as Report, k, path());
        target = report.finding.title;
        detail = 'Verifying';
      }
      if (name === 'finish' && this.symptoms.size) {
        const known = new Set(db.all('findings', s.id).map((f) => routeKey(f.path)));
        const open = [...this.symptoms].filter(([route]) => !known.has(route)).map(([, text]) => text);
        this.symptoms.clear();
        if (open.length) throw Error(`Not finished: nobody reported ${mask.text(open.join('; '))}. Reproduce and report it, or call finish again if it is expected behaviour.`);
      }
      if (name === 'finish')
        for (const j of ((args as Finish).journeys || []).slice(0, 3)) {
          const nodeIds = this.events
            .slice(j.from_step, j.to_step + 1)
            .map((e) => e.mapNodeId)
            .filter((v, i, l): v is string => !!v && v !== l[i - 1]);
          if (nodeIds.length) map.journeys.push({ name: mask.text(j.name).slice(0, 40), nodeIds });
        }
    } catch (e) {
      ok = false;
      detail = String(e instanceof Error ? e.message : e).slice(0, name === 'report_bug' ? 1500 : 300);
      if (/Timeout \d+ms exceeded/.test(detail)) {
        const over = typeof args.ref === 'string' ? await covered(page.locator('aria-ref=' + args.ref)).catch(() => null) : null;
        detail = over ? 'blocked by ' + over.replace(/\.$/, '') : name === 'wait_for' ? 'did not appear in 2 s' : 'no response in 2 s';
      }
      detail = detail.split('\n').slice(0, name === 'report_bug' ? 12 : 1).join('\n');
    }
    if (this.stopped) throw Error('Stopped');
    const before = this.snapshot;
    this.snapshot = mask.text(
      await page
        .locator('body')
        .ariaSnapshot({ mode: 'ai', timeout: 1500 })
        .catch(() => ''),
    );
    if (this.snapshot.length > 100000) this.snapshot = this.snapshot.slice(0, 100000);
    const screenshot = await this.capture(k)
      .catch(() => this.capture(k))
      .catch(() => null);
    const info = await page
      .evaluate(() => ({
        title: document.querySelector('h1,h2')?.textContent?.trim() || document.title,
        links: [...document.links]
          .filter((a) => a.origin === location.origin)
          .slice(0, 100)
          .map((a) => a.pathname + (/^#!?\/./.test(a.hash) ? a.hash : '')),
        dialog: [...document.querySelectorAll('dialog[open],[role=dialog]')]
          .filter((e) => e.getClientRects().length)
          .map((e) => e.getAttribute('aria-label') || e.querySelector('h1,h2,h3')?.textContent || 'Open dialog')[0],
      }))
      .catch(() => null);
    if (this.stopped) throw Error('Stopped');
    // Another tester may have reported the same defect while the screenshot was captured.
    if (report) {
      const list = db.all('findings', s.id);
      const candidate = report.finding;
      const known = list.find((f) => duplicate(f, candidate.title, candidate.path, candidate.repro.checks));
      if (known) {
        report = undefined;
        ok = false;
        detail = 'Already known: ' + known.title;
      } else candidate.label = 'F' + (list.length + 1);
    }
    const f = report?.finding;
    const nodeId =
      info && page.url().startsWith('http')
        ? visit(
            map,
            mask.text(path()),
            mask.text(info.title.slice(0, 80)),
            mask.clean(info.links),
            this.events.at(-1)?.mapNodeId,
            f?.title || mask.clean(info).dialog,
            f,
          )
        : null;
    const network = logs.network
      .slice(n)
      .filter((r) => !['.css', '.js'].some((ext) => r.path.endsWith(ext)))
      .slice(-8)
      .map((r) => r.method + ' ' + r.path + ' ' + r.status);
    const messages = logs.console
      .slice(c)
      .map((l) => l.message)
      .slice(-3);
    const coveredKey = routeKey(path()) + ' ' + target;
    if (!ok && detail.startsWith('blocked by ')) this.covered.set(coveredKey, (this.covered.get(coveredKey) ?? 0) + 1);
    // Objective symptoms, stated by Probe and not by the page, so small models do not walk past them.
    const symptoms = [
      a11yEmpty(this.snapshot) ? 'the page is blank' : '',
      logs.console.slice(c).some((l) => l.message.startsWith('Uncaught ')) ? 'the page threw an uncaught error' : '',
      logs.network.slice(n).some((r) => (r.status ?? 0) >= 500) ? 'the server answered with an error 5xx' : '',
      !ok && this.covered.get(coveredKey) === 2 ? 'a control could not be clicked twice because another element covers it' : '',
    ].filter(Boolean);
    if (symptoms.length && name !== 'report_bug') {
      extra += `Probe noticed: ${symptoms.join(' and ')}. If a visitor would be stuck or misled, call report_bug now.\n`;
      this.symptoms.set(routeKey(path()), `step ${k} on ${routeKey(path())}: ${symptoms.join(' and ')}`);
    }
    if (f) this.symptoms.delete(routeKey(f.path));
    if (page.url().startsWith('http')) {
      this.route = mask.text(routeKey(path()));
      if (name !== 'report_bug' && name !== 'finish') extra += this.crowding();
    }
    const entry = [...this.actions].findLast(([, a]) => a.do === 'goto')?.[0];
    const result = mask.text(
      `Step ${k} ${name} ${ok ? 'OK' : 'ERROR'} (open step ${entry ?? 'none'})\n${extra}${this.verdicts.splice(0).join('\n')}\n` +
        untrusted(
          [
            path(),
            detail,
            ...network,
            ...messages,
            compact(this.snapshot, name === 'read_page' || name === 'open' ? '' : before),
          ]
            .filter(Boolean)
            .join('\n'),
        ),
    );
    const event: ProbeEvent = {
      id: crypto.randomUUID(),
      testerId: t.id,
      k,
      t: this.time(),
      kind: verb === 'observe' || verb === 'check' ? 'obs' : 'act',
      verb,
      ok,
      ...mask.clean({ target, detail, url: page.url(), path: path() }),
      box: rect,
      pointer: rect ? { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 } : null,
      screenshot,
      tool: { name, input: mask.clean(args), result, durationMs: Date.now() - start },
      findingId: f?.id ?? null,
      mapNodeId: nodeId,
    };
    this.events.push(event);
    db.put('events', event.id, event, s.id);
    db.push({ type: 'event', sessionId: s.id, event });
    db.put('map', s.id, map, s.id);
    db.push({ type: 'map', sessionId: s.id, map });
    if (f && report) {
      f.screenshot = screenshot;
      f.eventId = event.id;
      f.mapNodeId = nodeId;
      db.put('findings', f.id, f, s.id);
      db.push({ type: 'finding', sessionId: s.id, finding: f, isNew: true });
      s.bugCount++;
      void this.o
        .verify(f, report.actions)
        .then((v) => this.verdicts.push(v.label + ' ' + v.verification + ' ' + v.runsText))
        .catch(() => {});
    }
    this.status('running', verb + ' ' + event.target);
    this.o.changed();
    if (name === 'finish' && ok) setImmediate(() => void this.stop('completed'));
    return result;
  }
}
