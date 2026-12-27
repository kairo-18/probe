import { type KeyboardEvent, useEffect, useRef } from 'react';
import type { Finding, MapNode } from '@probe/contract';
import { ModalOverlay } from '../components/ModalOverlay.tsx';
import { listCommands } from '../state/commands.ts';
import { data } from '../state/data-store.ts';
import { type Command, findCommands } from '../lib/commands.ts';
import { currentDetail, currentSession } from '../state/selection.ts';
import { useStore } from '../state/store.ts';
import { ui } from '../state/ui.ts';

const NO_FINDINGS: Finding[] = [];
const NO_PAGES: MapNode[] = [];
const close = () => ui.set({ palette: null });
/** The command may open something that takes the focus: the palette has to be gone by then. */
const runCommand = (command: Command) => {
  close();
  setTimeout(command.run, 0);
};

export function Palette() {
  const { query, index } = useStore(ui, (state) => state.palette)!;
  const sessions = useStore(data, (state) => state.sessions);
  const findings = useStore(data, () => currentDetail()?.findings ?? NO_FINDINGS);
  const projects = useStore(data, (state) => state.projects);
  const pages = useStore(data, () => currentDetail()?.map.nodes ?? NO_PAGES);
  const listRef = useRef<HTMLDivElement>(null);

  const commands = findCommands(
    listCommands({ session: currentSession(), findings, sessions, projects, pages }),
    query,
  );
  const lastIndex = Math.max(0, commands.length - 1);
  const highlighted = Math.min(index, lastIndex);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);

  const highlight = (newIndex: number) =>
    ui.set({ palette: { query, index: Math.max(0, Math.min(lastIndex, newIndex)) } });
  const handleKeyDown = (event: KeyboardEvent) => {
    const command = commands[highlighted];
    if (event.key === 'ArrowDown') highlight(highlighted + 1);
    else if (event.key === 'ArrowUp') highlight(highlighted - 1);
    else if (event.key === 'Enter' && command) runCommand(command);
    else return;
    event.preventDefault();
  };
  return (
    <ModalOverlay label="Command palette" onClose={close} isNearTop maxWidth={560} style={{ overflow: 'hidden' }}>
      <input
        data-focus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={commands.length ? 'cmd-' + highlighted : undefined}
        aria-autocomplete="list"
        aria-label="Search or run a command"
        value={query}
        onChange={(event) => ui.set({ palette: { query: event.target.value, index: 0 } })}
        onKeyDown={handleKeyDown}
        placeholder="Search sessions and bugs, or run a command"
        style={{
          width: '100%',
          height: 46,
          border: 0,
          borderBottom: '1px solid var(--line)',
          background: 'none',
          padding: '0 16px',
          fontSize: 14,
          outline: 'none',
        }}
      />
      <div
        ref={listRef}
        id="palette-list"
        role="listbox"
        aria-label="Commands"
        style={{ maxHeight: 380, overflow: 'auto', padding: 6 }}
      >
        {commands.map((command, position) => {
          const isHighlighted = position === highlighted;
          return (
            <button
              key={command.id}
              id={'cmd-' + position}
              role="option"
              aria-selected={isHighlighted}
              tabIndex={-1}
              className={'r' + (isHighlighted ? ' on' : '')}
              onClick={() => runCommand(command)}
              style={{ width: '100%', display: 'flex', gap: 12, padding: '7px 10px' }}
            >
              <span className="e" style={{ flex: 1 }}>
                {command.name}
              </span>
              <span className="m" style={{ color: 'var(--tx3)' }}>
                {command.shortcut}
              </span>
            </button>
          );
        })}
        {!commands.length && (
          <div style={{ padding: 10, color: 'var(--tx2)' }}>Nothing matches. Try a page name or a bug title.</div>
        )}
      </div>
    </ModalOverlay>
  );
}
