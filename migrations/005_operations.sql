CREATE TABLE osmiumvault.jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('embedding','extract','digest','hygiene','webhook')),
  job_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  leased_until timestamptz,
  attempts smallint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','done','failed')),
  UNIQUE(owner_id,kind,job_key)
);
CREATE INDEX jobs_available ON osmiumvault.jobs(available_at,id) WHERE status='queued';
CREATE TABLE osmiumvault.capture_inbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  collection_id uuid NOT NULL,
  job_id uuid NOT NULL REFERENCES osmiumvault.jobs(id) ON DELETE CASCADE,
  position int NOT NULL,
  draft jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(job_id,position),
  FOREIGN KEY(owner_id,collection_id) REFERENCES osmiumvault.collections(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX capture_inbox_owner ON osmiumvault.capture_inbox(owner_id,status,created_at DESC);
CREATE TABLE osmiumvault.reports (
  owner_id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('digest','hygiene')),
  period text NOT NULL,
  report jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,kind,period)
);
CREATE TABLE osmiumvault.memory_entities (
  memory_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  entity text NOT NULL,
  PRIMARY KEY(memory_id,entity)
);
CREATE INDEX memory_entity_name ON osmiumvault.memory_entities(entity);
CREATE TABLE osmiumvault.webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL,
  destination text NOT NULL,
  secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE osmiumvault.usage_daily (
  owner_id uuid NOT NULL,
  day date NOT NULL,
  requests int NOT NULL,
  PRIMARY KEY(owner_id,day)
);
CREATE TABLE osmiumvault.search_epochs (
  owner_id uuid PRIMARY KEY,
  version bigint NOT NULL DEFAULT 1
);

CREATE FUNCTION osmiumvault.search_invalidation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  INSERT INTO osmiumvault.search_epochs(owner_id) VALUES (COALESCE(NEW.owner_id,OLD.owner_id))
    ON CONFLICT(owner_id) DO UPDATE SET version=osmiumvault.search_epochs.version+1;
  RETURN NULL;
END
$$;
CREATE TRIGGER search_memory_epoch AFTER INSERT OR UPDATE OR DELETE ON osmiumvault.memories FOR EACH ROW EXECUTE FUNCTION osmiumvault.search_invalidation();
CREATE TRIGGER search_project_epoch AFTER INSERT OR UPDATE OR DELETE ON osmiumvault.projects FOR EACH ROW EXECUTE FUNCTION osmiumvault.search_invalidation();
CREATE TRIGGER search_collection_epoch AFTER INSERT OR UPDATE OR DELETE ON osmiumvault.collections FOR EACH ROW EXECUTE FUNCTION osmiumvault.search_invalidation();
CREATE TRIGGER search_grant_epoch AFTER INSERT OR UPDATE OR DELETE ON osmiumvault.grants FOR EACH ROW EXECUTE FUNCTION osmiumvault.search_invalidation();
CREATE TRIGGER search_tool_epoch AFTER INSERT OR UPDATE OR DELETE ON osmiumvault.tool_keys FOR EACH ROW EXECUTE FUNCTION osmiumvault.search_invalidation();

CREATE FUNCTION osmiumvault.enqueue_memory_enrichment() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.tags) IS NOT DISTINCT FROM (OLD.title,OLD.content,OLD.tags) THEN
    RETURN NULL;
  END IF;
  INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
    VALUES (NEW.owner_id,'embedding',NEW.id::text || ':' || NEW.revision,jsonb_build_object('memoryId',NEW.id))
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;
CREATE TRIGGER enqueue_memory_enrichment AFTER INSERT OR UPDATE OF title,content,tags ON osmiumvault.memories
  FOR EACH ROW EXECUTE FUNCTION osmiumvault.enqueue_memory_enrichment();
INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
  SELECT owner_id,'embedding',id::text || ':' || revision,jsonb_build_object('memoryId',id) FROM osmiumvault.memories
  ON CONFLICT DO NOTHING;

CREATE FUNCTION osmiumvault.enqueue_memory_events() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.action IN ('save_memory','edit_memory','delete_memory','archive_memory','restore_memory','merge_memory',
                    'undo_memory','archive_merged_memory','import_memories','delete_all_memories','expire_memory','accept_capture') THEN
    INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
      SELECT NEW.owner_id,'webhook',id::text || ':' || NEW.id,
        jsonb_build_object('webhookId',id,'eventId',NEW.id::text,'event',NEW.action,'memoryIds',NEW.memory_ids,'createdAt',NEW.created_at)
      FROM osmiumvault.webhooks WHERE owner_id=NEW.owner_id;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER enqueue_memory_events AFTER INSERT ON osmiumvault.audit_log
  FOR EACH ROW EXECUTE FUNCTION osmiumvault.enqueue_memory_events();
