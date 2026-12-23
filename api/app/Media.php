<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/** The client controls neither DAV paths nor credentials. Only the server can finalize a file. */
class Media
{
    private const SIZE = 8388608;

    private const FOLDERS = ['game' => 'Spiele', 'training' => 'Training', 'clip' => 'Clips'];

    private const TYPES = ['mp4' => 'video/mp4', 'webm' => 'video/webm', 'mov' => 'video/quicktime', 'm4v' => 'video/mp4'];

    private function game(Request $r, string $id)
    {
        $game = Records::visible('games', $r->user()->id)->where(['id' => $id, 'deleted' => false])->first();
        abort_unless($game, 404);

        return $game;
    }

    private function checkOwner(Request $r, object $file): void
    {
        abort_unless($file->user_id === $r->user()->id, 403);
        if ($file->game_id) {
            abort_unless($this->game($r, $file->game_id)->user_id === $file->user_id, 403);
        }
    }

    private function path(object $file): string
    {
        $user = rawurlencode(config('tracker.user'));
        $root = rawurlencode(config('tracker.folder'));
        $folder = self::FOLDERS[$file->kind];

        return config('tracker.dav')."/remote.php/dav/files/$user/$root/$folder/$file->id.$file->extension";
    }

    public static function dav(string $method, string $url, array $headers = [], $stream = null)
    {
        $http = Http::withBasicAuth(config('tracker.user'), config('tracker.password'))
            ->withoutRedirecting()->connectTimeout(12)->timeout(180)->withHeaders($headers);
        if ($method === 'GET') {
            $http->withOptions(['stream' => true]);
        }
        if ($stream) {
            $http->withBody($stream, 'application/octet-stream');
        }
        $res = $http->send($method, $url);
        if ($res->status() === 507) {
            abort(507, 'Speicherplatz erschöpft.');
        }

        return $res;
    }

    private function progress(object $file): array
    {
        return ['partSize' => self::SIZE, 'next' => $file->next, 'complete' => (bool) $file->complete];
    }

    public function start(Request $r, string $id)
    {
        $p = $r->validate(['kind' => 'required|in:game,clip,training', 'gameId' => 'nullable|uuid',
            'extension' => 'required|in:mp4,webm,mov,m4v', 'bytes' => 'required|integer|min:1|max:10737418240']);
        $gameId = $p['gameId'] ?? null;
        if ($p['kind'] === 'game') {
            abort_unless($id === $gameId, 400);
        }
        if ($p['kind'] === 'training') {
            abort_if($gameId, 400);
        }
        if ($gameId) {
            abort_unless($this->game($r, $gameId)->user_id === $r->user()->id, 403);
        }

        return Cache::lock('media:'.$id, 600)->block(5, function () use ($r, $id, $p, $gameId) {
            $row = DB::table('media')->find($id);
            if ($row) {
                $this->checkOwner($r, $row);
                abort_unless($p['kind'] === $row->kind && $gameId === $row->game_id &&
                    (int) $p['bytes'] === $row->bytes && $p['extension'] === $row->extension, 409);
                if ($row->complete) {
                    return $this->progress($row);
                }
                // A failed MOVE response may mean Nextcloud already committed the file.
                $head = self::dav('HEAD', $this->path($row));
                if ($head->successful()) {
                    abort_unless((int) $head->header('Content-Length') === $row->bytes, 409);
                    DB::table('media')->where('id', $id)->update(['complete' => true]);
                    $row->complete = true;

                    return $this->progress($row);
                }
                abort_unless($head->status() === 404, 502);
                if ($row->modified > now()->subHours(23)->toDateTimeString()) {
                    return $this->progress($row);
                }
            }
            $values = ['kind' => $p['kind'], 'user_id' => $r->user()->id, 'game_id' => $gameId, 'extension' => $p['extension'],
                'bytes' => $p['bytes'], 'upload' => (string) Str::uuid(), 'modified' => now(), 'next' => 1];
            DB::table('media')->updateOrInsert(['id' => $id], $values);

            return $this->progress(DB::table('media')->find($id));
        });
    }

