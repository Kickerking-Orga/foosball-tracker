-- A deleted row only has to carry the deletion to the other devices. What it said about a player
-- (name, notes, counts, lineup) goes, so a deleted player is erased from the server as well.
UPDATE scouted_player
SET name = ''
WHERE deleted = TRUE;

UPDATE scouting_recording
SET title     = '',
    player_id = NULL,
    data      = '{}'
WHERE deleted = TRUE;

UPDATE game
SET title           = '',
    home_attack_id  = NULL,
    home_defense_id = NULL,
    away_attack_id  = NULL,
    away_defense_id = NULL,
    data            = '{}'
WHERE deleted = TRUE;

UPDATE player_note
SET area      = '',
    note_text = ''
WHERE deleted = TRUE;
