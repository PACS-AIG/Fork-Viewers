/**
 * Rev 11 milestone 6, approach C, phase 1: the `radcopilot` reading mode.
 *
 * The longitudinal mode as it is (its hanging protocols, SOP class handlers,
 * panels, viewports, tools, overlays and its mode enter and exit), made by
 * longitudinal's own factory, with the reading dock beside the images: the
 * app's v1 report editor, mounted as an island in a report column of this
 * page, outside OHIF's React tree (@ohif/extension-pacsai-hp readingDock/).
 *
 * What it adds to longitudinal, and nothing else:
 *   - its own route (`radcopilot`) and id, and no display name, so the study
 *     list never offers it (WorkList lists only modes that have one);
 *   - its own hotkey name, so a reader's saved OHIF hotkeys (the default
 *     `hotkey-definitions`) never replace its keys, and Alt+1/2/3 for
 *     Images / Both / Report;
 *   - with READING_DOCK on: the dock (mounted at the route's entry whether or
 *     not images load), the area below the header narrowed to the images'
 *     width, the header's reading controls, no return to the study list, and
 *     OHIF's own report (a DICOM SR) never asking anything: the tracking
 *     machine's prompts are off (measurement-tracking's trackingPrompts.ts),
 *     so there is no "track this series", no SR save and no SR hydrate prompt;
 *     and the series rail on the left (the study browser as one narrow,
 *     fixed-width column, readingDock/seriesRail.ts); and the header's mark is
 *     the report's product, RadCopilot®, in place of the config's PACS AI,
 *     and its patient line gives way where the row is too narrow for it;
 *   - with READING_DOCK on, while the report's app offers linked scrolling (milestone 19, PR 2):
 *     a mark on each pane linked with another exam's, and "Image Slice Sync" as that link;
 *   - RS-36, with PACSAI_READING_SYSTEM_API set as well: the CT reading
 *     system's pane at the top of the report column, above the island
 *     (@ohif/extension-pacsai-hp readingSystem/).
 * With READING_DOCK off it is the longitudinal viewer under another route.
 * The longitudinal mode's own files are not changed.
 */
import longitudinal from '@ohif/mode-longitudinal';
import { TRACKING_PROMPTS_CUSTOMIZATION } from '@ohif/extension-measurement-tracking';
import {
  IMAGES_WIDTH_VAR,
  IMAGES_BOTTOM_VAR,
  READING_MIC_KEY,
  READING_MODES,
  READING_MODES_UITYPE,
  currentReadingDock,
  ensureReadingDock,
  endCaseBrowsingMode,
  arrangeCaseChanged,
  openArrangeFromMenu,
  hangingCaseEntered,
  hangingCaseLeft,
  getSessionStudies,
  launchFromQuery,
  railLayoutProps,
  readingDockEnabled,
  routeStudyOf,
  setReadingViewerUser,
  setReadingViewerServices,
  subscribeSessionStudies,
  enterReadingSystem,
  setReadingSystemUser,
  setReadingSystemServices,
  readingSystemMenuOptions,
  readingSystemEnabled,
  ANATOMY3D_SOP_CLASS_HANDLER_ID,
  ANATOMY3D_VIEWPORT_NAMESPACE,
  REFINE_TOOL_NAME,
  REFINE_AVAILABLE_EVALUATOR,
  registerRefineTool,
  linkOverlayItem,
  LINK_OVERLAY_ITEM_ID,
  comparisonOverlayItem,
  createSeriesSearch,
  watchLinkTool,
} from '@ohif/extension-pacsai-hp';
import { id } from './id';

/** The hotkey store's name: its own, so saved longitudinal hotkeys do not replace these. */
export const RADCOPILOT_HOTKEYS_NAME = 'radcopilot-hotkey-definitions';
export const RADCOPILOT_ROUTE = 'radcopilot';

