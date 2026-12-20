import { act, fireEvent } from '@testing-library/react';
import type { RsFindingEvidence } from './rsContract';
import type { RsController, RsSnapshot } from './rsController';
import {
  BAR_PX,
  ISLAND_MIN_PX,
  PANE_MIN_PX,
  createRsHost,
  inReportEditor,
  isTyping,
  paneHeightPx,
} from './rsHost';
import { makeEvidence, makeInbox, makeReport, makeVersions } from './testDocs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeController(initial: Partial<RsSnapshot> = {}) {
  let state: RsSnapshot = {
    phase: 'ready',
    reason: null,
    docs: {
      report: makeReport(),
      versions: makeVersions(),
      inbox: makeInbox(),
      evidence: makeEvidence(),
    },
    selection: null,
    copilotOpen: false,
    tab: 'draft',
    collapsed: false,
    busy: false,
    notice: null,
    canRetry: false,
    ...initial,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<RsSnapshot>) => {
    state = { ...state, ...patch };
    listeners.forEach(l => l());
  };
  const c = {
    getSnapshot: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    toggleCopilot: jest.fn(() => {
      set({ copilotOpen: !state.copilotOpen });
      return true;
    }),
    openCopilot: jest.fn(() => {
      set({ copilotOpen: true });
      return true;
    }),
    closeCopilot: jest.fn(() => set({ copilotOpen: false })),
    select: jest.fn((id: string) =>
      set({ selection: { entryId: 'F1', passageId: id, sentenceId: 's-liver' } })
    ),
    moveSelection: jest.fn(),
    setTab: jest.fn((tab: RsSnapshot['tab']) => set({ tab })),
    setCollapsed: jest.fn((collapsed: boolean) => set({ collapsed })),
    accept: jest.fn(async () => {}),
    reject: jest.fn(async () => {}),
    undo: jest.fn(async () => {}),
    retry: jest.fn(async () => {}),
    dismissNotice: jest.fn(),
    harnessState: () => ({}),
    enter: jest.fn(),
    leave: jest.fn(),
  };
  return { controller: c as unknown as RsController & typeof c, set };
}

