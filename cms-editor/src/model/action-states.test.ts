import { describe, expect, it } from 'vitest';
import {
  type ActionInput,
  type ActionPhase,
  actionStates,
  type ButtonState,
  type LiveLine,
} from './action-states.ts';

const IDLE: ActionInput = {
  save: 'idle',
  publish: 'idle',
  building: false,
  updating: false,
};

function statesOf(patch: Partial<ActionInput>) {
  return actionStates({ ...IDLE, ...patch });
}

describe('actionStates: the Save button', () => {
  it.each<[ActionPhase, ButtonState]>([
    ['idle', { label: 'idle', busy: false }],
    ['running', { label: 'running', busy: true }],
    ['done', { label: 'done', busy: false }],
    ['error', { label: 'idle', busy: false }],
  ])('a save in phase %s shows the button as %o', (phase, expected) => {
    expect(statesOf({ save: phase }).save).toEqual(expected);
  });

  it('is busy only while its request is in flight, whatever the build', () => {
    expect(statesOf({ save: 'running', building: true }).save).toEqual({
      label: 'running',
      busy: true,
    });
    expect(statesOf({ save: 'running', updating: true }).save).toEqual({
      label: 'running',
      busy: true,
    });
  });

  it('is not changed by a publish in flight', () => {
    expect(statesOf({ publish: 'running', building: true }).save).toEqual({
      label: 'idle',
      busy: false,
    });
    expect(statesOf({ publish: 'done' }).save).toEqual({
      label: 'idle',
      busy: false,
    });
  });

  it('returns to idle after an error, so the message list carries the refusal', () => {
    const states = statesOf({ save: 'error' });
    expect(states.save).toEqual({ label: 'idle', busy: false });
    expect(states.line).toBe('none');
  });
});

describe('actionStates: the Publish button', () => {
  it.each<[ActionPhase, ButtonState]>([
    ['idle', { label: 'idle', busy: false }],
    ['running', { label: 'running', busy: true }],
    ['done', { label: 'done', busy: false }],
    ['error', { label: 'idle', busy: false }],
  ])('a publish in phase %s shows the button as %o', (phase, expected) => {
    expect(statesOf({ publish: phase }).publish).toEqual(expected);
  });

  it('stays idle while a build runs and no publish was pressed', () => {
    expect(statesOf({ publish: 'idle', building: true }).publish).toEqual({
      label: 'idle',
      busy: false,
    });
  });

  it('is busy during a publish that waits for a build', () => {
    expect(statesOf({ publish: 'running', building: true }).publish).toEqual({
      label: 'running',
      busy: true,
    });
  });

  it('returns to idle after a failed publish', () => {
    expect(statesOf({ publish: 'error' }).publish).toEqual({
      label: 'idle',
      busy: false,
    });
  });
});

describe('actionStates: the live line', () => {
  it.each<[string, Partial<ActionInput>, LiveLine]>([
    ['nothing happened', {}, 'none'],
    ['a save is in flight', { save: 'running' }, 'saving'],
    ['a save finished', { save: 'done' }, 'saved'],
    ['a save was refused', { save: 'error' }, 'none'],
    ['a publish is in flight', { publish: 'running' }, 'publishing'],
    ['a publish finished', { publish: 'done' }, 'none'],
    ['a publish was refused', { publish: 'error' }, 'none'],
    [
      'a save finished and its build runs',
      { save: 'done', updating: true, building: true },
      'savedUpdating',
    ],
    [
      'a save was refused while its build still runs',
      { save: 'error', updating: true, building: true },
      'savedUpdating',
    ],
    [
      'a new save is in flight during a build',
      { save: 'running', updating: true, building: true },
      'saving',
    ],
    [
      'a publish is pressed after a save asked for a build, before the status shows it',
      { publish: 'running', building: false, updating: true },
      'waiting',
    ],
    [
      'a publish is pressed during a build',
      { publish: 'running', building: true },
      'waiting',
    ],
    [
      'a publish is pressed while a save build is still reported',
      { publish: 'running', building: true, save: 'done', updating: true },
      'waiting',
    ],
    [
      'a publish runs with no build',
      { publish: 'running', building: false, save: 'done' },
      'publishing',
    ],
    [
      'a build runs with nothing saved or published by this page',
      { building: true },
      'none',
    ],
    [
      'a save build is still reported after the save finished',
      { save: 'idle', updating: true },
      'savedUpdating',
    ],
    [
      'a save is in flight while a publish runs without a build',
      { save: 'running', publish: 'running', building: false },
      'publishing',
    ],
  ])('%s gives %s', (_name, patch, line) => {
    expect(statesOf(patch).line).toBe(line);
  });
});
