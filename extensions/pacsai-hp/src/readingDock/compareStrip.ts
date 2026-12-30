/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108): the words under the two panes.
 *
 * On the left what today's report says of the finding, on the right the prior report's own words with its
 * date, each size set apart as its report wrote it: no difference is worked out. Below, what is known of the
 * level, and what the reader can do: read that report, take another prior, or go back.
 *
 * It takes the images' room, never lies over them. A press keeps the focus and the caret where they are.
 */
import {
  notYetWord,
  placeLine,
  type Compared,
  type ComparedText,
  type PairShown,
} from './compareModel';

/** It has this height from the moment it shows, so that the images do not move as the words come. */
export const COMPARE_STRIP_PX = 122;

export interface CompareStripView {
  ask: Compared;
  /** Null: the images are on their way. */
  shown: PairShown | null;
  /** A pane shows another exam than it was opened with. */
  strayed: boolean;
  /** Their marks say "Link here" now. */
  linkHere: boolean;
  /** The key that returns now ("Alt+C"), or null where none does. */
  key: string | null;
}
export interface CompareStrip {
  readonly el: HTMLElement;
  /** Null: nothing is compared. */
  render: (view: CompareStripView | null) => void;
  /** The two columns under the two panes: where the panes begin, and how wide both are. */
  align: (left: number, width: number) => void;
}

const FONT = '13px/19px system-ui, -apple-system, "Segoe UI", sans-serif';
const BUTTON = {
  padding: '3px 12px',
  borderRadius: '6px',
  border: '1px solid #8AB4F8',
  background: 'transparent',
  color: '#8AB4F8',
  cursor: 'pointer',
  font: 'inherit',
  whiteSpace: 'nowrap',
};
/** The studies' own colours on the images' labels (overlays/studyRoleOverlayItem.tsx). */
const TODAYS = '#34D399';
const PRIORS = '#FBBF24';

