-- Several accounts share one player database as a team. Players, recordings, games and notes with a
-- team_id are read and written by every member of that team; without one they stay private to their
-- creator (user_id).

-- created_by is the owner: the owner cannot hand the team over and only leaves as its last member,
-- which deletes the team.
CREATE TABLE team
(
    id         UUID PRIMARY KEY,
    name       VARCHAR(60)              NOT NULL,
    join_code  VARCHAR(16)              NOT NULL UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_by BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE
);

-- member_role is "owner" or "member".
CREATE TABLE team_member
(
    team_id     UUID                     NOT NULL REFERENCES team (id) ON DELETE CASCADE,
    user_id     BIGINT                   NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    member_role VARCHAR(6)               NOT NULL,
    joined_at   TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (team_id, user_id)
);

-- The sync looks up the teams of a user on every pull.
CREATE INDEX idx_team_member_user ON team_member (user_id);

-- Deleting a team hands its items back to their creators. The backend does that itself (and moves
-- the sync cursor); the foreign keys only make sure no item points to a team that is gone.
ALTER TABLE scouted_player
    ADD COLUMN team_id UUID REFERENCES team (id) ON DELETE SET NULL;
ALTER TABLE scouting_recording
    ADD COLUMN team_id UUID REFERENCES team (id) ON DELETE SET NULL;
ALTER TABLE game
    ADD COLUMN team_id UUID REFERENCES team (id) ON DELETE SET NULL;
ALTER TABLE player_note
    ADD COLUMN team_id UUID REFERENCES team (id) ON DELETE SET NULL;

CREATE INDEX idx_scouted_player_team_sync ON scouted_player (team_id, server_modified_at);
CREATE INDEX idx_scouting_recording_team_sync ON scouting_recording (team_id, server_modified_at);
CREATE INDEX idx_game_team_sync ON game (team_id, server_modified_at);
CREATE INDEX idx_player_note_team_sync ON player_note (team_id, server_modified_at);
