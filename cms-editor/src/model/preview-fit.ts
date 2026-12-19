// The size of the preview frame inside its pane. The frame has the width the user chose and is as tall as the pane looks after
// scaling, so it fills the pane at any scale. Fit scales it down with a transform (origin top left) when it is wider than the
// pane, never up. The box is what the pane's scroll area holds in the frame's place: the scaled size, since a transform does
// not change what the page scrolls.

export interface PaneSize {
  readonly width: number;
  readonly height: number;
}

export interface PreviewBox {
  /** The transform's scale: 1, or less than 1 while the frame is scaled down. */
  readonly scale: number;
  /** The frame's own (unscaled) size, in CSS pixels. */
  readonly frameWidth: number;
  readonly frameHeight: number;
  /** The space the frame takes in the pane, after scaling. */
  readonly boxWidth: number;
  readonly boxHeight: number;
}

/**
 * Where the frame goes in a pane of `pane`. An unmeasured pane (no width yet) shows the frame at its real size. A scaled box is the pane's
 * width rounded down, so it never reaches past the pane and no sideways scrollbar appears.
 */
export function previewBoxOf(
  width: number,
  fit: boolean,
  pane: PaneSize,
): PreviewBox {
  const scaled = fit && pane.width >= 1 && pane.width < width;
  const fitted = Math.floor(pane.width);
  const scale = scaled ? fitted / width : 1;
  return {
    scale,
    frameWidth: width,
    frameHeight: pane.height / scale,
    boxWidth: scaled ? fitted : width,
    boxHeight: pane.height,
  };
}