function column() {
  const col = document.createElement('section');
  col.setAttribute('data-pacsai-reading-column', '');
  const island = document.createElement('div');
  island.setAttribute('data-pacsai-reading-island', '');
  const editor = document.createElement('div');
  editor.setAttribute('contenteditable', 'true');
  const islandButton = document.createElement('button');
  island.append(editor, islandButton);
  col.append(island);
  document.body.append(col);
  col.getBoundingClientRect = () => ({
    height: 1000,
    width: 600,
    top: 0,
    left: 0,
    right: 600,
    bottom: 1000,
    x: 0,
    y: 0,
    toJSON() {},
  });
  return { col, island, editor, islandButton };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the pane in the report column (RS-36)', () => {
  it('sizes the pane: nothing for a study not served, its bar folded or not ready, a share of the column open', () => {
    expect(paneHeightPx({ phase: 'not_served', collapsed: false }, 1000)).toBe(0);
    expect(paneHeightPx({ phase: 'idle', collapsed: false }, 1000)).toBe(0);
    expect(paneHeightPx({ phase: 'loading', collapsed: false }, 1000)).toBe(BAR_PX);
    expect(paneHeightPx({ phase: 'ready', collapsed: true }, 1000)).toBe(BAR_PX);
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 1000)).toBe(450);
    // At least PANE_MIN_PX, and the island keeps ISLAND_MIN_PX.
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 300)).toBe(300 - ISLAND_MIN_PX);
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 420)).toBe(PANE_MIN_PX);
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 100)).toBe(BAR_PX);
  });

  it('tells typing and the report editor apart from a command', () => {
    const { editor, islandButton } = column();
    const input = document.createElement('input');
    document.body.append(input);
    expect(isTyping(input)).toBe(true);
    expect(isTyping(editor)).toBe(true);
    expect(isTyping(document.body)).toBe(false);
    expect(inReportEditor(islandButton)).toBe(true);
    expect(inReportEditor(document.body)).toBe(false);
    const portal = document.createElement('div');
    portal.setAttribute('data-pacs-island-portal-host', '');
    const inPortal = document.createElement('span');
    portal.append(inPortal);
    document.body.append(portal);
    expect(inReportEditor(inPortal)).toBe(true);
  });

  it("mounts the pane as the column's first child and tells the dock its height, for the island to start below", () => {
    const { col } = column();
    const { controller } = fakeController();
    const setInset = jest.fn();
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({ win: window, column: col, controller, setInset, review: true });
    });
    expect(col.firstElementChild).toBe(host!.element);
    expect(host!.element.getAttribute('aria-label')).toBe('CT analysis');
    expect(host!.element.style.height).toBe('450px');
    expect(setInset).toHaveBeenLastCalledWith(450);
    expect(host!.element.querySelector('[data-rs-draft]')).not.toBeNull();
    act(() => {
      controller.setCollapsed(true);
    });
    expect(host!.element.style.height).toBe(`${BAR_PX}px`);
    expect(setInset).toHaveBeenLastCalledWith(BAR_PX);
    act(() => host!.destroy());
    expect(col.querySelector('[data-pacsai-rs-pane]')).toBeNull();
    expect(setInset).toHaveBeenLastCalledWith(0);
  });

  it('gives a study the reading system does not serve no pane at all', () => {
    const { col } = column();
    const { controller } = fakeController({ phase: 'not_served', docs: null });
    const setInset = jest.fn();
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({ win: window, column: col, controller, setInset, review: true });
    });
    expect(setInset).toHaveBeenLastCalledWith(0);
    expect(host!.element.style.display).toBe('none');
    act(() => host!.destroy());
  });

  it('opens and closes the Copilot on K, never while typing or in the report editor, and closes it on Escape', () => {
    const { col, editor, islandButton } = column();
    const { controller } = fakeController();
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({
        win: window,
        column: col,
        controller,
        setInset: () => {},
        review: true,
      });
    });
    act(() => {
      fireEvent.keyDown(document.body, { key: 'k' });
    });
    expect(controller.toggleCopilot).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().copilotOpen).toBe(true);
    act(() => {
      fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(controller.closeCopilot).toHaveBeenCalled();
    expect(controller.getSnapshot().copilotOpen).toBe(false);
    act(() => {
      fireEvent.keyDown(editor, { key: 'k' });
      fireEvent.keyDown(islandButton, { key: 'k' });
      fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
      fireEvent.keyDown(document.body, { key: 'k', repeat: true });
    });
    expect(controller.toggleCopilot).toHaveBeenCalledTimes(1);
    act(() => host!.destroy());
    act(() => {
      fireEvent.keyDown(document.body, { key: 'k' });
    });
    expect(controller.toggleCopilot).toHaveBeenCalledTimes(1);
  });

  it('renders the draft: a click selects and opens nothing, the inbox shows the preview with Accept and Reject', () => {
    const { col } = column();
    const inbox = makeInbox({
      entries: [
        {
          id: 'inbox-1',
          kind: 'update',
          entryIds: ['F1'],
          updates: ['u-1'],
          claims: [],
          summary: 'diameter 12 -> 14 mm',
          preview: [
            {
              passageId: 'p-liver',
              section: 'liver_and_biliary',
              before: 'old line',
              after: 'changed line',
            },
          ],
          acceptable: true,
        },
      ],
    });
    const { controller, set } = fakeController();
    set({
      docs: { report: makeReport(), versions: makeVersions(), inbox, evidence: makeEvidence() },
    });
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({
        win: window,
        column: col,
        controller,
        setInset: () => {},
        review: true,
      });
    });
    const sentence = col.querySelector('[data-rs-passage="p-liver"]') as HTMLElement;
    act(() => {
      fireEvent.click(sentence);
    });
    expect(controller.select).toHaveBeenCalledWith('p-liver');
    expect(col.querySelector('[data-rs-copilot]')).toBeNull();
    expect(col.querySelector('[data-rs-inbox-count]')?.getAttribute('data-rs-inbox-count')).toBe(
      '1'
    );
    act(() => {
      fireEvent.keyDown(sentence, { key: 'Enter' });
    });
    expect(controller.openCopilot).toHaveBeenCalled();
    expect(col.querySelector('[data-rs-copilot="F1"]')).not.toBeNull();
    act(() => {
      controller.setTab('inbox');
    });
    expect(col.querySelector('[data-rs-change="p-liver"] [data-rs-after]')?.textContent).toBe(
      'changed line'
    );
    act(() => {
      fireEvent.click(col.querySelector('[data-rs-accept="inbox-1"]') as HTMLElement);
      fireEvent.click(col.querySelector('[data-rs-reject="inbox-1"]') as HTMLElement);
    });
    expect(controller.accept).toHaveBeenCalledWith('inbox-1');
    expect(controller.reject).toHaveBeenCalledWith('inbox-1');
    act(() => host!.destroy());
  });
});

