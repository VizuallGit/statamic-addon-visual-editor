<?php

namespace MarioHamann\StatamicVisualEditor\Tests;

use MarioHamann\StatamicVisualEditor\Boot\ScriptCollections;
use MarioHamann\StatamicVisualEditor\CollectionTemplateEntry;
use MarioHamann\StatamicVisualEditor\Features;
use Statamic\Facades\Collection;
use Statamic\Facades\Entry;
use Statamic\Facades\GlobalSet;
use Statamic\Facades\Role;
use Statamic\Facades\Site;
use Statamic\Facades\User;

/**
 * What the Control Panel's script is told about where an entry opens:
 * which collections can open in Live Preview, and the front page for the
 * top bar's button.
 */
class ScriptCollectionsTest extends TestCase
{
    private array $collections = [];

    protected function tearDown(): void
    {
        foreach ($this->collections as $collection) {
            $collection->delete();
        }

        User::findByEmail('script-collections@example.com')?->delete();

        parent::tearDown();
    }

    private function collection(string $handle, ?string $route = null, ?string $entryClass = null)
    {
        $collection = Collection::make($handle)->title(ucfirst($handle));

        if ($route) {
            $collection->routes($route);
        }

        if ($entryClass) {
            $collection->entryClass($entryClass);
        }

        $collection->saveQuietly();

        return $this->collections[] = $collection;
    }

    private function actingAsSuper(): void
    {
        $user = User::make()->email('script-collections@example.com')->makeSuper();
        $user->save();

        $this->actingAs($user);
    }

    public function test_a_routed_collection_is_previewable_and_one_without_a_route_is_not(): void
    {
        $routed = $this->collection('sve_sc_routed', '{slug}');
        $bare = $this->collection('sve_sc_bare');
        $site = Site::default()->handle();

        $this->assertTrue(ScriptCollections::previewable($routed, $site));
        $this->assertFalse(ScriptCollections::previewable($bare, $site));
    }

    public function test_the_templates_store_is_previewable_without_a_route(): void
    {
        config(['statamic-visual-editor.features.collection_templates' => true]);
        Features::flush();

        $templates = $this->collection('sve_sc_templates', null, CollectionTemplateEntry::class);

        $this->assertTrue(ScriptCollections::previewable($templates, Site::default()->handle()));
    }

    public function test_the_previewable_map_answers_for_every_collection_the_stores_included(): void
    {
        config(['statamic-visual-editor.features.collection_templates' => true]);
        Features::flush();

        $this->collection('sve_sc_routed', '{slug}');
        $this->collection('sve_sc_bare');
        $this->collection('sve_sc_templates', null, CollectionTemplateEntry::class);
        $this->actingAsSuper();

        $map = ScriptCollections::previewableMap();

        $this->assertTrue($map['sve_sc_routed']);
        $this->assertFalse($map['sve_sc_bare']);
        $this->assertTrue($map['sve_sc_templates']);
    }

    public function test_the_previewable_map_is_empty_without_a_user(): void
    {
        $this->collection('sve_sc_routed', '{slug}');

        $this->assertSame([], ScriptCollections::previewableMap());
    }

    public function test_the_picker_flag_and_the_map_agree(): void
    {
        $this->collection('sve_sc_routed', '{slug}');
        $this->collection('sve_sc_bare');
        $this->actingAsSuper();

        $map = ScriptCollections::previewableMap();

        foreach (ScriptCollections::pickerCollections() as $collection) {
            $this->assertSame($map[$collection['handle']], $collection['previewable'], $collection['handle']);
        }
    }

    public function test_only_previewable_collections_carry_the_open_in_preview_label(): void
    {
        config([
            'statamic-visual-editor.features.open_in_preview' => true,
            'statamic-visual-editor.features.open_in_preview_collections' => ['sve_sc_routed', 'sve_sc_bare', 'sve_sc_missing'],
        ]);
        Features::flush();

        $this->collection('sve_sc_routed', '{slug}');
        $this->collection('sve_sc_bare');
        $this->actingAsSuper();

        $this->assertSame(['sve_sc_routed'], ScriptCollections::openInPreviewCollections());
    }

    public function test_the_home_preview_button_is_on_by_default(): void
    {
        $this->assertTrue(Features::enabled('home_preview_button'));
    }

