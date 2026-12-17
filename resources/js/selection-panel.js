/**
 * The selection panel: the left column shows the selected row and nothing else.
 *
 * What the focus panel did by isolating Statamic's whole form down to one row
 * — marks on the form's DOM, a wait for the row to mount, a second pass when
 * the block inside had not opened yet — this does by drawing the row itself.
 * Statamic's form stays where it is as the data; while something is selected
 * the column hides it and shows this panel instead, and the panel draws the
 * selected row's fields with Statamic's own components on the form's own
 * publish context (cp/surfaces/SelectionPanel.vue). No row has to mount, so
 * there is nothing to wait for: a click paints in the same frame.
 *
 * What it listens to:
 *   lib/selection.js            which row (preview click, tree, back arrow, Page Settings)
 *   lib/publish-containers.js   the page form's context, registered by the lite field
 *
 * What it tells:
 *   the dock (syncCodeDock), the block tree (listViewSyncTo) and the preview
 *   (SVE_ACTIVATE) when the selection came from the panel itself — the other
 *   sources already told them.
 *
 * The one route to the left column since 1.1.553: page sections, the blocks,
 * grid rows and Bard sets inside them, a global section's rows (its borrowed
 * entry form registers its own context when it mounts) and the header and
 * footer (the headless chrome form's context, as a tab of that form). The
 * forms themselves stay as they were — mounted out of sight as the data, with
 * their save, dirty state and the preview stash — nothing of their DOM is
 * isolated, marked or waited for any more.
 *
 * One other thing borrows the same column: a component's values, while a
 * component is open in the dock or its call is picked in the HTML tree
 * (component-props-host.js, on cp/component-props/store.js). That store is
 * the one place that says so, and this panel reads it: while the component
 * has the column the panel keeps its selection but gives up the column's
 * mark, and takes it again the moment the component lets go. Before this,
 * the mark stayed on and its rule hid the component's host, while the
 * component's own rule hid this panel — an empty column whenever the two
 * were up together, and a filled one only when Statamic's hidden form
 * happened to unmount the page's context underneath and the mark fell off.
 *
 * Build mode borrows it the same way (build-mode-host.js, on
 * cp/build-mode/store.js), with one difference: while Build has the column
 * the panel's fields are not drawn at all — unmounted, not only unmarked —
 * and drawn again on the selection the moment Content is back.
 *
 * May import: lib/, cp/, cp-state.js, cp-selectors.js, cp-section-groups.js,
 * code-dock-lazy.js, lazy/listview.js, pages.js, section-library.js. Not
 * cp.js, not the kernel.
 */
import { h, nextTick, watch } from 'vue';
import { clearSelection, currentSelection, onSelection, select } from './lib/selection.js';
import { containerContextName, onContainerContext, whenContainerContext } from './lib/publish-containers.js';
import { SELECTION_ATTR, SELECTION_PANEL_ID } from './lib/ids.js';
import { browseButton } from './lib/browse-button.js';
import { livePreviewEditorEl } from './lib/live-preview.js';
import { injectStyle } from './lib/style.js';
import { previewFrame } from './lib/preview-frame.js';
import { t } from './lib/i18n.js';
import { log } from './lib/debug.js';
import { MSG, SOURCE } from './lib/protocol.js';
import { ACTIVE_ATTR } from './cp-selectors.js';
import { panelIcon } from './cp-section-groups.js';
import { mountStatamicSurface, unmountStatamicSurface } from './cp/mount-statamic.js';
import {
  ctxKey,
  panelStore,
  panelValues,
  resolvedSelection,
  setPanelContexts,
  setPanelSelection,
} from './cp/panel/store.js';
import { componentPropsUi } from './cp/component-props/store.js';
import { buildModeUi } from './cp/build-mode/store.js';
import { handleRequestCloseChrome, handleRequestCloseGlobal } from './pages.js';
import { activateSectionsTab } from './lp-width.js';
import SelectionPanel from './cp/surfaces/SelectionPanel.vue';
import { syncCodeDock } from './code-dock-lazy.js';
import { listViewSyncTo } from './lazy/listview.js';