const readingHotkeys = [
  ...READING_MODES.map(m => ({
    commandName: 'setReadingMode',
    commandOptions: { mode: m.value },
    label: `Reading layout: ${m.label}`,
    keys: m.keys,
    isEditable: true,
  })),
  // F4 (WeiWei, 17 Oct): listed for OHIF's shortcut sheet. The dock owns the key
  // on the whole page (readingDock.ts), so it is not offered for remapping here.
  {
    commandName: 'toggleReadingMic',
    label: READING_MIC_KEY.label,
    keys: [...READING_MIC_KEY.keys],
    isEditable: false,
  },
];

// One item (22 Oct): the layout's buttons and, in Images, the report's
// microphone beside them; as two, the microphone stacked under the buttons.
const readingButtons = [{ id: 'ReadingModes', uiType: READING_MODES_UITYPE, props: {} }];

// RS-38: the refine tool, a mouse tool in the main toolbar beside the
// measurement tools while the CT reading system's pane is on: drag a box
// around a lesion the system found, or click inside it, and SAM2CT redraws
// its outline. Greyed out while the study has no lesion to refine.
const refineButton = {
  id: REFINE_TOOL_NAME,
  uiType: 'ohif.toolButton',
  props: {
    icon: 'tool-magnetic-roi',
    label: 'Refine outline',
    tooltip: 'Refine a lesion’s outline: drag a box around it, or click inside it',
    commands: {
      commandName: 'setToolActiveToolbar',
      commandOptions: { toolGroupIds: ['default'] },
    },
    evaluate: ['evaluate.cornerstoneTool', REFINE_AVAILABLE_EVALUATOR],
  },
};

interface RefineToolServices {
  toolbarService: {
    addButtons: (buttons: unknown[]) => void;
    createButtonSection: (key: string, buttons: string[]) => void;
    state?: { buttonSections?: Record<string, string[]> };
  };
  toolGroupService?: {
    getToolGroup?: (
      id: string
    ) => { hasTool: (name: string) => boolean; addTool: (name: string) => void } | undefined;
  };
}

/** The refine tool in the default tool group, and its button in the main toolbar after the measurement tools. */
function addRefineTool({ toolbarService, toolGroupService }: RefineToolServices): void {
  registerRefineTool();
  const group = toolGroupService?.getToolGroup?.('default');
  if (group && !group.hasTool(REFINE_TOOL_NAME)) {
    group.addTool(REFINE_TOOL_NAME);
  }
  toolbarService.addButtons([refineButton]);
  const primary = toolbarService.state?.buttonSections?.primary;
  if (Array.isArray(primary) && !primary.includes(REFINE_TOOL_NAME)) {
    const at = primary.indexOf('MeasurementTools');
    primary.splice(at >= 0 ? at + 1 : primary.length, 0, REFINE_TOOL_NAME);
  }
  // Announces the section (an id it holds already is not added again).
  toolbarService.createButtonSection('primary', [REFINE_TOOL_NAME]);
}

type PaneLinkServices = {
  customizationService: {
    getCustomization: (id: string) => unknown;
    setCustomizations: (customizations: Record<string, unknown>) => void;
  };
  toolbarService: Parameters<typeof watchLinkTool>[0];
  viewportGridService: { getActiveViewportId?: () => string | undefined };
};
let stopLinkTool: (() => void) | null = null;
/** Milestone 19, PR 2 (29 Dec 2026; F110): the panes' link marks, under CURRENT and PRIOR, and the menu's link; PR 3:
 *  End compare and Compare under the marks. All show nothing until the report's app offers it. */
function addPaneLinks({
  customizationService,
  toolbarService,
  viewportGridService,
}: PaneLinkServices): void {
  const corner = customizationService.getCustomization('viewportOverlay.topRight');
  const items = Array.isArray(corner) ? (corner as Array<{ id?: string }>) : [];
  if (!items.some(item => item?.id === LINK_OVERLAY_ITEM_ID)) {
    customizationService.setCustomizations({
      'viewportOverlay.topRight': { $set: [...items, linkOverlayItem, comparisonOverlayItem] },
    });
  }
  stopLinkTool?.();
  stopLinkTool = watchLinkTool(toolbarService, () => viewportGridService.getActiveViewportId?.());
}

