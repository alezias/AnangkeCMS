// The image widget: a thumbnail of the value, a choice among the images of the site's `src/` folder, an upload through
// `POST /api/media`, and clear. The browser's file box is hidden: the Upload button opens it.
// The upload's URL is written to the field; the save moves the staged file into the site (cms-server save/images.ts).
// A chosen image is written as the path the CMS gives for it.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ApiFailure } from '../../api/api.ts';
import { failureSentenceOf } from '../../api/messages.ts';
import { canClearImage, clearedValueOf } from '../../model/field-values.ts';
import { isStagedUpload, SITE_IMAGE } from '../../model/thumbnail.ts';
import type { Strings } from '../../strings/strings.ts';
import { Icon } from '../icons.tsx';
import { describedByOf, FieldFrame } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { SourceImagePicker } from './source-image-picker.tsx';
import { useThumbnailHint } from './thumbnail-hint.ts';

/** The types an upload may have: the ones `POST /api/media` accepts (cms-server http/media.ts). */
const ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

/** The words under the field for a failed upload: the reason of a refusal, by its code; any other failure, the text the server sent. */
function failureTextOf(failure: ApiFailure, strings: Strings): string {
  switch (failure.code) {
    case 'media-type':
      return strings.imageTypeRefused;
    case 'media-size':
      return strings.imageSizeRefused;
    case 'media-unreadable':
      return strings.imageUnreadable;
    default:
      return failureSentenceOf(
        failure,
        (text) => strings.imageUploadFailed(text),
        strings,
      );
  }
}

export function ImageField(props: FieldProps) {
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  // A new value, by Clear, Undo or a save, ends a refusal: its message goes with the change, and does not come back. Layout
  // effect, so the message is gone before the change is drawn.
  useLayoutEffect(() => setFailure(undefined), [props.value]);
  const text = typeof props.value === 'string' ? props.value : '';
  const cleared = clearedValueOf(props);
  const picker = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  // The thumbnail of the last choice: a new document has no file yet, so the form cannot name one.
  const [chosen, setChosen] = useState<{ value: string; thumbnail: string }>();
  const thumbnail =
    props.thumbnail ??
    (chosen !== undefined && chosen.value === text
      ? chosen.thumbnail
      : undefined);
  const images = props.services.sourceImages;
  const thumbnailHint = useThumbnailHint(thumbnail);
  // A staging address means nothing to the user, so it is never shown. The text says that the image is not saved only
  // when the saved document holds no file of it: a save leaves the staging address in the draft, and a list can move it.
  const staged = isStagedUpload(text);
  const address = staged ? '' : text;
  // A picture of the working copy that does not load leaves the file's name alone; the other thumbnails keep the hint.
  const own = thumbnail?.startsWith(SITE_IMAGE);
  const unsaved = staged && props.savedHolds?.(text) !== true;
  // A list of single images draws the row's buttons at the end of the field, and its Remove is the one: the field has no
  // Clear of its own there.
  const inList = props.rowEnd !== undefined;
  const clearable = !inList && canClearImage(props.value, cleared);
  const clear = () => {
    props.onChange(cleared);
    // The Clear icon goes when the field is empty, so the focus moves to the first button, which stays.
    (choose.current ?? uploadButton.current)?.focus();
  };
  const clearButton = clearable ? (
    <button
      type="button"
      class="btn-icon-danger image-icon"
      aria-label={props.strings.clearImage}
      data-tip={props.strings.clearImage}
      disabled={props.disabled || uploading}
      onClick={clear}
    >
      <Icon name="trash" />
    </button>
  ) : undefined;
  const nameLine =
    address !== '' ? (
      <p class="value" title={address}>
        {address.slice(address.lastIndexOf('/') + 1)}
      </p>
    ) : unsaved ? (
      <p class="value">{props.strings.newImageNotSaved}</p>
    ) : undefined;
  const upload = async (file: Blob) => {
    setUploading(true);
    setFailure(undefined);
    const answer = await props.services.uploadImage(file);
    setUploading(false);
    if (answer.ok) props.onChange(answer.body.url);
    else setFailure(failureTextOf(answer.failure, props.strings));
  };
  return (
    <FieldFrame
      {...props}
      error={failure ?? props.error}
      hint={
        thumbnailHint.missing && !own
          ? props.strings.imageFileMissing
          : undefined
      }
    >
      <div class="image-row">
        {thumbnail !== undefined && !(thumbnailHint.missing && own) && (
          <img
            class="thumbnail"
            loading="lazy"
            src={thumbnail}
            alt={props.strings.thumbnailOf(staged ? props.label : text)}
            width={64}
            height={64}
            onError={thumbnailHint.onError}
          />
        )}
        {/* The group names the field, so its buttons need not repeat it. The label's `for` points at the first button; its own
            name stays the plain action, which is what the user sees. */}
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would take the form's border and padding */}
        <div role="group" aria-label={props.label}>
          {(nameLine !== undefined || clearButton !== undefined) && (
            <div class="image-line">
              {nameLine}
              {clearButton}
            </div>
          )}
          <div class="actions">
            {images !== undefined && (
              <button
                id={props.id}
                ref={choose}
                type="button"
                aria-label={props.strings.chooseImage}
                aria-describedby={describedByOf(props)}
                aria-haspopup="dialog"
                disabled={props.disabled || uploading}
                onClick={() => setPicking(true)}
              >
                {props.strings.chooseImage}
              </button>
            )}
            <button
              id={images === undefined ? props.id : undefined}
              ref={uploadButton}
              type="button"
              aria-label={props.strings.uploadImage}
              aria-describedby={
                images === undefined ? describedByOf(props) : undefined
              }
              disabled={props.disabled || uploading}
              onClick={() => picker.current?.click()}
            >
              {props.strings.uploadImage}
            </button>
          </div>
        </div>
      </div>
      {/* After the buttons: a reveal focuses the first control of the field. */}
      <input
        ref={picker}
        type="file"
        hidden
        accept={ACCEPT}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file !== undefined) void upload(file);
        }}
      />
      {uploading && <p role="status">{props.strings.uploadingImage}</p>}
      {picking && images !== undefined && (
        <SourceImagePicker
          current={text}
          documentKey={props.documentKey ?? ''}
          images={images}
          strings={props.strings}
          onChoose={(path, chosenThumbnail) => {
            setFailure(undefined);
            setChosen({ value: path, thumbnail: chosenThumbnail });
            props.onChange(path);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </FieldFrame>
  );
}
