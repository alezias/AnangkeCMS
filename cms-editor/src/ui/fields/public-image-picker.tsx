// The chooser of the public image widget: the images of the site's `public/` folder, in the image picker, and under them
// a web address to use instead (`https://` only). The CMS serves the thumbnails from the working copy.
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { fileNameOf, webAddressOf } from '../../model/public-images.ts';
import { publicImageOf } from '../../model/thumbnail.ts';
import type { FieldProps } from './field-props.ts';
import { ImagePicker } from './image-picker.tsx';

export interface PublicImagePickerProps {
  /** The value the field holds now: it starts selected, when the listing has it. */
  readonly current: string;
  readonly services: FieldProps['services'];
  readonly strings: FieldProps['strings'];
  /** The user chose an image of the site, its path as the site serves it, or typed a web address. */
  readonly onChoose: (value: string) => void;
  /** The dialog closed, by any way. */
  readonly onClose: () => void;
}

export function PublicImagePicker({
  services,
  strings,
  ...props
}: PublicImagePickerProps) {
  const load = async () => {
    const answer = await services.listPublicImages(props.current);
    if (!answer.ok) return answer;
    const files = answer.body.files.map(({ path }) => ({
      id: path,
      name: fileNameOf(path),
      path,
      src: publicImageOf(path),
    }));
    return { ...answer, body: { ...answer.body, files } };
  };
  return (
    <ImagePicker
      {...props}
      load={load}
      help={strings.howToUploadImage}
      empty={strings.noPublicImages}
      listLabel={strings.imageListLabel}
      strings={strings}
      other={(close) => (
        <WebAddress
          strings={strings}
          onUse={(address) => {
            props.onChoose(address);
            close();
          }}
        />
      )}
    />
  );
}

/** "Use a web address": opens a box for the address, and hands over an accepted one. */
function WebAddress({
  strings,
  onUse,
}: {
  readonly strings: FieldProps['strings'];
  readonly onUse: (address: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const [refused, setRefused] = useState(false);
  const errorId = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.focus(), [open]);

  const use = () => {
    const typed = webAddressOf(address);
    if (typed.ok) onUse(typed.value);
    else setRefused(true);
  };

  return (
    <div class="picker-address">
      <button
        type="button"
        class="picker-address-toggle"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          setAddress('');
          setRefused(false);
        }}
      >
        {strings.useWebAddress}
      </button>
      {open && (
        <div class="picker-address-box">
          <label>
            <span>{strings.webAddressLabel}</span>
            <input
              ref={box}
              type="url"
              value={address}
              placeholder="https://"
              aria-invalid={refused ? 'true' : undefined}
              aria-describedby={refused ? errorId : undefined}
              onInput={(event) => {
                setAddress(event.currentTarget.value);
                setRefused(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  use();
                }
              }}
            />
          </label>
          <button type="button" onClick={use}>
            {strings.useAddress}
          </button>
        </div>
      )}
      {refused && (
        <p class="error" role="alert" id={errorId}>
          {strings.webAddressRefused}
        </p>
      )}
    </div>
  );
}
