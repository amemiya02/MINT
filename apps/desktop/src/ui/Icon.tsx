import type { ReactNode } from "react";

/**
 * The interface's icons: one stroke weight, one grid, colored by the text
 * around them. Decorative by default; the control that holds an icon carries
 * the accessible name.
 */
const paths = {
  close: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  plus: <path d="M12 5v14M5 12h14" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  chevronRight: <path d="M9 6l6 6-6 6" />,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  sliders: (
    <>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 2-.9 2-1.9 0-1.6-1.2-1.6-1.2-3 0-1 .8-1.8 1.9-1.8h1.9a3.9 3.9 0 0 0 3.9-3.9c0-3.6-3.8-6.4-8.5-6.4z" />
      <circle cx="8" cy="11" r="0.6" />
      <circle cx="11" cy="7.6" r="0.6" />
      <circle cx="15.2" cy="8.4" r="0.6" />
    </>
  ),
  pen: (
    <>
      <path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19z" />
      <path d="M13.5 7l3.5 3.5" />
    </>
  ),
  // The writing assistant: lines of text and an I-beam caret.
  textCursor: (
    <>
      <path d="M4 7h9M4 12h6M4 17h8" />
      <path d="M18 5v14M16 5h4M16 19h4" />
    </>
  ),
  puzzle: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
      <path d="M16.5 4.5v6M13.5 7.5h6" />
    </>
  ),
  keyboard: (
    <>
      <rect x="3" y="6.5" width="18" height="11" rx="2" />
      <path d="M7 10.5h.01M10.5 10.5h.01M14 10.5h.01M17.5 10.5h.01M8 14h8" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3.5v4M15 3.5v4M6.5 7.5h11v3.5a5.5 5.5 0 0 1-11 0z" />
      <path d="M12 16.5v4" />
    </>
  ),
  terminal: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M7.5 9.5l3 2.5-3 2.5M13 15h3.5" />
    </>
  ),
  file: (
    <>
      <path d="M7 3.5h7l4 4v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-15a1 1 0 0 1 1-1z" />
      <path d="M14 3.5v4h4" />
    </>
  ),
  folder: (
    <path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17.5z" />
  ),
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="1.5" />,
  undo: <path d="M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-3" />,
  locate: (
    <>
      <circle cx="12" cy="12" r="6" />
      <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
    </>
  ),
  history: (
    <>
      <path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5" />
      <path d="M4 4.5v4h4M12 8v4.5l3 1.8" />
    </>
  ),
  panelRight: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M14.5 4.5v15" />
    </>
  ),
  shield: <path d="M12 3.5l7 2.5v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z" />,
  alert: (
    <>
      <path d="M12 4l9 15.5H3z" />
      <path d="M12 10v4.5M12 17h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5M12 7.8h.01" />
    </>
  ),
  comment: (
    <path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2z" />
  ),
  commentPlus: (
    <>
      <path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2z" />
      <path d="M12 7.5v6M9 10.5h6" />
    </>
  ),
  revisions: (
    <>
      <path d="M5 5.5h9M5 10h6M5 14.5h4" />
      <path d="M13.5 18.5l1-3.5 5-5a1.4 1.4 0 0 1 2 2l-5 5z" />
    </>
  ),
  bold: <path d="M7.5 5h5.25a3.5 3.5 0 0 1 0 7H7.5zM7.5 12h6.25a3.5 3.5 0 0 1 0 7H7.5z" />,
  italic: <path d="M10.5 5h7M6.5 19h7M14 5l-4 14" />,
  strikethrough: (
    <path d="M4 12h16M16.5 7.5C16 5.9 14.3 5 12.1 5 9.7 5 7.8 6.2 7.8 8.2c0 1.7 1.2 2.7 3 3.4M7.3 16c.5 1.9 2.4 3 4.8 3 2.7 0 4.6-1.3 4.6-3.5 0-1.5-.8-2.6-2.2-3.3" />
  ),
  code: <path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5" />,
  codeBlock: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5" />
    </>
  ),
  quote: <path d="M5 5v14M9.5 7.5H20M9.5 12H20M9.5 16.5h6.5" />,
  bulletList: (
    <>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <circle cx="4.75" cy="6.5" r="0.75" />
      <circle cx="4.75" cy="12" r="0.75" />
      <circle cx="4.75" cy="17.5" r="0.75" />
    </>
  ),
  orderedList: (
    <path d="M10 6.5h10M10 12h10M10 17.5h10M4 5l1.5-.75V9M4 14.8c.3-.6.8-.8 1.3-.8.7 0 1.2.4 1.2 1.1 0 1.1-2.5 2-2.5 3.9h2.6" />
  ),
  link: (
    <>
      <path d="M10.5 13.5a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M13.5 10.5a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" />
    </>
  ),
  book: (
    <>
      <path d="M5 4.5h11.5a2 2 0 0 1 2 2v13H7a2 2 0 0 1-2-2z" />
      <path d="M5 17.5a2 2 0 0 1 2-2h11.5" />
    </>
  ),
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  external: (
    <path d="M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9" />
  ),
  trash: <path d="M4.5 7h15M9.5 7V4.5h5V7M7 7l.8 12.5h8.4L17 7M10.5 10.5v6M13.5 10.5v6" />,
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2" />
      <path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  tag: (
    <>
      <path d="M4 4.5h7.5l8.5 8.5-7 7-9-8.500z" />
      <circle cx="8.3" cy="8.8" r="1.2" />
    </>
  ),
  tasks: <path d="M4 7l2 2 3.5-3.5M4 16l2 2 3.5-3.5M13 7.5h7M13 16.500h7" />,
  graph: (
    <>
      <circle cx="6" cy="7" r="2.5" />
      <circle cx="18" cy="9" r="2.5" />
      <circle cx="10" cy="18" r="2.5" />
      <path d="M8.4 7.600l7.2 1M7 9.300l2.2 6.400M16.2 10.800l-4.5 5.5" />
    </>
  ),
  columns: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M9.2 4.500v15M14.8 4.500v15" />
    </>
  ),
  table: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.500h17M3.5 14.500h17M9.5 9.500v10" />
    </>
  ),
  wave: <path d="M3 16h3V8h4v8h4V8h4v8h3" />,
  slides: (
    <>
      <rect x="3.5" y="4.5" width="17" height="11.5" rx="2" />
      <path d="M12 16v4M8.5 20h7" />
    </>
  ),
  template: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9.500h16M9.5 9.500V20" />
    </>
  ),
  backlinks: <path d="M9 6l-6 6 6 6M4.5 12h9a6 6 0 0 0 6-6V3" />,
  bookmark: <path d="M6 3.5h12v17l-6-4.5-6 4.5z" />,
  outline: <path d="M4 6h16M8 12h12M8 18h12" />,
  panelLeftClose: (
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15M16 9.5L13.5 12l2.5 2.5" />
    </>
  ),
  filePlus: (
    <>
      <path d="M14 3.5H7a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-11L14 3.5z" />
      <path d="M14 3.5v4.5h4M12 11.5v5M9.5 14h5" />
    </>
  ),
  folderPlus: (
    <>
      <path d="M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17.5z" />
      <path d="M12 11v5M9.5 13.5h5" />
    </>
  ),
} as const satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  size = 16,
  className,
}: {
  readonly name: IconName;
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {paths[name]}
    </svg>
  );
}
