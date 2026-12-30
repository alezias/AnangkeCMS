// The chooser of the public image widget: the images of the site's `public/` folder, in the image picker. The thumbnails
// are read from the preview, which the editor's CSP allows.
import { fileNameOf } from '../../model/public-images.ts';
import type { FieldProps } from './field-props.ts';
import { ImagePicker } from './image-picker.tsx';

export interface PublicImagePickerProps {
  /** The path the field holds now: it starts selected, when the listing has it. */
  readonly current: string;
  readonly previewOrigin: string | undefined;
  readonly services: FieldProps['services'];
  readonly strings: FieldProps['strings'];
  /** The user chose an image: its path as the site serves it. */
  readonly onChoose: (path: string) => void;
  /** The dialog closed, by any way. */
  readonly onClose: () => void;
}

export function PublicImagePicker({
  previewOrigin,
  services,
  strings,
  ...props
}: PublicImagePickerProps) {
  const load = async () => {
    const answer = await services.listPublicImages();
    if (!answer.ok) return answer;
    const files = answer.body.files.map(({ path }) => ({
      id: path,
      name: fileNameOf(path),
      path,
      src: previewOrigin === undefined ? undefined : `${previewOrigin}${path}`,
    }));
    return { ...answer, body: { ...answer.body, files } };
  };
  return (
    <ImagePicker
      {...props}
      load={load}
      help={strings.howToAddImage}
      empty={strings.noPublicImages}
      listLabel={strings.imageListLabel}
      strings={strings}
    />
  );
}
