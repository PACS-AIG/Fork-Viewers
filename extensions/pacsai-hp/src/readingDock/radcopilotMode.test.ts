/**
 * The radcopilot mode (modes/radcopilot/src/index.ts) is longitudinal's own
 * factory plus the reading dock. Longitudinal is stood in by a fake made of
 * sentinels, so the test can say exactly what is longitudinal's (the same
 * objects) and what the mode adds.
 */
const mockCalls: string[] = [];
const mockStopLinkTool = jest.fn();
const mockBase = {
  id: '@ohif/mode-longitudinal',
  routeName: 'viewer',
  displayName: 'Basic Viewer',
  hangingProtocol: ['@pacsai/compareCT', 'default'],
  sopClassHandlers: ['handler-a', 'handler-b'],
  extensions: { '@ohif/extension-default': '^3.0.0' },
  isValidMode: () => ({ valid: true }),
  hotkeys: [{ commandName: 'setCtWindowLevel', keys: ['1'] }],
  routes: [
    {
      path: 'longitudinal',
      layoutTemplate: () => ({
        id: '@ohif/extension-default.layoutTemplateModule.viewerLayout',
        props: { leftPanels: ['tracked-series'], rightPanels: ['study-info'], rightPanelClosed: true },
      }),
    },
  ],
  onModeEnter: jest.fn(function (this: unknown) {
    mockCalls.push(`base.enter this=${(this as { id?: string })?.id}`);
  }),
  onModeExit: jest.fn(() => {
    mockCalls.push('base.exit');
  }),
};

jest.mock('@ohif/mode-longitudinal', () => ({
  __esModule: true,
  default: {
    modeFactory: jest.fn(() => mockBase),
    extensionDependencies: { '@ohif/extension-default': '^3.0.0', '@ohif/extension-pacsai-hp': '^3.0.0' },
  },
}));
// The mode turns measurement-tracking's prompts off through this customization (trackingPrompts.ts).
jest.mock('@ohif/extension-measurement-tracking', () => ({
  TRACKING_PROMPTS_CUSTOMIZATION: jest.requireActual(
    '../../../measurement-tracking/src/contexts/TrackedMeasurementsContext/trackingPrompts'
  ).TRACKING_PROMPTS_CUSTOMIZATION,
}));
jest.mock('@ohif/extension-pacsai-hp', () => ({
  ...jest.requireActual('./session'),
  // RS-36: the CT reading system's pane (off here: no PACSAI_READING_SYSTEM_API).
  ...jest.requireActual('../readingSystem/session'),
  ...jest.requireActual('./islandLoader'),
  READING_MODES: jest.requireActual('./dockModel').READING_MODES,
  READING_MIC_KEY: jest.requireActual('./dockModel').READING_MIC_KEY,
  railLayoutProps: jest.requireActual('./seriesRail').railLayoutProps,
  IMAGES_WIDTH_VAR: jest.requireActual('./readingDock').IMAGES_WIDTH_VAR,
  IMAGES_BOTTOM_VAR: jest.requireActual('./readingDock').IMAGES_BOTTOM_VAR,
  READING_MODES_UITYPE: 'pacsai.readingModes',
  getSessionStudies: jest.requireActual('../priors/roleRegistry').getSessionStudies,
  subscribeSessionStudies: jest.requireActual('../priors/roleRegistry').subscribeSessionStudies,
  // Milestone 7: Arrange's case boundaries.
  endCaseBrowsingMode: jest.requireActual('../allinone/browsingMode').endCaseBrowsingMode,
  arrangeCaseChanged: jest.fn(),
  openArrangeFromMenu: jest.fn(),
  // PR 2: the reader's hanging presets, read at the case's entry.
  hangingCaseEntered: jest.fn(),
  hangingCaseLeft: jest.fn(),
  // RS-36 (25 Nov): the 3D anatomy cell's viewport and the handler its display set names.
  ANATOMY3D_SOP_CLASS_HANDLER_ID: jest.requireActual('../readingSystem/anatomy/anatomy3dCell')
    .ANATOMY3D_SOP_CLASS_HANDLER_ID,
  ANATOMY3D_VIEWPORT_NAMESPACE: jest.requireActual('../readingSystem/anatomy/anatomy3dCell')
    .ANATOMY3D_VIEWPORT_NAMESPACE,
  // RS-38: the refine tool (its button only while the reading system is on: off here).
  REFINE_TOOL_NAME: 'PacsaiRefine',
  REFINE_AVAILABLE_EVALUATOR: 'evaluate.pacsai.refineAvailable',
  registerRefineTool: jest.fn(),
  // Milestone 19, PR 2 (F110): the panes' link marks and the menu's link.
  linkOverlayItem: { id: 'pacsai-link-mark' },
  LINK_OVERLAY_ITEM_ID: 'pacsai-link-mark',
  comparisonOverlayItem: { id: 'pacsai-comparison' },
  createSeriesSearch: () => 'the search',
  watchLinkTool: jest.fn(() => mockStopLinkTool),
}));

