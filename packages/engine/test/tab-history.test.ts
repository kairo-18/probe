import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.ts';

const refOf = (page: string, name: string) =>
  page
    .split('\n')
    .find((line) => line.includes('ref=') && line.includes('"' + name))
    ?.match(/ref=(\w+)/)?.[1];

test('Back stops at the first page of the app and keeps its state', async (t) => {
  const answers: string[] = [];
  let pageAfter = '';
  const { input, rpc, done } = await setup(t, async (call) => {
    let page = await call('open', { url: '/book/passengers' });
    page = await call('click', { ref: refOf(page, 'Add adult') });
    answers.push(await call('go_back'));
    pageAfter = await call('read_page');
    answers.push(
      await call('report_bug', {
        title: 'Back shows a blank page',
        severity: 'High',
        expected: 'The previous page',
        actual: 'Blank',
        steps: ['Open', 'Back'],
        from_step: 0,
        checks: [{ type: 'blankPage' }],
      }),
    );
    answers.push(await call('finish'));
  });
  const { id } = await rpc('session.launch', input);
  const session = await done(id);
  assert.match(answers[0]!, /go_back ERROR/);
  assert.match(answers[0]!, /no earlier page/);
  assert.doesNotMatch(answers[0]!, /page is blank/);
  assert.match(pageAfter, /Adults count": "2"/);
  assert.ok(session.events.every((event) => event.path !== 'blank'));
  assert.equal(session.findings.length, 0);
  assert.match(answers[2]!, /finish OK/);
});

test('Back still works between pages of the app', async (t) => {
  let afterBack = '';
  let afterSecondBack = '';
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    await call('open', { url: '/book/passengers' });
    afterBack = await call('go_back');
    afterSecondBack = await call('go_back');
    await call('finish');
  });
  const { id } = await rpc('session.launch', input);
  const session = await done(id);
  assert.match(afterBack, /go_back OK/);
  assert.equal(session.events[2]!.path, '/');
  assert.match(afterSecondBack, /no earlier page/);
});
