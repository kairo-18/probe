import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Box } from '@probe/contract';
import type { PageId, PageState } from './data.ts';
import { Skerry } from './Skerry.tsx';

/** A page of the sample app in one state and size. */
export interface MockPage {
  page: PageId;
  v: PageState;
  w: number;
  h: number;
}

/** Stands in for a screenshot's file name: it says what to draw. */
export const pictureOf = ({ page, v, w, h }: MockPage): string => JSON.stringify([page, v, w, h]);
export function parsePicture(file: string): MockPage {
  const [page, v, w, h] = JSON.parse(file) as [PageId, PageState, number, number];
  return { page, v, w, h };
}

/** Finds the box of an element, by its `data-t` name, on a page that was measured. */
export type FindBox = (page: MockPage, elementName: string) => Box | null;

/** Lays every page out once, hidden, to learn where the targets are. */
export async function measurePages(pages: MockPage[]): Promise<FindBox> {
  await document.fonts.ready;
  const host = document.createElement('div');
  host.className = 'pb';
  host.style.cssText = 'position:fixed;left:-20000px;top:0;visibility:hidden;font:13px/1.45 "IBM Plex Sans",sans-serif';
  document.body.append(host);

  const distinctPages = new Map(pages.map((page) => [pictureOf(page), page]));
  const root = createRoot(host);
  flushSync(() =>
    root.render(
      [...distinctPages].map(([picture, page]) =>
        createElement(
          'div',
          {
            key: picture,
            'data-page': picture,
            style: { position: 'absolute', left: 0, top: 0, width: page.w, height: page.h },
          },
          createElement(Skerry, page),
        ),
      ),
    ),
  );
  const boxes = new Map<string, Box>();
  for (const page of host.querySelectorAll<HTMLElement>('[data-page]'))
    for (const target of page.querySelectorAll<HTMLElement>('[data-t]')) {
      const box = boxWithin(page, target);
      if (box.w) boxes.set(page.dataset.page + '#' + target.dataset.t, box);
    }
  root.unmount();
  host.remove();
  return (page, elementName) => boxes.get(pictureOf(page) + '#' + elementName) ?? null;
}

function boxWithin(page: HTMLElement, target: HTMLElement): Box {
  const origin = page.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  return {
    x: Math.round(rect.left - origin.left),
    y: Math.round(rect.top - origin.top),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  };
}
