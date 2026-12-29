/**
 * The theme panel in Live Preview: colors, the size scale, typography, the
 * button and the form controls — the tokens in the site's site.css `@theme`,
 * edited like a design tool, one tab each.
 *
 * Own surface. Does not import overlay, preview, bridge or the template dock.
 * Two speeds: a change paints into the preview at once (the variables are set
 * on the preview's `<html>`); Save writes site.css through the site-css
 * endpoint, and the site's `{{ theme_tokens }}` tag serves the saved values
 * on the next render — no build.
 */
import './cp/theme-panel/theme-panel.css';
import { mountSurface } from './cp/mount.js';
import { openCpOverlay } from './cp/open-overlay.js';
import { t } from './lib/i18n.js';
import { csrfToken } from './lib/csrf.js';
import { entryQuery } from './lib/live-preview.js';
import { logCaught } from './lib/caught.js';
import { pageDocuments, previewDocument } from './lib/preview-frame.js';
import { RIGHT_PANEL_FILL, releaseRightShellIfEmpty, showInRightShell } from './right-dock.js';
import { closeRightPanels } from './section-library.js';
import ThemePanelPane from './cp/surfaces/ThemePanelPane.vue';
import ChoiceDialog from './cp/surfaces/ChoiceDialog.vue';
import FontDialog from './cp/surfaces/FontDialog.vue';
import { themePanelUi as ui } from './cp/theme-panel/store.js';
import {
  MAX_VARIANTS,
  familyMode,
  generateSteps,
  isCoreColor,
  isHex,
  nameProblem,
  nudgeSteps,
  readColors,
  remakeSteps,
  scaleSteps,
  writeColors,
} from './cp/theme-panel/palette.js';
import { readTokens, writeTokens } from './cp/theme-panel/tokens.js';
import { MIN_VIEWPORT, inferViewport, nextSizeName, parseSize, sizeValue } from './cp/theme-panel/sizes.js';
import {
  BUTTON_TOKENS,
  INPUT_TOKENS,
  LEVEL_TOKENS,
  TITLE_TOKENS,
  TYPE_TOKENS,
  firstFamily,
  isManaged,
} from './cp/theme-panel/presets.js';
import {
  highlightNameProblem,
  isHighlightValue,
  nextHighlightName,
  readHighlights,
} from './cp/theme-panel/highlights.js';
import { applyListing, installedNames, loadFonts, refreshPageFonts } from './cp/theme-panel/fonts.js';
import {
  bodyProblem,
  compilerCss,
  dedent,
  lockedUtilities,
  setUtilityLock,
  utilityBodies,
  utilityNameProblem,
  writeUtilities,
} from './cp/theme-panel/utilities.js';
import { propNameProblem, propValueProblem, readCustomProps, writeCustomProps } from './cp/theme-panel/custom-props.js';
import { classNameProblem, readClasses, writeClasses } from './cp/theme-panel/custom-classes.js';
import { CLASS_CHIPS, applyUsage, classRows, ownedRules } from './cp/theme-panel/site-classes.js';
import { loadSnippets, snippetHandlers } from './cp/theme-panel/snippets.js';
import { paintUtilities, swapSiteCss, utilityCandidates } from './cp/theme-panel/utility-paint.js';
import { CONTAINER_WIDTHS, widthRem } from './lib/container-widths.js';

import { THEME_PANEL_ID as PANEL_ID } from './theme-panel-lazy.js';

export { PANEL_ID };

const ENTRY = 'site.css';
const VARS = 'var.css';
const CLASSES = 'custom-classes.css';
const CLASS_DRAFT_ID = '__sve-theme-class-draft';

const TABS = ['colors', 'spacing', 'containers', 'fonts', 'type', 'styles', 'button', 'forms'];

let app = null;
let keySeq = 0;
let loadSeq = 0;
/** Custom properties this panel has set on the preview, so they can be taken off again. */
let painted = new Set();
/** The tokens as they stood in the file when it was read or saved — a save writes only what differs. */
let savedTokens = new Map();
/** Where the saved sizes stop growing, in px: a size not changed keeps its text while this holds. */
let savedViewport = null;
/** The `@utility` bodies as they stood in the file when it was read or saved. */
let savedUtilities = new Map();
/** Utilities saved while the server could not build the site's CSS: still drawn in the preview. */
const unbuilt = new Set();
let utilitySeq = 0;
let utilityTimer = null;
let utilitiesPainted = false;
let onFrameLoad = null;

async function request(win, url, options = {}) {
  const res = await win.fetch(`${url}${url.includes('?') ? '&' : '?'}kind=css${entryQuery(win)}`, {
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'XMLHttpRequest',
      'X-CSRF-TOKEN': csrfToken(win),
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...options,
  });

  if (!res.ok) {
    throw new Error(String(res.status));
  }
  return res.json();
}

async function readFile(win, path = ENTRY) {
  const data = await request(win, `/!/sve/site-css/file?path=${encodeURIComponent(path)}`);

  return String(data.css || '');
}

function colorUi(family) {
  return {
    key: `color-${++keySeq}`,
    name: family.name,
    value: family.value,
    steps: family.steps,
    ...familyMode(family),
    fresh: false,
    problem: null,
  };
}

function sizeUi(name, value) {
  const size = parseSize(value);

  return size
    ? { key: `size-${++keySeq}`, name, value, min: size.min, max: size.max, fresh: false, problem: null }
    : null;
}

function plainFamilies(families) {
  return families.map(({ name, value, steps }) => ({ name, value, steps }));
}

