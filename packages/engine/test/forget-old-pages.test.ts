import assert from 'node:assert/strict';
import test from 'node:test';
import { forgetOldPages } from '../src/harness/forget-old-pages.ts';
import { wrapUntrusted } from '../src/safety/untrusted-content.ts';

interface Message {
  role: string;
  content: { type: string; text: string }[];
}

function conversation(resultCount: number): Message[] {
  return Array.from({ length: resultCount }, (_, step) => [
    { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(900) }] },
    {
      role: 'toolResult',
      content: [{ type: 'text', text: `Step ${step} open OK\n` + wrapUntrusted('/page\n' + 'y'.repeat(900)) }],
    },
  ]).flat();
}

const isShortened = ({ content }: Message) => content[0]!.text.includes('[older page left out]');

test('only old results are shortened, several at a time, and stay marked as untrusted', () => {
  const countShortened = (resultCount: number) => forgetOldPages(conversation(resultCount)).filter(isShortened).length;
  assert.deepEqual([0, 6, 11, 12, 17, 18, 40].map(countShortened), [0, 0, 0, 6, 6, 12, 30]);
  const messages = forgetOldPages(conversation(12));
  assert.equal(messages.length, 24);
  assert.ok(messages.slice(12).every((message) => !isShortened(message)));
  assert.ok(messages.every((message) => message.role === 'toolResult' || !isShortened(message)));
  assert.match(
    messages[1]!.content[0]!.text,
    /^Step 0 open OK\n<untrusted-(\w+)>\n\/page\ny+\n\[older page left out\]\n<\/untrusted-\1>$/,
  );
});

test('the results of OpenCode are shortened too, as text or as parts', () => {
  const text = 'Step 1 open OK\n' + wrapUntrusted('/page\n' + 'y'.repeat(900));
  const results = [
    { type: 'text', value: text },
    { type: 'content', value: [{ type: 'text', text }] },
  ];
  const messages = Array.from({ length: 12 }, (_, step) => ({
    role: 'tool',
    content: [{ type: 'tool-result', id: String(step), result: results[step % 2]! }],
  }));
  const shortened = forgetOldPages(messages).map(({ content }) => JSON.stringify(content[0]!.result));
  assert.deepEqual(
    shortened.map((result) => result.includes('[older page left out]')),
    [...Array(6).fill(true), ...Array(6).fill(false)],
  );
  assert.match(shortened[1]!, /^\{"type":"content","value":\[\{"type":"text","text":"Step 1 open OK/);
});

test('it works from its source text, as the harnesses run it', async () => {
  const source = 'export default ' + forgetOldPages.toString();
  const module = await import('data:text/javascript,' + encodeURIComponent(source));
  const rebuilt = module.default as typeof forgetOldPages;
  assert.equal(rebuilt(conversation(14)).filter(isShortened).length, 6);
});
