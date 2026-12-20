/**
 * The pane as a deployment shows it by default: PACSAI_READING_SYSTEM_REVIEW
 * unset, so none of the draft's review surfaces (Draft, Inbox, Changes, the
 * draft's status lines, the Copilot and its K key). WeiWei, 20 Dec 2026 (Rev 11
 * M12): "the Draft / Inbox / Changes looks confusing, also the Copilot button
 * there, confusing, can we remove them for now"; a reader's one Copilot is the
 * report editor's tray.
 *
 * The harness turns the switch on for the gate's tests of those surfaces; these
 * tests take its line out of the viewer config the page reads, so the pane sees
 * it unset, as on a deployment that does not set it.
 *   - A study with no anatomy and no held strip: the bar is "CT analysis" alone,
 *     a title that opens nothing, the report column right below it; K opens nothing.
 *   - With a held strip: the title opens the pane onto PathGrade, its one tab.
 *   - With the study's anatomy: the bar is CT analysis and Anatomy, and the pane
 *     opens on Anatomy; its tabs are the analysis' own.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { CPU_ARGS, serveArchiveAndAnatomy } from './rsAnatomyCase';
import { openStudy, pane, paneState } from './rsE2e';

test.use({ launchOptions: { args: CPU_ARGS } });

const RICH = 'renal';
const SWITCH_LINE = /^window\.PACSAI_READING_SYSTEM_REVIEW = .*$/m;
const HELD = {
  state: 'held',
  reason: 'qualified_characterizer',
  display: 'Reference cases: 4 public cases of this class',
};
/** Everything of the draft's review surfaces the pane can show. */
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

/** The viewer config without the review switch's line, as a deployment that leaves it unset. */
async function reviewUnset(context: BrowserContext): Promise<void> {
  await context.route(
    url => url.pathname === '/app-config.js',
    async route => {
      const answer = await route.fetch();
      const body = await answer.text();
      // The harness sets it, so taking it out is what makes these tests mean anything.
      expect(body).toMatch(SWITCH_LINE);
      return route.fulfill({ response: answer, body: body.replace(SWITCH_LINE, '') });
    }
  );
}

async function expectNoReviewParts(page: Page): Promise<void> {
  for (const part of REVIEW_PARTS) {
    await expect(pane(page).locator(part), part).toHaveCount(0);
  }
  expect(await pane(page).innerText()).not.toMatch(/Draft r\d|Inbox \d|Changes \d|Copilot/);
}

type AnatomyState = { phase?: string; labelmaps?: { ready: number } } | null | undefined;
const anatomyOf = async (page: Page): Promise<AnatomyState> =>
  (await paneState(page))?.anatomy as AnatomyState;

test('review switch unset, nothing to open: the bar is "CT analysis" alone, the title opens nothing, K opens nothing', async ({
  page,
  context,
}) => {
  await reviewUnset(context);
  await openStudy(page, RICH);
  // The study's anatomy read settles first (the fixture study has none to show).
  await expect
    .poll(async () => (await anatomyOf(page))?.phase ?? 'idle', { timeout: 20_000 })
    .toBe('none');
  const bar = pane(page).locator('[data-rs-bar]');
  await expect(bar.locator('[data-rs-title]')).toHaveText('CT analysis');
  await expect(bar.locator('[data-rs-collapse]')).toHaveCount(0);
  await expect(bar.locator('button')).toHaveCount(0);
  await expectNoReviewParts(page);

  // The pane is its bar, and the report column starts right below it.
  await expect
    .poll(async () => (await pane(page).boundingBox())?.height ?? -1)
    .toBeLessThanOrEqual(40);
  const paneBox = await pane(page).boundingBox();
  const islandBox = await page.locator('[data-pacsai-reading-island]').boundingBox();
  expect(paneBox && islandBox).toBeTruthy();
  expect(islandBox!.y).toBeGreaterThanOrEqual(paneBox!.y + paneBox!.height - 1);
  expect(islandBox!.y).toBeLessThanOrEqual(paneBox!.y + paneBox!.height + 1);

  // K, anywhere outside a text field, opens nothing; nor does a click on the title.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('k');
  await bar.locator('[data-rs-title]').click();
  await expect(pane(page).locator('[data-rs-copilot]')).toHaveCount(0);
  await expect(pane(page).locator('.prs-body')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('review-off-nothing-to-open.png') });
});

test('review switch unset, a held strip: the title opens the pane onto PathGrade, its one tab', async ({
  page,
  context,
}) => {
  await reviewUnset(context);
  await context.route(
    url => /^\/rs-api\/studies\/[^/]+\/evidence_view$/.test(url.pathname),
    async route => {
      const answer = await route.fetch();
      const ev = (await answer.json()) as { findings: Array<Record<string, unknown>> };
      ev.findings[0] = { ...ev.findings[0], referenceCaseStrip: HELD };
      return route.fulfill({ response: answer, json: ev });
    }
  );
  await openStudy(page, RICH);
  await expect(pane(page).locator('[role="tab"]')).toHaveText(['PathGrade (1)']);
  await expect(pane(page).locator('[data-rs-panel]')).toHaveAttribute('data-rs-panel', 'pathgrade');
  await expectNoReviewParts(page);
  // The title folds the pane to its bar and opens it again.
  await pane(page).locator('[data-rs-collapse]').click();
  await expect
    .poll(async () => (await pane(page).boundingBox())?.height ?? -1)
    .toBeLessThanOrEqual(40);
  await pane(page).locator('[data-rs-collapse]').click();
  await expect(pane(page).locator('[data-rs-panel="pathgrade"]')).toBeVisible();
});

test('review switch unset, the study has anatomy: the bar is CT analysis and Anatomy, and the pane opens on Anatomy', async ({
  page,
  context,
}) => {
  const unknown: string[] = [];
  await serveArchiveAndAnatomy(context, unknown);
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('pacsai.anatomy3dViewport', 'off');
    } catch (_) {
      /* no storage: the grid's 3D cell stays on, which this test does not look at */
    }
  });
  await reviewUnset(context);
  await openStudy(page, RICH);
  await expect
    .poll(async () => (await anatomyOf(page))?.labelmaps?.ready ?? 0, { timeout: 30_000 })
    .toBe(2);
  const bar = pane(page).locator('[data-rs-bar]');
  await expect(bar.locator('button')).toHaveText([/CT analysis$/, 'Anatomy']);
  const tabs = pane(page).locator('[role="tab"]');
  await expect(tabs.first()).toHaveText('Anatomy (3)');
  await expect(pane(page).locator('[data-rs-tab="anatomy"]')).toHaveAttribute(
    'aria-selected',
    'true'
  );
  for (const id of await tabs.evaluateAll(ts => ts.map(t => t.getAttribute('data-rs-tab')))) {
    expect(['anatomy', 'radiomics', 'pathgrade']).toContain(id);
  }
  await expectNoReviewParts(page);
  // The Anatomy button still turns the layers off and on from the bar.
  const toggle = bar.locator('[data-rs-anatomy-toggle]');
  const was = await toggle.getAttribute('aria-pressed');
  await toggle.click();
  await expect(toggle).not.toHaveAttribute('aria-pressed', String(was));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', String(was));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('k');
  await expect(pane(page).locator('[data-rs-copilot]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('review-off-anatomy.png') });
});
