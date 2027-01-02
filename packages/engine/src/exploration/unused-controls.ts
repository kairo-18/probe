import { routeKey } from '../shared/page-identity.ts';

const MAX_SUGGESTED = 4;
const FIELD = /^- '?(?:textbox|combobox|spinbutton|slider|checkbox|radio|switch) "((?:[^"\\]|\\.)+)"/;
const BUTTON = /^- '?button "((?:[^"\\]|\\.)+)"/;

interface Control {
  name: string;
  /** Where it was seen first. */
  route: string;
  isField: boolean;
}

export interface ControlUse {
  path: string;
  name: string;
  toolName: string;
  /** The control made the page send something to the server. */
  sentData: boolean;
}

/** What the testers of a session saw but never tried, so that they do not finish while much is untested. */
export class UnusedControls {
  /** By name, digits left out: "Select 09:40" and "Select 13:05" are the same kind of control. */
  private readonly unused = new Map<string, Control>();
  private readonly settled = new Set<string>();
  /** Controls that sent data at a single click. A quick second click may send it twice. */
  private readonly clickedOnce = new Map<string, Control>();
  private readonly doubleClicked = new Set<string>();

  see(path: string, snapshot: string) {
    for (const line of snapshot.split('\n')) {
      const text = line.trim();
      const field = FIELD.exec(text)?.[1];
      const name = field ?? BUTTON.exec(text)?.[1];
      if (!name || text.includes('[disabled]')) continue;
      const key = keyOf(name);
      if (!this.settled.has(key) && !this.unused.has(key))
        this.unused.set(key, { name, route: routeKey(path), isField: field !== undefined });
    }
  }

  markUsed({ path, name, toolName, sentData }: ControlUse) {
    const key = keyOf(name);
    this.settle(key);
    if (toolName === 'double_click') {
      this.doubleClicked.add(key);
      this.clickedOnce.delete(key);
    } else if (toolName === 'click' && sentData && !this.doubleClicked.has(key))
      this.clickedOnce.set(key, { name, route: routeKey(path), isField: false });
  }

  /** Ideas about one page, or none. Nobody gets the same idea twice, so testers that end together get different ones. */
  takeIdeas(): string[] {
    const ideas: string[] = [];
    const [repeatable] = this.clickedOnce;
    if (repeatable) {
      const [key, { name, route }] = repeatable;
      this.clickedOnce.delete(key);
      this.doubleClicked.add(key);
      ideas.push(`double-click "${name}" on ${route}`);
    }
    const controls = this.takeControlsOfOnePage();
    if (controls.length)
      ideas.push(`use ${controls.map(({ name }) => `"${name}"`).join(', ')} on ${controls[0]!.route}`);
    return ideas;
  }

  /** The page with the most unused fields. Fields come first: that is where wrong input goes. */
  private takeControlsOfOnePage() {
    const byRoute = Map.groupBy(this.unused.values(), (control) => control.route);
    const weigh = (controls: Control[]) => controls.reduce((sum, { isField }) => sum + (isField ? 3 : 1), 0);
    const [controls = []] = [...byRoute.values()].sort((left, right) => weigh(right) - weigh(left));
    const chosen = controls
      .toSorted((left, right) => Number(right.isField) - Number(left.isField))
      .slice(0, MAX_SUGGESTED);
    for (const { name } of chosen) this.settle(keyOf(name));
    return chosen;
  }

  private settle(key: string) {
    this.settled.add(key);
    this.unused.delete(key);
  }
}

function keyOf(name: string) {
  return name.replace(/\d+/g, '').trim().toLowerCase();
}
