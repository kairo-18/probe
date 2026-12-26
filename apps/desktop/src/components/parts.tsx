import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, memo, useEffect, useRef, useState } from 'react';
import type { Tick } from '../lib/ticks.ts';
import { now } from '../state/actions.ts';
import { LIMITS, type SizeKey, ui } from '../state/ui.ts';
import { useStore } from '../state/store.ts';

const PATHS = {
  sidebar: 'M2 3h12v10H2zM6 3v10', plus: 'M8 3v10M3 8h10', minus: 'M3 8h10', chevron: 'M6 3l5 5-5 5', play: 'M5 3.5l7 4.5-7 4.5z', pause: 'M5.5 3.5v9M10.5 3.5v9', stop: 'M4 4h8v8H4z',
  dock: 'M2 3h12v10H2zM2 9.5h12', panel: 'M2 3h12v10H2zM10 3v10', grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  prev: 'M12 3.5L6 8l6 4.5zM4 3.5v9', next: 'M4 3.5L10 8l-6 4.5zM12 3.5v9', close: 'M4 4l8 8M12 4l-8 8', check: 'M3 8.5l3 3 7-7.5',
  max: 'M3.5 3.5h9v9h-9z', x: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
};
export function Icon({ d, style, children }: { d?: keyof typeof PATHS; style?: CSSProperties; children?: ReactNode }) {
  return <svg className="i" viewBox="0 0 16 16" aria-hidden="true" style={style}>{d ? <path d={PATHS[d]} /> : children}</svg>;
}
export const SearchIcon = () => <Icon><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L14 14" /></Icon>;
export const SlidersIcon = () => <Icon><path d="M2 5h7M13 5h1M2 11h1M7 11h7" /><circle cx="11" cy="5" r="1.8" /><circle cx="5" cy="11" r="1.8" /></Icon>;
export const GlobeIcon = () => <Icon style={{ color: 'var(--tx3)' }}><circle cx="8" cy="8" r="5.5" /><path d="M2.5 8h11M8 2.5c4 3.5 4 7.5 0 11M8 2.5c-4 3.5-4 7.5 0 11" /></Icon>;

export const Ticks = memo(function Ticks({ list, width = 1.5 }: { list: Tick[]; width?: number }) {
  return list.map((k, i) => <i key={i} style={{ position: 'absolute', bottom: 0, left: k.x + '%', width, height: k.h + '%', background: k.c }} />);
});

/** Current time, refreshed each second while `on`. */
export function useNow(on: boolean): number {
  const [, bump] = useState(0);
  useEffect(() => { if (!on) return; const t = setInterval(() => bump((n) => n + 1), 1000); return () => clearInterval(t); }, [on]);
  return now();
}

/**
 * Tab list behaviour: one tab stop, arrows move. After a mouse click the arrows are left to the view
 * (in Replay they step through the recording), as in the design.
 */
export function useTabs<T extends string>(ids: readonly T[], value: T, pick: (id: T) => void, group: string, vertical = false) {
  const mouse = useRef(false);
  return {
    list: { role: 'tablist', 'aria-orientation': vertical ? 'vertical' : 'horizontal' } as const,
    tab: (id: T) => ({
      role: 'tab', id: `${group}-tab-${id}`, 'aria-selected': id === value, 'aria-controls': `${group}-panel`, tabIndex: id === value ? 0 : -1, 'data-tab': '',
      onPointerDown: () => { mouse.current = true; },
      onBlur: () => { mouse.current = false; },
      onClick: () => pick(id),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        const d = { [vertical ? 'ArrowUp' : 'ArrowLeft']: -1, [vertical ? 'ArrowDown' : 'ArrowRight']: 1 }[e.key];
        const at = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : d ? (ids.indexOf(id) + d + ids.length) % ids.length : -1;
        if (at < 0 || mouse.current) return;
        e.preventDefault(); e.stopPropagation();
        pick(ids[at]!);
        (e.currentTarget.closest('[role=tablist]')?.querySelectorAll<HTMLElement>('[data-tab]')[at])?.focus();
      },
    } as const),
    panel: { role: 'tabpanel', id: `${group}-panel`, 'aria-labelledby': `${group}-tab-${value}` } as const,
  };
}

