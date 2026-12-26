// The image widget: a thumbnail of the value, an upload through `POST /api/media`, and clear. The browser's file box is
// hidden: the Upload button opens it.
// The upload's URL is written to the field; the save moves the staged file into the site (cms-server save/images.ts).
import { useRef, useState } from 'preact/hooks';
import {
  canClearImage,
  clearedImageValueOf,
} from '../../model/field-values.ts';
import { isStagedUpload, SITE_IMAGE } from '../../model/thumbnail.ts';
import { describedByOf, FieldFrame } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';
import { useThumbnailHint } from './thumbnail-hint.ts';

/** The types an upload may have: the ones `POST /api/media` accepts (cms-server http/media.ts). */
const ACCEPT = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

export function ImageField(props: FieldProps) {
  const [uploading, setUploading] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const text = typeof props.value === 'string' ? props.value : '';
  const cleared = clearedImageValueOf(props);
  const picker = useRef<HTMLInputElement>(null);
  const thumbnailHint = useThumbnailHint(props.thumbnail);
  // A staging address means nothing to the user, so it is never shown. The text says that the image is not saved only
  // when the saved document holds no file of it: a save leaves the staging address in the draft, and a list can move it.
  const staged = isStagedUpload(text);
  const address = staged ? '' : text;
  // A picture of the working copy that does not load leaves the file's name alone; the other thumbnails keep the hint.
  const own = props.thumbnail?.startsWith(SITE_IMAGE);
  const unsaved = staged && props.savedHolds?.(text) !== true;
  const upload = async (file: Blob) => {
    setUploading(true);
    setFailure(undefined);
    const answer = await props.services.uploadImage(file);
    setUploading(false);
    if (answer.ok) props.onChange(answer.body.url);
    else setFailure(props.strings.imageUploadFailed(answer.failure.text));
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
        {props.thumbnail !== undefined && !(thumbnailHint.missing && own) && (
          <img
            class="thumbnail"
            loading="lazy"
            src={props.thumbnail}
            alt={props.strings.thumbnailOf(staged ? props.label : text)}
            width={64}
            height={64}
            onError={thumbnailHint.onError}
          />
        )}
        <div>
          {address !== '' && (
            <p class="value" title={address}>
              {address.slice(address.lastIndexOf('/') + 1)}
            </p>
          )}
          {unsaved && <p class="value">{props.strings.newImageNotSaved}</p>}
          {/* The group names the field, so the buttons need not repeat it. The label's `for` points at the upload button; its own
              name stays the plain action, which is what the user sees. */}
          {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would take the form's border and padding */}
          <div class="actions" role="group" aria-label={props.label}>
            <button
              id={props.id}
              type="button"
              aria-label={props.strings.uploadImage}
              aria-describedby={describedByOf(props)}
              disabled={props.disabled || uploading}
              onClick={() => picker.current?.click()}
            >
              {props.strings.uploadImage}
            </button>
            <button
              type="button"
              disabled={
                props.disabled ||
                uploading ||
                !canClearImage(props.value, cleared)
              }
              onClick={() => props.onChange(cleared)}
            >
              {props.strings.clearImage}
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
    </FieldFrame>
  );
}
