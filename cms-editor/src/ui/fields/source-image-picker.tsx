// The chooser of the image widget: the images of the site's `src/` folder, in the image picker. The CMS lists them with
// the path the field writes for each, and serves their thumbnails from the working copy.
import { useRef } from 'preact/hooks';
import { siteImageOf } from '../../model/thumbnail.ts';
import type { FieldProps, SourceImages } from './field-props.ts';
import { ImagePicker } from './image-picker.tsx';

export interface SourceImagePickerProps {
  /** The value the field holds now. */
  readonly current: string;
  /** The key of the document that will name the image. */
  readonly documentKey: string;
  readonly images: SourceImages;
  readonly strings: FieldProps['strings'];
  /** The user chose an image: the value the field takes, and the address of its thumbnail. */
  readonly onChoose: (path: string, thumbnail: string) => void;
  /** The dialog closed, by any way. */
  readonly onClose: () => void;
}

export function SourceImagePicker({
  current,
  documentKey,
  images,
  strings,
  onChoose,
  onClose,
}: SourceImagePickerProps) {
  // What the last listing said of each value, for the choice. A ref: the listing is read once, and the form may draw the
  // field again before the user chooses.
  const listed = useRef(
    new Map<string, { thumbnail: string; register: () => void }>(),
  ).current;
  const load = async () => {
    const answer = await images.list(documentKey, current);
    if (!answer.ok) return answer;
    const { truncated } = answer.body;
    const files = answer.body.files.map(({ file, path, media }) => {
      const thumbnail = siteImageOf(file);
      listed.set(path, {
        thumbnail,
        register: () => {
          if (media !== undefined) images.use(file, media);
        },
      });
      const name = file.slice(file.lastIndexOf('/') + 1);
      return { id: path, name, path: file, src: thumbnail };
    });
    return { ...answer, body: { files, truncated } };
  };
  return (
    <ImagePicker
      current={current}
      load={load}
      help={strings.howToUploadImage}
      empty={strings.noSiteImages}
      listLabel={strings.siteImageListLabel}
      strings={strings}
      onChoose={(path) => {
        const image = listed.get(path);
        if (image === undefined) return;
        // The preview learns of the file before the draft names it.
        image.register();
        onChoose(path, image.thumbnail);
      }}
      onClose={onClose}
    />
  );
}
