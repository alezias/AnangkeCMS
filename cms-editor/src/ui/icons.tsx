// The editor's icons: inline SVG on a 24 grid, drawn with a 2 px stroke in the text colour. They are decoration, so each one is
// hidden from assistive technology: the button that holds it carries the name. A handful of paths costs less than an icon package.
import type { JSX } from 'preact';

/** The shapes of each icon, in the 24 grid. Each is made when the icon is drawn, not when the module loads. */
const SHAPES = {
  page: () => <path d="M6 3h8l4 4v14H6zM14 3v4h4" />,
  panel: () => (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
  fit: () => (
    <path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4" />
  ),
  back: () => <path d="M19 12H5M11 6l-6 6 6 6" />,
  reload: () => <path d="M20 11a8 8 0 1 0-2.34 5.66M20 4v7h-7" />,
  monitor: () => (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  ),
  target: () => (
    <path d="M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 2v3M12 19v3M2 12h3M19 12h3" />
  ),
  caret: () => <path d="M6 9l6 6 6-6" />,
  chevron: () => <path d="M8 5l7 7-7 7" />,
  up: () => <path d="M12 19V5M6 11l6-6 6 6" />,
  down: () => <path d="M12 5v14M18 13l-6 6-6-6" />,
  trash: () => (
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  ),
  copy: () => <path d="M9 9h11v11H9zM15 9V4H4v11h5" />,
  plus: () => <path d="M12 5v14M5 12h14" />,
  pencil: () => <path d="M4 20h4L19 9l-4-4L4 16z" />,
  swap: () => <path d="M4 8h15l-4-4M20 16H5l4 4" />,
  lock: () => <path d="M5 11h14v9H5zM8 11V7a4 4 0 0 1 8 0v4" />,
  undo: () => <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: () => <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  moon: () => (
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
  ),
  sun: () => (
    <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" />
  ),
} as const satisfies Record<string, () => JSX.Element>;

export type IconName = keyof typeof SHAPES;

export interface IconProps {
  readonly name: IconName;
  /** A class for the stylesheet, when the icon needs a place of its own (the select's icons). */
  readonly class?: string;
}

/** An icon. It takes the size of its parent's rule and the colour of its text. */
export function Icon({ name, class: className }: IconProps) {
  return (
    <svg
      class={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {SHAPES[name]()}
    </svg>
  );
}
