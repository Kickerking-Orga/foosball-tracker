<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;

class Teams
{
    private function code(): string
    {
        $code = '';
        for ($i = 0; $i < 10; $i++) {
            $code .= '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[random_int(0, 31)];
        }

        return $code;
    }

    private function view(object $team, int $user): array
    {
        $members = DB::table('members')->join('users', 'users.id', '=', 'members.user_id')
            ->where('team_id', $team->id)->orderBy('members.id')->get(['user_id', 'name']);

        return [
            'id' => $team->id, 'name' => $team->name,
            'role' => $user === $team->owner ? 'owner' : 'member',
            'joinCode' => $user === $team->owner ? $team->code : null,
            'members' => $members->map(fn ($m) => ['userId' => $m->user_id, 'displayName' => $m->name,
                'role' => $m->user_id === $team->owner ? 'owner' : 'member']),
        ];
    }

    public function index(Request $r)
    {
        $user = $r->user()->id;

        return DB::table('teams')->whereIn('id', Records::teams($user))->get()
            ->map(fn ($t) => $this->view($t, $user));
    }

    public function create(Request $r)
    {
        $r->validate(['name' => 'required|string|max:60']);

        return DB::transaction(function () use ($r) {
            $user = $r->user()->id;
            $id = (string) Str::uuid();
            DB::table('teams')->insert(['id' => $id, 'name' => $r->name, 'code' => $this->code(), 'owner' => $user]);
            DB::table('members')->insert(['team_id' => $id, 'user_id' => $user]);

            return response()->json($this->view(DB::table('teams')->find($id), $user), 201);
        });
    }

    public function join(Request $r)
    {
        $r->validate(['code' => 'required|string|max:16']);
        $user = $r->user()->id;
        $limits = ['join:'.$user => 10, 'join-ip:'.$r->ip() => 30];
        foreach ($limits as $key => $max) {
            Access::check($key, $max);
        }

        return DB::transaction(function () use ($r, $user, $limits) {
            $team = DB::table('teams')->where('code', strtoupper($r->code))->lockForUpdate()->first();
            if (! $team) {
                foreach ($limits as $key => $max) {
                    RateLimiter::hit($key, 3600);
                }
                abort(404, 'Unbekannter Teamcode.');
            }
            DB::table('members')->insertOrIgnore(['team_id' => $team->id, 'user_id' => $user]);

            return $this->view($team, $user);
        });
    }

    private function memberTeam(string $id, int $user): object
    {
        $team = DB::table('teams')->whereIn('id', Records::teams($user))->lockForUpdate()->find($id);
        abort_unless($team, 404);

        return $team;
    }

    public function rotate(Request $r, string $id)
    {
        return DB::transaction(function () use ($r, $id) {
            $team = $this->memberTeam($id, $r->user()->id);
            abort_unless($team->owner === $r->user()->id, 403);
            $team->code = $this->code();
            DB::table('teams')->where('id', $id)->update(['code' => $team->code]);

            return $this->view($team, $team->owner);
        });
    }

    public function remove(Request $r, string $id, int $member)
    {
        return DB::transaction(function () use ($r, $id, $member) {
            $user = $r->user()->id;
            $team = $this->memberTeam($id, $user);
            abort_unless($member === $user || $user === $team->owner, 403);
            $members = DB::table('members')->where('team_id', $id);
            if ($member === $team->owner) {
                abort_if($members->count() > 1, 409);
                DB::table('records')->where('team_id', $id)->update(['team_id' => null, 'modified' => now()->format('Y-m-d H:i:s.u')]);
                DB::table('teams')->where('id', $id)->delete();
            } else {
                abort_unless($members->where('user_id', $member)->delete(), 404);
            }

            return response()->noContent();
        });
    }
}
