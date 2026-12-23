-- Run after the migrations on the Supabase project owning this vault.
-- Configure the canonical MCP URL in osmiumvault.oauth_settings before enabling the hook.
BEGIN;
CREATE TABLE IF NOT EXISTS osmiumvault.oauth_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  resource_url text NOT NULL CHECK (resource_url ~ '^https://[^/[:space:]]+/mcp$')
);

CREATE OR REPLACE FUNCTION public.osmiumvault_access_token(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  claims jsonb := event->'claims';
  connector text := COALESCE(event->>'client_id', claims->>'client_id');
  resource text;
BEGIN
  IF connector IS NOT NULL AND EXISTS (
    SELECT 1 FROM osmiumvault.tool_keys
    WHERE owner_id=(event->>'user_id')::uuid
      AND oauth_client_id=connector AND revoked_at IS NULL
  ) THEN
    SELECT resource_url INTO resource FROM osmiumvault.oauth_settings WHERE singleton;
    IF resource IS NOT NULL THEN
      claims := pg_catalog.jsonb_set(claims, '{aud}', pg_catalog.to_jsonb(resource));
    END IF;
  END IF;
  RETURN pg_catalog.jsonb_build_object('claims', claims);
END
$$;
REVOKE EXECUTE ON FUNCTION public.osmiumvault_access_token(jsonb) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.osmiumvault_access_token(jsonb) TO supabase_auth_admin;
COMMIT;
