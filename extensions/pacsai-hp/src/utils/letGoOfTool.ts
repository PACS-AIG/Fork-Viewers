/**
 * Rev 11 milestone 19 (28 Dec 2026): a measurement half drawn is given up as the images are put back (Return, Back).
 *
 * A line can be drawn click then click. Its pane taken away between the two, the tool waited for the second one for
 * good, and Cornerstone gives the mouse to nothing else meanwhile: no roll, no window and no other line in any pane,
 * until the page was loaded again.
 */
import { eventTarget, getEnabledElements } from '@cornerstonejs/core';
import { annotation, cancelActiveManipulations, Enums, state } from '@cornerstonejs/tools';

export const isToolInUse = (): boolean => state?.isInteractingWithTool === true;

export default function letGoOfTool(): void {
  if (!isToolInUse()) {
    return;
  }
  // (a new one is told as finished where it was let go, and is taken out; one being changed stays as it is by now)
  const halfDrawn: string[] = [];
  const onDone = (e: Event) => {
    halfDrawn.push((e as CustomEvent).detail?.annotation?.annotationUID);
  };
  const done = Enums.Events.ANNOTATION_COMPLETED;
  eventTarget.addEventListener(done, onDone);
  try {
    getEnabledElements().forEach(({ viewport }) => cancelActiveManipulations(viewport.element));
  } finally {
    eventTarget.removeEventListener(done, onDone);
  }
  halfDrawn.filter(Boolean).forEach(uid => annotation.state.removeAnnotation(uid));
}
