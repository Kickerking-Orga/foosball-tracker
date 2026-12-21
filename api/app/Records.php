<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

class Records
{
    public const LISTS = ['players' => 'players', 'scouting-recordings' => 'recordings', 'games' => 'games', 'player-notes' => 'notes'];

    private const SLOT = ['homeAttackId', 'homeDefenseId', 'awayAttackId', 'awayDefenseId'];

    public static function teams(int $user)
    {
        return DB::table('members')->where('user_id', $user)->select('team_id');
    }

    public static function visible(string $kind, int $user)
    {
        return DB::table('records')->where('kind', $kind)->where(function ($q) use ($user) {
            $q->where(fn ($p) => $p->whereNull('team_id')->where('user_id', $user))
                ->orWhereIn('team_id', self::teams($user));
        });
    }

    private static function wire(object $row): array
    {
        return ['id' => $row->id, 'teamId' => $row->team_id] + json_decode($row->payload, true, flags: JSON_THROW_ON_ERROR);
    }

    public function pull(Request $r, string $kind)
    {
        $r->validate(['since' => 'sometimes|date']);
        $cursor = now()->toISOString();
        $q = self::visible($kind, $r->user()->id);
        if ($r->since) {
            $q->where('modified', '>', Carbon::parse($r->since)->utc()->format('Y-m-d H:i:s.u'));
        } else {
            $q->where('deleted', false);
        }

        return ['serverTime' => $cursor, self::LISTS[$kind] => $q->get()->map(self::wire(...))];
    }

    private function payload(Request $r, string $kind): array
    {
        $text = $r->boolean('deleted') ? 'nullable' : 'required';
        $ref = 'nullable|uuid';
        $date = 'required|string|date';
        $title = "$text|string|max:200";
        $data = ['required', 'string', 'json', 'max:500000', 'regex:/^\\s*\\{/'];
        $score = 'required|integer|between:0,99';
        $rules = match ($kind) {
            'players' => ['name' => "$text|string|max:60", 'position' => 'required|in:attack,defense', 'createdAt' => $date],
            'games' => ['title' => $title, 'playedAt' => $date, 'format' => 'required|in:1v1,2v2', 'scoreHome' => $score,
                'scoreAway' => $score, 'data' => $data] + array_fill_keys(self::SLOT, $ref),
            'scouting-recordings' => ['title' => $title, 'playerId' => $ref, 'team' => 'required|in:home,away', 'savedAt' => $date, 'data' => $data],
            'player-notes' => ['playerId' => 'required|uuid', 'gameId' => $ref, 'kind' => 'required|in:strength,weakness',
                'area' => "$text|string|max:40", 'text' => "$text|string|max:500", 'source' => 'required|in:manual,auto',
                'insightKey' => 'nullable|string|max:80', 'createdAt' => $date],
        };
        $p = $r->validate($rules + ['teamId' => $ref, 'updatedAt' => $date, 'deleted' => 'required|boolean']);
        if ($p['deleted']) {
            $p = array_replace($p, match ($kind) {
                'players' => ['name' => ''],
                'games' => ['title' => '', 'data' => '{}'] + array_fill_keys(self::SLOT, null),
                'scouting-recordings' => ['title' => '', 'playerId' => null, 'data' => '{}'],
                'player-notes' => ['area' => '', 'text' => '', 'insightKey' => null],
            });
        }

        return $p;
    }

    public function save(Request $r, string $kind, string $id)
    {
        $p = $this->payload($r, $kind);
        $user = $r->user()->id;
        $team = $p['teamId'] ?? null;
        unset($p['teamId']);

        return DB::transaction(function () use ($id, $kind, $user, $team, $p) {
            if ($team) {
                abort_unless(self::teams($user)->where('team_id', $team)->exists(), 403);
            }
            $key = ['kind' => $kind, 'id' => $id];
            $row = DB::table('records')->where($key)->lockForUpdate()->first();
            if ($row) {
                abort_unless(self::visible($kind, $user)->where('id', $id)->exists(), 409);
                $old = self::wire($row);
                if (Carbon::parse($old['updatedAt'])->gt(Carbon::parse($p['updatedAt']))) {
                    return $old;
                }
            }
            foreach ([...self::SLOT, 'playerId', 'gameId'] as $field) {
                if (empty($p[$field])) {
                    continue;
                }
                $target = $field === 'gameId' ? 'games' : 'players';
                if (DB::table('records')->where(['kind' => $target, 'id' => $p[$field]])->exists()) {
                    abort_unless(self::visible($target, $user)->where('id', $p[$field])->exists(), 400);
                }
            }
            $values = ['team_id' => $team, 'user_id' => $row->user_id ?? $user, 'payload' => json_encode($p, JSON_THROW_ON_ERROR),
                'deleted' => $p['deleted'], 'modified' => now()->format('Y-m-d H:i:s.u')];
            if ($row) {
                DB::table('records')->where($key)->update($values);
            } else {
                DB::table('records')->insert($key + $values);
            }

            return ['id' => $id, 'teamId' => $team] + $p;
        }, 3);
    }
}