/** The route's study for the dock, outside React's render (the dock writes the DOM). */
function enterReadingRoute(servicesManager?: unknown): void {
  if (!readingDockEnabled()) {
    return;
  }
  // Phase 2 (PR 4): the viewer's own sign-in, for the report's identity gate.
  const auth = (servicesManager as { services?: Record<string, unknown> } | undefined)?.services
    ?.userAuthenticationService as { getUser?: () => unknown } | undefined;
  if (auth && typeof auth.getUser === 'function') {
    setReadingViewerUser(() => auth.getUser?.());
    // RS-36: the reader the CT reading system's events name.
    setReadingSystemUser(() => auth.getUser?.());
  }
  // F58: the grid, viewports and series, for Hold / Back.
  const services = (servicesManager as { services?: Record<string, unknown> } | undefined)
    ?.services;
  if (services) {
    setReadingViewerServices(services);
    // RS-36: the anatomy layers bring a structure into a viewport with them.
    setReadingSystemServices(services);
  }
  const search = window.location.search;
  const study = routeStudyOf(search);
  const launch = launchFromQuery(search);
  queueMicrotask(() => {
    const dock = ensureReadingDock();
    dock.enter(study, launch);
    // RS-36: the CT reading system's pane at the top of the report column
    // (with PACSAI_READING_SYSTEM_API set; nothing otherwise).
    enterReadingSystem(study, dock);
  });
}

// 30 Oct (the acceptance, pass 2): in a window too narrow for Images + Report
// the toolbar's session switcher gives way (SessionStudyDropdown.tsx), and the
// session's studies are listed here instead, the one shown marked; choosing
// another re-hangs it, as the switcher does (focusSessionStudy).
type SessionCommands = { runCommand: (name: string, options?: Record<string, unknown>) => unknown };
let sessionCommands: SessionCommands | null = null;
let sessionProtocol: { getState?: () => { activeStudyUID?: string } | undefined } | null = null;
const sessionStudyMenuOptions = () => {
  if (currentReadingDock()?.getSnapshot().narrow !== true || !sessionCommands) {
    return [];
  }
  const studies = getSessionStudies();
  if (studies.length < 2) {
    return [];
  }
  const shown = sessionProtocol?.getState?.()?.activeStudyUID;
  return studies.map(s => ({
    title: s.uid === shown ? `Showing: ${s.label}` : `Show: ${s.label}`,
    icon: '',
    onClick: () => {
      if (s.uid !== shown) {
        sessionCommands?.runCommand('focusSessionStudy', { studyInstanceUID: s.uid });
      }
    },
  }));
};

// Milestone 7 (8 Nov): in a window too narrow for Both, Arrange's header button
// gives way to the image tools, as the session switcher does; the gear opens it.
const arrangeMenuOptions = () =>
  currentReadingDock()?.getSnapshot().narrow === true
    ? [{ title: 'Arrange…', icon: 'settings', onClick: () => openArrangeFromMenu() }]
    : [];

// 18 Oct: the dock's items for the viewer's gear menu (stable functions, so the
// header subscribes once): the report's settings and its quiet_workspace switch;
// since 30 Oct the session's studies after them in a narrow window; since 8 Nov
// (milestone 7) Arrange there too in a narrow window.
const readingMenuOptions = () => [
  ...(currentReadingDock()?.menuOptions() ?? []),
  // RS-36 (25 Nov): the 3D anatomy in the viewports, on or off (the reading system's).
  ...readingSystemMenuOptions(),
  ...arrangeMenuOptions(),
  ...sessionStudyMenuOptions(),
];
const readingMenuSubscribe = (listener: () => void) => {
  const offDock = currentReadingDock()?.subscribe(listener) ?? (() => {});
  const offSession = subscribeSessionStudies(listener);
  return () => {
    offDock();
    offSession();
  };
};
// 21 Oct: the gear's Logout, the dock's when the viewer holds the app's sign-in.
const readingLogout = () => currentReadingDock()?.logout() ?? false;

