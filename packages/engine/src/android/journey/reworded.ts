import type { AndroidScreen } from '../device.ts';

/** Fewer words can be spread over a screen by chance: "2 items" beside "Items: 1" and a page number. */
const MANY_WORDS = 4;

/**
 * Whether everything asked for is on the screen, only in other words of the tester: another order, other capitals, or
 * several texts read as one. A person would not call that missing, and replays would confirm it every time.
 */
export function isReworded({ nodes }: AndroidScreen, asked: string) {
  const wanted = wordsOf(asked);
  const texts = nodes.flatMap(({ text, description }) => [text, description]).map(wordsOf);
  if (texts.some((words) => holdsAll(words, wanted))) return true;
  return wanted.length >= MANY_WORDS && holdsAll(texts.flat(), wanted);
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{Sc}\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M}.,:%'’-]*/gu) ?? [];

/** Each as often as it is asked for. */
function holdsAll(words: string[], wanted: string[]) {
  const left = words.map(withoutEnd);
  return (
    wanted.length > 0 &&
    wanted.map(withoutEnd).every((word) => {
      const index = left.indexOf(word);
      if (index >= 0) left.splice(index, 1);
      return index >= 0;
    })
  );
}

const withoutEnd = (word: string) => word.replace(/[.,:'’-]+$/u, '');
