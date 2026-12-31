// The public image widget: the thumbnail of the value, the path as read-only text with a copy button, and the ways to
// change it: choose an image of the site's `public/` folder (or, in the same dialog, a web address), upload one into it,
// or clear it. A local path is never typed. An external address shows its host, a badge and an Open link, and no
// thumbnail: the editor's CSP allows no image of another site.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { canClearImage, clearedValueOf } from '../../model/field-values.ts';
import { hostOf, kindOf } from '../../model/public-images.ts';
import { Icon } from '../icons.tsx';
import { describedByOf, FieldFrame } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { ACCEPT, uploadFailureText } from './image-upload.ts';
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
  const cleared = clearedValueOf(props);
  const kind = kindOf(text);
  // Only a local path of the site is drawn; an external address never is, whatever the props say.
  const thumbnail = kind === 'local' ? props.thumbnail : undefined;
  const thumbnailHint = useThumbnailHint(thumbnail);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // A new value, by Clear, Undo or a save, ends a refusal: its message goes with the change, and does not come back.
  useLayoutEffect(() => setFailure(undefined), [props.value]);
  const fileBox = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle');
  const choose = useRef<HTMLButtonElement>(null);
  // A list of single images draws the row's buttons at the end of the field, and its Remove is the one: the field has no
  // Clear or copy icon of its own there. Its whole path is in the tooltip of the path line.
  const inList = props.rowEnd !== undefined;
  const clearable = !inList && canClearImage(props.value, cleared);

  const clear = () => {
    setCopy('idle');
    props.onChange(cleared);
    // The Clear icon goes when the field is empty, so the focus moves to Choose image, which stays.
    choose.current?.focus();
  };
  const copyButton =
    text === '' || inList ? undefined : (
      <button
        type="button"
        class="btn-icon image-icon"
        aria-label={strings.copyPath}
        data-tip={strings.copyPath}
        onClick={() => {
          void copied(text).then((done) => setCopy(done ? 'done' : 'failed'));
        }}
      >
        <Icon name="copy" />
      </button>
    );
  const clearButton = clearable ? (
    <button
      type="button"
      class="btn-icon-danger image-icon"
      aria-label={strings.clearImage}
      data-tip={strings.clearImage}
      disabled={props.disabled || uploading}
      onClick={clear}
    >
      <Icon name="trash" />
    </button>
  ) : undefined;
  // The path of a local image is one line, cut at its start so the file name stays in view; the whole is in the tooltip.
  // An external address outside a list shows its badge, host and link. In a list it is the host alone, as the link, cut
  // at its end; the whole address is in the tooltip.
  const line =
    kind === 'external' ? (
      <p class="external" data-tip={text}>
        {!inList && <span class="badge">{strings.externalImage}</span>}
        {!inList && <span class="host">{hostOf(text)}</span>}
        <a
          href={text}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={strings.openExternalNamed(hostOf(text) ?? '')}
        >
          {inList ? hostOf(text) : strings.openExternal}
        </a>
      </p>
    ) : text === '' ? undefined : (
      <p class="path" data-tip={text}>
        <bdi>{text}</bdi>
      </p>
    );

  const upload = async (file: File) => {
    setUploading(true);
    setFailure(undefined);
    setCopy('idle');
    const answer = await props.services.uploadImage(file, {
      name: file.name,
      current: text,
    });
    setUploading(false);
    if (!answer.ok) setFailure(uploadFailureText(answer.failure, strings));
    else if (answer.body.path !== undefined) props.onChange(answer.body.path);
  };

  return (
    <FieldFrame
      {...props}
      error={failure ?? props.error}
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
        {/* The group names the field, so its buttons need not repeat it. The label's `for` points at Choose image; its own
            name stays the plain action, which is what the user sees. */}
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would take the form's border and padding */}
        <div role="group" aria-label={props.label}>
          {(line !== undefined || clearButton !== undefined) && (
            <div class="image-line">
              {line}
              {copyButton}
              {clearButton}
            </div>
          )}
          <div class="actions">
            <button
              id={props.id}
              ref={choose}
              type="button"
              aria-label={strings.chooseImage}
              aria-describedby={describedByOf(props)}
              disabled={props.disabled || uploading}
              aria-haspopup="dialog"
              onClick={() => setPicking(true)}
            >
              {strings.chooseImage}
            </button>
            <button
              type="button"
              aria-label={strings.uploadImage}
              disabled={props.disabled || uploading}
              onClick={() => fileBox.current?.click()}
            >
              {strings.uploadImage}
            </button>
          </div>
        </div>
      </div>
      {/* After the buttons: a reveal focuses the first control of the field. */}
      <input
        ref={fileBox}
        type="file"
        hidden
        accept={ACCEPT}
        disabled={props.disabled}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file !== undefined) void upload(file);
        }}
      />
      {uploading && <p role="status">{strings.uploadingImage}</p>}
      {copy !== 'idle' && (
        <p class="note" role="status">
          {copy === 'done' ? strings.pathCopied : strings.pathCopyFailed}
        </p>
      )}
      {picking && (
        <PublicImagePicker
          current={text}
          services={props.services}
          strings={strings}
          onChoose={(path) => {
            setCopy('idle');
            setFailure(undefined);
            props.onChange(path);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </FieldFrame>
  );
}
