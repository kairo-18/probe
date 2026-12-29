import assert from 'node:assert/strict';
import test from 'node:test';
import { UnusedControls } from '../src/exploration/unused-controls.ts';
import { explainWeakChecks } from '../src/findings/weak-checks.ts';
import { StepHistory } from '../src/tester/step-history.ts';
import { setup } from './helpers.ts';

test('names what nobody used, one page at a time, and nothing twice', () => {
  const controls = new UnusedControls();
  controls.see(
    '/',
    '- textbox "From" [ref=e1]\n  - textbox "Until" [ref=e2]\n- button "Search" [ref=e3]\n- link "Help"',
  );
  controls.see('/list', '- button "Select 09:40"\n- button "Select 13:05"\n- button "Old" [disabled]\n- button "Send"');
  const use = { path: '/', toolName: 'click', sentData: false };
  controls.markUsed({ ...use, name: 'From', toolName: 'type' });
  controls.markUsed({ ...use, name: 'Send', path: '/list', sentData: true });
  controls.see('/', '- textbox "From" [ref=e9]');
  assert.deepEqual(controls.takeIdeas(), ['double-click "Send" on /list', 'use "Until", "Search" on /']);
  assert.deepEqual(controls.takeIdeas(), ['use "Select 09:40" on /list']);
  assert.deepEqual(controls.takeIdeas(), []);
});

test('text from before the last action proves nothing, also next to a value that was only typed', () => {
  const rule = { type: 'textVisible', text: 'One per customer' } as const;
  const typed = { type: 'elementText', target: { role: 'spinbutton' }, equals: '2' } as const;
  const click = { do: 'click', target: { css: '#plus' } } as const;
  const fill = { do: 'fill', target: { css: '#quantity' }, value: '2' } as const;
  const before = 'Hammer. One per customer.';
  assert.match(explainWeakChecks([rule], [click], before)!, /before your last action/);
  assert.match(explainWeakChecks([typed, rule], [fill], before)!, /before your last action/);
  // The quantity in the cart, a new message, and a value that did not change after a click do prove something.
  assert.equal(explainWeakChecks([typed, rule], [fill, click], before), null);
  assert.equal(explainWeakChecks([{ type: 'textVisible', text: 'Oops' }, rule], [click], before), null);
});

test('waiting and scrolling keep what the page said before the action', () => {
  const history = new StepHistory();
  history.noteTextAfter({ do: 'goto', path: '/' }, 'Form');
  assert.equal(history.textBeforeLastAction, '');
  history.noteTextAfter({ do: 'click', target: { css: 'button' } }, 'Form Saved');
  history.noteTextAfter({ do: 'waitFor', text: 'Saved' }, 'Form Saved');
  assert.equal(history.textBeforeLastAction, 'Form');
});

test('a tester that finishes early hears once what nobody tried', async (t) => {
  const answers: string[] = [];
  const { input, rpc, done } = await setup(t, async (call) => {
    await call('open', { url: '/' });
    for (let step = 0; step < 10; step++) await call('read_page');
    answers.push(await call('finish'));
    answers.push(await call('finish'));
  });
  const { id } = await rpc('session.launch', input);
  const session = await done(id);
  assert.match(answers[0]!, /finish ERROR[\s\S]*Not finished[\s\S]*<untrusted[\s\S]*Not tried: use "From", "To"/);
  assert.match(answers[1]!, /finish OK/);
  assert.equal(session.endReason, 'completed');
});
