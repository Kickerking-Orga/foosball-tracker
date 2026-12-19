package de.foosball.tracker.teams;

import java.util.UUID;

/** A synced item a team can share: a player, recording, game or note. */
public interface Shareable {

    /** The creator; while the item has no team, the only one with access. */
    Long userId();

    /** Team whose members may read and write the item, null for a private item. */
    UUID teamId();
}