const HELD: RsFindingEvidence['referenceCaseStrip'] = {
  state: 'held',
  reason: 'qualified_characterizer',
  display: 'Reference cases: 4 public cases of this class',
};

/** Documents with every review part to show: a draft status line (its Impression incomplete) and an inbox entry. */
function reviewDocs(): NonNullable<RsSnapshot['docs']> {
  const report = makeReport();
  report.chrome = {
    ...report.chrome,
    impression: { ...report.chrome.impression, complete: false },
  };
  const inbox = makeInbox({
    entries: [
      {
        id: 'inbox-1',
        kind: 'update',
        entryIds: ['F1'],
        updates: ['u-1'],
        claims: [],
        summary: 'diameter 12 -> 14 mm',
        preview: [
          {
            passageId: 'p-liver',
            section: 'liver_and_biliary',
            before: 'old line',
            after: 'changed line',
          },
        ],
        acceptable: true,
      },
    ],
  });
  return { report, versions: makeVersions(), inbox, evidence: makeEvidence() };
}

/** The bar's and the body's parts that belong to the draft's review surfaces. */
const REVIEW_PARTS = [
  '[data-rs-published]',
  '[data-rs-inbox-count]',
  '[data-rs-change-count]',
  '[data-rs-copilot-toggle]',
  '[data-rs-chrome]',
  '[data-rs-draft]',
  '[data-rs-tab="draft"]',
  '[data-rs-tab="inbox"]',
  '[data-rs-tab="changes"]',
  '[data-rs-copilot]',
];

