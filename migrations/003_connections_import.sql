ALTER TABLE osmiumvault.tool_keys ALTER COLUMN key_hash DROP NOT NULL;
ALTER TABLE osmiumvault.tool_keys ADD COLUMN oauth_client_id text;
ALTER TABLE osmiumvault.tool_keys ADD CONSTRAINT tool_credential_type
  CHECK ((key_hash IS NULL) <> (oauth_client_id IS NULL));
CREATE UNIQUE INDEX active_oauth_connection ON osmiumvault.tool_keys(owner_id, oauth_client_id)
  WHERE oauth_client_id IS NOT NULL AND revoked_at IS NULL;
CREATE TABLE osmiumvault.imported_memories (
  owner_id uuid NOT NULL,
  source_id uuid NOT NULL,
  memory_id uuid NOT NULL,
  PRIMARY KEY (owner_id, source_id)
);
