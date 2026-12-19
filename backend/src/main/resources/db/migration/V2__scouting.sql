-- Scouted players and their recordings are created on the device (offline first), like training
-- sessions: client-generated UUIDs, last write wins on updated_at, tombstones for deletions and
-- server_modified_at as the pull cursor.
CREATE TABLE scouted_player
(
    id                 UUID PRIMARY KEY,
    user_id            BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    name               VARCHAR(60)              NOT NULL,
    player_position    VARCHAR(10)              NOT NULL,
    created_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    deleted            BOOLEAN                  NOT NULL DEFAULT FALSE,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    server_modified_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_scouted_player_sync ON scouted_player (user_id, server_modified_at);

-- The counts of a recording are a document only the app evaluates, so they are kept as JSON text.
-- player_id has no foreign key: a device may push a recording before the server knows its player.
CREATE TABLE scouting_recording
(
    id                 UUID PRIMARY KEY,
    user_id            BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    player_id          UUID,
    title              VARCHAR(200)             NOT NULL,
    team               VARCHAR(4)               NOT NULL,
    saved_at           TIMESTAMP WITH TIME ZONE NOT NULL,
    data               TEXT                     NOT NULL,
    deleted            BOOLEAN                  NOT NULL DEFAULT FALSE,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    server_modified_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX idx_scouting_recording_sync ON scouting_recording (user_id, server_modified_at);
