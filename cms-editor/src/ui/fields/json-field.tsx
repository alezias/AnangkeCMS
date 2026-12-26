// The json fallback of one field: a small text area holding the field's value as json. A text that
// parses is written at once; a text that does not parse keeps the last valid value in the draft and shows the parser's
// message under the field.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { sameValue } from '../../model/draft-store.ts';
import { jsonTextOf, parseJsonText } from '../../model/field-values.ts';
import { describedByOf, FieldFrame, requiredAttr } from './field-frame.tsx';
import type { FieldProps } from './field-props.ts';

export function JsonField(props: FieldProps) {
  const [text, setText] = useState(() => jsonTextOf(props.value));
  const [parseError, setParseError] = useState<string | undefined>(undefined);
  const show = (): void => {
    setText(jsonTextOf(props.value));
    setParseError(undefined);
  };
  // A value that was put back shows, also over a text that does not parse.
  useLayoutEffect(() => {
    if (props.putBack) show();
  }, [props.putBack]);
  // A value that changed from outside shows too: the old text would be written over it at the next key. A value the user
  // typed is known already, and its text stays as typed.
  const last = useRef(props.value);
  useLayoutEffect(() => {
    if (sameValue(last.current, props.value)) return;
    last.current = props.value;
    show();
  }, [props.value]);
  const error = parseError ?? props.error;
  return (
    <FieldFrame {...props} error={error}>
      <textarea
        id={props.id}
        data-json-path={props.pathKey}
        class="json"
        rows={6}
        spellcheck={false}
        value={text}
        disabled={props.disabled}
        aria-invalid={error === undefined ? undefined : 'true'}
        aria-required={requiredAttr(props.required)}
        aria-describedby={describedByOf(props)}
        onInput={(event) => {
          const next = event.currentTarget.value;
          setText(next);
          const parsed = parseJsonText(next);
          if (parsed.ok) {
            last.current = parsed.value;
            setParseError(undefined);
            props.onChange(parsed.value);
          } else {
            setParseError(props.strings.invalidJson(parsed.message));
          }
        }}
      />
    </FieldFrame>
  );
}
