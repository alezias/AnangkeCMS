// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdMove } from './repeat-move.ts';

afterEach(() => {
  // Ends what a test left held.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
  document.body.replaceChildren();
});

/** Two rows of arrows and a button that is no arrow, and the held one pressed at (100, 200). */
function setUp() {
  document.body.innerHTML = `
    <button class="row-up" id="held"><svg></svg></button>
    <button class="row-up" id="other"><span></span></button>
    <button class="row-down" id="down"></button>
    <button id="plain"></button>`;
  const byId = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const presses = { held: vi.fn(), other: vi.fn(), down: vi.fn() };
  byId('held').addEventListener('click', presses.held);
  byId('other').addEventListener('click', presses.other);
  byId('down').addEventListener('click', presses.down);
  holdMove(byId('held'), at('click'));
  return { byId, presses };
}

function at(type: string, x = 100, y = 200, button = 0): MouseEvent {
  return new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button,
  });
}

/** A press of the pointer on an element, as the browser sends it. Returns the mousedown. */
function press(target: Element, x = 100, y = 200): MouseEvent {
  target.dispatchEvent(at('pointerdown', x, y));
  const down = at('mousedown', x, y);
  target.dispatchEvent(down);
  target.dispatchEvent(at('click', x, y));
  return down;
}

describe('holdMove', () => {
  it.each([
    ['the same arrow of another row', 'other', 100, 200],
    ['the other arrow', 'down', 100, 200],
    ['3 px away', 'other', 103, 200],
  ])('presses the held arrow for a press on %s', (_name, id, x, y) => {
    const { byId, presses } = setUp();
    const down = press(byId(id), x, y);
    expect(presses.held).toHaveBeenCalledTimes(1);
    expect(presses.other).not.toHaveBeenCalled();
    expect(presses.down).not.toHaveBeenCalled();
    // The focus is not taken to the arrow that was pressed.
    expect(down.defaultPrevented).toBe(true);
  });

  it('takes a press inside an arrow, and holds on for the next one', () => {
    const { byId, presses } = setUp();
    press(byId('other').firstElementChild as Element);
    press(byId('other'));
    expect(presses.held).toHaveBeenCalledTimes(2);
    expect(presses.other).not.toHaveBeenCalled();
  });

  it('lets a press on the held arrow itself through', () => {
    const { byId, presses } = setUp();
    const down = press(byId('held').firstElementChild as Element);
    expect(down.defaultPrevented).toBe(false);
    expect(presses.held).toHaveBeenCalledTimes(1);
    press(byId('other'));
    expect(presses.held).toHaveBeenCalledTimes(2);
  });

  it('keeps holding when the pointer is reported within 3 px', () => {
    const { byId, presses } = setUp();
    document.body.dispatchEvent(at('pointermove', 102, 202));
    press(byId('other'));
    expect(presses.held).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a wheel', () => new WheelEvent('wheel', { bubbles: true })],
    ['a key', () => new KeyboardEvent('keydown', { bubbles: true })],
    [
      'a cancelled pointer',
      () => new Event('pointercancel', { bubbles: true }),
    ],
    ['a movement of 4 px', () => at('pointermove', 104, 200)],
    ['a press elsewhere', () => at('pointerdown', 100, 204)],
    ['a press with another button', () => at('pointerdown', 100, 200, 2)],
  ])('is ended by %s', (_name, event) => {
    const { byId, presses } = setUp();
    document.body.dispatchEvent(event());
    press(byId('other'));
    expect(presses.other).toHaveBeenCalledTimes(1);
    expect(presses.held).not.toHaveBeenCalled();
  });

  it('is ended by a click on something that is no arrow, at the same point', () => {
    const { byId, presses } = setUp();
    press(byId('plain'));
    press(byId('other'));
    expect(presses.other).toHaveBeenCalledTimes(1);
    expect(presses.held).not.toHaveBeenCalled();
  });

  it('is ended by a click far away that no press came before', () => {
    const { byId, presses } = setUp();
    byId('other').dispatchEvent(at('click', 100, 240));
    press(byId('other'));
    expect(presses.other).toHaveBeenCalledTimes(2);
    expect(presses.held).not.toHaveBeenCalled();
  });

  it('is ended when the held arrow is gone', () => {
    const { byId, presses } = setUp();
    byId('held').remove();
    press(byId('other'));
    expect(presses.other).toHaveBeenCalledTimes(1);
    expect(presses.held).not.toHaveBeenCalled();
  });

  it('does nothing when the held arrow is disabled', () => {
    const { byId, presses } = setUp();
    byId('held').disabled = true;
    press(byId('other'));
    press(byId('other'));
    expect(presses.other).not.toHaveBeenCalled();
    expect(presses.held).not.toHaveBeenCalled();
  });

  it('holds only the arrow of the last move', () => {
    const { byId, presses } = setUp();
    holdMove(byId('down'), at('click', 300, 200));
    press(byId('other'), 300);
    expect(presses.down).toHaveBeenCalledTimes(1);
    expect(presses.held).not.toHaveBeenCalled();
  });
});
