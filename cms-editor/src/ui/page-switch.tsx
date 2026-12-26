// The switch on top of the form between the page the person was on and the open document's own page. The filled button is
// the page in the preview. A button that cannot act stays in the tab order (aria-disabled), so a press that starts a page
// load does not drop the focus.
import { Icon } from './icons.tsx';

export interface SwitchPage {
  readonly name: string;
  /** The preview shows this page. */
  readonly current: boolean;
  readonly show: () => void;
}

export interface PageSwitchProps {
  readonly label: string;
  readonly pages: readonly SwitchPage[];
  /** The preview cannot be asked for a page. */
  readonly disabled: boolean;
}

const LABEL_ID = 'see-on-label';

export function PageSwitch({ label, pages, disabled }: PageSwitchProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset takes the form's card frame.
    <div class="see-on" role="group" aria-labelledby={LABEL_ID}>
      <p id={LABEL_ID}>{label}</p>
      <div>
        {pages.map((page, index) => (
          <button
            // The position is the identity: the pressed button stays the same element, and keeps the focus.
            key={index}
            type="button"
            aria-current={page.current ? 'page' : undefined}
            aria-disabled={disabled ? 'true' : undefined}
            title={page.name}
            onClick={() => {
              if (!disabled) page.show();
            }}
          >
            <Icon name="page" />
            <span>{page.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