type CreateElement = (
  type: string,
  props: Record<string, unknown> | null,
  ...children: unknown[]
) => unknown;

/**
 * 19 Oct (WeiWei): the reading window's mark is the report's product name, in
 * place of the config's PACS AI, now that the report's own header row (where
 * the name sat) folds away. The name as the report writes it (RADCOPILOT and a
 * raised ®; TM until 23 Dec 2026, WeiWei), in the style of the viewer's own mark
 * (the deploy repo's config.js whiteLabeling: 16 px, 0.08em, the light part then
 * the cyan one). The ® is 12 px: at the TM's 9 px it is a blot on a 1x screen.
 * Built with the header's React, as config.js's is.
 */
const WORDMARK_PART = { fontSize: '16px', letterSpacing: '0.08em' };
const RADCOPILOT_WHITE_LABELING = {
  createLogoComponentFn: ({ createElement }: { createElement: CreateElement }) =>
    createElement(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'baseline',
          whiteSpace: 'nowrap',
          userSelect: 'none',
        },
        'aria-label': 'RadCopilot',
        'data-cy': 'radcopilot-wordmark',
      },
      createElement(
        'span',
        { style: { ...WORDMARK_PART, color: '#EAF6FF', fontWeight: 600 } },
        'RAD'
      ),
      createElement(
        'span',
        { style: { ...WORDMARK_PART, color: '#31D7FF', fontWeight: 700 } },
        'COPILOT'
      ),
      createElement(
        'sup',
        {
          style: {
            color: '#EAF6FF',
            fontSize: '12px',
            fontWeight: 600,
            lineHeight: 0,
            marginLeft: '2px',
            opacity: 0.7,
            position: 'relative',
            top: '-0.35em',
            verticalAlign: 'baseline',
          },
        },
        '®'
      )
    ),
};

