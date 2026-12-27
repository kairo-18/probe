import assert from 'node:assert/strict';
import test from 'node:test';
import type { Finding } from '@probe/contract';
import { hasAnswerKey, matchFinding, readAnswerKey } from '../../../eval/toolshop/answer-key.ts';

const needsKey = { skip: hasAnswerKey() ? false : 'the answer key is not in the repository' };

function report(path: string, title: string, actual = ''): Finding {
  return { path, title, actual, repro: { actions: [], checks: [] } } as unknown as Finding;
}

test('the toolshop key is frozen, complete and counts functional bugs only', needsKey, () => {
  const { bugs } = readAnswerKey();
  assert.equal(bugs.length, 94);
  assert.equal(new Set(bugs.map((bug) => bug.id)).size, 94);
  for (const bug of bugs) {
    assert.equal(bug.counts, bug.functional && bug.visibleInChromium, bug.id);
    assert.ok(!bug.counts || bug.match, bug.id + ' counts, so a report must be able to match it');
  }
});

test('a report is matched by page and words, and anything else stays unmatched', needsKey, () => {
  const { bugs } = readAnswerKey();
  const matchedId = (finding: Finding) => matchFinding(finding, bugs)?.bug.id ?? null;
  assert.equal(matchedId(report('/#/product/1', 'Increase button does not change the quantity', 'Stays 1')), 'T40');
  assert.equal(matchedId(report('/#/category/hand-tools', 'Sort by name A - Z shows the reverse order')), 'T2');
  assert.equal(matchedId(report('/', 'Maximum price range is ignored', 'Tools over $100 stay')), 'T27');
  assert.equal(matchedId(report('/#/contact', 'Subject list offers Error 101: Subject not found')), 'T60');
  assert.equal(matchedId(report('/', 'Heading says Sorth')), 'T33');
  assert.equal(matchedId(report('/#/product/1', 'Related products do not load')), null);
  assert.equal(matchedId(report('/#/contact', 'Increase button does not change the quantity')), null);
  assert.match(matchFinding(report('/', 'Heading says Sorth'), bugs)!.evidence.join(), /^page \/,Heading says Sorth/);
});
