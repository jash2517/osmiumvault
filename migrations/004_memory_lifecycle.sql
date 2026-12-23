CREATE TABLE osmiumvault.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, id)
);
CREATE UNIQUE INDEX project_name ON osmiumvault.projects(owner_id, lower(name));
INSERT INTO osmiumvault.projects(id, owner_id, name, description, created_at)
  SELECT id, owner_id, name, description, created_at FROM osmiumvault.collections;

ALTER TABLE osmiumvault.memories
  ADD COLUMN project_id uuid,
  ADD COLUMN memory_type text NOT NULL DEFAULT 'fact' CHECK (memory_type IN ('fact','preference','decision','snippet','project_context')),
  ADD COLUMN summary text NOT NULL DEFAULT '',
  ADD COLUMN pinned boolean NOT NULL DEFAULT false,
  ADD COLUMN importance smallint NOT NULL DEFAULT 0 CHECK (importance BETWEEN 0 AND 5),
  ADD COLUMN expires_at timestamptz,
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN captured_by uuid,
  ADD COLUMN revision int NOT NULL DEFAULT 1,
  ADD FOREIGN KEY (owner_id,project_id) REFERENCES osmiumvault.projects(owner_id,id) ON DELETE RESTRICT,
  ADD FOREIGN KEY (owner_id,captured_by) REFERENCES osmiumvault.tool_keys(owner_id,id);
UPDATE osmiumvault.memories SET project_id=collection_id,
  summary=left(regexp_replace(content, '\s+', ' ', 'g'), 400);
CREATE INDEX memory_project ON osmiumvault.memories(owner_id,project_id,updated_at DESC);
CREATE INDEX memory_tags ON osmiumvault.memories USING gin(tags);
CREATE INDEX memory_expiration ON osmiumvault.memories(expires_at) WHERE archived_at IS NULL;

CREATE TABLE osmiumvault.memory_versions (
  memory_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  revision int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL,
  PRIMARY KEY(memory_id,revision)
);

CREATE FUNCTION osmiumvault.record_memory_version() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.collection_id,NEW.project_id,NEW.title,NEW.content,NEW.tags,NEW.summary,NEW.memory_type,NEW.pinned,NEW.importance,NEW.expires_at,NEW.archived_at)
     IS DISTINCT FROM
     (OLD.collection_id,OLD.project_id,OLD.title,OLD.content,OLD.tags,OLD.summary,OLD.memory_type,OLD.pinned,OLD.importance,OLD.expires_at,OLD.archived_at) THEN
    INSERT INTO osmiumvault.memory_versions(memory_id,revision,snapshot)
      VALUES (OLD.id,OLD.revision,jsonb_build_object(
        'collectionId',OLD.collection_id,'projectId',OLD.project_id,'title',OLD.title,'content',OLD.content,
        'tags',OLD.tags,'summary',OLD.summary,'type',OLD.memory_type,'pinned',OLD.pinned,'importance',OLD.importance,
        'expiresAt',OLD.expires_at,'archivedAt',OLD.archived_at));
    NEW.revision := OLD.revision + 1;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER memory_history BEFORE UPDATE ON osmiumvault.memories
  FOR EACH ROW EXECUTE FUNCTION osmiumvault.record_memory_version();

CREATE TABLE osmiumvault.memory_conflicts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  first_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  second_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  first_revision int NOT NULL,
  second_revision int NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','resolved')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(first_id,second_id,first_revision,second_revision)
);
CREATE INDEX memory_conflicts_owner ON osmiumvault.memory_conflicts(owner_id,status,created_at DESC);


-- Identify a small set of comparable decision statements for human review.
CREATE FUNCTION osmiumvault.claim_topic(content text) RETURNS text LANGUAGE sql IMMUTABLE STRICT
SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN length(content)>240 THEN NULL
    WHEN lower(content) ~ '^(we |i )?(use|uses|prefer|prefers|chose|choose) .+ for .+$'
      THEN regexp_replace(lower(trim(content)), '^.* for (.*?)[.!?]*$', '\1')
    WHEN lower(content) ~ '^[a-z][a-z0-9 _-]{2,60} (is|are|must be|should be|=) .+$'
      THEN regexp_replace(lower(trim(content)), '^(.*?) (is|are|must be|should be|=) .+$', '\1')
    ELSE NULL
  END
$$;
