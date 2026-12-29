<?php

namespace MarioHamann\StatamicVisualEditor\SiteCss;

use Statamic\Facades\Entry;
use Statamic\Facades\Site;
use Vizuall\Modo\Core\Firmaer;

/**
 * The Theme panel on a multisite with several companies (MODO° Core's
 * `Firmaer`, `modo_group` in the site's resources/sites.yaml).
 *
 * Each company may have `resources/css/firmaer/<company>.css` with only the
 * `@theme` lines that differ from site.css; the site's `{{ theme_tokens }}`
 * reads it after site.css for the site being shown. When the panel edits an
 * entry of such a company (it sends the entry id), it is shown site.css with
 * the company's values in place, and a save puts every token that differs
 * from site.css into the company's file — site.css keeps the shared values,
 * and everything outside `@theme` (utilities) is written to site.css as
 * before.
 *
 * The company of the default site edits site.css itself, as does every site
 * with one company, and every request without an entry (the stylesheet
 * editor): nothing changes for them.
 */
class FirmTheme
{
    /** The company whose own file this request edits, or '' for site.css itself. */
    public static function firm(?string $entryId): string
    {
        if (! $entryId || ! class_exists(Firmaer::class) || ! Firmaer::enabled()) {
            return '';
        }

        $entry = rescue(fn () => Entry::find($entryId), null, false);
        $site = $entry instanceof \Statamic\Entries\Entry ? $entry->locale() : null;

        if (! $site) {
            return '';
        }

        $firm = Firmaer::of($site);

        return $firm === Firmaer::of(Site::default()->handle()) ? '' : $firm;
    }

    public static function path(string $firm): string
    {
        return resource_path('css/firmaer/'.$firm.'.css');
    }

    /** site.css with the company's token values in place (and its extra tokens in the first `@theme`). */
    public static function read(string $base, string $firm): string
    {
        $own = static::tokens((string) @file_get_contents(static::path($firm)));

        if (! $own) {
            return $base;
        }

        $seen = [];
        $css = static::eachToken($base, function (string $name, string $value) use ($own, &$seen) {
            $seen[$name] = true;

            return array_key_exists($name, $own) ? $own[$name] : $value;
        });

        $extra = array_diff_key($own, $seen);

        return $extra ? static::appendToFirstTheme($css, $extra) : $css;
    }

    /**
     * Split what the panel saves: the shared file (site.css with its own
     * token values kept, the company's extra tokens left out) and the
     * company's file (every token whose value differs from site.css).
     *
     * @return array{base: string, own: string}
     */
    public static function split(string $base, string $incoming): array
    {
        $baseTokens = static::tokens($base);
        $own = array_filter(static::tokens($incoming), fn ($value, $name) => ! array_key_exists($name, $baseTokens) || ! static::same($baseTokens[$name], $value), ARRAY_FILTER_USE_BOTH);

        // Back to site.css' own values; a token site.css does not have stays out of it.
        $shared = static::eachToken($incoming, fn (string $name, string $value) => array_key_exists($name, $baseTokens) ? $baseTokens[$name] : null);

        return ['base' => $shared, 'own' => static::render($own)];
    }

    /** Write the company's file; an empty one is removed. */
    public static function writeOwn(string $firm, string $css): void
    {
        $path = static::path($firm);

        if (trim($css) === '') {
            if (is_file($path)) {
                @unlink($path);
            }

            return;
        }

        if (! is_dir(dirname($path))) {
            mkdir(dirname($path), 0755, true);
        }

        file_put_contents($path, $css);
    }

    /** `name => value` for every custom property in the file's `@theme` blocks (last one wins). */
    public static function tokens(string $css): array
    {
        $out = [];

        static::eachToken($css, function (string $name, string $value) use (&$out) {
            $out[$name] = $value;

            return $value;
        });

        return $out;
    }

    /**
     * Run `$fn(name, value)` on every `--name: value;` inside a `@theme` block.
     * It returns the new value, or null to take the line out.
     */
    protected static function eachToken(string $css, callable $fn): string
    {
        return (string) preg_replace_callback('/(@theme\b[^{]*\{)([^}]*)(\})/', function ($block) use ($fn) {
            $body = preg_replace_callback('/^([ \t]*)--([\w-]+)(\s*:\s*)([^;]+)(;[ \t]*\R?)/m', function ($m) use ($fn) {
                $value = $fn($m[2], trim($m[4]));

                return $value === null ? '' : $m[1].'--'.$m[2].$m[3].$value.$m[5];
            }, $block[2]);

            return $block[1].$body.$block[3];
        }, $css);
    }

    protected static function appendToFirstTheme(string $css, array $tokens): string
    {
        $lines = implode('', array_map(fn ($n, $v) => "  --{$n}: {$v};\n", array_keys($tokens), $tokens));

        return (string) preg_replace('/(@theme\b[^{]*\{[^}]*?)(\R?\})/', '$1'."\n".rtrim($lines, "\n").'$2', $css, 1);
    }

    protected static function render(array $tokens): string
    {
        if (! $tokens) {
            return '';
        }

        $lines = implode('', array_map(fn ($n, $v) => "  --{$n}: {$v};\n", array_keys($tokens), $tokens));

        return "/* Firmaets egne værdier – resten kommer fra site.css. Skrevet af tema-panelet. */\n@theme {\n{$lines}}\n";
    }

    protected static function same(string $a, string $b): bool
    {
        return preg_replace('/\s+/', ' ', trim($a)) === preg_replace('/\s+/', ' ', trim($b));
    }
}
