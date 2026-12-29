import { type KeyboardEvent, useEffect, useRef } from 'react';
import type { Project, SessionSummary } from '@probe/contract';
import { isActive } from '../lib/select.ts';
import { data } from '../state/data-store.ts';
import { prepareRetry, startSessionFor } from '../state/new-session.ts';
import { useStore } from '../state/store.ts';
import { type SidebarMenu as Menu, ui } from '../state/ui.ts';

const MENU_WIDTH = 190;
const ITEM_HEIGHT = 30;

interface MenuItem {
  name: string;
  isDanger?: boolean;
  run: () => void;
}

const close = () => ui.set({ menu: null });

/** What can be done with a session or a project of the sidebar. */
export function SidebarMenu({ menu }: { menu: Menu }) {
  const listRef = useRef<HTMLDivElement>(null);
  const sources = useStore(data, ({ sessions, projects }) => ({ sessions, projects }));
  const items = itemsOf(menu, sources);
  useEffect(() => {
    const focusedBefore = document.activeElement as HTMLElement | null;
    listRef.current?.querySelector('button')?.focus();
    return () => {
      if (!document.activeElement || document.activeElement === document.body) focusedBefore?.focus();
    };
  }, []);

  const handleKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === 'Tab') close();
    if (!step) return;
    event.preventDefault();
    const buttons = [...listRef.current!.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons.at((current + step) % buttons.length)?.focus();
  };
  return (
    <div
      role="presentation"
      onPointerDown={(event) => event.target === event.currentTarget && close()}
      onContextMenu={(event) => event.preventDefault()}
      style={{ position: 'fixed', inset: 0, zIndex: 25 }}
    >
      <div
        ref={listRef}
        role="menu"
        tabIndex={-1}
        aria-label={menu.kind === 'session' ? 'Session actions' : 'Project actions'}
        onKeyDown={handleKeyDown}
        style={{
          position: 'absolute',
          left: Math.min(menu.x, window.innerWidth - MENU_WIDTH - 8),
          top: Math.min(menu.y, window.innerHeight - items.length * ITEM_HEIGHT - 16),
          width: MENU_WIDTH,
          padding: 4,
          background: 'var(--raise)',
          border: '1px solid var(--line2)',
          borderRadius: 7,
          boxShadow: '0 8px 24px rgba(0,0,0,.3)',
        }}
      >
        {items.map(({ name, isDanger, run }) => (
          <button
            key={name}
            role="menuitem"
            className="r menu-item"
            onClick={() => {
              close();
              run();
            }}
            style={{ width: '100%', height: ITEM_HEIGHT, padding: '0 9px', color: isDanger ? 'var(--bug)' : undefined }}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

function itemsOf({ kind, id }: Menu, { sessions, projects }: { sessions: SessionSummary[]; projects: Project[] }) {
  if (kind === 'session') {
    const session = sessions.find((candidate) => candidate.id === id);
    return session ? sessionItems(session) : [];
  }
  const project = projects.find((candidate) => candidate.id === id);
  return project ? projectItems(project) : [];
}

const sessionItems = (session: SessionSummary): MenuItem[] => [
  { name: 'Rename…', run: () => ui.set({ dialog: { mode: 'rename', id: session.id } }) },
  { name: 'Set up rerun', run: () => prepareRetry(session) },
  // The engine refuses to delete a session that still runs.
  ...(isActive(session)
    ? []
    : [{ name: 'Delete…', isDanger: true, run: () => ui.set({ dialog: { mode: 'delete', id: session.id } }) }]),
];

const projectItems = (project: Project): MenuItem[] => [
  { name: 'New session', run: () => startSessionFor(project) },
  { name: 'Edit project…', run: () => ui.set({ dialog: { mode: 'project', id: project.id } }) },
];
