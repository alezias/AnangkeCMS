// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cardOf,
  PULSE_ATTRIBUTE,
  PULSE_MS,
  pulseArrival,
} from './arrival-pulse.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

/** A card in the page. */
function card(): HTMLElement {
  const element = document.createElement('div');
  document.body.append(element);
  return element;
}

describe('pulseArrival', () => {
  it('sets the wash for 1.4 s, and takes it off then', () => {
    expect(PULSE_MS).toBe(1400);
    expect(PULSE_ATTRIBUTE).toBe('data-arrival');
    const element = card();
    pulseArrival(element);
    expect(element.hasAttribute('data-arrival')).toBe(true);
    vi.advanceTimersByTime(1399);
    expect(element.hasAttribute('data-arrival')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(element.hasAttribute('data-arrival')).toBe(false);
  });

  it('starts again when the card is pulsed while it shows the wash, and ends 1.4 s after the last one', () => {
    const element = card();
    const attributes: boolean[] = [];
    pulseArrival(element);
    vi.advanceTimersByTime(300);
    const remove = vi.spyOn(element, 'removeAttribute');
    pulseArrival(element);
    // The wash was taken off and put on again, so the browser starts the fade again.
    expect(remove).toHaveBeenCalledWith('data-arrival');
    attributes.push(element.hasAttribute('data-arrival'));
    vi.advanceTimersByTime(1399);
    attributes.push(element.hasAttribute('data-arrival'));
    vi.advanceTimersByTime(1);
    attributes.push(element.hasAttribute('data-arrival'));
    expect(attributes).toStrictEqual([true, true, false]);
  });

  it('does not start again for a card that is not showing the wash', () => {
    const element = card();
    const remove = vi.spyOn(element, 'removeAttribute');
    pulseArrival(element);
    expect(remove).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1400);
    expect(remove).toHaveBeenCalledOnce();
  });

  it('pulses two cards on their own clocks', () => {
    const first = card();
    const second = card();
    pulseArrival(first);
    vi.advanceTimersByTime(200);
    pulseArrival(second);
    vi.advanceTimersByTime(1200);
    expect(first.hasAttribute('data-arrival')).toBe(false);
    expect(second.hasAttribute('data-arrival')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(second.hasAttribute('data-arrival')).toBe(false);
  });

  it('touches nothing but the one attribute', () => {
    const element = card();
    element.setAttribute('class', 'field');
    element.tabIndex = -1;
    const focused = document.createElement('input');
    document.body.append(focused);
    focused.focus();
    pulseArrival(element);
    expect(element.getAttributeNames().sort()).toStrictEqual([
      'class',
      'data-arrival',
      'tabindex',
    ]);
    expect(document.activeElement).toBe(focused);
  });
});

describe('cardOf', () => {
  it.each([
    ['.field', 'div', 'field'],
    ['details', 'details', ''],
    ['fieldset', 'fieldset', ''],
    ['.list-row', 'div', 'list-row'],
  ])('is the nearest %s above a control', (_name, tag, className) => {
    const outer = document.createElement('section');
    const container = document.createElement(tag);
    if (className !== '') container.className = className;
    const input = document.createElement('input');
    container.append(input);
    outer.append(container);
    expect(cardOf(input)).toBe(container);
  });

  it('is the nearest card, not the outer one', () => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const field = document.createElement('div');
    field.className = 'field';
    const input = document.createElement('input');
    field.append(input);
    row.append(field);
    expect(cardOf(input)).toBe(field);
    expect(cardOf(field)).toBe(field);
  });

  it('is null for a control in no card', () => {
    const input = document.createElement('input');
    document.body.append(input);
    expect(cardOf(input)).toBeNull();
  });
});
