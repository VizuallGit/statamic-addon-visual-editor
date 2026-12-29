<?php

namespace MarioHamann\StatamicVisualEditor\Tests;

use MarioHamann\StatamicVisualEditor\SiteCss\FirmTheme;

/**
 * The Theme panel on a multisite with several companies: site.css keeps the
 * shared values, the company's file only the ones that differ.
 */
class FirmThemeTest extends TestCase
{
    private const BASE = "@import 'tailwindcss';\n\n@theme {\n  --color-primary-500: #727692;\n  --font-heading: 'Merriweather', serif;\n  --size-400: 1rem;\n}\n\n@utility card {\n  padding: 1rem;\n}\n";

    protected function tearDown(): void
    {
        @unlink(FirmTheme::path('testfirma'));
        @rmdir(dirname(FirmTheme::path('testfirma')));

        parent::tearDown();
    }

    public function test_one_company_without_an_entry_edits_site_css(): void
    {
        $this->assertSame('', FirmTheme::firm(null));
        $this->assertSame('', FirmTheme::firm('no-such-entry'));
    }

    public function test_read_without_a_company_file_is_site_css(): void
    {
        $this->assertSame(self::BASE, FirmTheme::read(self::BASE, 'testfirma'));
    }

    public function test_read_puts_the_company_values_in_place(): void
    {
        FirmTheme::writeOwn('testfirma', "@theme {\n  --color-primary-500: #ff0000;\n  --color-brand: #00ff00;\n}\n");

        $css = FirmTheme::read(self::BASE, 'testfirma');

        $this->assertStringContainsString('--color-primary-500: #ff0000;', $css);
        $this->assertStringContainsString('--color-brand: #00ff00;', $css);
        $this->assertStringContainsString("--font-heading: 'Merriweather', serif;", $css);
        $this->assertStringContainsString('@utility card', $css);
    }

    public function test_split_keeps_shared_values_in_site_css_and_differences_in_the_company_file(): void
    {
        $incoming = str_replace('#727692', '#ff0000', self::BASE);
        $incoming = str_replace("  --size-400: 1rem;\n", "  --size-400: 1rem;\n  --color-brand: #00ff00;\n", $incoming);
        $incoming = str_replace('padding: 1rem;', 'padding: 2rem;', $incoming);

        $parts = FirmTheme::split(self::BASE, $incoming);

        // site.css: the shared colour is back, the company's extra token is not there, the utility edit is kept.
        $this->assertStringContainsString('--color-primary-500: #727692;', $parts['base']);
        $this->assertStringNotContainsString('--color-brand', $parts['base']);
        $this->assertStringContainsString('padding: 2rem;', $parts['base']);

        $this->assertSame(['color-primary-500' => '#ff0000', 'color-brand' => '#00ff00'], FirmTheme::tokens($parts['own']));
    }

    public function test_split_of_unchanged_css_gives_an_empty_company_file(): void
    {
        $parts = FirmTheme::split(self::BASE, self::BASE);

        $this->assertSame(self::BASE, $parts['base']);
        $this->assertSame('', $parts['own']);
    }

    public function test_read_then_split_round_trips(): void
    {
        FirmTheme::writeOwn('testfirma', "@theme {\n  --color-primary-500: #ff0000;\n}\n");

        $parts = FirmTheme::split(self::BASE, FirmTheme::read(self::BASE, 'testfirma'));

        $this->assertSame(self::BASE, $parts['base']);
        $this->assertSame(['color-primary-500' => '#ff0000'], FirmTheme::tokens($parts['own']));
    }
}
