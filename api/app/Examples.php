<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\URL;

/** Recordings to try out. The Nextcloud folder decides which exist, the app only reads it. */
class Examples
{
    private const PART = 8388608;

    private const TYPES = ['mp4' => 'video/mp4', 'json' => 'application/json'];

    private function url(string $file = ''): string
    {
        $path = array_map(rawurlencode(...), [config('tracker.user'), config('tracker.examples'), $file]);

        return config('tracker.dav').'/remote.php/dav/files/'.implode('/', $path);
    }

    public function index()
    {
        $files = Cache::remember('examples', 300, function () {
            $res = Media::dav('PROPFIND', $this->url(), ['Depth' => '1']);
            if ($res->status() === 404) {
                return [];
            }
            abort_unless($res->successful(), 502);
            $files = [];
            foreach (simplexml_load_string($res->body())->children('DAV:') as $item) {
                $files[basename(rawurldecode($item->href))] = (int) $item->propstat->prop->getcontentlength;
            }

            return $files;
        });
        // A video element cannot send the token of the account, so the links are signed instead.
        $link = fn (string $file) => isset($files[$file]) ? URL::temporarySignedRoute('example', now()->addHours(12),
            ['file' => $file, 'ngsw-bypass' => 'true'], false) : null;
        $examples = [];
        foreach ($files as $file => $bytes) {
            if (preg_match('/^([a-z-]+)\.mp4$/', $file, $m)) {
                $examples[] = ['id' => $m[1], 'bytes' => $bytes, 'video' => $link($file), 'calibration' => $link("$m[1].json")];
            }
        }

        return ['examples' => $examples];
    }

    public function file(Request $r, string $file)
    {
        $headers = [];
        if (preg_match('/^bytes=(\d{1,15})-(\d{0,15})$/', $r->header('Range', ''), $m)) {
            // Browsers leave the end open and continue by themselves. Short answers keep PHP workers free.
            $headers['Range'] = "bytes=$m[1]-".($m[2] === '' ? $m[1] + self::PART - 1 : $m[2]);
        }
        $res = Media::dav('GET', $this->url($file), $headers);
        abort_unless($res->successful() || $res->status() === 416, $res->status() === 404 ? 404 : 502);

        return response()->stream(Media::body($res), $res->status(), array_filter([
            'Content-Type' => self::TYPES[pathinfo($file, PATHINFO_EXTENSION)],
            'Content-Length' => $res->header('Content-Length'), 'Content-Range' => $res->header('Content-Range'),
            'Accept-Ranges' => 'bytes', 'Cache-Control' => 'private, max-age=43200', 'X-Content-Type-Options' => 'nosniff'],
            fn ($value) => $value !== ''));
    }
}
