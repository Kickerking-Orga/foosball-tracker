<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $t) {
            $t->id();
            $t->string('email')->unique();
            $t->string('name', 60);
            $t->string('password');
        });
        Schema::create('sessions', function (Blueprint $t) {
            $t->char('digest', 64)->primary();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->dateTime('expires')->index();
        });
        Schema::create('teams', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignId('owner')->constrained('users');
            $t->string('name', 60);
            $t->char('code', 10)->unique();
        });
        Schema::create('members', function (Blueprint $t) {
            $t->id();
            $t->foreignUuid('team_id')->constrained()->cascadeOnDelete();
            $t->foreignId('user_id')->constrained();
            $t->unique(['team_id', 'user_id']);
        });
        Schema::create('records', function (Blueprint $t) {
            $t->string('kind', 24);
            $t->uuid('id');
            $t->primary(['kind', 'id']);
            $t->foreignId('user_id')->constrained();
            $t->foreignUuid('team_id')->nullable()->constrained()->nullOnDelete();
            $t->longText('payload');
            $t->boolean('deleted');
            $t->dateTime('modified', 6);
            $t->index(['kind', 'user_id', 'modified']);
            $t->index(['kind', 'team_id', 'modified']);
        });
        Schema::create('media', function (Blueprint $t) {
            $t->uuid('id')->primary();
            $t->foreignId('user_id')->constrained();
            $t->uuid('game_id')->nullable()->index();
            $t->string('kind', 12);
            $t->string('extension', 8);
            $t->unsignedBigInteger('bytes');
            $t->uuid('upload');
            $t->unsignedInteger('next')->default(1);
            $t->boolean('complete')->default(false);
            $t->dateTime('modified');
        });
    }
};
