import assert from 'node:assert/strict';
import test from 'node:test';
import type { AndroidNode } from '../src/android/device.ts';
import { fieldOfLabel } from '../src/android/journey/field-of-label.ts';

type Edges = [x: number, y: number, w: number, h: number];
const node = ([x, y, w, h]: Edges, values: Partial<AndroidNode> = {}): AndroidNode => ({
  id: '',
  text: '',
  description: '',
  enabled: true,
  clickable: false,
  box: { x, y, w, h },
  ...values,
});
const words = (text: string, edges: Edges) => node(edges, { text });
const field = (edges: Edges, values = {}) => node(edges, { isField: true, clickable: true, ...values });

test('a label above or before a field leads to it, past what lies behind a dialog', () => {
  const page = node([0, 63, 1080, 2337], { clickable: true });
  const label = words('Enter file name', [147, 1029, 294, 55]);
  const name = field([147, 1168, 790, 107]);
  const row = (edges: Edges) => node(edges, { clickable: true });
  const behind = [
    row([63, 1025, 958, 97]),
    words('Recent Files', [175, 1050, 203, 47]),
    row([63, 1149, 958, 100]),
    words('Open Command Palette', [175, 1176, 394, 47]),
  ];
  const keyboardHelper = field([0, 63, 5, 5]);
  assert.equal(fieldOfLabel([page, ...behind, keyboardHelper, label, name], label), name);
  const [amount, after] = [words('Amount', [40, 500, 200, 60]), field([300, 480, 600, 100])];
  assert.equal(fieldOfLabel([amount, after], amount), after);
});

test('of several fields, each label has its own', () => {
  const [first, one] = [words('First name', [40, 100, 300, 50]), field([40, 160, 900, 100])];
  const [last, two] = [words('Last name', [40, 290, 300, 50]), field([40, 350, 900, 100])];
  const nodes = [first, one, last, two];
  assert.equal(fieldOfLabel(nodes, first), one);
  assert.equal(fieldOfLabel(nodes, last), two);
  const heading = words('Your details', [40, 30, 500, 60]);
  assert.equal(fieldOfLabel([heading, ...nodes], heading), heading, 'another text is between them');
});

test('whatever leads somewhere by itself is used as it is', () => {
  const below = field([40, 200, 900, 100]);
  const button = node([40, 100, 300, 80], { text: 'Clear', clickable: true });
  const own = field([40, 100, 900, 80], { text: 'Milk' });
  const inside = words('Search', [60, 210, 200, 60]);
  const buttonLabel = words('Add', [60, 110, 100, 50]);
  const far = words('Welcome', [40, 900, 300, 50]);
  const nodes = [button, own, below, inside, buttonLabel, far];
  for (const control of [button, own, inside, buttonLabel, far]) assert.equal(fieldOfLabel(nodes, control), control);
  const label = words('Name', [40, 140, 300, 50]);
  const disabled = field([40, 200, 900, 100], { enabled: false });
  assert.equal(fieldOfLabel([label, disabled], label), label);
});
