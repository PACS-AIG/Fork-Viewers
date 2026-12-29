import React, { useEffect, useRef, useSyncExternalStore } from 'react';

import { linkMarkOf, pressLink, subscribeLinks, type LinkMark } from '../sync/paneLink';
import { wheelAgain } from '../sync/rollAlone';

/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): the mark on a pane that is linked with another exam's, under its
 * CURRENT or PRIOR tag. It says how the two roll together, and pressed it ends that link, or makes one from where they
 * stand (sync/paneLink.ts). In the reading window alone, and only while the report's app offers it: the radcopilot mode
 * adds it to `viewportOverlay.topRight`.
 *
 * "≈" is "about", and "Link here" is what to press next: the words carry the meaning, not the colour.
 */
export const LINK_OVERLAY_ITEM_ID = 'pacsai-link-mark';

const IN_ONE_GO = 'Or hold Alt and roll one to line it up in one go.';
const BY_ABOUT = 'The two roll together, at about the same level. Press to roll each alone.';
const MARKS: Readonly<Record<LinkMark, { text: string; title: string; tone: Tone }>> = {
  about: { text: '≈ Linked', title: `${BY_ABOUT} ${IN_ONE_GO}`, tone: 'quiet' },
  'about-only': { text: '≈ Linked', title: BY_ABOUT, tone: 'quiet' },
  here: {
    text: 'Linked',
    title: `The two roll together from where you lined them up. Press to roll each alone. ${IN_ONE_GO}`,
    tone: 'on',
  },
  ended: {
    text: 'Ends here',
    title:
      'This scan ends here and the other goes on. They are together again when it comes back. Press to roll each alone.',
    tone: 'end',
  },
  apart: {
    text: 'Link here',
    title:
      'Each rolls alone. Roll them to the same place, then press: they roll together from there.',
    tone: 'next',
  },
  'apart-about': {
    text: 'Link',
    title: 'Each rolls alone. Press to roll them together again, at about the same level.',
    tone: 'next',
  },
};

type Tone = 'quiet' | 'on' | 'end' | 'next';
const CLEAR = 'rgba(0, 0, 0, 0.55)';
const CYAN = '#5FD0F5';
const TONES: Readonly<Record<Tone, React.CSSProperties>> = {
  quiet: { background: CLEAR, borderColor: '#6B8AA5', color: '#CFE3F3' },
  on: { background: CLEAR, borderColor: CYAN, color: CYAN },
  end: { background: CLEAR, borderColor: '#FBBF24', color: '#FBBF24' },
  next: { background: CYAN, borderColor: CYAN, color: '#04121C' },
};

const Chain = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    style={{ flex: '0 0 auto' }}
  >
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </svg>
);

const stop = (event: React.SyntheticEvent) => {
  // the press is no tool's on the image beneath, and leaves the caret in the report
  event.preventDefault();
  event.stopPropagation();
};

export function LinkMarkButton({ viewportId, element }: { viewportId: string; element?: Element }) {
  const mark = useSyncExternalStore(subscribeLinks, () => linkMarkOf(viewportId));
  const button = useRef<HTMLButtonElement>(null);
  const shown = mark !== null;

  // Pressed, the next thing is to roll, with the pointer still on it: the mark hands the wheel to its pane.
  useEffect(() => {
    const el = button.current;
    if (!shown || !el || !element) {
      return;
    }
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      element.dispatchEvent(wheelAgain(e, e.altKey));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [element, shown]);

  if (!mark) {
    return null;
  }
  const { text, title, tone } = MARKS[mark];
  return (
    <button
      ref={button}
      type="button"
      data-cy="link-mark"
      data-link={mark}
      title={title}
      onMouseDown={stop}
      onDoubleClick={stop}
      onClick={event => {
        stop(event);
        // (a double-click is one press: its second would line up what the reader has not)
        if (event.detail < 2) {
          pressLink(viewportId);
        }
      }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        marginTop: 4,
        padding: '1px 7px',
        borderRadius: 4,
        borderWidth: 1,
        borderStyle: 'solid',
        font: 'inherit',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        cursor: 'pointer',
        // The overlay corner is pointer-events:none, and the minimap's strip (z 20) can lie over it: as the PRIOR tag.
        pointerEvents: 'auto',
        position: 'relative',
        zIndex: 30,
        ...TONES[tone],
      }}
    >
      <Chain />
      {text}
    </button>
  );
}

export const linkOverlayItem = {
  id: LINK_OVERLAY_ITEM_ID,
  title: 'How this pane is linked with another exam',
  contentF: ({ viewportId, element }: { viewportId?: string; element?: Element }) =>
    viewportId ? (
      <LinkMarkButton
        viewportId={viewportId}
        element={element}
      />
    ) : null,
};

export default linkOverlayItem;
