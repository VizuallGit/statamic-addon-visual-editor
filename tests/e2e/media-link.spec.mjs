/**
 * Surface: inline editing's image and link doors (CLAUDE.md §5.2, 2), from
 * the preview into the CP. Written before inline-edit.js was split (quality
 * pass, tab G), so the split has a net: a click on an image asks the CP for
 * its field, and a button's text in edit offers "Skift link" when its row has
 * a URL. Since v1.1.823 they also check where the doors lead: the image click
 * opens Statamic's asset browser, and "Skift link" marks the URL field in the
 * selection panel (both had looked in the form behind the panel since
 * v1.1.553; Fable's tab H report, section 8). Since 17 December 2026 also
 * from a Live Preview that was opened with the left panel closed: the door
 * opens the panel and it stays open (the layout loop used to close it again
 * at once, so the door looked dead; found on mobildyrlaegen-thy), and the
 * Link tool of a text in edit: it finds the real Bard editor in the selection
 * panel and opens its link stack (it had looked in the form behind the panel
 * too, and the panel's field ids carry the publish container's name on a
 * current Statamic).
 *
 * The link test gives the hero's first button a URL in the bench's copy of
 * the page, so it only runs with SVE_SITE_DIR set, and puts the file back.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { OVERLAY, SITE_DIR, listen, messages, openLivePreview, publicSectionCount, resetLayout } from './support.mjs';

const PAGE = join(SITE_DIR, 'content/collections/pages/test-ny.md');
// The button's label line in the page file, at whatever depth this bench's hero nests its links.
const LABEL = /^( *)text: 'Kontakt mig for at hører mere'\n(?!\1url:)/m;
let original = null;

test.beforeEach(() => resetLayout());
test.afterEach(() => {
  if (original !== null) writeFileSync(PAGE, original);
  original = null;
  resetLayout();
});

/** The hero's first button gets a URL in the bench's copy of the page; afterEach puts the file back. */
function giveHeroButtonUrl() {
  original = readFileSync(PAGE, 'utf8');
  expect(LABEL.test(original), 'the hero button this test gives a URL').toBe(true);
  writeFileSync(
    PAGE,
    original.replace(LABEL, (line, indent) => `${line}${indent}url: /e2e-link\n`)
  );
}

// The first text node of a running text in the page file: its first word becomes a link.
const FIRST_TEXT = /^( *)-\n\1 {2}type: text\n\1 {2}text: '?(\p{L}+)( [^\n]*)\n/mu;

/** A running text of the page gets a link on its first word; afterEach puts the file back. */
function giveTextALink() {
  original = readFileSync(PAGE, 'utf8');
  const richtext = original.indexOf('type: richtext');
  expect(richtext > 0 && FIRST_TEXT.test(original.slice(richtext)), 'a running text to put a link in').toBe(true);
  const linked = original.slice(richtext).replace(FIRST_TEXT, (all, i, word, rest) => {
    const quote = all.includes("text: '") ? "'" : '';

    return (
      `${i}-\n${i}  type: text\n${i}  marks:\n${i}    -\n${i}      type: link\n${i}      attrs:\n${i}        href: /e2e-bard\n` +
      `${i}  text: ${word}\n${i}-\n${i}  type: text\n${i}  text: ${quote}${rest}\n`
    );
  });
  writeFileSync(PAGE, original.slice(0, richtext) + linked);
}

/** A field's input that a person can see, holding `value`. */
const shownInput = (cpFrame, value) =>
  cpFrame.evaluate(
    (v) => [...document.querySelectorAll('input')].some((input) => input.value === v && input.offsetWidth > 0),
    value
  );

/** The same, and inside the window: a panel parked off-screen still has a width. */
const onScreenInput = (cpFrame, value) =>
  cpFrame.evaluate((v) => {
    const input = [...document.querySelectorAll('input')].find((i) => i.value === v && i.offsetWidth > 0);
    const box = input?.getBoundingClientRect();

    return Boolean(box && box.left >= 0 && box.right <= window.innerWidth && box.top < window.innerHeight);
  }, value);

