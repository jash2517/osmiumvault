CREATE TABLE osmiumvault.memory_links (
  source_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES osmiumvault.memories(id) ON DELETE CASCADE,
  PRIMARY KEY (source_id, target_id),
  CHECK (source_id < target_id)
);
CREATE INDEX memory_links_target ON osmiumvault.memory_links(target_id);
ALTER TABLE osmiumvault.memory_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON osmiumvault.memory_links FROM PUBLIC;
