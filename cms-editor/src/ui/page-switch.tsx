// The switch on top of the form between the page the person was on and the open document's own page. The filled button is
// the page in the preview. A button that cannot act stays in the tab order (aria-disabled), so a press that starts a page
// load does not drop the focus.
import { samePage } from '../model/page-owner.ts';
import { Icon } from './icons.tsx';

export interface PageSwitchProps {
  readonly label: string;
  /** The names of the two pages, in the order of `paths`. */
  readonly names: readonly string[];
  readonly paths: readonly [string, string];
  /** The page the preview shows. */
  readonly shown: string;
  readonly onShow: (path: string) => void;
  /** The preview cannot be asked for a page. */
  readonly disabled: boolean;
}

export function PageSwitch({
  label,
  names,
  paths,
  shown,
  onShow,
  disabled,
}: PageSwitchProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset takes the form's card frame.
    <div class="see-on" role="group" aria-label={label}>
      <p aria-hidden="true">{label}</p>
      <div>
        {paths.map((path, index) => (
          <button
            // The position is the identity: the pressed button stays the same element, and keeps the focus.
            key={index}
            type="button"
            class={samePage(shown, path) ? 'btn-filled' : 'btn-outlined'}
            aria-current={samePage(shown, path) ? 'page' : undefined}
            aria-disabled={disabled ? 'true' : undefined}
            title={names[index]}
            onClick={() => {
              if (!disabled) onShow(path);
            }}
          >
            <Icon name="page" />
            <span>{names[index]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
