CREATE SCHEMA osmiumvault;
REVOKE ALL ON SCHEMA osmiumvault FROM PUBLIC;
CREATE TABLE osmiumvault.collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, id)
);
CREATE UNIQUE INDEX collection_name ON osmiumvault.collections (owner_id, lower(name));
CREATE TABLE osmiumvault.memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  title text NOT NULL,
  content text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  search_document tsvector NOT NULL,
  FOREIGN KEY (owner_id, collection_id) REFERENCES osmiumvault.collections(owner_id, id) ON DELETE RESTRICT
);
CREATE FUNCTION osmiumvault.update_search_document() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  NEW.search_document :=
    setweight(to_tsvector('english', NEW.title), 'A') ||
    setweight(to_tsvector('english', NEW.content), 'B') ||
    setweight(to_tsvector('english', array_to_string(NEW.tags, ' ')), 'A');
  RETURN NEW;
END
$$;
CREATE TRIGGER memories_search_document BEFORE INSERT OR UPDATE OF title, content, tags
  ON osmiumvault.memories FOR EACH ROW EXECUTE FUNCTION osmiumvault.update_search_document();
CREATE INDEX memories_search ON osmiumvault.memories USING gin(search_document);
CREATE INDEX memories_collection ON osmiumvault.memories (owner_id, collection_id, updated_at DESC);
CREATE INDEX memories_recent ON osmiumvault.memories (owner_id, updated_at DESC, id DESC);
CREATE TABLE osmiumvault.tool_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  key_hash text UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (owner_id, id)
);
CREATE INDEX tool_keys_owner ON osmiumvault.tool_keys(owner_id);
CREATE TABLE osmiumvault.grants (
  owner_id uuid NOT NULL,
  key_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  can_write boolean NOT NULL,
  PRIMARY KEY(key_id, collection_id),
  FOREIGN KEY (owner_id, key_id) REFERENCES osmiumvault.tool_keys(owner_id, id) ON DELETE CASCADE,
  FOREIGN KEY (owner_id, collection_id) REFERENCES osmiumvault.collections(owner_id, id) ON DELETE CASCADE
);
CREATE TABLE osmiumvault.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL,
  key_id uuid,
  action text NOT NULL,
  memory_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_owner ON osmiumvault.audit_log(owner_id, id DESC);

