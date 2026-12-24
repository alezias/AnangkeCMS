// The "Also" line: under the field a click on the page opened, the other fields that click could have meant, as quiet text
// links. The frame of each field draws it; the context says which field that is, so no widget passes it on.
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

interface AlsoLink {
  readonly key: string;
  readonly name: string;
  readonly open: () => void;
}

export interface AlsoLineValue {
  /** The path key of the field the line is under. */
  readonly pathKey: string;
  readonly label: string;
  readonly links: readonly AlsoLink[];
}

export const AlsoContext = createContext<AlsoLineValue | undefined>(undefined);

export function AlsoLine({
  pathKey,
}: {
  readonly pathKey: string | undefined;
}) {
  const also = useContext(AlsoContext);
  if (also === undefined || also.pathKey !== pathKey || also.links.length === 0)
    return null;
  return (
    <p class="also">
      <span>{also.label}</span>
      {also.links.map((link, at) => (
        <span key={link.key}>
          {at > 0 && <span aria-hidden="true">· </span>}
          {/* Marked as a preview action: its focus does not ask the preview to scroll. */}
          <button
            type="button"
            class="also-link"
            data-preview-action="also"
            onClick={link.open}
          >
            {link.name}
          </button>
        </span>
      ))}
    </p>
  );
}
