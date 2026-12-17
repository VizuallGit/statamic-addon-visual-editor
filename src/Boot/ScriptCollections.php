<?php

namespace MarioHamann\StatamicVisualEditor\Boot;

use MarioHamann\StatamicVisualEditor\Features;
use MarioHamann\StatamicVisualEditor\Stores;
use Statamic\Facades\Collection;
use Statamic\Facades\Entry;
use Statamic\Facades\GlobalSet;
use Statamic\Facades\Nav;
use Statamic\Facades\Site;
use Statamic\Facades\User;
use Statamic\Statamic;
use Statamic\Structures\Page;

/**
 * What the Control Panel's script is told about collections and global sets:
 * the picker's collections, the ones that open in the preview, the global
 * sets this user may edit, the saved sections' names. Split out of
 * Boot\ControlPanelScript in WP7c, verbatim.
 */
final class ScriptCollections
{
    /**
     * The collections offered in the preview's collection picker.
     *
     * All of them, not only the previewable ones: jumping straight to "new blog
     * post" is worth having even where there's no page to show. `previewable`
     * says which can actually open in Live Preview (see `previewable()`). The
     * flag is computed, not configured, so a collection starts previewing
     * itself the day it's given a route. Permission-filtered: the picker
     * offers what you may edit.
     */
    public static function pickerCollections(): array
    {
        if (! $user = User::current()) {
            return [];
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();

        return Collection::all()
            ->filter(fn ($collection) => self::canEditEntries($user, $collection))
            // The editor's own stores are not somewhere you navigate to. They hold
            // fragments — a section, a stack of sections — and neither can ever be
            // previewed as a page, so they would only ever sit in this list greyed
            // out as "no preview". You reach them from the sections panel, which is
            // where they mean something.
            ->reject(fn ($collection) => in_array($collection->handle(), Stores::all(), true))
            ->map(fn ($collection) => [
                'handle' => $collection->handle(),
                'title' => $collection->title(),
                'previewable' => self::previewable($collection, $site),
                'createUrl' => $collection->createEntryUrl($site),
            ])
            ->sortBy('title', SORT_NATURAL | SORT_FLAG_CASE)
            ->values()
            ->all();
    }

    /**
     * `previewable()` for every collection this user may edit, by handle —
     * the editor's own stores included. The Collections drawer in Live
     * Preview can land on any collection, the stores among them (the Templates
     * store opens in Live Preview, the others do not), and it reads this
     * before it moves. Same answer as the picker's flag, from the same
     * function.
     *
     * @return array<string, bool>
     */
    public static function previewableMap(): array
    {
        if (! $user = User::current()) {
            return [];
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();

        return Collection::all()
            ->filter(fn ($collection) => self::canEditEntries($user, $collection))
            ->mapWithKeys(fn ($collection) => [$collection->handle() => self::previewable($collection, $site)])
            ->all();
    }

    /**
     * Can an entry of this collection open in Live Preview?
     *
     * Asked of the entry class itself — `livePreviewUrl()` is what Statamic's
     * own publish form asks before it draws the Live Preview button. For an
     * ordinary collection that means a route on this site; the Templates
     * store (`CollectionTemplateEntry`) answers yes without one, because its
     * preview target is the addon's own endpoint. One question, one answer,
     * wherever it is asked.
     */
    public static function previewable($collection, string $site): bool
    {
        // A probe id: the URL needs one, and a fresh entry has none.
        return Entry::make()->id('sve-probe')->collection($collection)->locale($site)->livePreviewUrl() !== null;
    }

    /**
     * The site's front page, for the Control Panel's top-bar button: the entry
     * at `/` on the selected site, as a Live Preview URL. Null when there is no
     * such entry, when it cannot be previewed, or when this user may not edit
     * it — and the button stays away.
     *
     * @return array{id: string, title: string, url: string}|null
     */
    public static function homePreview(): ?array
    {
        if (! Features::enabled('home_preview_button') || ! $user = User::current()) {
            return null;
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();
        // findByUri gives a structure Page for a structured collection; the
        // policy needs the entry itself (a Page has no blueprint, so
        // EntryPolicy::hasAnotherAuthor fails for every non-super user).
        $entry = Entry::findByUri('/', $site);
        $entry = $entry instanceof Page ? $entry->entry() : $entry;

        if (! $entry || ! $user->can('edit', $entry) || $entry->livePreviewUrl() === null) {
            return null;
        }

        return [
            'id' => (string) $entry->id(),
            'title' => (string) ($entry->value('title') ?? ''),
            'url' => $entry->editUrl().'?live-preview=1',
        ];
    }

    /**
     * The site's navigations, for the tree's Nav loop.
     *
     * Only the ones built in Navigation — the pages collection's own tree is
     * offered beside them by the panel, because `{{ nav }}` reaches it through
     * `handle="collection::pages"` rather than through a navigation at all.
     *
     * Empty is a real answer: a site with no navigations still loops its pages,
     * and the panel says so instead of showing a picker with nothing in it.
     */
    public static function navigations(): array
    {
        if (! User::current()) {
            return [];
        }

        return Nav::all()
            ->map(fn ($nav) => [
                'handle' => $nav->handle(),
                'title' => $nav->title(),
            ])
            ->sortBy('title', SORT_NATURAL | SORT_FLAG_CASE)
            ->values()
            ->all();
    }

    /**
     * The collections whose rows carry an "Open in Live Preview" label in the
     * Control Panel's listings and page tree.
     *
     * Filtered down to the ones that can actually be previewed (`previewable()`).
     * A collection without a route has no page to render, so Statamic draws no
     * Live Preview button — an entry there would sit behind the cover waiting
     * for something that is never coming. Named or not, those get no label.
     *
     * @return array<int, string>
     */
    public static function openInPreviewCollections(): array
    {
        if (! Features::enabled('open_in_preview')) {
            return [];
        }

        $chosen = Features::setting('open_in_preview_collections', []);

        if (! is_array($chosen) || $chosen === []) {
            return [];
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();

        return collect($chosen)
            ->filter(function ($handle) use ($site) {
                $collection = Collection::findByHandle($handle);

                return $collection && self::previewable($collection, $site);
            })
            ->values()
            ->all();
    }

    public static function globalSets(): array
    {
        if (! $user = User::current()) {
            return [];
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();

        return GlobalSet::all()
            ->map(function ($set) use ($site, $user) {
                $variables = $set->in($site) ?? $set->in(Site::default()->handle());

                return $variables && self::canEditGlobals($user, $set, $variables) ? [
                    'handle' => $set->handle(),
                    'title' => $set->title(),
                    'url' => $variables->editUrl(),
                    // How many fields the set's blueprint has: none means the
                    // preview's bar for it has nothing to save and stays away.
                    'fields' => self::fieldCount($set),
                ] : null;
            })
            ->filter()
            ->values()
            ->all();
    }

    /**
     * May this user edit the entries of a collection?
     *
     * Not `can('edit', $collection)`: in Statamic that is the collection's own
     * settings (route, blueprints …) and only a super user or "configure
     * collections" passes — so an editor with every entry permission got an
     * empty picker, and the Pages icon in Live Preview did nothing.
     */
    public static function canEditEntries($user, $collection): bool
    {
        return $user->isSuper() || $user->hasPermission("edit {$collection->handle()} entries");
    }

    /**
     * May this user edit a global set's values?
     *
     * Asked of the variables, not the set: `can('edit', $set)` is the set's
     * configuration ("configure globals"), which an editor never has. The
     * variables' policy is the one behind "edit {handle} globals".
     */
    public static function canEditGlobals($user, $set, $variables = null): bool
    {
        if ($user->isSuper()) {
            return true;
        }

        $variables ??= $set->in(Site::selected()?->handle() ?? Site::default()->handle())
            ?? $set->in(Site::default()->handle());

        return $variables
            ? $user->can('edit', $variables)
            : $user->hasPermission("edit {$set->handle()} globals");
    }

    private static function fieldCount($set): ?int
    {
        try {
            return $set->blueprint()->fields()->all()->count();
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * What each saved (global) section calls itself, keyed by entry id.
     *
     * A page holds only a reference. The block tree names the row by the source's
     * section type ("Hero style 5") rather than by the reference set ("Global
     * section"), and this map is how it looks that up without a round-trip.
     *
     * @return array<string, array{title: string, section_type: string}>
     */
    public static function savedSectionLabels(): array
    {
        $handle = config('statamic-visual-editor.saved_sections.collection', 'saved_sections');

        if (! Collection::findByHandle($handle)) {
            return [];
        }

        $site = Site::selected()?->handle() ?? Site::default()->handle();

        try {
            return Entry::query()
                ->where('collection', $handle)
                ->where('site', $site)
                ->get()
                ->mapWithKeys(fn ($entry) => [
                    $entry->id() => [
                        'title' => (string) ($entry->value('title') ?? ''),
                        'section_type' => (string) ($entry->value('section_type') ?? ''),
                    ],
                ])
                ->all();
        } catch (\Throwable) {
            return [];
        }
    }
}
