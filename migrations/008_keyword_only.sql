-- Remove retired derived data. Vault records and capture drafts are preserved.
DROP TRIGGER bind_ai_generation ON osmiumvault.jobs;
CREATE TRIGGER bind_ai_generation BEFORE INSERT OR UPDATE OF attempts ON osmiumvault.jobs
  FOR EACH ROW WHEN (NEW.kind = 'extract' AND NEW.attempts = 0 AND NEW.payload <> '{}'::jsonb)
  EXECUTE FUNCTION osmiumvault.bind_ai_generation();

ALTER TABLE osmiumvault.jobs DROP CONSTRAINT jobs_kind_check;
UPDATE osmiumvault.jobs SET kind = 'enrich' WHERE kind = 'embedding' AND job_key NOT LIKE 'backfill:%';
DELETE FROM osmiumvault.jobs WHERE kind = 'embedding';
ALTER TABLE osmiumvault.jobs ADD CHECK (kind IN ('enrich','extract','digest','hygiene','webhook'));

CREATE OR REPLACE FUNCTION osmiumvault.enqueue_memory_enrichment() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.title,NEW.content,NEW.tags) IS NOT DISTINCT FROM (OLD.title,OLD.content,OLD.tags) THEN
    RETURN NULL;
  END IF;
  INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
    VALUES (NEW.owner_id,'enrich',NEW.id::text || ':' || NEW.revision,jsonb_build_object('memoryId',NEW.id))
    ON CONFLICT DO NOTHING;
  RETURN NULL;
END
$$;

ALTER TABLE osmiumvault.memories DROP COLUMN embedding;
DROP TABLE osmiumvault.memory_conflicts;
DROP FUNCTION osmiumvault.claim_topic(text);
UPDATE osmiumvault.reports SET report = report - ARRAY['possibleConflicts','nearDuplicates','semanticSeedLimit']
  WHERE kind = 'hygiene';