test('a click on an image asks the CP for its field, and the panel shows the image', async ({ page }) => {
  const { cp, cpFrame, preview } = await openLivePreview(page, await publicSectionCount());
  await listen(cpFrame);
  const image = preview.locator('[data-sid-field="media"][data-sid-inline-edit] img').first();
  const box = await image.boundingBox();

  // The hero's text lies over the left of its image; the right is the image's own.
  await image.click({ position: { x: box.width * 0.8, y: box.height * 0.2 } });

  await expect.poll(() => messages(cpFrame)).toContain('asset-edit');
  await expect(cp.locator('.assets-fieldtype').filter({ visible: true })).toContainText('rectangle-1-(6).jpg');

  // Statamic's asset browser is open: its toolbar is on screen. Closed again with its own Cancel.
  await expect(cp.getByRole('button', { name: 'Create Folder', exact: true })).toBeVisible();
  await cp.getByRole('button', { name: 'Cancel', exact: true }).filter({ visible: true }).click();
  await expect(cp.getByRole('button', { name: 'Create Folder', exact: true })).toBeHidden();
});

test('a button whose row has a URL offers "Skift link" while its text is edited, and the panel marks the URL', async ({
  page,
}) => {
  test.skip(!process.env.SVE_SITE_DIR, 'writes the page: run it on the bench (SVE_SITE_DIR)');
  giveHeroButtonUrl();

  const { cp, cpFrame, preview } = await openLivePreview(page, await publicSectionCount());
  await listen(cpFrame);
  const label = preview.locator('[data-sid-field="text"][data-sid-inline-edit]', { hasText: 'Kontakt mig' }).first();
  await expect(label.locator('xpath=ancestor::a[1]')).toHaveAttribute('href', '/e2e-link');

  await label.dblclick();
  const button = preview.locator('#__sve-edit-toolbar button[title="Skift link"]');
  await expect(button).toBeVisible();
  await button.click();

  await expect.poll(() => messages(cpFrame)).toContain('link-edit');
  await expect.poll(() => shownInput(cpFrame, '/e2e-link')).toBe(true);
  // The URL field is the one marked in the panel.
  await expect(cp.locator('#__sve-selection-panel [data-sve-active]:has(label[for$="_url"])')).toBeVisible();
});

test('"Skift link" opens the panel, and it stays open, when Live Preview started with the panel closed', async ({
  page,
}) => {
  test.skip(!process.env.SVE_SITE_DIR, 'writes the page: run it on the bench (SVE_SITE_DIR)');
  giveHeroButtonUrl();
  // The user closes the panel with its icon, leaves Live Preview and comes back:
  // this Live Preview opens without the panel. (Not written into the user's
  // file: the page of the test before saves its own layout as it closes.)
  const sections = await publicSectionCount();
  const first = await openLivePreview(page, sections);
  const editor = first.cp.locator('.live-preview-editor');
  await first.cp.locator('#__sve-toolbar button[data-tab="settings"]').click();
  await expect(editor).not.toBeInViewport();
  await first.cp.getByRole('button', { name: 'Close Live Preview' }).click();
  await first.cp.getByText('Back to admin', { exact: true }).click();
  await expect(page.locator(OVERLAY)).toHaveCount(0);

  const { cpFrame, preview } = await openLivePreview(page, sections, { navigate: false });
  await listen(cpFrame);
  await expect(editor).not.toBeInViewport();

  const label = preview.locator('[data-sid-field="text"][data-sid-inline-edit]', { hasText: 'Kontakt mig' }).first();
  await label.dblclick();
  const button = preview.locator('#__sve-edit-toolbar button[title="Skift link"]');
  await expect(button).toBeVisible();

  // What the editor saves after the door: the panel open. Before the fix the
  // layout loop closed it in the same breath, '1' was saved, and this never comes.
  const savedOpen = page.waitForRequest(
    (r) =>
      r.url().includes('/!/sve/chrome-prefs') &&
      r.method() === 'POST' &&
      r.postDataJSON()?.prefs?.['sve-lp-collapsed'] === '0',
    { timeout: 15_000 }
  );
  await button.click();

  await expect.poll(() => messages(cpFrame)).toContain('link-edit');
  await savedOpen;

  // On screen, not parked at -10000px: the panel, and in it the button's URL.
  await expect(editor).toBeInViewport();
  await expect.poll(() => onScreenInput(cpFrame, '/e2e-link')).toBe(true);

  // Back to the layout every test starts from, saved, before this page closes:
  // it sends its layout once more as it goes, after the next test's reset, and
  // "panel hidden" would open the tests after this one without their panel.
  const layout = () =>
    cpFrame.evaluate(() => {
      const stored = (key) => Object.entries(localStorage).find(([name]) => name.endsWith(key))?.[1];

      return `${stored('sve-lp-panel-mode')} ${stored('sve-lp-collapsed')}`;
    });
  const savedShown = page.waitForRequest((r) => {
    const prefs = r.url().includes('/!/sve/chrome-prefs') && r.method() === 'POST' ? r.postDataJSON()?.prefs : null;

    return prefs?.['sve-lp-panel-mode'] === 'show' && prefs?.['sve-lp-collapsed'] === '0';
  });
  // The icon leaves the row first, then hides, then shows.
  const icon = first.cp.locator('#__sve-toolbar button[data-tab="settings"]');
  for (let clicks = 0; clicks < 4 && (await layout()) !== 'show 0'; clicks++) await icon.click();
  expect(await layout()).toBe('show 0');
  await savedShown;
});

