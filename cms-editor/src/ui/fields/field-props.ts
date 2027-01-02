// What a widget gets for one field. A type only: the widgets and the registry both import it, so it
// stays apart from them (no cycle).

import type { ReadonlySignal } from '@preact/signals';
import type {
  DocumentListBody,
  MediaBody,
  PublicMediaBody,
  SourceMediaBody,
  SourceMediaFile,
} from 'cms-contract';
import type { ComponentChildren } from 'preact';
import type { ApiResult, PublicUploadTarget } from '../../api/api.ts';
import type { FieldMark } from '../../model/field-map.ts';
import type { TextShape } from '../../model/long-text.ts';
import type { NumberLimits } from '../../model/number-text.ts';
import type { ScrollOutcome } from '../../preview/controller.ts';
import type { Strings } from '../../strings/strings.ts';

/** What an image() field needs to offer the images the site already has. */
export interface SourceImages {
  /** The images under `src/`, each with the path a field of this document writes for it (`GET /api/media/source`). */
  readonly list: (
    documentKey: string,
    current: string,
  ) => Promise<ApiResult<SourceMediaBody>>;
  /** Registers a chosen file the bundle does not hold with the preview, so that the draft shows it. */
  readonly use: (
    file: string,
    media: NonNullable<SourceMediaFile['media']>,
  ) => void;
}

/** The requests a widget makes to the CMS. The page passes the real ones; the tests pass fakes. */
export interface FieldServices {
  /** Uploads an image (`POST /api/media`). The answer's URL is what an image() field holds; for a public image field
   *  (`forPublic`) its path is. */
  readonly uploadImage: (
    file: Blob,
    forPublic?: PublicUploadTarget,
  ) => Promise<ApiResult<MediaBody>>;
  /** The image files of the site's `public/` folder (`GET /api/media/public`), for the public image chooser. `current`
   *  is the value the field holds, whose form the paths keep. */
  readonly listPublicImages: (
    current?: string,
  ) => Promise<ApiResult<PublicMediaBody>>;
  /** The images of the site's `src/` folder, for an image() field's chooser; without it the field offers no choice. */
  readonly sourceImages?: SourceImages | undefined;
  /** The documents of a collection (`GET /api/documents?collection=`), for a reference's choices. */
  /** True while the session has ended; absent without a sign-in. */
  readonly signedOut?: ReadonlySignal<boolean> | undefined;
  readonly listCollection: (
    collection: string,
  ) => Promise<ApiResult<DocumentListBody>>;
}

/** What the preview map says about one field row: its mark, whether the page has a place for it, and the answer to the
 *  last scroll request. */
export interface FieldPreview {
  readonly mark: FieldMark | undefined;
  readonly hasBody: boolean;
  readonly result: ScrollOutcome | undefined;
  /** Shows the field in the preview, at another size when only that shows it. */
  readonly onShow: () => void;
  /** The link beside the answer `size`. */
  readonly sizeLink?: string | undefined;
  /** The key of the document that a reference field names, for the page to show; undefined for the other fields. */
  readonly chosen?: string | undefined;
}

/** What a widget shows and does for one field. The form fills it from the node, the draft value and the messages; a widget
 *  writes back through `onChange` and never holds the draft itself. */
export interface FieldProps {
  /** The id of the field's control, which its label names. */
  readonly id: string;
  /** The key of the document that holds the field, for an image() field's chooser. */
  readonly documentKey?: string | undefined;
  /** The field's place in the document as the key of the form's open state (`pathKeyOf`): the json fallback marks its control
   *  with it, so `reveal` can tell which path a json text stands for. */
  readonly pathKey?: string;
  /** The field's path as the preview map writes it (the body's is `["body"]`), for focus-to-scroll. */
  readonly previewPathKey?: string;
  /** The preview map's facts about this row; undefined for a row the form renders without it. */
  readonly preview?: FieldPreview;
  /** Opens the page the value names, when the value is an address of another page of the site; undefined for none. */
  readonly onGoToPage?: (() => void) | undefined;
  readonly label: string;
  /** The site's help text for the field (its schema's `description`), shown in full under the label; undefined when it has none. */
  readonly description?: string | undefined;
  /** The item of a list of simple values: its description is named by the control but not drawn (the list draws it once). */
  readonly descriptionHidden?: boolean;
  /** The item of a list of simple values: the buttons of its row, drawn at the end of its line after the change dot, Undo and
   *  the preview icon. Undefined for any other field. */
  readonly rowEnd?: ComponentChildren;
  /** The mark after the label that says the field is changed; drawn by its own component, not with the field. */
  readonly mark?: ComponentChildren;
  /** The button that undoes the field's change, beside the label. Drawn by its own component, as the mark is. */
  readonly undo?: ComponentChildren;
  /** Counts the values an Undo or Redo put back: a widget with a text of its own reads the value again when it moves. */
  readonly putBack?: number;
  /** The field's value in the draft; undefined when the document has none. */
  readonly value: unknown;
  /** The schema's default, for a checkbox or a choice. A widget shows it while the key is missing (`value` is undefined);
   *  nothing is written until the field is changed. Undefined when the schema declares none. */
  readonly schemaDefault?: boolean | string | undefined;
  readonly required: boolean;
  /** How a one-line string field is drawn, chosen when it first appears; undefined is an input. Other kinds ignore it. */
  readonly textShape?: TextShape;
  /** The schema allows null: clearing the field writes null. */
  readonly nullable: boolean;
  /** The field is an optional key of an object: clearing it takes the key away. */
  readonly removable?: boolean;
  /** A number field that takes whole numbers only. */
  readonly integer?: boolean;
  /** What an arrow key changes a number by, when the schema names it. */
  readonly step?: number | undefined;
  /** Where the arrow keys stop. Typing is not held to them: Save refuses a number past one. */
  readonly limits?: NumberLimits | undefined;
  /** A number box's text that is not written. `scope` names the open of the document the text belongs to. */
  readonly unread?:
    | {
        readonly scope: string;
        readonly text: string | undefined;
        readonly hold: (text: string | undefined) => void;
      }
    | undefined;
  /** Whether the saved document holds an upload's file anywhere, so the upload is saved whatever its place. Only an image()
   *  field is given it; without it an upload counts as not saved. */
  readonly savedHolds?: ((address: string) => boolean) | undefined;
  readonly disabled: boolean;
  /** The text beside the field, when there is a reason to show one. */
  readonly note: string | undefined;
  /** The text under the field: the required check, a message of the preview, or a json text that does not parse. */
  readonly error: string | undefined;
  /** An enum's options; empty for the other kinds. */
  readonly options: readonly string[];
  /** A date that is a date-time, so that a new value takes the ISO form with `Z`. */
  readonly dateTime: boolean;
  /** The collection a reference points at; undefined for the other kinds. */
  readonly collection: string | undefined;
  /** The address of an image field's thumbnail, when its value has one (see `thumbnailAddressOf`). */
  readonly thumbnail: string | undefined;
  readonly services: FieldServices;
  readonly strings: Strings;
  readonly onChange: (value: unknown) => void;
}
