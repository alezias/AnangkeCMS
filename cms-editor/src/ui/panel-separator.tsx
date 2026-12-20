// The separator between the editing panel and the preview. It is focusable and moves by keyboard (arrows, Home, End) or by a
// pointer drag, and it keeps the panel's width in the --panel-width property of the page's grid, so a move redraws the grid and
// nothing else. The width is held between the minimum and half of the window, again on every window resize.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  clampPanelWidth,
  MIN_PANEL_WIDTH,
  maxPanelWidth,
  PANEL_WIDTH_STEP,
} from '../model/panel-width.ts';

export interface PanelSeparatorProps {
  /** The width the browser kept, in CSS pixels. */
  readonly initialWidth: number;
  /** Called with the new width when a keystroke or the end of a drag changes it. */
  readonly onWidth?: (width: number) => void;
  /** The panel is hidden: the separator is out of the page. */
  readonly hidden: boolean;
  readonly label: string;
}

/** The left edge of the page's grid, where the panel starts. */
function pageLeft(separator: HTMLElement): number {
  return separator.parentElement?.getBoundingClientRect().left ?? 0;
}

export function PanelSeparator({
  initialWidth,
  onWidth,
  hidden,
  label,
}: PanelSeparatorProps) {
  const element = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState(initialWidth);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const dragging = useRef(false);
  // The width the last move chose, which the end of a drag keeps even when the redraw has not run yet.
  const latest = useRef(initialWidth);
  // How far the pointer was from the panel's edge when the drag began, so the edge does not jump to the pointer.
  const grab = useRef(0);
  const width = clampPanelWidth(chosen, windowWidth);
  const max = maxPanelWidth(windowWidth);
  useEffect(() => {
    const onResize = (): void => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  useLayoutEffect(() => {
    element.current?.parentElement?.style.setProperty(
      '--panel-width',
      `${width}px`,
    );
  }, [width]);
  const choose = (next: number, keep: boolean): void => {
    const clamped = clampPanelWidth(next, windowWidth);
    latest.current = clamped;
    setChosen(clamped);
    if (keep) onWidth?.(clamped);
  };
  const setDragging = (on: boolean): void => {
    dragging.current = on;
    const page = element.current?.parentElement;
    if (page === null || page === undefined) return;
    if (on) page.setAttribute('data-resizing', '');
    else page.removeAttribute('data-resizing');
  };
  const end = (): void => {
    if (!dragging.current) return;
    setDragging(false);
    onWidth?.(latest.current);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot take focus or key handling as a window splitter
    <div
      ref={element}
      class="panel-separator"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={MIN_PANEL_WIDTH}
      aria-valuemax={max}
      tabIndex={0}
      hidden={hidden}
      onKeyDown={(event) => {
        const next =
          event.key === 'ArrowLeft'
            ? width - PANEL_WIDTH_STEP
            : event.key === 'ArrowRight'
              ? width + PANEL_WIDTH_STEP
              : event.key === 'Home'
                ? MIN_PANEL_WIDTH
                : event.key === 'End'
                  ? max
                  : undefined;
        if (next === undefined) return;
        event.preventDefault();
        choose(next, true);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        grab.current = event.clientX - pageLeft(event.currentTarget) - width;
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!dragging.current) return;
        choose(
          event.clientX - pageLeft(event.currentTarget) - grab.current,
          false,
        );
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    />
  );
}
