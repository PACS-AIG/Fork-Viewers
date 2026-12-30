/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): Alt held while a linked pane is rolled moves that pane alone, and the
 * link goes on from there (./followSynchronizer sawScroll). With Alt the viewer's wheel does nothing, so the turn is
 * handed on without it: it rolls and coasts as any other. The pane is alone until the reader does something else, or it
 * has come to rest.
 */
import { linkMarkOf, stopRolling } from './paneLink';

/** A coast begins, and goes on from image to image, well within this. */
const REST_MS = 1000;
let alone: { viewportId: string; until: number } | null = null;
/** Asked as a pane goes to another image: is that the reader's roll of it by itself? */
export function isRolledAlone(viewportId: string): boolean {
  const is = alone?.viewportId === viewportId && Date.now() < alone.until;
  alone = is ? { viewportId, until: Date.now() + REST_MS } : alone;
  return is;
}

/** The reader does something else: the pane is no longer alone. Nor does it roll on after a flick: it would take the others
 *  along. */
function endAlone(): void {
  if (alone) {
    alone = null;
    stopRolling();
  }
}

/** The turns handed on, not to be taken again. */
const handedOn = new WeakSet<Event>();
/** Alt let go of after a roll is no press of it: on Windows the browser would put its own menu in focus. */
let used = false;

/** A turn of the wheel again, for another place in the page; without Alt unless that is passed on. */
export function wheelAgain(e: WheelEvent, altKey = false): WheelEvent {
  const { wheelDeltaX, wheelDeltaY } = e as WheelEvent & {
    wheelDeltaX?: number;
    wheelDeltaY?: number;
  };
  const turn: WheelEventInit & { wheelDeltaX?: number; wheelDeltaY?: number } = {
    deltaX: e.deltaX,
    deltaY: e.deltaY,
    deltaZ: e.deltaZ,
    deltaMode: e.deltaMode,
    clientX: e.clientX,
    clientY: e.clientY,
    screenX: e.screenX,
    screenY: e.screenY,
    buttons: e.buttons,
    altKey,
    bubbles: true,
    cancelable: true,
    // (cornerstone goes by these where the browser has them, and Chrome gives one made here their opposite)
    wheelDeltaX,
    wheelDeltaY,
  };
  return new WheelEvent('wheel', turn);
}

export function onPaneWheel(e: WheelEvent, viewportId: string): void {
  if (handedOn.has(e)) {
    return;
  }
  const goesAlone = e.altKey && linkMarkOf(viewportId) !== null;
  if (!goesAlone || alone?.viewportId !== viewportId) {
    endAlone();
  }
  if (!goesAlone) {
    return;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  alone = { viewportId, until: Date.now() + REST_MS };
  used = true;
  const turn = wheelAgain(e);
  handedOn.add(turn);
  (e.target ?? e.currentTarget)?.dispatchEvent(turn);
}

const onKey = (e: KeyboardEvent) => {
  if (e.key !== 'Alt') {
    endAlone();
    return;
  }
  if (used) {
    e.preventDefault();
    used = e.type !== 'keyup';
  }
};

/** A pane's wheel, from when it comes up. */
export function listenToPane(element: HTMLElement, viewportIdOf: () => string | undefined): void {
  element.addEventListener(
    'wheel',
    e => {
      const viewportId = viewportIdOf();
      if (viewportId) {
        onPaneWheel(e, viewportId);
      }
    },
    { capture: true, passive: false }
  );
}

let watching = false;
/** What ends a roll alone, on the whole page. */
export function watchRollAlone(): void {
  if (watching || typeof document === 'undefined') {
    return;
  }
  watching = true;
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('keyup', onKey, true);
  document.addEventListener('pointerdown', endAlone, true);
}