import longitudinal from '@ohif/mode-longitudinal';
// eslint-disable-next-line import/first
import { hangingCaseEntered, hangingCaseLeft, watchLinkTool } from '@ohif/extension-pacsai-hp';
import radcopilot, { RADCOPILOT_HOTKEYS_NAME } from '../../../../modes/radcopilot/src/index';
import { currentReadingDock } from './session';
// eslint-disable-next-line import/first
import { setSessionStudies } from '../priors/roleRegistry';

const services = () => {
  const sections: Record<string, string[]> = {};
  const buttons: unknown[] = [];
  const customizations: unknown[] = [];
  const kept: Record<string, unknown> = { 'viewportOverlay.topRight': [{ id: 'role' }] };
  return {
    sections,
    buttons,
    customizations,
    servicesManager: {
      services: {
        customizationService: {
          setCustomizations: (c: Record<string, { $set: unknown }>, scope?: unknown) => {
            customizations.push({ c, scope });
            Object.entries(c).forEach(([id, { $set }]) => (kept[id] = $set));
          },
          getCustomization: (id: string) => kept[id],
        },
        toolbarService: {
          addButtons: (b: unknown[]) => buttons.push(...b),
          createButtonSection: (name: string, ids: string[]) => {
            sections[name] = ids;
          },
        },
        viewportGridService: { getActiveViewportId: () => 'default' },
      },
    },
  };
};