const AXIS = { sideW: { x: true, dir: 1 }, rightW: { x: true, dir: -1 }, dockH: { x: false, dir: -1 } };
/** Divider: drag, or arrow keys in the divider's own direction. */
export function Resizer({ size, label }: { size: SizeKey; label: string }) {
  const value = useStore(ui, (s) => s[size]);
  const { x, dir } = AXIS[size], { min, max } = LIMITS[size];
  const set = (v: number) => ui.set({ [size]: Math.max(min, Math.min(max, v)) });
  const down = (e: PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const p0 = x ? e.clientX : e.clientY, v0 = ui.get()[size], root = e.currentTarget.closest('.pb'), cls = x ? 'resizing-x' : 'resizing-y';
    e.currentTarget.focus({ preventScroll: true });
    root?.classList.add(cls);
    const mv = (q: globalThis.PointerEvent) => set(v0 + dir * ((x ? q.clientX : q.clientY) - p0));
    const up = () => { root?.classList.remove(cls); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  };
  const key = (e: KeyboardEvent) => {
    const d = (x ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[e.key as 'ArrowLeft'];
    const v = d ? ui.get()[size] + d * dir * 16 : e.key === 'Home' ? min : e.key === 'End' ? max : null;
    if (v === null) return;
    e.preventDefault(); e.stopPropagation();
    set(v);
  };
  return <div className={x ? 'hx' : 'hy'} role="separator" tabIndex={0} aria-label={label} aria-orientation={x ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} onPointerDown={down} onKeyDown={key} />;
}

export interface Opt<T> { id: T; n: ReactNode; off?: boolean }
export function Seg<T extends string | number>({ options, value, onPick, height = 28, pad = '0 6px', label, mono, oneLine }: { options: ReadonlyArray<Opt<T>>; value: T | readonly T[]; onPick: (id: T) => void; height?: number; pad?: string; label?: string; mono?: boolean; oneLine?: boolean }) {
  const has = (id: T) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <div className="seg" role="group" aria-label={label} style={oneLine ? { flexWrap: 'nowrap' } : undefined}>
      {options.map((o) => <button key={o.id} type="button" className={'g' + (mono ? ' m' : '') + (has(o.id) ? ' on' : '')} aria-pressed={has(o.id)} disabled={o.off} onClick={() => onPick(o.id)} style={{ height, padding: pad }}>{o.n}</button>)}
    </div>
  );
}
export function Switch({ on, label, flip }: { on: boolean; label: string; flip: () => void }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={flip} style={{ width: 34, height: 20, borderRadius: 10, background: on ? 'var(--btn)' : 'transparent', border: '1px solid ' + (on ? 'var(--btn)' : 'var(--tx3)'), position: 'relative' }}>
      <i style={{ position: 'absolute', top: 3, left: on ? 17 : 3, width: 12, height: 12, borderRadius: '50%', background: on ? 'var(--btx)' : 'var(--tx2)' }} />
    </button>
  );
}

/** Palette and dialogs: focus starts inside, stays inside, and goes back where it was. */
export function Overlay({ label, close, top, maxWidth, children, style }: { label: string; close: () => void; top?: boolean; maxWidth: number; children: ReactNode; style?: CSSProperties }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, el = box.current;
    (el?.querySelector<HTMLElement>('[data-focus]') ?? el)?.focus({ preventScroll: true });
    return () => { queueMicrotask(() => { if (before?.isConnected && before !== document.body && !before.closest('[inert]')) before.focus({ preventScroll: true }); else document.querySelector<HTMLElement>('.pb')?.focus({ preventScroll: true }); }); };
  }, []);
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !box.current) return;
    const all = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,select,[tabindex="0"]')].filter((x) => x.tabIndex >= 0);
    const first = all[0], last = all.at(-1);
    if (!first || !last) { e.preventDefault(); return; }
    if (e.shiftKey ? document.activeElement === first : document.activeElement === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  };
  return (
    <div role="presentation" onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }} onKeyDown={trap} style={{ position: 'absolute', inset: 0, background: 'rgba(8,9,10,.55)', zIndex: 30, display: 'flex', justifyContent: 'center', alignItems: top ? 'flex-start' : 'center', padding: top ? '12vh 16px 16px' : 16 }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} style={{ width: '100%', maxWidth, background: 'var(--bg)', border: '1px solid var(--line2)', borderRadius: 9, boxShadow: '0 24px 60px rgba(0,0,0,.45)', outline: 'none', ...style }}>{children}</div>
    </div>
  );
}

/** Small centred text for states with nothing to show yet. */
export function Quiet({ title, children, action, tone }: { title?: string; children?: ReactNode; action?: ReactNode; tone?: 'warn' }) {
  return (
    <div role={tone ? 'alert' : undefined} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 24, textAlign: 'center' }}>
      {title && <div style={{ fontWeight: 600, color: tone ? 'var(--warn)' : undefined }}>{title}</div>}
      {children && <div style={{ color: 'var(--tx2)', maxWidth: 420, overflowWrap: 'anywhere' }}>{children}</div>}
      {action && <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>{action}</div>}
    </div>
  );
}
