<?php

use App\Access;
use App\Examples;
use App\Media;
use App\Records;
use App\TableReader;
use App\Teams;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

Route::get('health', function () {
    DB::table('users')->exists();

    return ['status' => 'ok', 'release' => trim(file_get_contents(base_path('VERSION')))];
});
Route::post('auth/register', [Access::class, 'register']);
Route::post('auth/login', [Access::class, 'login']);
Route::get('examples/{file}', [Examples::class, 'file'])->where('file', '[a-z-]+\.(mp4|json)')
    ->middleware('signed:relative')->name('example');
Route::middleware('account')->group(function () {
    Route::get('examples', [Examples::class, 'index']);
    Route::get('mistral', [TableReader::class, 'enabled']);
    Route::post('mistral/v1/chat/completions', [TableReader::class, 'read']);
    Route::get('me', [Access::class, 'me']);
    Route::post('auth/logout-everywhere', [Access::class, 'revoke']);
    Route::get('teams', [Teams::class, 'index']);
    Route::post('teams', [Teams::class, 'create']);
    Route::post('teams/join', [Teams::class, 'join']);
    Route::post('teams/{id}/code', [Teams::class, 'rotate'])->whereUuid('id');
    Route::delete('teams/{id}/members/{member}', [Teams::class, 'remove'])->whereUuid('id')->whereNumber('member');
    Route::get('{kind}', [Records::class, 'pull'])->whereIn('kind', array_keys(Records::LISTS));
    Route::put('{kind}/{id}', [Records::class, 'save'])->whereIn('kind', array_keys(Records::LISTS))->whereUuid('id');
    Route::get('games/{id}/video/enabled', [Media::class, 'enabled'])->whereUuid('id');
    Route::get('games/{id}/video', [Media::class, 'download'])->whereUuid('id');
    Route::post('media/{id}', [Media::class, 'start'])->whereUuid('id');
    Route::put('media/{id}/{part}', [Media::class, 'part'])->whereUuid('id')->whereNumber('part');
});
