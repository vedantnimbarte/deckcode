import type { ReactNode } from 'react'

// One line-icon set shared across the shell and pages. Stroke-based, 24px grid, currentColor.
const PATHS: Record<string, ReactNode> = {
  home: <><path d="M4 11l8-7 8 7" /><path d="M6 10v9a1 1 0 001 1h10a1 1 0 001-1v-9" /></>,
  sparkle: <><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3z" /><path d="M18.5 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7.7-2z" /></>,
  layers: <><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></>,
  star: <path d="M12 3.5l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6L3.4 9.8l6-.7L12 3.5z" />,
  folder: <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />,
  users: <><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0112 0" /><path d="M16 6a3 3 0 010 6" /><path d="M17 14a6 6 0 014 6" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  grid: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2M6 7l1 13a1 1 0 001 1h8a1 1 0 001-1l1-13" />,
  arrowRight: <path d="M5 12h14M12 5l7 7-7 7" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="M21 16l-5-5-8 8" /></>,
  wand: <><path d="M15 4V2M15 10V8M12 7h-2M20 7h-2" /><path d="M5 19l9-9 1.5 1.5-9 9L5 19z" /></>,
  download: <><path d="M12 3v12M8 11l4 4 4-4" /><path d="M5 21h14" /></>,
  check: <path d="M4 12l5 5L20 6" />,
  external: <><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5" /></>,
  doc: <><path d="M7 3h7l4 4v14a1 1 0 01-1 1H7a1 1 0 01-1-1V4a1 1 0 011-1z" /><path d="M14 3v4h4" /><path d="M9 12h6M9 16h6" /></>,
  table: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16M15 4v16" /></>,
  chart: <><path d="M4 4v16h16" /><rect x="7" y="11" width="3" height="6" rx="0.5" /><rect x="12" y="7" width="3" height="10" rx="0.5" /><rect x="17" y="13" width="3" height="4" rx="0.5" /></>,
  gear2: <><circle cx="12" cy="12" r="3" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  cursor: <path d="M5 3l14 7-6 2-2 6-6-15z" />,
  hand: <path d="M8 13V6a1.5 1.5 0 013 0v5m0-5.5a1.5 1.5 0 013 0V11m0-4a1.5 1.5 0 013 0v6a5 5 0 01-5 5h-1.5a5 5 0 01-4-2l-3-4a1.5 1.5 0 012.4-1.8L11 13" />,
  note: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M14 20v-4a2 2 0 012-2h4" /></>,
  square: <rect x="4" y="4" width="16" height="16" rx="2" />,
  circle2: <circle cx="12" cy="12" r="8" />,
  diamond: <path d="M12 3l9 9-9 9-9-9 9-9z" />,
  type: <><path d="M5 6V4h14v2" /><path d="M12 4v16" /><path d="M9 20h6" /></>,
  pen: <><path d="M15 4l5 5L8 21l-5 1 1-5L15 4z" /><path d="M13 6l5 5" /></>,
  arrow: <><path d="M4 20L20 4" /><path d="M12 4h8v8" /></>,
  frame: <><path d="M7 3v18M17 3v18M3 7h18M3 17h18" /></>,
  vote: <><circle cx="12" cy="12" r="8" /><path d="M9 12l2 2 4-4" /></>,
  timer: <><circle cx="12" cy="13" r="8" /><path d="M12 13V9M9 2h6" /></>,
  shield: <><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" /><path d="M9 12l2 2 4-4" /></>,
  logout: <><path d="M14 4H6a1 1 0 00-1 1v14a1 1 0 001 1h8" /><path d="M17 8l4 4-4 4" /><path d="M21 12H10" /></>,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1" /></>,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16h.01" /></>,
}

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}
