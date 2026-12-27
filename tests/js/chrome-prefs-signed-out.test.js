import { test } from 'node:test';
import assert from 'node:assert/strict';

import { chromeSet, flushChromeSave } from '../../resources/js/chrome-prefs.js';

function stubWindow(userId) {
  const store = new Map();
  const posts = [];

  return {
    posts,
    Statamic: { $config: { get: (key) => (key === 'sveUserId' ? userId : null) } },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
    document: { querySelector: () => null },
    setTimeout: () => 1,
    clearTimeout() {},
    fetch(url, init) {
      posts.push({ url, init });

      return Promise.resolve({ ok: true });
    },
  };
}

test('signed out (login page): the layout is not posted, so there is no 403 to show', () => {
  const win = stubWindow(null);

  chromeSet(win, 'sve-lp-device', 'mobile');
  flushChromeSave(win);

  assert.equal(win.posts.length, 0);
  assert.equal(win.localStorage.getItem('sve-lp-device'), 'mobile');
});

test('signed in: the layout is still posted to the user', () => {
  const win = stubWindow('abc');

  chromeSet(win, 'sve-lp-device', 'mobile');
  flushChromeSave(win);

  assert.equal(win.posts.length, 1);
  assert.equal(win.posts[0].url, '/!/sve/chrome-prefs');
});
