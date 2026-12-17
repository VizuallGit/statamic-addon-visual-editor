/**
 * Surface: inline editing of an empty field that shows a placeholder
 * (`placeholder=` on visual_edit; CLAUDE.md §5.2). The preview draws the hint
 * as a ghost span inside the field. Until v1.1.827 the edit landed on that
 * ghost instead of the field, and until v1.1.828 the caret from the click
 * stood outside the empty field: the keys went nowhere (found on a new price
 * row on mobildyrlaegen-thy, 17 Dec 2026).
 *
 * The kit's news page has such a field (the teaser). The test writes a news
 * entry without one into the bench and removes it again, so it only runs with
 * SVE_SITE_DIR set, on a bench that has the `nyheder` collection.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { SITE_DIR, listen, messages, openLivePreview, resetLayout } from './support.mjs';

const COLLECTION = join(SITE_DIR, 'content/collections/nyheder');
const ID = 'e2e0e2e0-0000-4000-8000-00000000e2e0';
const FILE = join(COLLECTION, '2026-12-17.e2e-tomt-felt.md');
let madeFolder = false;

test.beforeEach(() => resetLayout());
test.afterEach(() => {
  rmSync(FILE, { force: true });
  if (madeFolder) rmSync(COLLECTION, { recursive: true, force: true });
  madeFolder = false;
  resetLayout();
});

test('a click on an empty field with a placeholder takes the caret, and what is typed reaches the form', async ({
  page,
}) => {
  test.skip(!process.env.SVE_SITE_DIR, 'writes an entry: run it on the bench (SVE_SITE_DIR)');
  test.skip(!existsSync(`${COLLECTION}.yaml`), 'this bench has no news collection with a teaser');
  madeFolder = !existsSync(COLLECTION);
  mkdirSync(COLLECTION, { recursive: true });
  writeFileSync(FILE, `---\nid: ${ID}\nblueprint: nyhed\ntitle: 'E2E tomt felt'\n---\n`);

  // The entry's own page; how many sections it draws is whatever the public page draws.
  const html = await (await page.request.get('/nyheder/e2e-tomt-felt')).text();
  await page.goto(`/cp/collections/nyheder/entries/${ID}`);
  const { cpFrame, preview } = await openLivePreview(page, (html.match(/\sid="id-[^"]+"/g) || []).length, {
    navigate: false,
  });
  await listen(cpFrame);

  // Empty, so the preview shows the hint as a ghost inside the field.
  const field = preview.locator('[data-sid-field="teaser"][data-sid-inline-edit]');
  await expect(field.locator('[data-sve-placeholder]')).toHaveCount(1);
  await expect(field).toHaveText('');

  await field.click();
  // The CP answers the click before the field can be typed in.
  await expect(field).toHaveAttribute('data-sve-editing', '');
  await page.keyboard.type('Ny manchet');

  // In the field itself (the ghost is gone), and in the entry's form.
  await expect(field).toHaveText('Ny manchet');
  await expect(field.locator('[data-sve-placeholder]')).toHaveCount(0);
  await expect.poll(() => messages(cpFrame)).toContain('edit-input');
  const inForm = () =>
    cpFrame.evaluate(() => [...document.querySelectorAll('textarea')].some((t) => t.value === 'Ny manchet'));
  await expect.poll(inForm).toBe(true);
});
