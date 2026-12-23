CREATE EXTENSION IF NOT EXISTS vector;
DO $$
DECLARE vector_schema text;
BEGIN
  SELECT n.nspname INTO vector_schema FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'vector';
  EXECUTE format('ALTER TABLE osmiumvault.memories ADD COLUMN embedding %I.vector(1536)', vector_schema);
END
$$;
