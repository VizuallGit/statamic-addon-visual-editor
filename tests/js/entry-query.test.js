import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryQuery } from '../../resources/js/lib/live-preview.js';

const win = (pathname) => ({ location: { pathname } });

test('the Theme panel names the entry it edits, so a company can have its own theme', () => {
  assert.equal(entryQuery(win('/cp/collections/pages/entries/home-truckcenter')), '&entry=home-truckcenter');
  assert.equal(entryQuery(win('/cp/collections/pages/entries/a b')), '&entry=a%20b');
});

test('off an entry there is nothing to add', () => {
  assert.equal(entryQuery(win('/cp/globals/site_settings')), '');
  assert.equal(entryQuery(win('/cp')), '');
});
