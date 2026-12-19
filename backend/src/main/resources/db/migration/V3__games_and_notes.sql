-- Games and notes on scouted players are created on the device (offline first), like the scouting
-- data: client-generated UUIDs, last write wins on updated_at, tombstones for deletions and
-- server_modified_at as the pull cursor.

-- The details of a game are a document only the app evaluates, so they are kept as JSON text.
-- The player ids have no foreign key: a device may push a game before the server knows its players.
CREATE TABLE game
(
    id                 UUID PRIMARY KEY,
    user_id            BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    title              VARCHAR(200)             NOT NULL,
    played_at          TIMESTAMP WITH TIME ZONE NOT NULL,
    game_format        VARCHAR(4)               NOT NULL,
    home_attack_id     UUID,
    home_defense_id    UUID,
    away_attack_id     UUID,
    away_defense_id    UUID,
    score_home         INTEGER                  NOT NULL,
    score_away         INTEGER                  NOT NULL,
    data               TEXT                     NOT NULL,
    deleted            BOOLEAN                  NOT NULL DEFAULT FALSE,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    server_modified_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_game_sync ON game (user_id, server_modified_at);

-- Strengths and weaknesses of a scouted player, written by hand or derived by the app from a game.
-- player_id and game_id have no foreign key for the same reason as above.
CREATE TABLE player_note
(
    id                 UUID PRIMARY KEY,
    user_id            BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    player_id          UUID                     NOT NULL,
    game_id            UUID,
    note_kind          VARCHAR(10)              NOT NULL,
    area               VARCHAR(40)              NOT NULL,
    note_text          VARCHAR(500)             NOT NULL,
    note_source        VARCHAR(6)               NOT NULL,
    insight_key        VARCHAR(80),
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    deleted            BOOLEAN                  NOT NULL DEFAULT FALSE,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    server_modified_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_player_note_sync ON player_note (user_id, server_modified_at);
