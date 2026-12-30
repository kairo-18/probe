// The sites a device connected to, each told once. Android and its services use the internet too, from their first second.
import type { AndroidSite } from '@probe/contract';

const MAX_SITES = 200;

export class SiteList {
  private readonly tell: (site: AndroidSite) => void;
  private readonly known = new Set<string>();
  private isListing = false;
  private count = 0;

  constructor(tell: (site: AndroidSite) => void) {
    this.tell = tell;
  }

  /** From now on they can be those of the app. */
  start() {
    this.isListing = true;
  }

  add(site: AndroidSite) {
    const key = `${site.host}:${site.port} ${site.outcome}`;
    if (this.known.has(key) || this.count >= MAX_SITES) return;
    this.known.add(key);
    if (!this.isListing) return;
    this.count += 1;
    this.tell(site);
  }
}
