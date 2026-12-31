<?php

namespace MarioHamann\StatamicVisualEditor\Tests;

use MarioHamann\StatamicVisualEditor\Modifiers\IsDefault;
use MarioHamann\StatamicVisualEditor\SectionDefaults\Values;
use MarioHamann\StatamicVisualEditor\StartValues;
use Statamic\Facades\Fieldset;
use Statamic\Fields\Field;
use Statamic\Fields\Fields;
use Statamic\Fields\FieldTransformer;

class StartValuesTest extends TestCase
{
    /** A section with a heading, a block list from another fieldset, and a width. */
    private const SECTION = [
        ['handle' => 'title', 'field' => ['type' => 'text', StartValues::KEY => 'Overskrift']],
        ['handle' => 'more', 'field' => ['type' => 'text', 'default' => 'Vis flere']],
        ['handle' => 'content', 'field' => 'start_blocks.blocks', 'config' => ['display' => 'Content']],
    ];

    private string $directory;

    protected function setUp(): void
    {
        parent::setUp();

        $this->directory = sys_get_temp_dir().'/sve-start-values-'.uniqid();
        mkdir($this->directory);
        Fieldset::setDirectory($this->directory);

        Fieldset::make('start_blocks')->setContents(['fields' => [[
            'handle' => 'blocks',
            'field' => [
                'type' => 'replicator',
                StartValues::KEY => [['type' => 'headline'], ['type' => 'links']],
                'sets' => ['items' => ['sets' => [
                    'headline' => ['fields' => [
                        ['handle' => 'headline', 'field' => ['type' => 'text', StartValues::KEY => 'Indtast din overskrift']],
                        ['handle' => 'size', 'field' => ['type' => 'text', 'default' => 'large']],
                    ]],
                    'links' => ['fields' => [
                        ['handle' => 'text', 'field' => ['type' => 'text', 'default' => 'Læs mere']],
                    ]],
                ]]],
            ],
        ]]])->save();
        Fieldset::make('start_section')->setContents(['fields' => self::SECTION])->save();
    }

    protected function tearDown(): void
    {
        array_map('unlink', glob($this->directory.'/*.yaml') ?: []);
        rmdir($this->directory);

        parent::tearDown();
    }

    /** One page builder with that section in it, as Statamic would build it. */
    private function builder(): Field
    {
        return new Field('page_sections', [
            'type' => 'replicator',
            'sets' => ['main' => ['sets' => ['hero' => ['fields' => [['import' => 'start_section']]]]]],
        ]);
    }

    public function test_a_cleared_field_stays_empty_when_the_row_is_opened_again(): void
    {
        $saved = $this->builder()->setValue([
            ['_id' => 'a1', 'type' => 'hero', 'enabled' => true, 'title' => null, 'more' => null, 'content' => []],
        ])->process()->value();

        $this->assertArrayNotHasKey('title', $saved[0]);

        $opened = $this->builder()->setValue($saved)->preProcess()->value();

        $this->assertNull($opened[0]['title']);
        $this->assertSame([], $opened[0]['content']);
        // A `default` is a choice that may not be empty, and still comes back.
        $this->assertSame('Vis flere', $opened[0]['more']);
    }

    public function test_a_row_saved_without_the_field_renders_without_sample_content(): void
    {
        $row = $this->builder()->setValue([['id' => 'a1', 'type' => 'hero']])->augment()->value()->value()[0];

        $this->assertNull($row['title']);
        $this->assertSame('Vis flere', $row['more']);
        $this->assertEmpty($row['content']);
    }

    public function test_a_new_row_starts_with_the_sample_content_all_the_way_down(): void
    {
        StartValues::useAsDefaults();

        $row = (new Fields([['import' => 'start_section']]))->all()
            ->map(fn (Field $field) => $field->fieldtype()->preProcess($field->defaultValue()));

        $this->assertSame('Overskrift', $row['title']);
        $this->assertSame('Vis flere', $row['more']);
        $this->assertSame(['headline', 'links'], array_column($row['content'], 'type'));
        $this->assertSame('Indtast din overskrift', $row['content'][0]['headline']);
        $this->assertSame('large', $row['content'][0]['size']);
        $this->assertSame('Læs mere', $row['content'][1]['text']);
    }

    public function test_the_fieldset_files_are_never_changed(): void
    {
        $before = file_get_contents($this->directory.'/start_blocks.yaml');

        StartValues::useAsDefaults();

        $this->assertSame($before, file_get_contents($this->directory.'/start_blocks.yaml'));
    }

    public function test_an_override_where_the_field_is_used_wins(): void
    {
        $fields = new Fields([[
            'handle' => 'content',
            'field' => 'start_blocks.blocks',
            'config' => [StartValues::KEY => [['type' => 'links']]],
        ]]);

        $this->assertSame([['type' => 'links']], StartValues::of($fields->all()['content']));
    }

    public function test_an_empty_default_where_the_field_is_used_starts_it_empty(): void
    {
        $items = [['handle' => 'content', 'field' => 'start_blocks.blocks', 'config' => ['default' => []]]];

        $this->assertSame([], StartValues::of((new Fields($items))->all()['content']));

        StartValues::useAsDefaults();

        $this->assertSame([], (new Fields($items))->all()['content']->defaultValue());
    }

    public function test_the_picture_of_a_section_shows_the_sample_content(): void
    {
        $values = Values::resolve([['import' => 'start_section']], 'hero');

        $this->assertSame('Overskrift', $values['title']);
        $this->assertSame('Indtast din overskrift', $values['content'][0]['headline']);
        $this->assertSame('Læs mere', $values['content'][1]['text']);
    }

    public function test_sample_content_left_as_it_was_still_counts_as_a_placeholder(): void
    {
        Fieldset::make('start_text')->setContents(['fields' => [
            ['handle' => 'start_text', 'field' => ['type' => 'text', StartValues::KEY => 'Indtast din tekst']],
        ]])->save();

        $modifier = new IsDefault;

        $this->assertTrue($modifier->index('Indtast din tekst', ['start_text'], []));
        $this->assertTrue($modifier->index('', ['start_text'], []));
        $this->assertFalse($modifier->index('Vores egen tekst', ['start_text'], []));
    }

    public function test_only_the_requests_that_make_a_new_row_see_it(): void
    {
        $this->assertNotNull(app('router')->getRoutes()->getByName('sve.section-meta'));
        $this->assertNotNull(app('router')->getRoutes()->getByName('statamic.cp.replicator-fieldtype.set'));

        $this->get('/!/sve/entry-blueprint');
        $this->assertArrayNotHasKey('default', Fieldset::find('start_section')->contents()['fields'][0]['field']);

        $this->get('/!/sve/section-meta');
        $this->assertSame('Overskrift', Fieldset::find('start_section')->contents()['fields'][0]['field']['default']);
    }

    public function test_the_field_settings_form_keeps_the_key(): void
    {
        $field = FieldTransformer::fromVue([
            'type' => 'inline',
            'handle' => 'title',
            'fieldtype' => 'text',
            'config' => ['type' => 'text', 'display' => 'Title', StartValues::KEY => 'Overskrift'],
        ]);

        $this->assertSame('Overskrift', $field['field'][StartValues::KEY]);
    }
}
