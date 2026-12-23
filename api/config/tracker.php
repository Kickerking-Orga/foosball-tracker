<?php

return [
    'invite' => env('TRACKER_INVITE'),
    'dav' => env('NEXTCLOUD_URL'),
    'user' => env('NEXTCLOUD_USER'),
    'password' => env('NEXTCLOUD_PASSWORD'),
    'folder' => env('NEXTCLOUD_FOLDER', 'Kicker-Tracker'),
    'examples' => env('NEXTCLOUD_EXAMPLES', 'Kicker-Tracker-Beispiele'),
];
