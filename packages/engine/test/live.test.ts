import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { startEngine } from '../src/engine/start-engine.ts';
// @ts-expect-error JS fixture
import { startSkerry } from '../../../fixtures/skerry/server.mjs';
for (const [modelRef, testers] of [
  ['pi:openai-codex/gpt-6-luna', 1],
  ['opencode:opencode-go/glm-5.3-flash', 1],
  ['opencode:opencode-go/glm-5.3-flash', 2],
] as const) {
  test('Live ' + modelRef + ' x' + testers, { skip: process.env.PROBE_LIVE !== '1', timeout: 350000 }, async (t) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'probe-live-'));
    const app = await startSkerry({ port: 0 });
    const { rpc, close } = await startEngine({ dataDir });
    t.after(async () => {
      await close();
      await app.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    const model = (await rpc('harness.list', {})).harnesses.flatMap((h) => h.models).find((m) => m.ref === modelRef);
    assert.equal(model?.billing, 'subscription');
    const { id } = await rpc('session.launch', {
      target: { mode: 'url', url: app.url },
      modelRef,
      testers,
      budgetUsd: 1,
      maxTokens: 3_000_000,
      maxMinutes: 5,
      strategies: ['functional', 'edge-cases'],
      viewports: ['desktop'],
      instructions:
        'Book a ferry crossing from search through confirmation. Then test the stated limits on passenger numbers and dates, and try looking up a booking. Use only test data.',
    });
    let cursor = 0;
    for (;;) {
      await sleep(1000);
      const d = await rpc('session.get', { id });
      for (const e of d.events.slice(cursor))
        console.log(e.testerId.slice(0, 4), e.k, e.verb, e.target, e.path, e.detail.slice(0, 140), e.ok);
      cursor = d.events.length;
      if (!d.endedAt || d.findings.some((f) => f.verification === 'Verifying')) continue;
      console.log(
        modelRef,
        JSON.stringify({
          reason: d.endReason,
          seconds: (d.endedAt - d.createdAt) / 1000,
          testers: d.testers.map((t) => ({
            status: t.status,
            reason: t.statusReason,
            usage: t.usage,
            steps: d.events.filter((e) => e.testerId === t.id).length,
          })),
          findings: d.findings.map((f) => [f.title, f.verification, f.verificationNote]),
        }),
      );
      assert.ok(d.events.some((e) => e.path === '/book/confirmed'));
      const fixed = await startSkerry({ port: 0, fixed: 'all' });
      try {
        let seeded = false;
        for (const f of d.findings.filter((f) => f.verification === 'Verified')) {
          const result = await rpc('finding.verify', { id: f.id, url: fixed.url });
          if (result.replays.reproduced === 0) {
            console.log('Fixed variant 0/3:', f.title);
            seeded = true;
            break;
          }
        }
        assert.ok(seeded);
      } finally {
        await fixed.close();
      }
      assert.ok(d.testers.every((t) => t.status !== 'failed'));
      break;
    }
  });
}