const STYLE_ID = '__sve-selection-panel-style';

let app = null;
let host = null;
let started = false;

/**
 * `{ uid, field }` while an ask for the asset browser waits for its field to
 * be drawn: a click in the preview on the box an image or a video with no file
 * shows (`emptyMedia` on the click message), or the preview's image door
 * (`asset-edit`, inline-edit.js). The field's own Browse is pressed then,
 * once. Every preview click sets it anew, so an older ask never rides on a
 * later click.
 */
let browseAsked = null;

/** True when the panel is the thing in the left column right now. */
export function selectionPanelShowing() {
  return !!currentSelection() && !!resolvedSelection.value;
}

/** Whether this panel takes a row: resolvable against one of the open forms. */
export function selectionPanelTakes(win, uid) {
  if (!uid || !panelStore.ctxs.length) {
    return false;
  }

  setPanelSelection({ uid });

  const takes = !!resolvedSelection.value;

  setPanelSelection(currentSelection());

  return takes;
}

/**
 * A click in the preview. The row is the block clicked (`scope`) or the
 * section (`uid`); the field, when the click landed on one, is revealed after
 * the paint. Returns false when this panel does not take the row, so the
 * caller keeps its own path for it.
 *
 * `browse`: the field's own Browse is pressed once it stands (`browseAsked`).
 * A click on an empty image or video asks it on the click message; the
 * preview's image door asks it outright.
 */
export function selectFromPreview(win, data, { browse = data?.emptyMedia === true } = {}) {
  const uid = data?.scope || data?.uid || null;
  const field = fieldHandle(data?.field);

  browseAsked = uid && field && browse ? { uid, field } : null;

  if (!uid) {
    return false;
  }

  // The page's context comes from the fields in its sections tab; on Page
  // Settings those are not mounted and there is nothing to resolve against.
  // Show the sections tab (as the focus path did) and select when it is there.
  if (!panelStore.ctxs.length) {
    activateSectionsTab(win);
    whenContainerContext('base', 2000, win).then((ctx) => {
      if (ctx && selectionPanelTakes(win, uid)) {
        select({ uid, field, source: 'preview' });
      }
    });

    return true;
  }

  if (!selectionPanelTakes(win, uid)) {
    browseAsked = null;

    return false;
  }

  const before = currentSelection();

  select({ uid, field, source: 'preview' });

  // The very same field again — the box clicked once more after the browser
  // was closed without a file: nothing changed for the panel to paint, so the
  // ask is answered from here.
  if (browseAsked && currentSelection() === before) {
    revealField(win);
  }

  return true;
}

/** A row chosen somewhere else in the CP (the tree, the outline). */
export function selectRow(win, uid, source = 'tree') {
  if (!selectionPanelTakes(win, uid)) {
    return false;
  }

  select({ uid, source });

  return true;
}

/** A whole tab of a form — the header, the footer — chosen by the editor. */
function selectTab(win, tab, ctxName, source = 'chrome') {
  if (!tab || !ctxName) {
    return false;
  }

  select({ tab, ctxName, source });

  return true;
}

/**
 * Out of what is selected, the way a person means it: a row of the page back
 * to the page; a row or tab of a global section or of the header out of that
 * form (its own close, with its unsaved-changes question), which also takes
 * the selection with it.
 */
export function leaveSelection(win, source = 'panel') {
  const row = resolvedSelection.value;
  const name = row?.ctxName || currentSelection()?.ctxName || 'base';

  if (name === 'sve-global-section') {
    handleRequestCloseGlobal(win);

    return;
  }

  // The header or the footer: out through the half's own close — the same
  // door as the bar under the preview and Escape. It asks about unsaved
  // edits, parks the drawer, takes the form down (and the selection with it)
  // and tells the preview to drop the half's focus. Taking the form down from
  // here alone left the preview faded on a header the panel had already left.
  if (name !== 'base') {
    handleRequestCloseChrome(win);

    return;
  }

  clearSelection(source);
}