export function createCompareStrip(
  doc: Document,
  on: { back: () => void; openReport: () => void; pickPrior: (study: string) => void }
): CompareStrip {
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    name: string,
    style: Partial<CSSStyleDeclaration>,
    ...inside: Array<Node | string>
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (name) {
      node.setAttribute(`data-pacsai-compare${name === 'strip' ? '' : `-${name}`}`, '');
    }
    Object.assign(node.style, style);
    node.append(...inside);
    return node;
  };
  const button = (name: string, label: string, title: string, run: () => void) => {
    const b = make('button', name, BUTTON, label);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', run);
    return b;
  };

  const el = make('section', 'strip', {
    position: 'fixed',
    left: '0',
    height: `${COMPARE_STRIP_PX}px`,
    display: 'none',
    flexDirection: 'column',
    boxSizing: 'border-box',
    padding: '6px 0',
    background: '#0D1218',
    borderTop: '1px solid #1B2735',
    color: '#E8EEF5',
    font: FONT,
  });
  el.setAttribute('aria-label', 'Compare this finding');
  // Its buttons are the reader's, never the viewer's hotkeys; and a press leaves the caret in the report.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    el.addEventListener(type, e => e.stopPropagation());
  }
  el.addEventListener('mousedown', e => e.preventDefault());

  const columns = make('div', 'columns', { display: 'flex', flex: '1 1 auto', minHeight: '0' });
  const foot = make('div', 'foot', {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flex: '0 0 auto',
    paddingTop: '4px',
  });
  el.append(columns, foot);

  /** The words as they stand, their sizes set apart. */
  const wordsOf = (t: ComparedText): Array<Node | string> => {
    const words = t.words ?? '';
    const out: Array<Node | string> = t.quoted ? ['“'] : [];
    let from = 0;
    for (const [a, b] of t.sizes) {
      out.push(
        words.slice(from, a),
        make('strong', 'size', { fontSize: '15px', color: '#FFFFFF' }, words.slice(a, b))
      );
      from = b;
    }
    out.push(words.slice(from), t.quoted ? '”' : '');
    return out;
  };
  const column = (name: string, title: string, colour: string, t: ComparedText) =>
    make(
      'div',
      name,
      { flex: '1 1 50%', minWidth: '0', padding: '0 14px', overflowY: 'auto' },
      make(
        'div',
        'title',
        { fontSize: '12px', lineHeight: '17px' },
        make(
          'span',
          '',
          { color: colour, fontWeight: '600', letterSpacing: '0.04em' },
          [title, t.section].filter(Boolean).join(' · ')
        ),
        ...(t.note ? [make('span', 'note', { color: '#A7B3C2' }, ` · ${t.note}`)] : [])
      ),
      ...(t.words ? [make('div', 'words', { whiteSpace: 'pre-line' }, ...wordsOf(t))] : [])
    );

  // ---- the other priors, over the images while the reader chooses ----
  let menu: HTMLElement | null = null;
  const closeMenu = () => {
    menu?.remove();
    menu = null;
    doc.removeEventListener('pointerdown', onOutside, true);
    doc.removeEventListener('keydown', onEscape, true);
  };
  function onOutside(e: Event) {
    if (!(e.target instanceof Node && el.contains(e.target))) {
      closeMenu();
    }
  }
  /** (The focus is still in the report: a press here leaves it there.) */
  function onEscape(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  }
  const openMenu = (ask: Compared) => {
    menu = make('div', 'priors', {
      position: 'absolute',
      right: '14px',
      bottom: '40px',
      maxWidth: '420px',
      maxHeight: '260px',
      overflowY: 'auto',
      padding: '4px',
      borderRadius: '6px',
      border: `1px solid ${PRIORS}`,
      background: '#0A0F16',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.6)',
    });
    menu.setAttribute('role', 'menu');
    menu.append(
      ...ask.others.map(o => {
        const b = button('other', `${o.date} · ${o.exam}`, o.exam, () => {
          closeMenu();
          on.pickPrior(o.studyInstanceUid);
        });
        b.setAttribute('role', 'menuitem');
        Object.assign(b.style, {
          display: 'block',
          width: '100%',
          border: 'none',
          color: '#E8EEF5',
          textAlign: 'left',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        });
        return b;
      })
    );
    el.append(menu);
    doc.addEventListener('pointerdown', onOutside, true);
    doc.addEventListener('keydown', onEscape, true);
  };

  let drawn = '';
  let place: HTMLElement | null = null;
  const say = (line: string): void => {
    if (place && place.textContent !== line) {
      place.textContent = line;
      place.title = line;
    }
  };
  const render = (view: CompareStripView | null): void => {
    el.style.display = view ? 'flex' : 'none';
    const line = view ? placeLine(view.shown, view.strayed, view.linkHere) : '';
    // (the panes' marks change that line alone: the words stay as the reader has scrolled them)
    const next = JSON.stringify(view && { ...view, linkHere: null });
    if (next === drawn) {
      say(line);
      return;
    }
    drawn = next;
    closeMenu();
    if (!view) {
      columns.replaceChildren();
      foot.replaceChildren();
      return;
    }
    const { ask, shown, key } = view;
    // Its date, and that what stands above is not that exam while it is not.
    const notYet = notYetWord(shown);
    const date = `${ask.prior.date.toUpperCase()}${notYet ? ` (${notYet})` : ''}`;
    columns.replaceChildren(
      column('today', 'TODAY', TODAYS, ask.today),
      column('prior', date, PRIORS, ask.prior)
    );
    place = make('span', 'place', {
      flex: '1 1 0',
      minWidth: '0',
      maxHeight: '30px',
      padding: '0 14px',
      color: '#A7B3C2',
      fontSize: '12px',
      lineHeight: '15px',
      overflow: 'hidden',
    });
    place.setAttribute('role', 'status');
    say(line);
    const back = button(
      'return',
      key ? `Return ${key}` : 'Return',
      'Back to the images as they were. Or say “return”.',
      on.back
    );
    Object.assign(back.style, {
      background: '#8AB4F8',
      color: '#0D1218',
      fontWeight: '600',
      marginRight: '14px',
    });
    foot.replaceChildren(
      place,
      ...(ask.prior.report
        ? [button('report', 'Open report', `Read that report: ${ask.prior.exam}`, on.openReport)]
        : []),
      ...(ask.others.length
        ? [
            button('priors-open', 'Other prior ▾', 'Compare with another earlier exam', () =>
              menu ? closeMenu() : openMenu(ask)
            ),
          ]
        : []),
      back
    );
  };

  return {
    el,
    render,
    align: (left, width) => {
      el.style.paddingLeft = `${Math.max(0, Math.round(left))}px`;
      columns.style.width = foot.style.width = width > 0 ? `${Math.round(width)}px` : '';
    },
  };
}