describe("the pane without the draft's review surfaces (PACSAI_READING_SYSTEM_REVIEW unset; WeiWei, 20 Dec 2026)", () => {
  it('sizes a pane that has nothing to open as its bar', () => {
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 1000, false)).toBe(BAR_PX);
    expect(paneHeightPx({ phase: 'ready', collapsed: false }, 1000, true)).toBe(450);
    expect(paneHeightPx({ phase: 'loading', collapsed: false }, 1000, false)).toBe(BAR_PX);
    expect(paneHeightPx({ phase: 'not_served', collapsed: false }, 1000, false)).toBe(0);
  });

  it('shows these documents, switched on, with the draft revision, its counts, its status line and the Copilot', () => {
    // The control for the tests below: the same documents have every review part to hide.
    const { col } = column();
    const { controller } = fakeController({ docs: reviewDocs() });
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({
        win: window,
        column: col,
        controller,
        setInset: () => {},
        review: true,
      });
    });
    for (const part of REVIEW_PARTS.filter(p => p !== '[data-rs-copilot]')) {
      expect([part, col.querySelector(part) !== null]).toEqual([part, true]);
    }
    expect(col.querySelector('.prs-spacer')?.textContent).toBe('Impression incomplete');
    act(() => host!.destroy());
  });

  it('keeps the bar to "CT analysis": no draft revision, counts, status line or Copilot; the title opens nothing', () => {
    const { col } = column();
    const { controller, set } = fakeController({ docs: reviewDocs() });
    const setInset = jest.fn();
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({ win: window, column: col, controller, setInset, review: false });
    });
    for (const part of [...REVIEW_PARTS, '[role="tab"]', '.prs-body', '[data-rs-collapse]']) {
      expect([part, col.querySelector(part) === null]).toEqual([part, true]);
    }
    const title = col.querySelector('[data-rs-title]') as HTMLElement;
    expect(title.tagName).toBe('SPAN');
    expect(col.querySelector('[data-rs-bar]')?.textContent).toBe('CT analysis');
    // The pane is its bar, the island has the rest.
    expect(host!.element.style.height).toBe(`${BAR_PX}px`);
    expect(setInset).toHaveBeenLastCalledWith(BAR_PX);
    act(() => {
      fireEvent.click(title);
    });
    expect(controller.setCollapsed).not.toHaveBeenCalled();
    // Loading, or not to be had, the bar still says so.
    act(() => set({ phase: 'loading' }));
    expect(col.querySelector('.prs-spacer')?.textContent).toBe('Loading…');
    act(() => set({ phase: 'refused', reason: 'Not served for this study.' }));
    expect(col.querySelector('.prs-spacer')?.textContent).toBe('Not served for this study.');
    expect(col.querySelector('[data-rs-collapse]')).toBeNull();
    act(() => host!.destroy());
  });

  it('takes no key: K opens nothing and Escape passes on', () => {
    const { col } = column();
    const { controller, set } = fakeController();
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({
        win: window,
        column: col,
        controller,
        setInset: () => {},
        review: false,
      });
    });
    let passed = false;
    act(() => {
      passed = fireEvent.keyDown(document.body, { key: 'k' });
    });
    expect(passed).toBe(true);
    expect(controller.toggleCopilot).not.toHaveBeenCalled();
    act(() => set({ copilotOpen: true }));
    act(() => {
      passed = fireEvent.keyDown(document.body, { key: 'Escape' });
    });
    expect(passed).toBe(true);
    expect(controller.closeCopilot).not.toHaveBeenCalled();
    act(() => host!.destroy());
  });

  it('opens onto PathGrade, its one tab, while a finding has a held strip; never the Copilot; its bar again when the strip goes', () => {
    const evidence = makeEvidence();
    evidence.findings = [{ ...evidence.findings[0], referenceCaseStrip: HELD }];
    const { col } = column();
    const { controller, set } = fakeController({ docs: { ...reviewDocs(), evidence } });
    let host: ReturnType<typeof createRsHost>;
    act(() => {
      host = createRsHost({
        win: window,
        column: col,
        controller,
        setInset: () => {},
        review: false,
      });
    });
    expect(Array.from(col.querySelectorAll('[role="tab"]')).map(t => t.textContent)).toEqual([
      'PathGrade (1)',
    ]);
    expect(col.querySelector('[data-rs-panel]')?.getAttribute('data-rs-panel')).toBe('pathgrade');
    expect(host!.element.style.height).toBe('450px');
    act(() => set({ copilotOpen: true }));
    for (const part of REVIEW_PARTS) {
      expect([part, col.querySelector(part) === null]).toEqual([part, true]);
    }
    // The title folds the pane to its bar and opens it again.
    act(() => {
      fireEvent.click(col.querySelector('[data-rs-collapse]') as HTMLElement);
    });
    expect(controller.setCollapsed).toHaveBeenLastCalledWith(true);
    expect(host!.element.style.height).toBe(`${BAR_PX}px`);
    act(() => {
      fireEvent.click(col.querySelector('[data-rs-collapse]') as HTMLElement);
    });
    expect(host!.element.style.height).toBe('450px');
    // A new evidence view without the held strip: nothing to open, the bar alone.
    act(() => set({ docs: { ...controller.getSnapshot().docs!, evidence: makeEvidence() } }));
    expect(host!.element.style.height).toBe(`${BAR_PX}px`);
    expect(col.querySelector('[data-rs-collapse]')).toBeNull();
    expect(col.querySelector('.prs-body')).toBeNull();
    act(() => host!.destroy());
  });
});
