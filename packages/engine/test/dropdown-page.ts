import { createServer } from 'node:http';
import { once } from 'node:events';
import type { TestContext } from 'node:test';
import { type OpenTabOptions, openTab } from '../src/browser/browser-tab.ts';
import { launchBrowser } from '../src/browser/launch-browser.ts';

/** Fills in `makeDropdown(control, list, delayMs)`: a click adds or removes the list, which reports what was chosen. */
export const SCRIPT = `<p id="out">nothing chosen</p><script>
  function choose(name) { out.textContent = 'Chose ' + name; }
  function makeDropdown(control, list, delayMs = 0, onOpen = () => {}) {
    const holder = document.createElement('div');
    holder.innerHTML = list;
    const element = holder.firstElementChild;
    let opening;
    for (const option of element.children) option.addEventListener('click', () => choose('own ' + option.textContent));
    control.onclick = () => {
      const isOpen = element.isConnected || !!opening;
      clearTimeout(opening);
      opening = undefined;
      if (control.hasAttribute('aria-expanded')) control.setAttribute('aria-expanded', String(!isOpen));
      if (isOpen) return element.remove();
      const open = () => { opening = undefined; document.body.append(element); onOpen(); };
      if (delayMs) opening = setTimeout(open, delayMs); else open();
    };
  }
</script>`;
export const OWN_LIST =
  '<div role="listbox" id="own"><div role="option">Alpha</div><div role="option">Beta</div></div>';
/** Belongs to something else on the page, and has an option of the same name. */
export const OTHER_LIST = `<div role="listbox" aria-label="Other"><div role="option" onclick="choose('other Alpha')">Alpha</div></div>`;

export async function servePages(t: TestContext, pages: Record<string, string>) {
  const requests: string[] = [];
  const site = createServer((request, response) => {
    requests.push(request.url!);
    response.setHeader('content-type', 'text/html');
    response.end(pages[request.url!] ?? '<h1>Elsewhere</h1>');
  }).listen(0, '127.0.0.1');
  await once(site, 'listening');
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  return { url: 'http://127.0.0.1:' + (site.address() as { port: number }).port, requests };
}

export async function openPage(t: TestContext, html: string, options: Partial<OpenTabOptions> = {}) {
  const { url, requests } = await servePages(t, { '/': SCRIPT + html });
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const viewport = { w: 1280, h: 800 };
  const tab = await openTab(browser, { targetUrl: url, viewport, localOnly: true, instructions: '', ...options });
  await tab.act({ do: 'goto', path: '/' });
  const select = (css: string, value: string) => tab.act({ do: 'select', target: { css }, value });
  const readChoice = () => tab.page.locator('#out').textContent();
  return { tab, select, readChoice, requests };
}