    public function part(Request $r, string $id, int $part)
    {
        return Cache::lock('media:'.$id, 600)->block(5, function () use ($r, $id, $part) {
            $file = DB::table('media')->find($id);
            abort_unless($file, 404);
            $this->checkOwner($r, $file);
            abort_if($file->complete || $part !== $file->next, 409);
            $remaining = $file->bytes - ($part - 1) * self::SIZE;
            $length = min(self::SIZE, $remaining);
            abort_unless($length > 0 && (int) $r->header('Content-Length') === $length, 400);
            $source = $r->getContent(true);
            if ($part === 1) {
                $header = fread($source, 16);
                abort_unless($file->extension === 'webm' ? str_starts_with($header, "\x1a\x45\xdf\xa3")
                    : in_array(substr($header, 4, 4), ['ftyp', 'moov', 'wide', 'mdat'], true), 415);
                rewind($source);
            }
            $user = rawurlencode(config('tracker.user'));
            $url = config('tracker.dav')."/remote.php/dav/uploads/$user/$file->upload";
            $dest = $this->path($file);
            $headers = ['Destination' => $dest, 'OC-Total-Length' => (string) $file->bytes];
            if ($part === 1) {
                $mk = self::dav('MKCOL', $url, $headers);
                abort_unless($mk->successful() || $mk->status() === 405, 502, 'Nextcloud konnte den Upload nicht anlegen.');
            }
            $result = self::dav('PUT', sprintf('%s/%05d', $url, $part),
                $headers + ['Content-Length' => (string) $length], $source);
            if ($result->status() === 404) {
                DB::table('media')->where('id', $id)->update(['next' => 1, 'upload' => (string) Str::uuid()]);
            }
            abort_unless($result->successful(), 502, 'Nextcloud konnte den Abschnitt nicht speichern.');
            $last = $remaining <= self::SIZE;
            if ($last) {
                $move = self::dav('MOVE', $url.'/.file', $headers + ['Overwrite' => 'F']);
                abort_unless($move->successful(), $move->status() === 412 ? 409 : 502, 'Zusammenfügen fehlgeschlagen.');
                $head = self::dav('HEAD', $dest);
                abort_unless($head->successful() && (int) $head->header('Content-Length') === $file->bytes, 502);
            }
            DB::table('media')->where('id', $id)->update(['next' => $part + 1, 'modified' => now(), 'complete' => $last]);

            return $this->progress(DB::table('media')->find($id));
        });
    }

    public function enabled(Request $r, string $id)
    {
        $this->game($r, $id);

        $file = DB::table('media')->where(['id' => $id, 'kind' => 'game', 'complete' => true])->first();
        if (! $file) {
            return response()->json(false);
        }
        $head = self::dav('HEAD', $this->path($file));

        return response()->json($head->successful() && (int) $head->header('Content-Length') === $file->bytes);
    }

    public function download(Request $r, string $id)
    {
        $this->game($r, $id);
        $file = DB::table('media')->where(['id' => $id, 'kind' => 'game', 'complete' => true])->first();
        abort_unless($file, 404);
        $res = self::dav('GET', $this->path($file));
        abort_unless($res->successful(), $res->status() === 404 ? 404 : 502);

        return response()->stream(self::body($res), 200, ['Content-Type' => self::TYPES[$file->extension],
            'Content-Length' => $file->bytes, 'Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff']);
    }

    /** Passes a file on in small pieces, so it never has to fit into memory. */
    public static function body($res): \Closure
    {
        return function () use ($res) {
            $body = $res->toPsrResponse()->getBody();
            while (! $body->eof()) {
                echo $body->read(65536);
            }
            $body->close();
        };
    }
}