    public function test_the_home_preview_is_the_entry_at_the_root_uri(): void
    {
        $pages = $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $pages->structureContents(['root' => true])->save();

        $home = Entry::make()->collection($pages)->slug('home')->data(['title' => 'Front page']);
        $home->save();
        $pages->structure()->in(Site::default()->handle())->tree([['entry' => $home->id()]])->save();

        $this->actingAsSuper();

        $preview = ScriptCollections::homePreview();

        $this->assertNotNull($preview);
        $this->assertSame($home->id(), $preview['id']);
        $this->assertSame('Front page', $preview['title']);
        $this->assertSame($home->editUrl().'?live-preview=1', $preview['url']);
    }

    public function test_the_home_preview_works_for_an_editor_who_is_not_super(): void
    {
        $pages = $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $pages->structureContents(['root' => true])->save();

        $home = Entry::make()->collection($pages)->slug('home')->data(['title' => 'Front page']);
        $home->save();
        $pages->structure()->in(Site::default()->handle())->tree([['entry' => $home->id()]])->save();

        $role = Role::make('sve_sc_editor')->title('Editor')
            ->addPermission(['access cp', 'view sve_sc_pages entries', 'edit sve_sc_pages entries']);
        $role->save();

        $user = User::make()->email('script-collections@example.com')->assignRole($role);
        $user->save();
        $this->actingAs($user);

        try {
            $preview = ScriptCollections::homePreview();
        } finally {
            $role->delete();
        }

        $this->assertNotNull($preview);
        $this->assertSame($home->id(), $preview['id']);
    }

    /**
     * An editor with entry and globals permissions — but not "configure
     * collections" / "configure globals" — gets the Pages picker and the
     * Globals menu in Live Preview. 17/12-2026: both were empty for every
     * non-super user, because `can('edit', $collection)` asks about the
     * collection's settings, not its entries.
     */
    public function test_an_editor_who_is_not_super_gets_the_pages_picker_and_the_global_sets(): void
    {
        $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $this->collection('sve_sc_hidden', '{slug}');

        $set = GlobalSet::make('sve_sc_settings')->title('Settings');
        $set->save();
        $set->makeLocalization(Site::default()->handle())->save();

        $other = GlobalSet::make('sve_sc_other')->title('Other');
        $other->save();
        $other->makeLocalization(Site::default()->handle())->save();

        $role = Role::make('sve_sc_editor')->title('Editor')->addPermission([
            'access cp',
            'view sve_sc_pages entries', 'edit sve_sc_pages entries',
            'view sve_sc_hidden entries',
            'edit sve_sc_settings globals',
        ]);
        $role->save();

        $user = User::make()->email('script-collections@example.com')->assignRole($role);
        $user->save();
        $this->actingAs($user);

        try {
            $collections = collect(ScriptCollections::pickerCollections())->pluck('handle')->all();
            $map = ScriptCollections::previewableMap();
            $sets = collect(ScriptCollections::globalSets())->pluck('handle')->all();
            $editsSettings = ScriptCollections::canEditGlobals($user, $set);
            $editsOther = ScriptCollections::canEditGlobals($user, $other);
        } finally {
            $role->delete();
            $set->delete();
            $other->delete();
        }

        $this->assertContains('sve_sc_pages', $collections);
        $this->assertNotContains('sve_sc_hidden', $collections);
        $this->assertArrayHasKey('sve_sc_pages', $map);
        $this->assertArrayNotHasKey('sve_sc_hidden', $map);
        $this->assertSame(['sve_sc_settings'], $sets);
        $this->assertTrue($editsSettings);
        $this->assertFalse($editsOther);
    }

    public function test_there_is_no_home_preview_when_the_toggle_is_off(): void
    {
        config(['statamic-visual-editor.features.home_preview_button' => false]);
        Features::flush();

        $pages = $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $pages->structureContents(['root' => true])->save();

        $home = Entry::make()->collection($pages)->slug('home')->data(['title' => 'Front page']);
        $home->save();
        $pages->structure()->in(Site::default()->handle())->tree([['entry' => $home->id()]])->save();

        $this->actingAsSuper();

        $this->assertNull(ScriptCollections::homePreview());
    }

    public function test_there_is_no_home_preview_without_an_entry_at_the_root(): void
    {
        $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $this->actingAsSuper();

        $this->assertNull(ScriptCollections::homePreview());
    }

    public function test_there_is_no_home_preview_without_a_user(): void
    {
        $pages = $this->collection('sve_sc_pages', '{parent_uri}/{slug}');
        $pages->structureContents(['root' => true])->save();

        $home = Entry::make()->collection($pages)->slug('home')->data(['title' => 'Front page']);
        $home->save();
        $pages->structure()->in(Site::default()->handle())->tree([['entry' => $home->id()]])->save();

        $this->assertNull(ScriptCollections::homePreview());
    }
}
