<?php

namespace MarioHamann\StatamicVisualEditor;

use Illuminate\Routing\Events\RouteMatched;
use Illuminate\Support\Facades\Event;
use Statamic\Facades\Blink;
use Statamic\Facades\Fieldset;
use Statamic\Fields\Field;

/**
 * Sample content a new row starts with — and only a new row.
 *
 * Statamic drops an emptied field from a row on save
 * (`Replicator::processRow` → `Arr::removeNullValues`) and falls back to the
 * field's `default` the next time the row is opened, previewed or rendered. A
 * `default` holding sample content therefore comes back every time an editor
 * clears the field, and is stored with the next save.
 *
 * `sve_dummy` sits beside `default` in a fieldset and holds the same kind of
 * value. It is read when a row is made — a section from the library, a block
 * from a "+", Statamic's own Add Set — and when a section's picture is taken.
 * Nothing reads it for a row that already exists, so an empty field stays empty.
 *
 * `default` keeps its meaning and is right for a choice that must never be
 * empty: a width, a colour, a "Show more" label.
 */
final class StartValues
{
    public const KEY = 'sve_dummy';

    /** The requests that answer "what does a new row hold?" and nothing else. */
    private const NEW_ROW_ROUTES = [
        'sve.section-meta',
        'statamic.cp.replicator-fieldtype.set',
    ];

    public static function register(): void
    {
        Event::listen(RouteMatched::class, function (RouteMatched $event) {
            if (in_array($event->route->getName(), self::NEW_ROW_ROUTES, true)) {
                self::useAsDefaults();
            }
        });
    }

    /**
     * What a new row's field starts with: its sample content, else its default.
     *
     * An explicitly empty `default` where a field is reused (`config: { default: [] }`)
     * says "start empty here" and wins over the sample content the field brings
     * along — the same answer as the requests above give.
     */
    public static function of(Field $field): mixed
    {
        return self::declared($field) && ! self::startsEmpty($field->config())
            ? $field->get(self::KEY)
            : $field->defaultValue();
    }

    /** @param  array<string, mixed>  $config */
    private static function startsEmpty(array $config): bool
    {
        return array_key_exists('default', $config) && in_array($config['default'], [null, '', []], true);
    }

    public static function declared(Field $field): bool
    {
        return array_key_exists(self::KEY, $field->config());
    }

    /**
     * Lets the sample content stand in as `default` in every fieldset, in memory
     * and for this request only — the files are never touched.
     *
     * For the requests above. They build a new row field by field, nested rows
     * included, through Statamic's own code, which knows `default` and nothing
     * else; this way one request answers for sections, blocks and list items
     * alike, whichever button asked.
     */
    public static function useAsDefaults(): void
    {
        foreach (Fieldset::all() as $listed) {
            $fieldset = Fieldset::find($listed->handle());

            if ($fieldset === null) {
                continue;
            }

            $contents = $fieldset->contents();
            $swapped = self::swap($contents);

            if ($swapped !== $contents) {
                $fieldset->setContents($swapped);
            }
        }

        // Statamic remembers an import's resolved fields by name; one read
        // before this point would still hold the old defaults.
        foreach (array_keys(Blink::all()) as $key) {
            if (is_string($key) && str_starts_with($key, 'blueprint-imported-fields-')) {
                Blink::forget($key);
            }
        }
    }

    /**
     * @param  array<array-key, mixed>  $node
     * @return array<array-key, mixed>
     */
    public static function swap(array $node): array
    {
        foreach ($node as $key => $value) {
            if (is_array($value)) {
                $node[$key] = self::swap($value);
            }
        }

        if (array_key_exists(self::KEY, $node)) {
            $node['default'] = $node[self::KEY];
        }

        return $node;
    }
}
