import type { CSSProperties, ReactNode } from 'react';

const ICON_PATHS = {
  sidebar: 'M2 3h12v10H2zM6 3v10',
  plus: 'M8 3v10M3 8h10',
  minus: 'M3 8h10',
  chevron: 'M6 3l5 5-5 5',
  play: 'M5 3.5l7 4.5-7 4.5z',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  stop: 'M4 4h8v8H4z',
  dock: 'M2 3h12v10H2zM2 9.5h12',
  panel: 'M2 3h12v10H2zM10 3v10',
  grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  prev: 'M12 3.5L6 8l6 4.5zM4 3.5v9',
  next: 'M4 3.5L10 8l-6 4.5zM12 3.5v9',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.5l3 3 7-7.5',
  max: 'M3.5 3.5h9v9h-9z',
  restart: 'M13 8a5 5 0 1 1-1.5-3.6M12 1.8v3h-3',
  x: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
};

export function Icon({
  name,
  style,
  children,
}: {
  name?: keyof typeof ICON_PATHS;
  style?: CSSProperties;
  children?: ReactNode;
}) {
  return (
    <svg className="i" viewBox="0 0 16 16" aria-hidden="true" style={style}>
      {name ? <path d={ICON_PATHS[name]} /> : children}
    </svg>
  );
}

export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2L14 14" />
  </Icon>
);

export const SlidersIcon = () => (
  <Icon>
    <path d="M2 5h7M13 5h1M2 11h1M7 11h7" />
    <circle cx="11" cy="5" r="1.8" />
    <circle cx="5" cy="11" r="1.8" />
  </Icon>
);

export const MoreIcon = () => (
  <Icon style={{ strokeWidth: 2 }}>
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
  </Icon>
);

export const GlobeIcon = () => (
  <Icon style={{ color: 'var(--tx3)' }}>
    <circle cx="8" cy="8" r="5.5" />
    <path d="M2.5 8h11M8 2.5c4 3.5 4 7.5 0 11M8 2.5c-4 3.5-4 7.5 0 11" />
  </Icon>
);