/** `data-sid-field` carries a dotted path at times; the field is its last part. */
function fieldHandle(field) {
  return typeof field === 'string' && field ? field.split('.').pop() : null;
}

/** Once per page, from the Live Preview cluster's boot. */
export function initSelectionPanel(win) {
  if (started) {
    return;
  }

  started = true;

  // For the browser tests only: a way to read the form's values from outside.
  if (win.__sveDebug) {
    win.__sveDebug.values = () => JSON.parse(JSON.stringify(panelValues() || null));
    win.__sveDebug.contexts = () => panelStore.ctxs.map(containerContextName);
  }
  panelStore.strings = { back: t(win, 'selection_back'), page: t(win, 'selection_page') };
  panelStore.onBack = (parent, row) => {
    if (parent?.kind === 'tab') {
      selectTab(win, parent.handle, parent.ctxName, 'panel');
    } else if (parent?.uid) {
      selectRow(win, parent.uid, 'panel');
    } else if (row && row.ctxName !== 'base') {
      leaveSelection(win, 'panel');
    } else {
      clearSelection('panel');
    }
  };

  // The selection the panel last painted, and the timer of a switch not yet
  // made. One switch at a time: a selection that arrives while one is pending
  // rides on that timer, and the switch applies whatever is selected when it
  // runs — never the selection it was scheduled for. Applying the scheduled
  // one let an older click win over a newer: the first click blurred the
  // panel's field and waited, the second found nothing focused and painted
  // at once, and 80 ms later the first painted over it.
  let applied = null;
  let pendingSwitch = 0;

  onContainerContext((list) => {
    setPanelContexts(list);
    applied = currentSelection();
    paint(win, applied, null);
  });

  // The column changing hands. The selection stays what it is — the row is
  // still the one picked, the dock still on its file — so only the mark
  // moves: off while the component has the column, back on when it lets go.
  // Nothing is asked of the host and nothing waited for: the store flips, and
  // the mark follows before the frame is painted.
  watch([componentHasColumn, () => buildModeUi.on], () => {
    place(win, applied);
  });

  const apply = () => {
    const selection = currentSelection();
    const previous = applied;

    pendingSwitch = 0;
    applied = selection;
    setPanelSelection(selection);
    paint(win, selection, previous);
  };

  onSelection(() => {
    if (pendingSwitch) {
      return;
    }

    // A field in the panel still focused when its tree goes is a field whose
    // blur handler runs after its element is gone — Bard's reaches for
    // `$refs.container.contains` on a timer after the blur and throws. Let go
    // of the focus first and give that timer its turn; the new row paints
    // right after (measured: 5 ms was not enough in a headless Chrome).
    const active = host?.ownerDocument?.activeElement;

    if (host && active && host.contains(active) && typeof active.blur === 'function') {
      log(
        `blur before switch: ${active.tagName.toLowerCase()} focused=${active === active.ownerDocument.activeElement} hasFocus=${active.ownerDocument.hasFocus()}`
      );
      active.blur();
      log(`after blur: active=${active.ownerDocument.activeElement?.tagName?.toLowerCase()}`);
      pendingSwitch = win.setTimeout(apply, 80);

      return;
    }

    apply();
  });
}

/** The column the panel lives in: the fields column, or the editor pane when there is none. */
function column(doc) {
  return doc.querySelector('.live-preview-fields') || livePreviewEditorEl(doc);
}

