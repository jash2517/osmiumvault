CREATE TABLE osmiumvault.openai_keys (
  owner_id uuid PRIMARY KEY,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  sealed text NOT NULL,
  status text NOT NULL DEFAULT 'enabled' CHECK (status IN ('enabled','credits','invalid'))
);
REVOKE ALL ON osmiumvault.openai_keys FROM PUBLIC;
ALTER TABLE osmiumvault.openai_keys ENABLE ROW LEVEL SECURITY;

-- Old jobs and writes made before consent must never become billable on enable.
ALTER TABLE osmiumvault.jobs ADD COLUMN ai_generation uuid;
CREATE FUNCTION osmiumvault.bind_ai_generation() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  NEW.ai_generation := (SELECT generation FROM osmiumvault.openai_keys
    WHERE owner_id = NEW.owner_id AND status = 'enabled');
  RETURN NEW;
END
$$;
CREATE TRIGGER bind_ai_generation BEFORE INSERT OR UPDATE OF attempts ON osmiumvault.jobs
  FOR EACH ROW WHEN (NEW.kind IN ('embedding','extract') AND NEW.attempts = 0 AND NEW.payload <> '{}'::jsonb)
  EXECUTE FUNCTION osmiumvault.bind_ai_generation();
