import assert from 'node:assert/strict';
import test from 'node:test';
import { compactSnapshot } from '../src/tester/tools/compact-snapshot.ts';

test('nothing is said twice, and what differs is kept', () => {
  const page = `- generic [ref=e1]:
  - navigation [ref=e2]:
    - link "Home" [ref=e3] [cursor=pointer]:
      - /url: /home
  - heading "Tools" [level=1] [ref=e4]:
    - text: Tools
  - separator [ref=e5]
  - generic [ref=e6]: First name
  - textbox "First name" [ref=e7]: Al
  - link "Saw $5" [ref=e8] [cursor=pointer]:
    - /url: /saw
    - generic [ref=e9]: Saw
    - generic [ref=e10]: $5
    - generic [ref=e11]: Sold out
  - generic [ref=e12]: $5
  - alert [ref=e13]: First name`;
  assert.equal(
    compactSnapshot(page),
    `- link "Home" [ref=e3] /home
- heading "Tools" [level=1]:
- textbox "First name" [ref=e7]: Al
- link "Saw $5" [ref=e8] /saw
- generic: Sold out
- generic: $5
- alert: First name`,
  );
});

test('long native lists are cut, options that can be clicked are not', () => {
  const list = (ref: string) => Array.from({ length: 40 }, (_, index) => `  - option "Land ${index}"${ref}`).join('\n');
  const native = compactSnapshot(
    `- combobox "Country" [ref=e1]:\n${list('')}\n  - option "Peru" [selected]\n- text: End`,
  );
  assert.match(native, /Land 11"\n- option "Peru" \[selected\]\n- \(28 more options\)\n- text: End$/);
  assert.equal(compactSnapshot(list(' [ref=e5]')).split('\n').length, 40);
});

test('a second list with the same options keeps them, and which one is selected', () => {
  const list = (name: string, selected: string) =>
    [
      `- generic [ref=e1]: ${name}`,
      `- combobox "${name}" [ref=e2]:`,
      ...['Ada', 'Bo'].map((port) => `  - option "${port}"${port === selected ? ' [selected]' : ''}`),
    ].join('\n');
  const text = compactSnapshot(list('From', 'Ada') + '\n' + list('To', 'Bo'));
  assert.match(text, /"From"[\s\S]*"Ada" \[selected\][\s\S]*"Bo"\n[\s\S]*"To"[\s\S]*"Ada"\n[\s\S]*"Bo" \[selected\]/);
});