/**
 * While the panel shows, Statamic's form is out of sight but not out of
 * layout. `display: none` on it changed the publish tabs' width to zero, their
 * overflow check re-rendered the tab bar, and the active tab's content — the
 * lite sections field, and with it the publish context this panel draws on —
 * unmounted 180 ms after the panel appeared. Lifted out of the flow at the
 * column's own width, invisible and untouchable, the form keeps its measurements
 * and stays mounted; the panel takes the flow. The page's own tab bar (Page
 * Settings, SEO) above the column folds to nothing the same careful way: it
 * belongs to the page, not to the row on show, and it keeps its width so the
 * tabs' overflow check has nothing new to say.
 */
function ensureStyle(doc) {
  injectStyle(
    doc,
    STYLE_ID,
    `[${SELECTION_ATTR}] { position: relative; }
[${SELECTION_ATTR}] > :not(#${SELECTION_PANEL_ID}) {
  position: absolute !important; inset: 0 !important; overflow: hidden !important;
  visibility: hidden !important; opacity: 0 !important; pointer-events: none !important;
}
#${SELECTION_PANEL_ID} { display: block; min-height: 100%; }
.live-preview-editor:has([${SELECTION_ATTR}]) [role="tablist"]:not(#${SELECTION_PANEL_ID} [role="tablist"]) {
  height: 0 !important; min-height: 0 !important; overflow: hidden !important; visibility: hidden !important;
  margin: 0 !important; padding: 0 !important; border: 0 !important;
}`
  );
}

/** The host element, in the column, mounted. Rebuilt when the column was. */
function ensureHost(win) {
  const doc = win.document;
  const col = column(doc);

  if (!col) {
    return null;
  }

  if (host && host.isConnected && host.parentElement === col) {
    return host;
  }

  teardown();
  ensureStyle(doc);
  log('ensureHost: new host');

  host = doc.createElement('div');
  host.id = SELECTION_PANEL_ID;
  col.appendChild(host);

  app = mountStatamicSurface(
    {
      setup() {
        return () => {
          const row = resolvedSelection.value;

          // Keyed on the owning form: a row of another form is a fresh tree on
          // that form's context, never the old fields re-bound. Nothing at all
          // while Build has the column: its fields unmount, and come back on
          // the selection when Content does.
          return row && !buildModeUi.on
            ? h(SelectionPanel, {
                key: ctxKey(row.ctx),
                ctx: row.ctx,
                drawIcon: panelIcon,
                onPainted: () => revealField(win),
              })
            : null;
        };
      },
    },
    host
  );

  return host;
}

function teardown() {
  unmountStatamicSurface(app, 'selection-panel: unmount the panel');

  app = null;
  host?.remove();
  host = null;
}

/**
 * Whether the component's values have the column (component-props-host.js):
 * a component open in the dock, or its call picked in the HTML tree. The
 * component's store is the one place that says so; the host draws from it
 * and so does this panel.
 */
function componentHasColumn() {
  return !!componentPropsUi.open || !!componentPropsUi.callOpen;
}

/**
 * The column's mark and the host in it, from one fact: a row is resolved and
 * the component does not have the column. Without the mark the panel's rule
 * hides nothing, so the component's host is left to its own rule; with it,
 * Statamic's form steps out of sight for the panel. Called when the selection
 * changes and when the column changes hands — the selection itself does not
 * move for the second, so only the mark is touched here.
 */
function place(win, selection) {
  const col = column(win.document);

  if (!col) {
    return false;
  }

  const resolved = !!selection && !!resolvedSelection.value;
  const showing = resolved && !componentHasColumn() && !buildModeUi.on;

  log(
    `paint showing=${showing} uid=${selection?.uid || (selection?.tab ? `tab:${selection.tab}` : null)} ctxs=${panelStore.ctxs.map(containerContextName).join('+')} resolved=${!!resolvedSelection.value}${resolved && !showing ? (buildModeUi.on ? ' build has the column' : ' component has the column') : ''}`
  );

  if (!showing) {
    col.removeAttribute(SELECTION_ATTR);

    return false;
  }

  ensureHost(win);
  col.setAttribute(SELECTION_ATTR, '');

  return true;
}

