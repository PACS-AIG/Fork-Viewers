/**
 * RS-36: a number's measured line end to end (contract 1.22's brief), on the
 * anatomy test's synthetic series (rsAnatomyCase.ts serves its archive and
 * anatomy). The served evidence view is read as it is, with a line added to
 * one measured finding (on slice 10, the brief's midline shift's shape) and
 * one 1.22 measurement the report leaves out (on slice 12). Nothing of the
 * reading system's fixtures is copied here: the finding is the served one's.
 *
 *   - Clicking the finding's sentence brings slice 10 into view with its
 *     line drawn and labelled, and opens nothing (invariant 16).
 *   - With no sentence selected, the Copilot key opens the study's view: the
 *     number kept out of the report, never in the draft; its Show brings
 *     slice 12 with its line.
 */
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  CPU_ARGS,
  FRAME_OF_REFERENCE,
  RICH,
  SERIES,
  ipp,
  serveArchiveAndAnatomy,
  sop,
} from './rsAnatomyCase';
import { openStudy, pane, paneState } from './rsE2e';

test.use({ launchOptions: { args: CPU_ARGS } });

/** A midline shift's line on slice k: 6 mm across at y = -18 mm (made up). */
const lineOn = (k: number) => ({
  kind: 'septum_on_ventricle_parts_against_skull_plane',
  ends_mm: [
    [-60, -18, ipp(k)[2]],
    [-66, -18, ipp(k)[2]],
  ],
  frameOfReferenceUID: FRAME_OF_REFERENCE,
  seriesUID: SERIES,
  sopInstanceUID: sop(k),
});
const MEASUREMENT = {
  entryId: 'M-e2e',
  kind: 'plain_measurement',
  section: 'ventricles_and_extra_axial_spaces',
  tier: 'available',
  quantity: 'midline_shift',
  authorization: 'permitted_derivation',
  canonical: {
    kind: 'septum_on_ventricle_parts_against_skull_plane',
    value: 2.434,
    display: 2,
    units: 'mm',
    direction: 'right',
    line: lineOn(12),
    range: null,
    recipeId: null,
    statistic: null,
    hu: null,
    huDisplay: null,
    phase: null,
  },
};

type Drawn = { key: string; label: string; from: number[]; to: number[] };
/** The measured lines each viewport draws now (the overlay's harness: entries and labels only). */
async function drawnLines(page: Page): Promise<Drawn[]> {
  const s = (await paneState(page))?.anatomyOverlay as {
    viewports?: Array<{ lines?: Drawn[] }>;
  } | null;
  return (s?.viewports ?? []).flatMap(v => v.lines ?? []);
}

test('a measured line: its sentence brings its slice and line, opening nothing; the Copilot lists a number kept out of the report, and its Show brings it', async ({
  page,
  context,
}) => {
  const unknown: string[] = [];
  await serveArchiveAndAnatomy(context, unknown);
  // The served evidence view, with a line on its first measured finding with sources (as the
  // Copilot test picks one) and one measurement kept out of the report.
  const lined: string[] = [];
  await context.route(
    url => /^\/rs-api\/studies\/[^/]+\/evidence_view$/.test(url.pathname),
    async (route: Route) => {
      const response = await route.fetch();
      const ev = await response.json();
      const finding = (ev.findings ?? []).find(
        (f: { sources?: unknown[]; canonical?: { value?: unknown } }) =>
          (f.sources ?? []).length > 0 && typeof f.canonical?.value === 'number'
      );
      if (finding) {
        finding.canonical = { ...finding.canonical, direction: 'left', line: lineOn(10) };
        if (!lined.includes(finding.entryId)) {
          lined.push(finding.entryId);
        }
      }
      ev.measurements = [MEASUREMENT];
      await route.fulfill({ response, json: ev });
    }
  );
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('pacsai.anatomy3dViewport', 'off');
    } catch (_) {
      /* no storage: the cell stays on, which this test does not mind */
    }
  });
  await openStudy(page, RICH);
  expect(lined.length, 'the evidence view has a measured finding with sources').toBe(1);
  const entry = lined[0];
  // The series on a viewport, drawn.
  await expect
    .poll(async () => {
      const s = (await paneState(page))?.anatomyOverlay as {
        viewports?: Array<{ anatomy: boolean }>;
      } | null;
      return Boolean(s?.viewports?.some(v => v.anatomy));
    })
    .toBe(true);
  const copilot = pane(page).locator('[data-rs-copilot]');

  // No sentence selected: the Copilot key opens the study's view.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('k');
  const study = pane(page).locator('[data-rs-copilot-study]');
  await expect(study).toBeVisible();
  await expect(pane(page).locator('[data-rs-copilot] h4')).toHaveText('Copilot: this study');
  await expect(study.locator('[data-rs-copilot-measurement="M-e2e"] span')).toHaveText(
    'Midline shift · 2 mm to the right · not in the report'
  );
  // Its Show brings slice 12 with the measurement's line, labelled, and the landing ring.
  await study.locator('[data-rs-copilot-show="M-e2e"]').click();
  await expect
    .poll(async () => (await drawnLines(page)).map(l => `${l.key}:${l.label}`))
    .toContain('M-e2e:2 mm R');
  await expect(
    page.locator('[data-pacsai-measured-line="M-e2e"] text[data-pacsai-measured-label]').first()
  ).toHaveText('2 mm R');
  // Slice 12 is not slice 10: the finding's line is not on this view.
  expect((await drawnLines(page)).some(l => l.key === entry)).toBe(false);
  // Not in the draft: the report's own text never says it.
  await expect(
    pane(page).locator('[data-rs-passage]', { hasText: 'not in the report' })
  ).toHaveCount(0);
  await copilot.locator('[data-rs-copilot-close]').click();
  await expect(copilot).toHaveCount(0);

  // The finding's sentence (the draft's tab: a study with anatomy opens on Anatomy): selected,
  // slice 10 with its line, nothing opened.
  await pane(page).locator('[data-rs-tab="draft"]').click();
  const sentence = pane(page).locator(`[data-rs-entry="${entry}"]`).first();
  await sentence.click();
  await expect(sentence).toHaveAttribute('aria-selected', 'true');
  await expect.poll(async () => (await drawnLines(page)).map(l => l.key)).toContain(entry);
  const drawn = (await drawnLines(page)).find(l => l.key === entry)!;
  expect(drawn.label).toMatch(/ L$/);
  // 6 mm across on screen: longer than nothing, level (both ends at y = -18 mm).
  expect(Math.abs(drawn.from[1] - drawn.to[1])).toBeLessThan(1);
  expect(Math.abs(drawn.from[0] - drawn.to[0])).toBeGreaterThan(2);
  await page.waitForTimeout(500);
  await expect(copilot).toHaveCount(0);
  const state = await paneState(page);
  expect(state?.copilotOpen).toBe(false);
  const anatomyCounts = (state?.anatomy as { counts?: Record<string, number> } | null)?.counts;
  expect(anatomyCounts?.lineJumps).toBe(2);
  expect(anatomyCounts?.lineMisses).toBe(0);
  expect(unknown, 'archive requests the test does not serve').toEqual([]);
});
