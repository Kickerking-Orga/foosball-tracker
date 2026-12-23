<?php

namespace App;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;

/** Lets signed-in accounts read a table with the shared Mistral key. The key never leaves the server. */
class TableReader
{
    private const MODELS = 'mistral-5-nano,mistral-5-flash';

    public function enabled()
    {
        return response()->json((bool) config('tracker.mistral'));
    }

    public function read(Request $r)
    {
        abort_unless(config('tracker.mistral'), 404);
        $r->validate(['model' => 'required|in:'.self::MODELS, 'messages' => 'required|array|size:1',
            'messages.0.content' => 'required|array|size:2', 'messages.0.content.0.text' => 'required|string|max:4000',
            'messages.0.content.1.image_url' => 'required|string|starts_with:data:image/jpeg;base64,|max:3000000',
            'response_format' => 'required|array']);
        $account = 'table:'.$r->user()->id;
        Access::check($account, 30);
        Access::check('table', 300);
        RateLimiter::hit($account, 3600);
        RateLimiter::hit('table', 86400);
        [$text, $picture] = $r->input('messages.0.content');
        try {
            $res = Http::withToken(config('tracker.mistral'))->withoutRedirecting()->connectTimeout(10)->timeout(50)
                ->post(config('tracker.mistral_url').'/v1/chat/completions', [
                    'model' => $r->model, 'reasoning_effort' => 'low', 'max_tokens' => 16000,
                    'messages' => [['role' => 'user', 'content' => [
                        ['type' => 'text', 'text' => $text['text']],
                        ['type' => 'image_url', 'image_url' => $picture['image_url']]]]],
                    'response_format' => $r->response_format]);
        } catch (ConnectionException) {
            abort(504, 'Mistral antwortet nicht.');
        }
        // 401 would sign the account out, although only the key of the server is wrong.
        abort_unless($res->successful(), $res->status() === 429 ? 429 : 502, 'Mistral lehnt die Anfrage ab.');

        return response()->json(['choices' => $res->json('choices'), 'usage' => $res->json('usage')]);
    }
}