function modeFactory({ modeConfiguration }: { modeConfiguration?: Record<string, unknown> }) {
  const base = longitudinal.modeFactory({ modeConfiguration });
  const baseRoute = base.routes[0];
  const baseHotkeys = Array.isArray(base.hotkeys) ? base.hotkeys : (base.hotkeys?.hotkeys ?? []);

  return {
    ...base,
    id,
    routeName: RADCOPILOT_ROUTE,
    // No display name: the study list never offers this mode.
    displayName: '',
    /**
     * Every render of the mode's route, before its data source and layout:
     * the earliest point the route's study is known, so the report mounts
     * whether or not the images ever load. Idempotent.
     */
    onModeInit: function (args: Record<string, unknown>) {
      base.onModeInit?.call(this, args);
      enterReadingRoute(args.servicesManager);
    },
    onModeEnter: function (args: withAppTypes<{ studyInstanceUIDs?: string[] }>) {
      // Milestone 7: a case's own browsing mode (Arrange's Use this case) ends
      // with the case, and an Arrange left open puts nothing into the next one.
      // PR 2: with the reading dock, the reader's hanging presets are read for
      // the case (its re-hang applies theirs for its study type). PR 3: its
      // interaction latch starts clear, watching the viewer's hanging.
      arrangeCaseChanged();
      endCaseBrowsingMode();
      hangingCaseEntered(readingDockEnabled(), args.servicesManager?.services);
      base.onModeEnter.call(this, args);
      // The gear menu's session studies (a narrow window) re-hang through these.
      sessionCommands = (args as { commandsManager?: SessionCommands }).commandsManager ?? null;
      sessionProtocol = (args.servicesManager.services as Record<string, unknown>)
        .hangingProtocolService as typeof sessionProtocol;
      if (readingDockEnabled()) {
        const { toolbarService, customizationService, displaySetService } =
          args.servicesManager.services;
        // The reader's report is the app's: OHIF's own (an SR) asks nothing here.
        // A mode customization, so the next mode entered starts without it.
        customizationService.setCustomizations({
          [TRACKING_PROMPTS_CUSTOMIZATION]: { $set: false },
          // Milestone 19, PR 3: the rail's search, once the report's app offers it.
          'studyBrowser.seriesSearch': {
            $set: createSeriesSearch(
              () => displaySetService.getActiveDisplaySets(),
              () => currentReadingDock()?.focusReport()
            ),
          },
        });
        toolbarService.addButtons(readingButtons);
        toolbarService.createButtonSection(
          'secondary',
          readingButtons.map(b => b.id)
        );
        if (readingSystemEnabled()) {
          addRefineTool(args.servicesManager.services as unknown as RefineToolServices);
        }
        addPaneLinks(args.servicesManager.services as unknown as PaneLinkServices);
      }
      enterReadingRoute(args.servicesManager);
    },
    onModeExit: function (args: withAppTypes) {
      // A case switch, an error route or leaving the mode: the dock decides
      // once the router has moved (readingDock.ts routeLeft).
      currentReadingDock()?.routeLeft();
      stopLinkTool?.();
      stopLinkTool = null;
      arrangeCaseChanged();
      hangingCaseLeft();
      base.onModeExit.call(this, args);
    },
    routes: [
      {
        ...baseRoute,
        path: RADCOPILOT_ROUTE,
        layoutTemplate: (args: Record<string, unknown>) => {
          const layout = baseRoute.layoutTemplate(args);
          if (!readingDockEnabled()) {
            return layout;
          }
          return {
            ...layout,
            props: {
              ...layout.props,
              // The images' width, which the dock keeps as the reader moves the divider.
              contentWidth: `var(${IMAGES_WIDTH_VAR}, 100%)`,
              // 28 Oct (F55): in Images, the strip under the images takes its height.
              contentHeight: `calc(100vh - 52px - var(${IMAGES_BOTTOM_VAR}, 0px))`,
              studyListReturn: false,
              // The series rail (phase 1 PR 4): the study browser as one narrow,
              // fixed-width column, closed again if the reader closed it.
              ...railLayoutProps(),
              // RS-36 (25 Nov): the reading system's 3D anatomy cell in the grid shows
              // its own display set in its own viewport.
              viewports: [
                ...(((layout.props as { viewports?: unknown[] }).viewports ?? []) as unknown[]),
                {
                  namespace: ANATOMY3D_VIEWPORT_NAMESPACE,
                  displaySetsToDisplay: [ANATOMY3D_SOP_CLASS_HANDLER_ID],
                },
              ],
              // 18 Oct: the report's settings and its quiet_workspace switch in
              // the viewer's gear menu (the report's own header row folds away).
              headerMenuOptions: readingMenuOptions,
              headerMenuSubscribe: readingMenuSubscribe,
              // 19 Oct: the header's mark is RadCopilot®.
              headerWhiteLabeling: RADCOPILOT_WHITE_LABELING,
              // 21 Oct: Logout signs out of the app when the viewer holds its sign-in.
              headerLogout: readingLogout,
              // 22 Oct: at 200 % zoom (960 CSS px) the mark, the reading controls
              // and the patient line were wider than the row, and the page
              // scrolled sideways (1 to 3 px, more as the line's image count
              // grew); the line gives way (cut, its whole text in its title).
              headerPatientInfoShrinks: true,
            },
          };
        },
      },
    ],
    hotkeys: {
      name: RADCOPILOT_HOTKEYS_NAME,
      hotkeys: [...baseHotkeys, ...readingHotkeys],
    },
  };
}

const mode = {
  id,
  modeFactory,
  extensionDependencies: longitudinal.extensionDependencies,
};

export default mode;
