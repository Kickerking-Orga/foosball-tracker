<?php

use App\Access;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\ValidationException;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(using: fn () => Route::prefix('api')->group(__DIR__.'/routes.php'))
    ->withMiddleware(function (Middleware $middleware) {
        $middleware->alias(['account' => Access::class]);
        $middleware->trimStrings(except: ['data']);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        $exceptions->shouldRenderJsonWhen(fn () => true);
        $exceptions->render(function (ValidationException $e) {
            return response()->json(['detail' => $e->getMessage()], 400);
        });
    })->create();