test("the Link tool on a text in edit opens Bard's own link stack for the text marked", async ({ page }) => {
  const { cp, cpFrame, preview } = await openLivePreview(page, await publicSectionCount());
  await listen(cpFrame);
  // A running text (a headline is Bard too, and has no link).
  const text = preview.locator('[data-sid-field="richtext"][data-sid-fieldtype="bard"][data-sid-inline-edit]').first();

  // The first double-click opens the text for editing, the second marks a word in it.
  await text.dblclick();
  const link = preview.locator('#__sve-edit-toolbar button[title="Link"]');
  await expect(link).toBeVisible();
  await text.dblclick();
  await link.click();

  await expect.poll(() => messages(cpFrame)).toContain('bard-command');
  // Statamic's stack with the URL of the link, on screen. Closed again with Escape, nothing saved.
  const url = cp.locator('.stack-content input[placeholder*="http" i]');
  await expect(url).toBeVisible();
  await expect(url).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(url).toBeHidden();
});

test('the Link tool with only a caret in a link opens that link, and the editor keeps its top bar', async ({
  page,
}) => {
  test.skip(!process.env.SVE_SITE_DIR, 'writes the page: run it on the bench (SVE_SITE_DIR)');
  giveTextALink();

  const { cp, cpFrame, preview } = await openLivePreview(page, await publicSectionCount());
  await listen(cpFrame);
  const link = preview.locator('[data-sid-fieldtype="bard"][data-sid-inline-edit] a[href="/e2e-bard"]').first();

  // The double-click opens the text for editing; the click leaves a caret in the link, nothing marked.
  await link.dblclick();
  const tool = preview.locator('#__sve-edit-toolbar button[title="Link"]');
  await expect(tool).toBeVisible();
  await link.click();
  await tool.click();

  // Bard's stack, for the link the caret stood in. (With nothing marked no stack
  // opened; the search for it then took Live Preview's own portal for a popup
  // and moved it, and the CP's header lay over the editor's top bar.)
  await expect.poll(() => messages(cpFrame)).toContain('bard-command');
  const url = cp.locator('.stack-content input[placeholder*="http" i]');
  await expect(url).toHaveValue('/e2e-bard');
  await page.keyboard.press('Escape');
  await expect(url).toBeHidden();
  const onTop = () => cpFrame.evaluate(() => !!document.elementFromPoint(300, 15)?.closest('.live-preview-header'));
  await expect.poll(onTop).toBe(true);
});
