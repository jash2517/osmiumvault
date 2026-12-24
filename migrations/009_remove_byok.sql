-- Remove retired extraction data. Saved memories and MCP credentials are preserved.
DROP TRIGGER bind_ai_generation ON osmiumvault.jobs;
DROP FUNCTION osmiumvault.bind_ai_generation();
DROP TABLE osmiumvault.capture_inbox;
DELETE FROM osmiumvault.jobs WHERE kind = 'extract';
ALTER TABLE osmiumvault.jobs DROP CONSTRAINT jobs_kind_check;
ALTER TABLE osmiumvault.jobs ADD CHECK (kind IN ('enrich','digest','hygiene','webhook'));
ALTER TABLE osmiumvault.jobs DROP COLUMN ai_generation;
DROP TABLE osmiumvault.openai_keys;
