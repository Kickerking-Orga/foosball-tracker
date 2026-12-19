-- Every token carries the account's token version; raising it ("log out everywhere") makes all
-- tokens issued before invalid.
ALTER TABLE app_user
    ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
