<?php

namespace App;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;

class Access
{
    public function handle(Request $r, \Closure $next)
    {
        $token = $r->bearerToken();
        abort_unless($token, 401);
        $user = DB::table('sessions')->join('users', 'users.id', '=', 'sessions.user_id')
            ->where('digest', hash('sha256', $token))->where('expires', '>', now())->first('users.*');
        abort_unless($user, 401);
        $r->setUserResolver(fn () => $user);

        return $next($r);
    }

    public static function check(string $key, int $max): void
    {
        if (RateLimiter::tooManyAttempts($key, $max)) {
            abort(429, 'Zu viele Versuche.', ['Retry-After' => RateLimiter::availableIn($key)]);
        }
    }

    public function register(Request $r)
    {
        $key = 'register:'.$r->ip();
        self::check($key, 10);
        RateLimiter::hit($key, 3600);
        $r->validate(['email' => 'required|email|max:255', 'displayName' => 'required|string|max:60',
            'password' => 'required|string|min:8|max:128', 'invite' => 'required|string|max:128']);
        abort_if(strlen($r->password) > 72, 400, 'Das Passwort darf maximal 72 Bytes lang sein.');
        $invite = config('tracker.invite');
        abort_unless($invite && hash_equals($invite, $r->invite), 403, 'Ungültiger Vereinscode.');
        $email = strtolower($r->email);
        abort_if(DB::table('users')->where('email', $email)->exists(), 409, 'E-Mail bereits registriert.');
        $id = DB::table('users')->insertGetId(['email' => $email, 'name' => $r->displayName, 'password' => Hash::make($r->password)]);

        return $this->session(DB::table('users')->find($id), 201);
    }

    public function login(Request $r)
    {
        $r->validate(['email' => 'required|string|max:255', 'password' => 'required|string|max:128']);
        $email = strtolower($r->email);
        $account = 'login:'.hash('sha256', $email);
        $address = 'address:'.$r->ip();
        self::check($account, 10);
        self::check($address, 50);
        $user = DB::table('users')->where('email', $email)->first();
        if (! $user || ! Hash::check($r->password, $user->password)) {
            RateLimiter::hit($account, 900);
            RateLimiter::hit($address, 900);
            abort(401, 'E-Mail oder Passwort falsch.');
        }
        RateLimiter::clear($account);

        return $this->session($user);
    }

    private function session($user, $status = 200)
    {
        $token = bin2hex(random_bytes(32));
        DB::table('sessions')->where('expires', '<=', now())->delete();
        DB::table('sessions')->insert(['digest' => hash('sha256', $token), 'user_id' => $user->id, 'expires' => now()->addDays(30)]);

        return response()->json(['token' => $token, 'user' => $this->profile($user)], $status);
    }

    private function profile($user): array
    {
        return ['id' => $user->id, 'email' => $user->email, 'displayName' => $user->name];
    }

    public function me(Request $r)
    {
        return $this->profile($r->user());
    }

    public function revoke(Request $r)
    {
        DB::table('sessions')->where('user_id', $r->user()->id)->delete();

        return response()->noContent();
    }
}
