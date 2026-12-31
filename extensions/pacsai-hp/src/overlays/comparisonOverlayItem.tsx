import React, { useRef, useSyncExternalStore } from 'react';

import {
  comparisonMarkOf,
  comparisonPrior,
  isAllInOneAlone,
  pressComparison,
  subscribeComparison,
  type ComparisonMark,
} from '../arrange/comparison';
import { formatStudyDateTime } from './formatStudyDateTime';
import { BUTTON, onPress, stop, TONES, useWheelOn } from './linkOverlayItem';

/**
 * Rev 11 milestone 19, PR 3 (31 Dec 2026; docs/12 §6, B31): End compare, under the PRIOR tag of the prior beside today's,
 * and Compare, on the pane the reader is at, once the prior is off the pages (arrange/comparison.ts). In the reading
 * window alone, and only while the report's app offers it: the radcopilot mode adds it to `viewportOverlay.topRight`.
 */
export const COMPARISON_OVERLAY_ITEM_ID = 'pacsai-comparison';

/** How long a double-click takes at most. */
const DOUBLE_CLICK_MS = 500;
const PRESSES = ['pointerdown', 'mousedown', 'mouseup', 'click', 'dblclick'] as const;
/** A double-click is one press. By its second another page is up, and another pane under the pointer: it would be the
 *  active one, or made large, or the prior be back. (A pointer going down does not say that it is the second time: by
 *  where it does.) */
function secondPressIsNobodys(first: { clientX: number; clientY: number }): void {
  const isThere = (event: MouseEvent) =>
    Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) < 8;
  const drop = (event: MouseEvent) => {
    if (event.type === 'pointerdown' ? isThere(event) : event.detail >= 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  PRESSES.forEach(type => window.addEventListener(type, drop, true));
  window.setTimeout(
    () => PRESSES.forEach(type => window.removeEventListener(type, drop, true)),
    DOUBLE_CLICK_MS
  );
}
const press = onPress.bind(null, (viewportId: string, event: React.MouseEvent) => {
  secondPressIsNobodys(event);
  pressComparison(viewportId);
});

type FormatDate = (value: unknown) => string;
const titleOf = (mark: ComparisonMark, formatDate?: FormatDate): string => {
  const pages = isAllInOneAlone() ? '' : ', on every page of this case';
  if (mark === 'end') {
    return `Today's exam alone${pages}. Today's images stay as they are.`;
  }
  const prior = comparisonPrior();
  const date = prior ? formatStudyDateTime({ StudyDate: prior.StudyDate }, formatDate) : '';
  return `The prior${date ? ` of ${date}` : ''} beside today's again${pages}.`;
};

export function ComparisonButton({
  viewportId,
  element,
  formatDate,
}: {
  viewportId: string;
  element?: Element;
  formatDate?: FormatDate;
}) {
  const mark = useSyncExternalStore(subscribeComparison, () => comparisonMarkOf(viewportId));
  const button = useRef<HTMLButtonElement>(null);
  useWheelOn(button, element, mark !== null);

  if (!mark) {
    return null;
  }
  return (
    <button
      ref={button}
      type="button"
      data-cy={`comparison-${mark}`}
      title={titleOf(mark, formatDate)}
      // (nor does it make its pane the active one: Compare is of the series the reader is at)
      onPointerDown={event => event.stopPropagation()}
      onMouseDown={stop}
      onDoubleClick={stop}
      onClick={press(viewportId)}
      style={{ ...BUTTON, ...TONES.quiet, marginTop: 4 }}
    >
      {mark === 'end' ? 'End compare' : 'Compare'}
    </button>
  );
}

export const comparisonOverlayItem = {
  id: COMPARISON_OVERLAY_ITEM_ID,
  title: "The case's comparison, ended or on again",
  contentF: ({
    viewportId,
    element,
    formatters,
  }: {
    viewportId?: string;
    element?: Element;
    formatters?: { formatDate?: FormatDate };
  }) =>
    viewportId ? (
      <ComparisonButton
        viewportId={viewportId}
        element={element}
        formatDate={formatters?.formatDate}
      />
    ) : null,
};

export default comparisonOverlayItem;
