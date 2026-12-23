<?php

return [
    'invite' => env('TRACKER_INVITE'),
    'dav' => env('NEXTCLOUD_URL'),
    'user' => env('NEXTCLOUD_USER'),
    'password' => env('NEXTCLOUD_PASSWORD'),
    'folder' => env('NEXTCLOUD_FOLDER', 'Kicker-Tracker'),
    'examples' => env('NEXTCLOUD_EXAMPLES', 'Kicker-Tracker-Beispiele'),
    'mistral' => env('MISTRAL_API_KEY'),
    'mistral_url' => env('MISTRAL_URL', 'https://api.mistral.ai'),
];
