<?php
// The deployment account writes immutable bundles outside the document root.
ini_set('display_errors', '0');
$base = dirname(__DIR__);
$hash = '__BUNDLE_HASH__';
$dir = "$base/api-$hash";
if (!is_file("$dir/ready")) {
    $lock = fopen("$base/deploy.lock", 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        http_response_code(503);
        exit;
    }
    clearstatcache();
    if (!is_file("$dir/ready")) {
        try {
            $archive = "$base/$hash.zip";
            $zip = new ZipArchive();
            if (hash_file('sha256',$archive) !== $hash || $zip->open($archive) !== true
                || !$zip->extractTo($dir)) {
                throw new RuntimeException('Invalid bundle');
            }
            $zip->close();
            foreach (['bootstrap/cache','storage/framework/cache/data','storage/logs'] as $path) {
                if (!is_dir("$dir/$path")) mkdir("$dir/$path", 0750, true);
            }
            require "$dir/vendor/autoload.php";
            $app = require "$dir/bootstrap/app.php";
            $app->useEnvironmentPath($base);
            $kernel = $app->make(Illuminate\Contracts\Console\Kernel::class);
            if ($kernel->call('migrate', ['--force'=>true]) !== 0) {
                throw new RuntimeException('Migration failed');
            }
            touch("$dir/ready");
        } catch (Throwable $e) {
            error_log('Tracker installation failed: '.get_class($e));
            http_response_code(503);
            exit;
        }
    }
    flock($lock, LOCK_UN);
}
if (!isset($app)) {
    require "$dir/vendor/autoload.php";
    $app = require "$dir/bootstrap/app.php";
    $app->useEnvironmentPath($base);
}
$app->handleRequest(Illuminate\Http\Request::capture());
