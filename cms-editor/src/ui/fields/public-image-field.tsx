// The public image widget: the thumbnail of the value, the path as
// read-only text with a copy button, and the ways to change it: choose an image of the site's `public/` folder, use a
// web address (`https://` only), or clear it. A local path is never typed. An external address shows its host, a badge
// and an Open link, and no thumbnail: the editor's CSP allows images from the preview only.
import { useState } from 'preact/hooks';
import {
  canClearImage,
  clearedImageValueOf,
} from '../../model/field-values.ts';
import { hostOf, kindOf, webAddressOf } from '../../model/public-images.ts';
import { describedByOf, FieldFrame } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { PublicImagePicker } from './public-image-picker.tsx';
import { useThumbnailHint } from './thumbnail-hint.ts';

/** Copies text to the clipboard; false when the browser has no clipboard or refuses. */
async function copied(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function PublicImageField(props: FieldProps) {
  const { strings } = props;
  const text = typeof props.value === 'string' ? props.value : '';
  const cleared = clearedImageValueOf(props);
  const kind = kindOf(text);
  // Only a local path of the site is drawn; an external address never is, whatever the props say.
  const thumbnail = kind === 'local' ? props.thumbnail : undefined;
  const thumbnailHint = useThumbnailHint(thumbnail);
  const [picking, setPicking] = useState(false);
  const [typing, setTyping] = useState(false);
  const [address, setAddress] = useState('');
  const [refused, setRefused] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');

  const useAddress = () => {
    const typed = webAddressOf(address);
    if (!typed.ok) {
      setRefused(true);
      return;
    }
    props.onChange(typed.value);
    setTyping(false);
    setAddress('');
    setRefused(false);
  };
  const closeAddress = () => {
    setTyping(false);
    setAddress('');
    setRefused(false);
  };

  return (
    <FieldFrame
      {...props}
      error={refused ? strings.webAddressRefused : props.error}
      hint={thumbnailHint.missing ? strings.imageFileMissing : undefined}
    >
      <div class="image-row">
        {thumbnail !== undefined && (
          <img
            class="thumbnail"
            src={thumbnail}
            alt={strings.thumbnailOf(text)}
            width={64}
            height={64}
            onError={thumbnailHint.onError}
          />
        )}
        <div>
          {kind === 'external' && (
            <p class="external">
              <span class="badge">{strings.externalImage}</span>{' '}
              <span class="host">{hostOf(text)}</span>{' '}
              <a
                href={text}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={strings.openExternalNamed(hostOf(text) ?? '')}
              >
                {strings.openExternal}
              </a>
            </p>
          )}
          {text !== '' && (
            <p class="value">
              <span class="path">{text}</span>
              <button
                type="button"
                onClick={() => {
                  void copied(text).then((done) =>
                    setCopy(done ? 'done' : 'failed'),
                  );
                }}
              >
                {strings.copyPath}
              </button>
            </p>
          )}
          {/* The group names the field, so the buttons need not repeat it. The label's `for` points at the first button; its own
              name stays the plain action, which is what the user sees. */}
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would take the form's border and padding */}
          <div class="actions" role="group" aria-label={props.label}>
            <button
              id={props.id}
              type="button"
              aria-label={strings.chooseImage}
              aria-describedby={describedByOf(props)}
              disabled={props.disabled}
              aria-haspopup="dialog"
              onClick={() => setPicking(true)}
            >
              {strings.chooseImage}
            </button>
            <button
              type="button"
              disabled={props.disabled}
              aria-expanded={typing}
              onClick={() => (typing ? closeAddress() : setTyping(true))}
            >
              {strings.useWebAddress}
            </button>
            <button
              type="button"
              disabled={props.disabled || !canClearImage(props.value, cleared)}
              onClick={() => {
                setCopy('idle');
                props.onChange(cleared);
              }}
            >
              {strings.clearImage}
            </button>
          </div>
        </div>
      </div>
      {typing && (
        <div class="address">
          <label>
            <span>{strings.webAddressLabel}</span>
            <input
              type="url"
              value={address}
              placeholder="https://"
              aria-invalid={refused ? 'true' : undefined}
              autofocus
              onInput={(event) => {
                setAddress(event.currentTarget.value);
                setRefused(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  useAddress();
                }
              }}
            />
          </label>
          <button type="button" onClick={useAddress}>
            {strings.useAddress}
          </button>
          <button type="button" onClick={closeAddress}>
            {strings.cancel}
          </button>
        </div>
      )}
      {copy !== 'idle' && (
        <p class="note" role="status">
          {copy === 'done' ? strings.pathCopied : strings.pathCopyFailed}
        </p>
      )}
      {picking && (
        <PublicImagePicker
          current={text}
          previewOrigin={props.previewOrigin}
          services={props.services}
          strings={strings}
          onChoose={(path) => {
            setCopy('idle');
            props.onChange(path);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </FieldFrame>
  );
}