/** Show the panel for the selection, or give the column back to Statamic's form. */
function paint(win, selection, previous) {
  const doc = win.document;

  if (!column(doc)) {
    return;
  }

  place(win, selection);

  const row = selection ? resolvedSelection.value : null;

  if (!row) {
    if (previous && !selection) {
      // Back to the page: the dock follows the page, the preview drops its mark.
      syncCodeDock(win, doc, null);
    }

    return;
  }

  // The dock follows the selection, whoever made it: the tree, the outline,
  // the block tree, the panel's own back arrow. A click on the page tells the
  // dock before it selects (cp-shell/add-section.js), and a second ask for the
  // file already held changes nothing — so the dock is told here for every
  // source, and the selection is the one place it follows. Until here a click
  // in the tree reached the dock only by accident: SVE_ACTIVATE opens an inline
  // edit on a section with exactly one field, and that edit request syncs the
  // dock. A section with no field, or several, left the dock on the previous
  // file — and the tree, which marks the dock's section, jumped back to that
  // one four seconds later, with the fields icon opening its fieldset.
  if (row.uid) {
    syncCodeDock(win, doc, row.uid);
  }

  // The row already on show, another field of it clicked: the panel paints
  // nothing new and says no `painted`, so the field is revealed from here.
  if (previous && previous.uid && previous.uid === selection.uid && selection.field) {
    revealField(win);
  }

  // The panel's own back arrow is the one source that has not told the others.
  if (selection.source === 'panel' && row.uid) {
    listViewSyncTo(win, row.uid);
    previewFrame(doc)?.contentWindow?.postMessage(
      { source: SOURCE, type: MSG.SVE_ACTIVATE, ids: [row.uid, row.row?._id].filter(Boolean) },
      win.location.origin
    );
  }
}

/**
 * The field the click landed on, into view and marked, once the fields are
 * drawn. Statamic ids a field `field_<path with underscores>`; the panel's
 * path plus the handle is that id. The field's label carries it as `for` for
 * every fieldtype; the input carries it as `id` only where the fieldtype
 * puts it on one (text does, assets does not).
 *
 * A click on an empty image or video (`browseAsked`) goes on to the field's
 * own Browse button, pressed once the field stands. No button drawn — an
 * asset field whose container is still loading, or not an asset field — and
 * nothing more happens; the field is open, as for any other click.
 */
/**
 * The selected field as the panel draws it (its `.form-group`), or null while
 * it is not drawn. With `uid`, only when that row is the one selected: a door
 * from the preview (inline-edit.js) asks for the field of its own row and must
 * not be handed another row's.
 */
export function selectedFieldElement(uid = null) {
  const selection = currentSelection();
  const row = resolvedSelection.value;

  if (!host || !selection?.field || !row || (uid && selection.uid !== uid)) {
    return null;
  }

  // Statamic ids a field `field_<path>`, and since 6.4x with the publish
  // container's name in front: `field_base_<path>`. Sites run both.
  const path = `${row.path}.${selection.field}`.replaceAll('.', '_');
  const ids = [`field_${path}`, `field_${row.ctxName || 'base'}_${path}`];
  const marks = ids.map((id) => `[for="${id}"], #${CSS.escape(id)}`).join(', ');

  return host.querySelector(marks)?.closest('.form-group') || null;
}

function revealField(win) {
  const selection = currentSelection();
  const row = resolvedSelection.value;

  if (!host || !selection?.field || !row) {
    return;
  }

  nextTick(() => {
    const el = selectedFieldElement();

    host.querySelectorAll(`[${ACTIVE_ATTR}]`).forEach((node) => node.removeAttribute(ACTIVE_ATTR));

    if (!el) {
      return;
    }

    el.setAttribute(ACTIVE_ATTR, '');
    el.scrollIntoView({ block: 'nearest' });

    const asked = browseAsked;

    browseAsked = null;

    if (asked && asked.uid === selection.uid && asked.field === selection.field) {
      browseButton(el)?.click();
    }
  });
}