const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(async () => {
  delete (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK;
  await currentReadingDock()?.destroy();
  mockCalls.length = 0;
});

describe('the radcopilot mode', () => {
  it("is longitudinal's own factory: the same protocols, handlers, extensions and validity", () => {
    const m = radcopilot.modeFactory({ modeConfiguration: {} });
    expect((longitudinal as { modeFactory: jest.Mock }).modeFactory).toHaveBeenCalledWith({ modeConfiguration: {} });
    expect(m.hangingProtocol).toBe(mockBase.hangingProtocol);
    expect(m.sopClassHandlers).toBe(mockBase.sopClassHandlers);
    expect(m.extensions).toBe(mockBase.extensions);
    expect(m.isValidMode).toBe(mockBase.isValidMode);
    expect(radcopilot.extensionDependencies).toBe(
      (longitudinal as { extensionDependencies: unknown }).extensionDependencies
    );
  });

  it('has its own route and id, and no display name (out of the study list)', () => {
    const m = radcopilot.modeFactory({});
    expect(m.id).toBe('@ohif/mode-radcopilot');
    expect(m.routeName).toBe('radcopilot');
    expect(m.routes[0].path).toBe('radcopilot');
    expect(m.displayName).toBeFalsy();
    expect(mockBase.displayName).toBe('Basic Viewer');
  });

  it("keeps its hotkeys under their own name: longitudinal's, plus Alt+1/2/3", () => {
    const m = radcopilot.modeFactory({});
    expect(m.hotkeys.name).toBe(RADCOPILOT_HOTKEYS_NAME);
    expect(m.hotkeys.name).not.toBe('hotkey-definitions');
    expect(m.hotkeys.hotkeys.slice(0, mockBase.hotkeys.length)).toEqual(mockBase.hotkeys);
    expect(
      m.hotkeys.hotkeys
        .filter((h: { commandName: string }) => h.commandName === 'setReadingMode')
        .map((h: { keys: string[]; commandOptions: { mode: string } }) => `${h.keys[0]}=${h.commandOptions.mode}`)
    ).toEqual(['alt+1=images', 'alt+2=both', 'alt+3=report']);
  });

  it('lists F4, the microphone key, for the shortcut sheet, not for remapping (the dock owns it)', () => {
    const m = radcopilot.modeFactory({});
    const mic = m.hotkeys.hotkeys.filter(
      (h: { commandName: string }) => h.commandName === 'toggleReadingMic'
    );
    expect(mic).toEqual([
      {
        commandName: 'toggleReadingMic',
        label: 'Microphone on/off',
        keys: ['f4'],
        isEditable: false,
      },
    ]);
    const others = m.hotkeys.hotkeys.filter(
      (h: { commandName: string; keys: string[] }) =>
        h.commandName !== 'toggleReadingMic' && h.keys.includes('f4')
    );
    expect(others).toEqual([]);
  });

  it("with READING_DOCK on, narrows the images area and hides the study-list return; off, longitudinal's layout", () => {
    const m = radcopilot.modeFactory({});
    const off = m.routes[0].layoutTemplate({});
    expect(off).toEqual(mockBase.routes[0].layoutTemplate());
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    const on = m.routes[0].layoutTemplate({});
    expect(on.id).toBe(off.id);
    const {
      onLeftPanelClosedChange,
      headerMenuOptions,
      headerMenuSubscribe,
      headerWhiteLabeling,
      headerLogout,
      ...props
    } = on.props;
    expect(props).toEqual({
      ...off.props,
      contentWidth: 'var(--pacsai-reading-images-width, 100%)',
      // 28 Oct (F55): in Images, the strip under the images takes its height.
      contentHeight: 'calc(100vh - 52px - var(--pacsai-reading-images-bottom, 0px))',
      studyListReturn: false,
      // PR 4: the series rail, fixed at 112 px, open unless the reader closed it.
      leftPanels: ['@ohif/extension-measurement-tracking.panelModule.seriesRail'],
      leftPanelResizable: false,
      leftPanelWidth: 112,
      leftPanelClosed: false,
      // 22 Oct: the header's patient line gives way in a row too narrow for it (200 % zoom).
      headerPatientInfoShrinks: true,
      // 25 Nov (RS-36): the reading system's 3D anatomy cell: its own viewport, for its own display set.
      viewports: [
        ...(off.props.viewports ?? []),
        {
          namespace: '@ohif/extension-pacsai-hp.viewportModule.anatomy3d',
          displaySetsToDisplay: ['@ohif/extension-pacsai-hp.sopClassHandlerModule.anatomy3d'],
        },
      ],
    });
    expect(off.props.headerPatientInfoShrinks).toBeUndefined();
    expect(typeof onLeftPanelClosedChange).toBe('function');
    // 18 Oct: the dock's items for the viewer's gear menu, and their subscription
    // (stable functions; no dock here, so no items and a no-op unsubscribe).
    expect(headerMenuOptions()).toEqual([]);
    expect(typeof headerMenuSubscribe(() => {})).toBe('function');
    expect(m.routes[0].layoutTemplate({}).props.headerMenuOptions).toBe(headerMenuOptions);
    expect(off.props.headerMenuOptions).toBeUndefined();
    // 19 Oct: the header's mark is RadCopilot® (the report's name), not the config's.
    const h = (type: string, props: Record<string, unknown> | null, ...children: unknown[]) => ({
      type,
      props,
      children,
    });
    type Node = { type: string; props: Record<string, unknown> | null; children: unknown[] };
    const text = (n: unknown): string =>
      typeof n === 'string' ? n : (n as Node).children.map(text).join('');
    const mark = headerWhiteLabeling.createLogoComponentFn({ createElement: h }) as Node;
    expect(mark.props?.['aria-label']).toBe('RadCopilot');
    expect(text(mark)).toBe('RADCOPILOT®');
    expect((mark.children[2] as Node).type).toBe('sup');
    expect(off.props.headerWhiteLabeling).toBeUndefined();
    // 21 Oct: the gear's Logout is the dock's (the app's sign-out when the viewer
    // holds the app's sign-in): a stable function; no dock here, so OHIF's own.
    expect(headerLogout()).toBe(false);
    expect(m.routes[0].layoutTemplate({}).props.headerLogout).toBe(headerLogout);
    expect(off.props.headerLogout).toBeUndefined();
  });

  it('the series rail stays closed for a reader who closed it, and the layout remembers a close', () => {
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    const m = radcopilot.modeFactory({});
    window.localStorage.removeItem('pacsai.radcopilot.seriesRailClosed');
    const first = m.routes[0].layoutTemplate({}).props;
    expect(first.leftPanelClosed).toBe(false);
    first.onLeftPanelClosedChange(true);
    expect(m.routes[0].layoutTemplate({}).props.leftPanelClosed).toBe(true);
    first.onLeftPanelClosedChange(false);
    expect(m.routes[0].layoutTemplate({}).props.leftPanelClosed).toBe(false);
    window.localStorage.removeItem('pacsai.radcopilot.seriesRailClosed');
  });

  it('puts the refine tool after the measurement tools while the reading system is on (RS-38)', () => {
    const { registerRefineTool } = jest.requireMock('@ohif/extension-pacsai-hp') as {
      registerRefineTool: jest.Mock;
    };
    const m = radcopilot.modeFactory({});
    const primary = ['SessionStudies', 'MeasurementTools', 'Zoom', 'BrowsingMode'];
    const sections: Record<string, string[]> = { primary };
    const buttons: Array<{ id: string; uiType: string; props: Record<string, unknown> }> = [];
    const added: string[] = [];
    const servicesManager = {
      services: {
        customizationService: {
          setCustomizations: () => undefined,
          getCustomization: () => undefined,
        },
        viewportGridService: {},
        toolbarService: {
          state: { buttonSections: sections },
          addButtons: (b: typeof buttons) => buttons.push(...b),
          // OHIF's: an existing section takes only the ids it lacks.
          createButtonSection: (name: string, ids: string[]) => {
            sections[name] = sections[name]
              ? [...sections[name], ...ids.filter(id => !sections[name].includes(id))]
              : ids;
          },
        },
        toolGroupService: {
          getToolGroup: (id: string) =>
            id === 'default'
              ? { hasTool: (n: string) => added.includes(n), addTool: (n: string) => added.push(n) }
              : undefined,
        },
      },
    };
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = 'on';
    (window as { PACSAI_READING_SYSTEM_API?: unknown }).PACSAI_READING_SYSTEM_API = '/rs-api';
    try {
      m.onModeEnter.call(m, { servicesManager });
      m.onModeEnter.call(m, { servicesManager });
    } finally {
      delete (window as { PACSAI_READING_SYSTEM_API?: unknown }).PACSAI_READING_SYSTEM_API;
    }
    expect(registerRefineTool).toHaveBeenCalled();
    expect(added).toEqual(['PacsaiRefine']);
    expect(sections.primary).toEqual([
      'SessionStudies',
      'MeasurementTools',
      'PacsaiRefine',
      'Zoom',
      'BrowsingMode',
    ]);
    const refine = buttons.find(b => b.id === 'PacsaiRefine');
    expect(refine).toMatchObject({
      uiType: 'ohif.toolButton',
      props: {
        label: 'Refine outline',
        commands: {
          commandName: 'setToolActiveToolbar',
          commandOptions: { toolGroupIds: ['default'] },
        },
        evaluate: ['evaluate.cornerstoneTool', 'evaluate.pacsai.refineAvailable'],
      },
    });
  });

  it("enters as longitudinal does (the mode as `this`), then adds the reading controls when on", () => {
    const m = radcopilot.modeFactory({});
    const off = services();
    m.onModeEnter.call(m, { servicesManager: off.servicesManager });
    expect(mockCalls).toEqual(['base.enter this=@ohif/mode-radcopilot']);
    expect(off.sections.secondary).toBeUndefined();
    expect(off.customizations).toEqual([]);

    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = 'on';
    const on = services();
    m.onModeEnter.call(m, { servicesManager: on.servicesManager });
    // 22 Oct: one item, so the report's microphone keeps to the buttons' row.
    expect(on.sections.secondary).toEqual(['ReadingModes']);
    expect(on.buttons).toEqual([{ id: 'ReadingModes', uiType: 'pacsai.readingModes', props: {} }]);
  });

  it('milestone 7, PR 2: each case entry starts the case and reads the presets only with the reading dock; leaving suspends them', () => {
    const entered = hangingCaseEntered as jest.Mock;
    const left = hangingCaseLeft as jest.Mock;
    entered.mockClear();
    left.mockClear();
    const m = radcopilot.modeFactory({});
    const off = services();
    m.onModeEnter.call(m, { servicesManager: off.servicesManager });
    // PR 3: with the viewer's services, whose hanging the case's latch watches.
    expect(entered.mock.calls).toEqual([[false, off.servicesManager.services]]);
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    const on = services();
    m.onModeEnter.call(m, { servicesManager: on.servicesManager });
    expect(entered.mock.calls).toEqual([
      [false, off.servicesManager.services],
      [true, on.servicesManager.services],
    ]);
    // Before longitudinal's own entry, whose first hang the prior loader re-hangs.
    expect(entered.mock.invocationCallOrder[1]).toBeLessThan(
      mockBase.onModeEnter.mock.invocationCallOrder.at(-1) as number
    );
    m.onModeExit.call(m, {});
    expect(left).toHaveBeenCalledTimes(1);
  });

  it("with READING_DOCK on, turns OHIF's own report prompts off for this mode only (a mode customization)", () => {
    const m = radcopilot.modeFactory({});
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    const on = services();
    m.onModeEnter.call(m, { servicesManager: on.servicesManager });
    // The default scope (mode): cleared when the next mode enters.
    expect(on.customizations[0]).toEqual({
      c: {
        'measurementTracking.prompts': { $set: false },
        // milestone 19, PR 3
        'studyBrowser.seriesSearch': { $set: 'the search' },
      },
      scope: undefined,
    });
  });

  it('milestone 19, PR 2: with the dock, the link marks under the panes’ tags, once, and the menu’s link until it leaves', () => {
    const watch = watchLinkTool as jest.Mock;
    const m = radcopilot.modeFactory({});
    m.onModeExit.call(m, {}); // (the mode of the test before)
    watch.mockClear();
    mockStopLinkTool.mockClear();
    m.onModeEnter.call(m, { servicesManager: services().servicesManager });
    expect(watch).not.toHaveBeenCalled();
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    const on = services();
    const { services: s } = on.servicesManager;
    m.onModeEnter.call(m, { servicesManager: on.servicesManager });
    m.onModeEnter.call(m, { servicesManager: on.servicesManager });
    expect(s.customizationService.getCustomization('viewportOverlay.topRight')).toEqual([
      { id: 'role' },
      { id: 'pacsai-link-mark' },
      { id: 'pacsai-comparison' }, // (PR 3)
    ]);
    expect(watch.mock.calls.map(([toolbar, active]) => [toolbar === s.toolbarService, active()])).toEqual(
      [
        [true, 'default'],
        [true, 'default'],
      ]
    );
    // (a case entered over another stops the one before)
    expect(mockStopLinkTool).toHaveBeenCalledTimes(1);
    m.onModeExit.call(m, {});
    expect(mockStopLinkTool).toHaveBeenCalledTimes(2);
  });

  it("mounts the dock at the route's first render (onModeInit), whether or not images load, and only when on", async () => {
    window.history.replaceState(null, '', '/viewer/viewer/radcopilot?StudyInstanceUIDs=1.2.3&gatewayAET=X');
    const m = radcopilot.modeFactory({});
    m.onModeInit({});
    await flushMicrotasks();
    expect(currentReadingDock()).toBeNull();
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = 'yes';
    m.onModeInit({});
    await flushMicrotasks();
    expect(currentReadingDock()).not.toBeNull();
    expect(document.querySelector('[data-pacsai-reading-column]')).not.toBeNull();
  });

  // 30 Oct (the acceptance, pass 2): the toolbar's session switcher gives way in a
  // window too narrow for Images + Report, and its studies are the gear's instead.
  it("in a window too narrow for Both, the gear menu lists the session's studies, the one shown marked; a wide window, none", async () => {
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    window.history.replaceState(null, '', '/viewer/viewer/radcopilot?StudyInstanceUIDs=1.2.3');
    const width = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 960 });
    try {
      const m = radcopilot.modeFactory({});
      const menu = m.routes[0].layoutTemplate({}).props.headerMenuOptions as () => Array<{
        title: string;
        onClick: () => void;
      }>;
      const runCommand = jest.fn();
      const s = services();
      (s.servicesManager.services as Record<string, unknown>).hangingProtocolService = {
        getState: () => ({ activeStudyUID: '1.2.3' }),
      };
      m.onModeEnter.call(m, {
        servicesManager: s.servicesManager,
        commandsManager: { runCommand },
      });
      await flushMicrotasks();
      expect(currentReadingDock()?.getSnapshot().narrow).toBe(true);
      // 8 Nov (milestone 7): Arrange's button gives way, and the gear opens it.
      expect(menu().filter(o => o.title === 'Arrange…')).toHaveLength(1);
      // One study in the session: nothing to list.
      setSessionStudies([{ uid: '1.2.3', label: 'CT HEAD' }] as never);
      expect(menu().filter(o => /^Show/.test(o.title))).toEqual([]);
      setSessionStudies([
        { uid: '1.2.3', label: 'CT HEAD' },
        { uid: '1.2.4', label: 'CT C-SPINE' },
      ] as never);
      const items = menu().filter(o => /^Show/.test(o.title));
      expect(items.map(o => o.title)).toEqual(['Showing: CT HEAD', 'Show: CT C-SPINE']);
      items[0].onClick();
      expect(runCommand).not.toHaveBeenCalled();
      items[1].onClick();
      expect(runCommand).toHaveBeenCalledWith('focusSessionStudy', { studyInstanceUID: '1.2.4' });
      // The header hears the session's studies change.
      const heard = jest.fn();
      const off = (
        m.routes[0].layoutTemplate({}).props.headerMenuSubscribe as (l: () => void) => () => void
      )(heard);
      setSessionStudies([
        { uid: '1.2.3', label: 'CT HEAD' },
        { uid: '1.2.5', label: 'CTA NECK' },
      ] as never);
      expect(heard).toHaveBeenCalled();
      off();
      // Wide enough for Both: the toolbar's switcher is back, and the gear lists none.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
      window.dispatchEvent(new Event('resize'));
      expect(currentReadingDock()?.getSnapshot().narrow).toBe(false);
      expect(menu().filter(o => /^Show/.test(o.title))).toEqual([]);
      expect(menu().filter(o => o.title === 'Arrange…')).toEqual([]);
    } finally {
      setSessionStudies([]);
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    }
  });

  it("tells the dock the run ended before longitudinal's own exit", async () => {
    (window as { PACSAI_READING_DOCK?: unknown }).PACSAI_READING_DOCK = '1';
    window.history.replaceState(null, '', '/viewer/viewer/radcopilot?StudyInstanceUIDs=1.2.3');
    const m = radcopilot.modeFactory({});
    m.onModeInit({});
    await flushMicrotasks();
    const dock = currentReadingDock();
    const routeLeft = jest.spyOn(dock as NonNullable<typeof dock>, 'routeLeft');
    m.onModeExit.call(m, {});
    expect(routeLeft).toHaveBeenCalledTimes(1);
    expect(routeLeft.mock.invocationCallOrder[0]).toBeLessThan(mockBase.onModeExit.mock.invocationCallOrder.at(-1) as number);
  });
});