/** The families in fonts.css and the ones the page has fonts for, plus the ones the theme names. */
function fontFamilies(win) {
  const names = new Set(installedNames());
  const doc = previewDocument(win);

  doc?.fonts?.forEach((face) => names.add(face.family.replace(/^['"]|['"]$/g, '')));

  [ui.type['font-base'], ui.type['font-heading'], ui.type['title-font']].forEach(
    (stack) => stack && names.add(firstFamily(stack))
  );
  names.delete('Iconfont');

  return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

function remember(css) {
  const tokens = readTokens(css);

  ui.saved = css;
  savedTokens = tokens;
  ui.families = readColors(css).map(colorUi);
  // Each color's step names as saved: what the Colors tab says will go on the next save.
  ui.savedSteps = Object.fromEntries(ui.families.map((f) => [f.name, f.steps.map((s) => String(s.name))]));
  ui.sizes = [...tokens]
    .filter(([name]) => name.startsWith('size-'))
    .map(([name, value]) => sizeUi(name, value))
    .filter(Boolean);
  ui.widths = CONTAINER_WIDTHS.map((w) => ({ key: w.key, px: parseSize(tokens.get(w.token))?.max ?? null }));
  // Where the sizes stop growing is what they say themselves; the Normal width only while none of them is fluid.
  ui.maxViewport = inferViewport(ui.sizes.map((s) => s.value)) || findWidth('normal')?.px || 1280;
  savedViewport = ui.maxViewport;
  ui.fluidWidth = fluidWidthAt(ui.maxViewport);
  ui.gutter = tokens.get('gutter') || 'var(--size-700)';
  // A highlight keeps its key over a save, so its row stays where it is.
  const highlightKeys = new Map(ui.highlights.map((x) => [x.name, x.key]));

  ui.savedHighlights = Object.fromEntries(readHighlights(tokens).map((x) => [x.name, x.value]));
  ui.highlights = readHighlights(tokens).map(({ name, value }) => ({
    key: highlightKeys.get(name) || `highlight-${++keySeq}`,
    name,
    value,
    problem: null,
  }));
  ui.type = Object.fromEntries(TYPE_TOKENS.map((name) => [name, tokens.get(name) || '']));
  ui.button = Object.fromEntries(BUTTON_TOKENS.map((name) => [name, tokens.get(name) || '']));
  ui.input = Object.fromEntries(INPUT_TOKENS.map((name) => [name, tokens.get(name) || '']));
  ui.leadings = [...tokens]
    .filter(([name, value]) => name.startsWith('leading-') && /^[\d.]+$/.test(value))
    .map(([name, value]) => ({ name: name.slice('leading-'.length), value }));
  // A utility keeps its key over a save, so its open editor stays as it is.
  const keys = new Map(ui.utilities.map((u) => [u.name, u.key]));

  const locks = lockedUtilities(css);

  savedUtilities = utilityBodies(css);
  ui.savedUtilities = Object.fromEntries(savedUtilities);
  ui.utilities = [...savedUtilities].map(([name, body]) => utilityUi(name, body, keys.get(name), locks.has(name)));
  ui.dirty = false;
}

function utilityUi(name, body, key = `utility-${++keySeq}`, locked = false) {
  return { key, name, body, fresh: false, problem: null, locked };
}

const findUtility = (key) => ui.utilities.find((u) => u.key === key) || null;

function propProblem(p) {
  const name = propNameProblem(
    p.name,
    ui.props.filter((o) => o !== p).map((o) => o.name)
  );

  if (name) {
    return name;
  }

  const value = propValueProblem(p.value);

  if (value === 'empty') {
    return 'value';
  }

  return value === 'chars' ? 'valuechars' : null;
}

function rememberProps(css) {
  const keys = new Map(ui.props.map((p) => [p.name, p.key]));

  ui.vars = css;
  ui.savedProps = Object.fromEntries(readCustomProps(css).map((p) => [p.name, p.value]));
  ui.props = readCustomProps(css).map((p) => ({
    key: keys.get(p.name) || `prop-${++keySeq}`,
    name: p.name,
    value: p.value,
    fresh: false,
    problem: null,
  }));
}

/** What a save changes in var.css: `{ name: value }` or `{ name: null }` to remove. */
function propChanges() {
  const out = {};

  for (const p of ui.props) {
    if (p.problem || !p.name) {
      continue;
    }

    const value = p.value.trim();

    if (p.fresh || ui.savedProps[p.name] !== value) {
      out[p.name] = value;
    }
  }

  for (const name of Object.keys(ui.savedProps)) {
    if (!ui.props.some((p) => p.name === name)) {
      out[name] = null;
    }
  }

  return out;
}

/** A new utility's name first, then braces that do not pair up. */
function utilityProblem(u) {
  const name = u.fresh
    ? utilityNameProblem(
        u.name,
        ui.utilities.filter((o) => o !== u).map((o) => o.name)
      )
    : null;

  return name || bodyProblem(u.body);
}

/**
 * What a save changes among the utilities: `{ name: body }` for a new or
 * edited one, `{ name: null }` for one that is gone. `forPaint` keeps a body
 * whose braces do not pair up yet — the preview tries it; a save never does.
 */
function utilityChanges(forPaint = false) {
  const changes = {};

  for (const u of ui.utilities) {
    const usable = !u.problem || (forPaint && u.problem === 'braces');

    if (usable && savedUtilities.get(u.name) !== dedent(u.body)) {
      changes[u.name] = u.body;
    }
  }

  for (const name of savedUtilities.keys()) {
    if (!ui.utilities.some((u) => u.name === name)) {
      changes[name] = null;
    }
  }

  return changes;
}

/**
 * Draw the utilities being edited, and the saved ones the server has not
 * built yet, into the preview's built stylesheet (utility-paint.js), compiled
 * by the dock's Tailwind. The newest call wins; CSS that Tailwind cannot read
 * yet (half typed) leaves the last paint on screen.
 */
async function drawUtilities(win) {
  const mine = ++utilitySeq;
  const changes = utilityChanges(true);
  const names = [...new Set([...Object.keys(changes), ...unbuilt])];
  const docs = pageDocuments(win);

  if (!names.length) {
    if (utilitiesPainted) {
      paintUtilities(docs, [], '');
      utilitiesPainted = false;
    }

    return;
  }

  const candidates = utilityCandidates(docs, names);
  const draft = compilerCss(writeUtilities(ui.saved, changes));

  try {
    const { compileDraft } = await import('./tw-compile.js');
    const css = await compileDraft(win, draft, candidates);

    if (mine === utilitySeq) {
      paintUtilities(pageDocuments(win), names, css);
      utilitiesPainted = true;
    }
  } catch (error) {
    // Not CSS Tailwind can read yet: the next keystroke tries again.
    logCaught('theme-panel: draw the utilities being typed', error);
  }
}

/**
 * The classes being edited, drawn over the built stylesheet until it is built
 * again: `custom-classes.css` sits in `@layer base` of the site's CSS, so a
 * later rule in that layer takes the same place. Beside `<head>`, where no morph
 * or head sync meets it. An edited class's rules replace nothing yet: a line
 * taken out stays until the build.
 */
function drawClasses(win) {
  const css = ui.classes
    .filter((c) => c.name && !c.problem && (ui.savedClasses[c.name] ?? null) !== dedent(c.body))
    .map((c) => `.${c.name} {\n${c.body}\n}`)
    .join('\n');

  for (const doc of pageDocuments(win)) {
    let sheet = doc.getElementById(CLASS_DRAFT_ID);

    if (!css) {
      sheet?.remove();
      continue;
    }

    if (!sheet) {
      sheet = doc.createElement('style');
      sheet.id = CLASS_DRAFT_ID;
      doc.documentElement.append(sheet);
    }

    sheet.textContent = `@layer base {\n${css}\n}`;
  }
}

function utilityChanged(win) {
  ui.dirty = true;
  ui.status = '';
  win.clearTimeout(utilityTimer);
  utilityTimer = win.setTimeout(() => void drawUtilities(win), 120);
}

/**
 * Build the site's CSS on the server (SiteBuild.php) and put the new file in
 * the preview, which then shows exactly what visitors get. When the server
 * cannot build, the tab says why and the paint stays.
 */
async function buildSiteCss(win) {
  ui.status = t(win, 'theme_utilities_building');

  let reason = 'error';

  try {
    const data = await request(win, '/!/sve/site-css/build', { method: 'POST', body: '{}' });

    if (data.ok && data.css) {
      unbuilt.clear();
      ui.buildNote = '';
      // Once the new sheet is in, anything typed during the build is drawn on it.
      pageDocuments(win).forEach((doc) => swapSiteCss(doc, data.css, () => void drawUtilities(win)));
      drawClasses(win);

      return;
    }

    reason = data.reason || reason;
  } catch (error) {
    // The server did not answer: said below, and why in the console.
    logCaught('theme-panel: build the site CSS', error);
  }

  ui.buildNote = t(win, 'theme_utilities_not_built', { reason: t(win, `theme_utilities_reason_${reason}`) });
}

function findWidth(key) {
  return ui.widths.find((w) => w.key === key) || null;
}

/** The container width the sizes stop growing at: its key, '' when no width is that wide. */
function fluidWidthAt(px) {
  return ui.widths.find((w) => w.px === px)?.key || '';
}

/** A container width as written: unchanged, the file's own text. */
function widthText(width, token) {
  const saved = savedTokens.get(token);

  return parseSize(saved)?.max === width.px ? saved : widthRem(width.px);
}

/** A size as written: unchanged (same min, max and where it stops growing), the file's own text. */
function sizeText(size) {
  const saved = parseSize(size.value);

  if (
    size.value &&
    saved &&
    saved.min === size.min &&
    saved.max === size.max &&
    (savedViewport === ui.maxViewport || saved.min === saved.max)
  ) {
    return size.value;
  }

  return sizeValue(size.min, size.max, ui.maxViewport);
}

/** Every token the panel manages besides colors, as the tabs say: name => value. */
function desiredTokens() {
  const out = {};

  for (const { key, token } of CONTAINER_WIDTHS) {
    const width = findWidth(key);

    if (width?.px) {
      out[token] = widthText(width, token);
    }
  }

  if (ui.gutter) {
    out.gutter = ui.gutter;
  }

  for (const x of ui.highlights) {
    if (!x.problem) {
      out[`color-${x.name}`] = x.value;
    }
  }

  for (const size of ui.sizes) {
    if (size.problem) {
      continue;
    }

    out[size.name] = sizeText(size);

    // A size new in this session is a Tailwind class through `--spacing-*` and
    // `--text-*` (`p-1300`, `text-1300`), pointing at itself. The file's own
    // sizes keep exactly the lines they have.
    if (!savedTokens.has(size.name)) {
      const suffix = size.name.slice('size-'.length);

      for (const utility of ['spacing', 'text']) {
        if (!savedTokens.has(`${utility}-${suffix}`)) {
          out[`${utility}-${suffix}`] = `var(--${size.name})`;
        }
      }
    }
  }

  for (const [name, value] of Object.entries({ ...ui.type, ...ui.button, ...ui.input })) {
    if (value) {
      out[name] = value;
    }
  }

  return out;
}

/** What a save changes in the file: the tokens that differ from it; sizes and heading overrides that are gone (null). */
function tokenChanges() {
  const want = desiredTokens();
  const changes = {};

  for (const [name, value] of Object.entries(want)) {
    if (savedTokens.get(name) !== value) {
      changes[name] = value;
    }
  }

  for (const name of savedTokens.keys()) {
    if (name.startsWith('size-') && !(name in want) && !ui.sizes.some((s) => s.name === name)) {
      changes[name] = null;
    }

    // A heading level set back to "as the headings" loses its own line, and so
    // does a Title value set back to its default.
    if ((LEVEL_TOKENS.includes(name) || TITLE_TOKENS.includes(name)) && !ui.type[name]) {
      changes[name] = null;
    }

    // A highlight that is gone (or renamed) loses its line.
    if (name.startsWith('color-') && isHighlightValue(savedTokens.get(name)) && !(name in want)) {
      changes[name] = null;
    }
  }

  // A removed size takes along its `--spacing-*` / `--text-*` lines, but only
  // lines that point at exactly it — nothing else is touched.
  for (const [name, value] of Object.entries(changes)) {
    if (value !== null || !name.startsWith('size-')) {
      continue;
    }

    const suffix = name.slice('size-'.length);

    for (const utility of ['spacing', 'text']) {
      if (savedTokens.get(`${utility}-${suffix}`) === `var(--${name})`) {
        changes[`${utility}-${suffix}`] = null;
      }
    }
  }

  return changes;
}

/** The custom properties `{{ theme_tokens }}` would write for this state: colors (plus short names) and the rest. */
function propertiesFor(families, tokens) {
  const want = new Map();

  for (const f of families) {
    if (f.problem) {
      continue;
    }

    const set = (name, value) => {
      want.set(`--color-${name}`, value);
      want.set(`--${name}`, `var(--color-${name})`);
    };

    if (f.value) {
      set(f.name, f.value);
    }

    (f.steps || []).forEach((step) => set(`${f.name}-${step.name}`, step.value));
  }

  for (const [name, value] of Object.entries(tokens)) {
    if (value === null) {
      continue;
    }

    // A highlight is a color token too: `--color-highlight-1` and the short `--highlight-1`.
    if (name.startsWith('color-') && isHighlightValue(value)) {
      want.set(`--${name}`, value);
      want.set(`--${name.slice('color-'.length)}`, `var(--${name})`);
    } else if (isManaged(name)) {
      want.set(`--${name}`, value);
    }
  }

  return want;
}

/** Set every value on the preview's `<html>`, and take off the ones that are gone. */
function paint(win, want = propertiesFor(ui.families, desiredTokens())) {
  for (const p of ui.props) {
    if (p.name && !p.problem) {
      want.set(`--${p.name}`, p.value);
    }
  }

  for (const doc of pageDocuments(win)) {
    const style = doc.documentElement.style;

    for (const [name, value] of want) {
      style.setProperty(name, value);
    }

    for (const name of painted) {
      if (!want.has(name)) {
        style.removeProperty(name);
      }
    }
  }

  painted = new Set(want.keys());
}

function changed(win) {
  ui.dirty = true;
  ui.status = '';
  paint(win);
}

const findColor = (key) => ui.families.find((f) => f.key === key) || null;
const findSize = (key) => ui.sizes.find((s) => s.key === key) || null;
const findHighlight = (key) => ui.highlights.find((x) => x.key === key) || null;

/** Every highlight's name against the others and the palette — a rename or removal can free or take a name. */
function checkHighlights() {
  for (const x of ui.highlights) {
    x.problem = highlightNameProblem(
      x.name,
      ui.highlights.filter((o) => o !== x).map((o) => o.name),
      ui.families
    );
  }
}

/**
 * A family's tints and shades as its counts make them, not nudged. A saved
 * color's step names stay (remakeSteps) — templates may use them —
 * `previousBase` being the base the current steps were made from. A color not
 * saved yet is used nowhere, so its names simply follow lightness.
 */
function madeSteps(f, previousBase = f.value) {
  const counts = { tints: f.tints, shades: f.shades };

  return (f.fresh ? generateSteps(f.value, counts) : remakeSteps(f.value, counts, f.steps, previousBase)).map(
    ({ name, value }) => ({ name, value })
  );
}

/**
 * Steps follow the counts; with both at zero a generated family has none.
 * Each step keeps its nudge, by name; a name that went keeps none.
 * A scale is always 50–950, so its names never move.
 */
function remake(f, previousBase = f.value) {
  if (f.scale) {
    f.steps = scaleSteps(f.value).map(({ name, value }) => ({ name, value }));
    f.nudges = {};
    f.generated = true;
  } else if (f.tints || f.shades) {
    const made = madeSteps(f, previousBase);
    const names = new Set(made.map((step) => step.name));

    f.nudges = Object.fromEntries(Object.entries(f.nudges || {}).filter(([name]) => names.has(name)));
    f.steps = nudgeSteps(f.value, { tints: f.tints, shades: f.shades }, made, f.nudges);
    f.generated = true;
  } else if (f.generated) {
    f.steps = [];
    f.nudges = {};
  }
}

/** Why `name` cannot be a new color, or null. The preview is asked whether the site already has `--name`. */
function colorProblem(win, f, name) {
  const problem = nameProblem(
    name,
    [...ui.families.filter((o) => o !== f), ...ui.highlights].map((o) => o.name)
  );

  if (problem) {
    return problem;
  }

  const doc = previewDocument(win);
  const existing =
    !painted.has(`--${name}`) && doc
      ? doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue(`--${name}`).trim()
      : '';

  return existing ? 'clash' : null;
}

function sizeProblem(size, name) {
  if (!/^size-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    return 'format';
  }

  return ui.sizes.some((o) => o !== size && o.name === name) ? 'taken' : null;
}

/**
 * The "Add font" dialog over the Control Panel. What it installs is on the
 * server already; here the store takes the new list, the Typography dropdowns
 * offer the font, and the preview fetches the new fonts.css.
 */
function openFontDialog(win) {
  const overlay = openCpOverlay(win.document, FontDialog, {
    win,
    onInstalled: (listing, message) => {
      overlay.dismiss();
      fontsInstalled(win, listing, message);
    },
    onClose: () => {},
  });
}

let fontsStatusTimer = null;

function fontsInstalled(win, listing, message) {
  applyListing(win, listing);
  ui.fonts = fontFamilies(win);
  refreshPageFonts(pageDocuments(win));
  ui.fontsStatus = message || '';
  win.clearTimeout(fontsStatusTimer);
  fontsStatusTimer = win.setTimeout(() => {
    ui.fontsStatus = '';
  }, 5000);
}

/** Ask before a saved thing is removed: templates may use it. */
function confirmRemove(win, title, body, remove) {
  const overlay = openCpOverlay(win.document, ChoiceDialog, {
    title,
    body,
    buttons: [
      { value: 'cancel', label: t(win, 'cancel'), variant: 'muted' },
      { value: 'ok', label: t(win, 'theme_panel_remove'), variant: 'danger' },
    ],
    onPick: (value) => {
      overlay.dismiss();

      if (value === 'ok') {
        remove();
        changed(win);
      }
    },
    onClose: () => overlay.dismiss(),
  });
}

/**
 * What the site's CSS defines, for the Classes tab — asked for the first time
 * the tab is opened, not on every panel load. A failure leaves the list empty
 * rather than throwing: the tab then says so, and the other tabs still work.
 */
let classRowsAsked = false;

function loadClassRows(win) {
  if (classRowsAsked) {
    return;
  }

  classRowsAsked = true;

  win
    .fetch('/!/sve/site-css/defined', {
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    })
    .then((res) => (res.ok ? res.json() : { defined: [] }))
    .then((data) => {
      ui.classSources = { entry: data?.entry || 'site.css', classes: data?.classes || CLASSES };
      ui.classRows = classRows(ownedRules(data?.defined, ui.classSources));

      readFile(win, ui.classSources.classes)
        .then((css) => {
          ui.classFile = String(css || '');
          ui.classes = readClasses(ui.classFile).map((c) => ({
            key: `class-${++keySeq}`,
            name: c.name,
            body: c.body,
            fresh: false,
            problem: null,
          }));
          ui.savedClasses = Object.fromEntries(ui.classes.map((c) => [c.name, c.body]));
        })
        .catch(() => {
          // No classes file yet — the first "New class" makes it.
          ui.classFile = '';
          ui.classes = [];
          ui.savedClasses = {};
        });

      // The count walks the whole site, so it comes after: the list is usable
      // straight away and the usage fills in. Until it lands nothing reads as
      // unused — see chipKeeps().
      return win
        .fetch('/!/sve/site-css/usage', {
          credentials: 'same-origin',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        })
        .then((res) => (res.ok ? res.json() : null))
        .then((counted) => {
          if (counted?.usage) {
            ui.classRows = applyUsage(ui.classRows, counted.usage);
          }
        })
        .catch(() => {});
    })
    .catch(() => {
      classRowsAsked = false;
    });
}

const handlers = (win) => ({
  onClose: () => closeThemePanel(win),
  onSave: () => void saveTheme(win),
  // One section open at a time; its header again closes it.
  onTab: (tab) => {
    if (TABS.includes(tab)) {
      ui.tab = ui.tab === tab ? '' : tab;

      if (ui.tab === 'styles') {
        loadClassRows(win);
        // Read again each time: a snippet saved in the dock a moment ago is here.
        void loadSnippets(win);
      }
    }
  },

  // CSS snippets under Styles — their own files, saved row by row (theme-panel/snippets.js).
  ...snippetHandlers(win),

  // Colors
  onAddColor: () => {
    const f = colorUi({ name: '', value: '#6b7280', steps: [] });

    f.fresh = true;
    f.problem = 'empty';
    ui.families.unshift(f);
    ui.openKey = f.key;
    ui.dirty = true;
  },
  onOpen: (key) => {
    ui.openKey = ui.openKey === key ? '' : key;
  },
  onName: (key, name) => {
    const f = findColor(key);

    if (f?.fresh) {
      f.name = String(name).trim();
      f.problem = colorProblem(win, f, f.name);
      changed(win);
    }
  },
  onColor: (key, value) => {
    const f = findColor(key);
    const v = String(value).trim();

    if (!f || isCoreColor(f.name) || !isHex(v)) {
      return;
    }

    const before = f.value;

    f.value = v.toLowerCase();

    if (f.generated) {
      remake(f, before);
    }

    changed(win);
  },
  // Names by lightness again, asked for: classes with the old names stop working (the tab says which).
  onRenameByLightness: (key) => {
    const f = findColor(key);

    if (f?.generated && !isCoreColor(f.name) && (f.tints || f.shades)) {
      const counts = { tints: f.tints, shades: f.shades };
      const renamed = generateSteps(f.value, counts).map(({ name, value }) => ({ name, value }));
      // Same steps in the same order, new names: each nudge moves to its step's new name.
      const old = [...f.steps].sort((a, b) => Number(a.name) - Number(b.name));

      f.nudges = Object.fromEntries(
        renamed.map((step, i) => [step.name, f.nudges?.[old[i]?.name] || 0]).filter(([, d]) => d)
      );
      f.steps = nudgeSteps(f.value, counts, renamed, f.nudges);
      changed(win);
    }
  },
  // A tint or shade a little lighter or darker. Only that step is made again,
  // so the others keep the very colors they have.
  onNudge: (key, name, d) => {
    const f = findColor(key);

    if (!f || isCoreColor(f.name) || f.scale || !f.generated || !(f.tints || f.shades)) {
      return;
    }

    const nudges = { ...f.nudges, [name]: Number(d) || 0 };
    const step = nudgeSteps(f.value, { tints: f.tints, shades: f.shades }, madeSteps(f), nudges).find(
      (s) => s.name === name
    );

    if (!step) {
      return;
    }

    if (!nudges[name]) {
      delete nudges[name];
    }

    f.nudges = nudges;
    f.steps = f.steps.map((s) => (s.name === name ? { name, value: step.value } : s));
    changed(win);
  },
  // Tints and shades, or the full 50–950 scale. Back from the scale gives three of each.
  onMode: (key, mode) => {
    const f = findColor(key);
    const scale = mode === 'scale';

    if (!f || isCoreColor(f.name) || !f.value || f.scale === scale) {
      return;
    }

    f.scale = scale;
    f.tints = scale ? 0 : 3;
    f.shades = scale ? 0 : 3;
    f.nudges = {};
    remake(f);
    changed(win);
  },
  onToggle: (key, kind, on) => {
    const f = findColor(key);

    if (f && !isCoreColor(f.name)) {
      f[kind] = on ? f[kind] || 3 : 0;
      remake(f);
      changed(win);
    }
  },
  onCount: (key, kind, n) => {
    const f = findColor(key);

    if (f && !isCoreColor(f.name)) {
      f[kind] = Math.max(0, Math.min(MAX_VARIANTS, n));
      remake(f);
      changed(win);
    }
  },
  onStep: (key, name, value) => {
    const f = findColor(key);
    const step = f?.steps.find((s) => s.name === name);

    if (step && !f.generated && !isCoreColor(f.name) && isHex(value)) {
      step.value = String(value).toLowerCase();
      changed(win);
    }
  },
  onRemoveColor: (key) => {
    const f = findColor(key);
    const remove = () => {
      ui.families = ui.families.filter((o) => o !== f);
    };

    if (!f || isCoreColor(f.name)) {
      return;
    }

    if (f.fresh) {
      remove();
      changed(win);

      return;
    }

    confirmRemove(
      win,
      t(win, 'theme_colors_remove_title', { name: f.name }),
      t(win, 'theme_colors_remove_body', { name: f.name }),
      remove
    );
  },

  // Spacing
  onAddSize: () => {
    const last = ui.sizes[ui.sizes.length - 1];
    const size = {
      key: `size-${++keySeq}`,
      name: nextSizeName(ui.sizes.map((s) => s.name)),
      value: '',
      min: last ? last.min : 16,
      max: last ? last.max : 16,
      fresh: true,
      problem: null,
    };

    ui.sizes.push(size);
    ui.selectedSize = size.key;
    changed(win);
  },
  onSizeName: (key, name) => {
    const size = findSize(key);

    if (size?.fresh) {
      size.name = `size-${String(name)
        .trim()
        .replace(/^size-/, '')}`;
      size.problem = sizeProblem(size, size.name);
      changed(win);
    }
  },
  onSize: (key, field, px) => {
    const size = findSize(key);
    const n = Number(px);

    if (size && (field === 'min' || field === 'max') && Number.isFinite(n) && n > 0) {
      size[field] = n;
      changed(win);
    }
  },
  onSelectSize: (key) => {
    ui.selectedSize = key;
  },
  onRemoveSize: (key) => {
    const size = findSize(key);
    const remove = () => {
      ui.sizes = ui.sizes.filter((s) => s !== size);
    };

    if (!size) {
      return;
    }

    if (size.fresh) {
      remove();
      changed(win);

      return;
    }

    confirmRemove(
      win,
      t(win, 'theme_spacing_remove_title', { name: size.name }),
      t(win, 'theme_spacing_remove_body'),
      remove
    );
  },
  onFluidWidth: (key) => {
    const width = findWidth(key);

    if (width?.px > MIN_VIEWPORT) {
      ui.fluidWidth = key;
      ui.maxViewport = width.px;
      changed(win);
    }
  },
  // Containers: each width in px, written in rem. The sizes follow the one they stop growing at.
  onWidth: (key, px) => {
    const width = findWidth(key);
    const n = Math.round(Number(px));

    if (!width || !Number.isFinite(n) || n <= 0) {
      return;
    }

    width.px = n;

    if (ui.fluidWidth === key) {
      if (n > MIN_VIEWPORT) {
        ui.maxViewport = n;
      } else {
        ui.fluidWidth = '';
      }
    }

    changed(win);
  },
  onGutter: (value) => {
    const next = String(value || '').replace(/\s+/g, '');

    if (/^var\(--size-[\w-]+\)$/.test(next)) {
      ui.gutter = next;
      changed(win);
    }
  },

  // Highlights: a name pointing at a palette color, under the palette.
  onAddHighlight: () => {
    const first = ui.families.find((f) => f.name && !f.problem && (f.value || f.steps?.length));

    if (!first) {
      return;
    }

    const value = first.value ? `var(--color-${first.name})` : `var(--color-${first.name}-${first.steps[0].name})`;

    ui.highlights.push({
      key: `highlight-${++keySeq}`,
      name: nextHighlightName(ui.highlights.map((x) => x.name)),
      value,
      problem: null,
    });
    changed(win);
  },
  onHighlightName: (key, name) => {
    const x = findHighlight(key);

    if (!x) {
      return;
    }

    x.name = String(name || '').trim();
    checkHighlights();
    changed(win);
  },
  onHighlightValue: (key, value) => {
    const x = findHighlight(key);

    if (x && isHighlightValue(value)) {
      x.value = String(value).trim();
      changed(win);
    }
  },
  onRemoveHighlight: (key) => {
    ui.highlights = ui.highlights.filter((x) => x.key !== key);
    checkHighlights();
    changed(win);
  },

  // Fonts: added at once, no Save — the dropdowns and the preview have them straight away.
  onAddFont: () => openFontDialog(win),

  // Typography, button and forms
  onType: (name, value) => {
    if (TYPE_TOKENS.includes(name)) {
      ui.type[name] = value;
      changed(win);
    }
  },
  onButton: (name, value) => {
    if (BUTTON_TOKENS.includes(name)) {
      ui.button[name] = value;
      changed(win);
    }
  },
  onInput: (name, value) => {
    if (INPUT_TOKENS.includes(name)) {
      ui.input[name] = value;
      changed(win);
    }
  },

  // Utilities: the editor's text is the body; the preview follows it.
  onAddUtility: () => {
    const u = { key: `utility-${++keySeq}`, name: '', body: '', fresh: true, problem: 'empty' };

    ui.utilities.unshift(u);
    ui.openUtility = u.key;
    ui.dirty = true;
  },
  onOpenUtility: (key) => {
    ui.openUtility = ui.openUtility === key ? '' : key;
  },

  // Classes
  onAddUtilityFromClasses: () => {
    const u = { key: `utility-${++keySeq}`, name: '', body: '', fresh: true, problem: 'empty' };

    ui.utilities.unshift(u);
    ui.classRows = [
      {
        name: '',
        kind: 'utility',
        files: [ui.classSources.entry],
        selectors: [],
        props: [],
        ambient: false,
        fresh: true,
        key: u.key,
      },
      ...ui.classRows,
    ];
    ui.openClassKey = u.key;
    ui.dirty = true;
  },
  onClassName: (key, name) => {
    const c = ui.classes.find((o) => o.key === key);

    if (c?.fresh) {
      c.name = String(name).trim().replace(/^\./, '');
      c.problem = classNameProblem(
        c.name,
        ui.classes.filter((o) => o !== c).map((o) => o.name)
      );

      const row = ui.classRows.find((r) => r.key === key);

      if (row) {
        row.name = c.name;
      }

      ui.dirty = true;
      drawClasses(win);
    }
  },
  onClassBody: (key, body) => {
    const c = ui.classes.find((o) => o.key === key);

    if (c) {
      c.body = String(body);
      ui.dirty = true;
      drawClasses(win);
    }
  },
  onRemoveClass: (key) => {
    const c = ui.classes.find((o) => o.key === key);

    if (!c) {
      return;
    }

    ui.classes = ui.classes.filter((o) => o !== c);
    ui.classRows = ui.classRows.filter((r) => r.name !== c.name || r.kind === 'utility');
    ui.removedClasses = [...(ui.removedClasses || []), c.name].filter((n) => n);
    ui.dirty = true;
  },
  onOpenClassKey: (key) => {
    ui.openClassKey = ui.openClassKey === key ? '' : key;
  },
  onClassQuery: (query) => {
    ui.classQuery = String(query || '');
  },
  onClassChip: (chip) => {
    ui.classChip = CLASS_CHIPS.includes(chip) ? chip : CLASS_CHIPS[0];
  },
  onOpenClass: (name) => {
    ui.openClass = ui.openClass === name ? '' : name;
  },
  onUtilityName: (key, name) => {
    const u = findUtility(key);

    if (u?.fresh) {
      u.name = String(name).trim();
      u.problem = utilityProblem(u);
      utilityChanged(win);
    }
  },
  onUtilityBody: (key, body) => {
    const u = findUtility(key);

    if (u) {
      u.body = String(body);
      u.problem = utilityProblem(u);
      utilityChanged(win);
    }
  },
  // The lock is saved at once, on the file as it is now. A super admin's switch.
  onLockUtility: async (key) => {
    const u = findUtility(key);

    if (!u || u.fresh || !ui.canLock || savedUtilities.get(u.name) !== dedent(u.body)) {
      return;
    }

    const locked = !u.locked;

    u.locked = locked;

    try {
      const css = setUtilityLock(await readFile(win), u.name, locked);

      await request(win, '/!/sve/site-css', {
        method: 'POST',
        body: JSON.stringify({ path: ENTRY, css }),
      });
      ui.saved = css;
      win.dispatchEvent(new CustomEvent('sve:site-css-saved', { detail: { path: ENTRY } }));
    } catch {
      u.locked = !locked;
      ui.status = t(win, 'theme_panel_error');
    }
  },
  onRemoveUtility: (key) => {
    const u = findUtility(key);
    const remove = () => {
      ui.utilities = ui.utilities.filter((o) => o !== u);
      utilityChanged(win);
    };

    if (!u) {
      return;
    }

    if (u.fresh) {
      remove();

      return;
    }

    confirmRemove(
      win,
      t(win, 'theme_utilities_remove_title', { name: u.name }),
      t(win, 'theme_utilities_remove_body', { name: u.name }),
      remove
    );
  },

  // Custom properties in var.css. The preview follows the value; Save writes the file.
  onAddProp: () => {
    const p = { key: `prop-${++keySeq}`, name: '', value: '', fresh: true, problem: 'empty' };

    ui.props.unshift(p);
    ui.openProp = p.key;
    ui.dirty = true;
  },
  onOpenProp: (key) => {
    ui.openProp = ui.openProp === key ? '' : key;
  },
  onPropName: (key, name) => {
    const p = ui.props.find((o) => o.key === key);

    if (p?.fresh) {
      p.name = String(name).trim();
      p.problem = propProblem(p);
      changed(win);
    }
  },
  onPropValue: (key, value) => {
    const p = ui.props.find((o) => o.key === key);

    if (p) {
      p.value = String(value);
      p.problem = propProblem(p);
      changed(win);
    }
  },
  onRemoveProp: (key) => {
    const p = ui.props.find((o) => o.key === key);
    const remove = () => {
      ui.props = ui.props.filter((o) => o !== p);
      changed(win);
    };

    if (!p) {
      return;
    }

    if (p.fresh) {
      remove();

      return;
    }

    confirmRemove(win, t(win, 'theme_props_remove_title', { name: p.name }), t(win, 'theme_props_remove_body'), remove);
  },
});

async function load(win) {
  const mine = ++loadSeq;

  ui.loading = true;
  ui.status = '';

  try {
    // The fonts are a list of their own; the theme loads without them.
    const [css, vars] = await Promise.all([
      readFile(win),
      readFile(win, VARS).catch(() => null),
      loadFonts(win).catch(() => false),
    ]);

    if (mine !== loadSeq || !isThemePanelOpen(win.document)) {
      return;
    }

    remember(css);

    if (vars !== null) {
      rememberProps(vars);
    }

    ui.buildNote = '';
    ui.fonts = fontFamilies(win);
  } catch {
    ui.status = t(win, 'theme_panel_error');
  } finally {
    ui.loading = false;
  }
}

/**
 * Write every tab into the file as it is on disk now, not as it was when the
 * panel opened: colors touch only color lines, tokens only the lines that
 * changed, so an edit made in the stylesheet editor meanwhile survives.
 */
/**
 * `{ name: body }` for every class whose body moved, and `{ name: null }` for
 * every one removed. A nameless fresh row is skipped — it is not a class yet.
 */
function classChanges() {
  const out = {};

  for (const name of ui.removedClasses || []) {
    out[name] = null;
  }

  for (const c of ui.classes) {
    if (!c.name) {
      continue;
    }

    if (c.fresh || ui.savedClasses[c.name] !== dedent(c.body)) {
      out[c.name] = c.body;
    }
  }

  return out;
}

export async function saveTheme(win) {
  if (ui.saving || !ui.dirty) {
    return true;
  }

  if (
    ui.families.some((f) => f.problem) ||
    ui.highlights.some((x) => x.problem) ||
    ui.sizes.some((s) => s.problem) ||
    ui.utilities.some((u) => u.problem) ||
    ui.props.some((p) => p.problem) ||
    ui.classes.some((c) => c.problem)
  ) {
    const braces = ui.utilities.some((u) => u.problem === 'braces');

    ui.status = t(win, braces ? 'theme_utilities_braces' : 'theme_panel_fix_names');

    return false;
  }

  ui.saving = true;
  ui.status = t(win, 'theme_panel_saving');

  try {
    const changes = tokenChanges();
    const utilityEdits = utilityChanges();
    const css = writeUtilities(
      writeTokens(writeColors(await readFile(win), plainFamilies(ui.families)), changes),
      utilityEdits
    );

    await request(win, '/!/sve/site-css', {
      method: 'POST',
      body: JSON.stringify({ path: ENTRY, css }),
    });

    const propEdits = propChanges();

    if (ui.vars && Object.keys(propEdits).length) {
      const next = writeCustomProps(ui.vars, propEdits);

      await request(win, '/!/sve/site-css', {
        method: 'POST',
        body: JSON.stringify({ path: VARS, css: next }),
      });
      rememberProps(next);
    }

    const classEdits = classChanges();

    if (Object.keys(classEdits).length) {
      const next = writeClasses(ui.classFile, classEdits);

      await request(win, '/!/sve/site-css', {
        method: 'POST',
        body: JSON.stringify({ path: ui.classSources.classes, css: next }),
      });

      ui.classFile = next;
      ui.savedClasses = Object.fromEntries(ui.classes.filter((c) => c.name).map((c) => [c.name, dedent(c.body)]));
      ui.classes.forEach((c) => {
        c.fresh = false;
      });
      ui.removedClasses = [];
    }

    const { tab, openKey, selectedSize, openUtility, openProp } = ui;

    remember(css);
    Object.assign(ui, {
      tab,
      openKey: ui.families.some((f) => f.key === openKey) ? openKey : '',
      selectedSize,
      openUtility: ui.utilities.some((u) => u.key === openUtility) ? openUtility : '',
      openProp: ui.props.some((p) => p.key === openProp) ? openProp : '',
    });
    // The dock's Tailwind forgets the theme it kept, so the new colors, sizes
    // and fonts are classes it suggests and paints straight away.
    win.dispatchEvent(new CustomEvent('sve:site-css-saved', { detail: { path: ENTRY } }));

    // A utility is a rule in the built stylesheet, not a token on :root: the
    // page shows the saved one once the site's CSS is built again.
    if (Object.keys(utilityEdits).length || Object.keys(propEdits).length || Object.keys(classEdits).length) {
      Object.keys(utilityEdits).forEach((name) => unbuilt.add(name));
      await buildSiteCss(win);
    }

    ui.status = t(win, 'theme_panel_saved');
    win.setTimeout(() => {
      if (ui.status === t(win, 'theme_panel_saved')) {
        ui.status = '';
      }
    }, 1200);

    return true;
  } catch {
    ui.status = t(win, 'theme_panel_error');

    return false;
  } finally {
    ui.saving = false;
  }
}

export function themePanelAllowed(win) {
  return win.Statamic?.$config?.get?.('sveFeatures')?.site_css === true;
}

export function isThemePanelOpen(doc) {
  return !!doc?.getElementById(PANEL_ID);
}

/**
 * Take the panel down. `keep` (another tool took the sidebar with unsaved
 * changes): the edits stay in the store and painted, for the next open.
 * Otherwise what is saved stays painted — the page on screen was rendered
 * before the save and still carries the old values in its <head>.
 */
function teardown(win, { keep = false } = {}) {
  if (!keep) {
    paint(win, propertiesFor(readColors(ui.saved), Object.fromEntries(readTokens(ui.saved))));
    // Utilities as saved: what was only typed leaves the preview; what was
    // saved but not built yet stays drawn.
    const locks = new Map(ui.utilities.map((u) => [u.name, u.locked]));

    ui.utilities = [...savedUtilities].map(([name, body]) => utilityUi(name, body, undefined, locks.get(name)));
    ui.props = Object.entries(ui.savedProps).map(([name, value]) => ({
      key: `prop-${++keySeq}`,
      name,
      value,
      fresh: false,
      problem: null,
    }));
    win.clearTimeout(utilityTimer);
    void drawUtilities(win);
    pageDocuments(win).forEach((doc) => doc.getElementById(CLASS_DRAFT_ID)?.remove());
  }

  if (onFrameLoad) {
    win.document.removeEventListener('load', onFrameLoad, true);
    onFrameLoad = null;
  }

  app?.unmount();
  app = null;

  if (!keep) {
    ui.families = [];
    ui.sizes = [];
    ui.openKey = '';
    ui.openUtility = '';
    ui.dirty = false;
  }

  ui.status = '';
  win.document.getElementById(PANEL_ID)?.remove();
  releaseRightShellIfEmpty(win);
  // The shell listens for this: the top-bar icon, the preview's inset.
  win.dispatchEvent(new CustomEvent('sve-right-dock-change', { detail: {} }));
}

/** True while the unsaved-changes question is on screen — a second close waits for it. */
let asking = false;

/**
 * Close. With unsaved changes, ask first — unless `force`: another tool is
 * taking the sidebar, and the changes are kept for the next open instead.
 * Safe to call twice (the sidebar's own close button and ours both do).
 */
export function closeThemePanel(win, { force = false } = {}) {
  if (!isThemePanelOpen(win.document) || asking) {
    return;
  }

  if (force || !ui.dirty) {
    teardown(win, { keep: force && ui.dirty });

    return;
  }

  asking = true;

  const overlay = openCpOverlay(win.document, ChoiceDialog, {
    title: t(win, 'theme_panel_unsaved_title'),
    body: t(win, 'theme_panel_unsaved_body'),
    buttons: [
      { value: 'discard', label: t(win, 'theme_panel_discard'), variant: 'muted' },
      { value: 'save', label: t(win, 'theme_panel_save'), variant: 'primary' },
    ],
    onPick: async (value) => {
      overlay.dismiss();

      try {
        if (value === 'save' && !(await saveTheme(win))) {
          return;
        }

        teardown(win);
      } finally {
        asking = false;
      }
    },
    onClose: () => {
      asking = false;
      overlay.dismiss();
    },
  });
}

/** Every `theme_*` string the panel shows, by key without the prefix. */
function labels(win) {
  const strings = win.Statamic?.$config?.get?.('sveStrings') || {};

  return Object.fromEntries(
    Object.keys(strings)
      .filter((key) =>
        /^theme_(panel|colors|spacing|containers|fonts|type|button|forms|utilities|classes|props)_/.test(key)
      )
      .map((key) => [key.replace(/^theme_/, ''), t(win, key)])
  );
}

/**
 * Into the shared right sidebar, like every other tool: the others close
 * (pinned ones stay), the preview moves over for it, and the sidebar's own
 * pin and close sit in the panel's header.
 */
function openThemePanel(win) {
  const doc = win.document;
  const panel = doc.createElement('div');

  closeRightPanels(win, [PANEL_ID]);
  panel.id = PANEL_ID;
  panel.style.cssText = RIGHT_PANEL_FILL;
  ui.labels = labels(win);
  ui.canLock = win.Statamic?.$config?.get?.('sveUserSuper') === true;
  app = mountSurface(ThemePanelPane, panel, handlers(win));
  // Tells the shell (sve-right-dock-change): the top-bar icon lights, the preview moves over.
  showInRightShell(win, panel);

  // A preview that reloads (another edit, a size switched on) gets the
  // unsaved values back.
  onFrameLoad = (event) => {
    if (event.target?.tagName === 'IFRAME') {
      win.setTimeout(() => {
        paint(win);
        void drawUtilities(win);
      }, 0);
    }
  };
  doc.addEventListener('load', onFrameLoad, true);

  // Opened on Styles: the snippet files as they are now, the way the tab
  // button would read them.
  if (ui.tab === 'styles') {
    void loadSnippets(win);
  }

  // Unsaved changes from before another tool took the sidebar: back as they were.
  if (ui.dirty && ui.saved) {
    ui.fonts = fontFamilies(win);
    paint(win);

    return;
  }

  void load(win);
}

export function toggleThemePanel(win) {
  if (!themePanelAllowed(win)) {
    return;
  }

  if (isThemePanelOpen(win.document)) {
    closeThemePanel(win);

    return;
  }

  openThemePanel(win);
}
