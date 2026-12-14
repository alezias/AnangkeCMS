// The state of the Save and Publish buttons and of the one live line under them (WORKPLAN 3.10e). A pure function: the phases
// and the preview's build go in, each button's label and busy mark and the line come out. The view maps each key to its text.

/** Where a save or a publish is. `error` is a request that was refused or failed: its button is back to idle, and the message
 *  list says why. */
export type ActionPhase = 'idle' | 'running' | 'done' | 'error';

/** A button's label: its verb (`idle`), the verb in progress (`running`), or its past tense (`done`). */
type ButtonLabel = 'idle' | 'running' | 'done';

/** The line of the one live region under both buttons. `none` shows nothing. */
export type LiveLine =
  | 'none'
  | 'saving'
  | 'saved'
  | 'savedUpdating'
  | 'publishing'
  | 'waiting';

export interface ButtonState {
  readonly label: ButtonLabel;
  /** The request is in flight: the progress mark shows, and the button is busy. */
  readonly busy: boolean;
}

export interface ActionInput {
  readonly save: ActionPhase;
  readonly publish: ActionPhase;
  /** The preview is building now, as the status reports it. */
  readonly building: boolean;
  /** A save of this page asked for a build that the status has not yet reported finished. */
  readonly updating: boolean;
}

export interface ActionStates {
  readonly save: ButtonState;
  readonly publish: ButtonState;
  readonly line: LiveLine;
}

/** A button's state from its phase: a request in flight is `running`, a finished one is `done` until its confirmation ends, and
 *  a refused one reads as idle (the message list shows the refusal). */
function buttonOf(phase: ActionPhase): ButtonState {
  switch (phase) {
    case 'idle':
    case 'error':
      return { label: 'idle', busy: false };
    case 'running':
      return { label: 'running', busy: true };
    case 'done':
      return { label: 'done', busy: false };
  }
}

/** The line: a publish waits while a build runs or a save's build is still expected (the status may not show it yet);
 *  otherwise a request in flight, then a save whose build is still running, then a save that finished. A build that is not one
 *  of a save's shows no line. */
function lineOf({ save, publish, building, updating }: ActionInput): LiveLine {
  if (publish === 'running')
    return building || updating ? 'waiting' : 'publishing';
  if (save === 'running') return 'saving';
  if (updating) return 'savedUpdating';
  if (save === 'done') return 'saved';
  return 'none';
}

/** Both buttons and the live line for the phases and the build. */
export function actionStates(input: ActionInput): ActionStates {
  return {
    save: buttonOf(input.save),
    publish: buttonOf(input.publish),
    line: lineOf(input),
  };
}
