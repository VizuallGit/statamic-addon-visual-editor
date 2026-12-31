<?php

namespace MarioHamann\StatamicVisualEditor\Boot;

use MarioHamann\StatamicVisualEditor\StartValues;

/**
 * Every `/!/sve/…` route, in three groups. Registered explicitly: Statamic only
 * auto-loads an addon's routes/ files for the root app.
 */
final class Routes
{
    public static function register(): void
    {
        PreviewRoutes::register();
        DockRoutes::register();
        EditorRoutes::register();

        // Sample content for the two requests that make a new row.
        StartValues::register();
    }
}
