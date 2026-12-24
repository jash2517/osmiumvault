import { z } from "zod";
import { collection, id, memory, memoryType } from "./input.js";

const timestamp = z.iso.datetime({ offset: true });
const revision = z.number().int().min(1).max(2147483646);
const snapshot = memory.extend({
  title: z.string().max(200),
  projectId: id.nullable(),
  summary: z.string().max(1000),
  type: memoryType,
  pinned: z.boolean(),
  importance: z.number().int().min(0).max(5),
  expiresAt: timestamp.nullable(),
  archivedAt: timestamp.nullable()
});

export const transfer = z.object({
  version: z.literal(1),
  collections: z.array(collection.extend({ id })).max(1000),
  projects: z.array(collection.extend({ id })).max(1000).optional(),
  memories: z.array(memory.extend({
    id,
    revision: revision.optional(),
    archivedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    createdAt: z.iso.datetime({ offset: true }).optional(),
    updatedAt: z.iso.datetime({ offset: true }).optional()
  })).max(10000),
  history: z.array(z.object({ memoryId: id, revision, createdAt: timestamp, snapshot })).max(100000).optional()
}).superRefine((data, ctx) => {
  const collections = new Set(data.collections.map(entry => entry.id));
  if (collections.size !== data.collections.length ||
      new Set(data.memories.map(entry => entry.id)).size !== data.memories.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate source IDs" });
  }
  const memories = new Map(data.memories.map(entry => [entry.id, entry]));
  const versions = new Set<string>();
  for (const entry of data.history ?? []) {
    const current = memories.get(entry.memoryId);
    const key = entry.memoryId + ":" + entry.revision;
    if (!current || entry.revision >= (current.revision ?? 1) || versions.has(key)) {
      ctx.addIssue({ code: "custom", message: "Invalid or duplicate history revision", path: ["history"] });
      break;
    }
    versions.add(key);
  }
  if (data.memories.some(entry => !collections.has(entry.collectionId))) {
    ctx.addIssue({ code: "custom", message: "Every memory must reference a collection in the export" });
  }
});
export type Transfer = z.infer<typeof transfer>;

export const overviewQuery = z.object({
  collectionId: id.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100)
});
export type OverviewQuery = z.infer<typeof overviewQuery>;
export type Summary = {
  id: string; title: string; tags: string[]; content: string;
  collectionId: string; updatedAt: Date; entities?: string[];
};
const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

export function graph(entries: Summary[]) {
  const nodes = entries.map(({ id, title, tags, collectionId, updatedAt, entities }) => ({
    id, title, tags, collectionId, updatedAt, entities: entities ?? []
  }));
  const members = entries.map(entry => new Set(entry.tags.map(normalized)));
  const links = [];
  for (const [index, source] of entries.entries()) {
    for (let next = index + 1; next < entries.length; next++) {
      const target = entries[next];
      const tags = [...members[index]].filter(tag => members[next].has(tag));
      const entities = (source.entities ?? []).filter(entity => target.entities?.includes(entity));
      if (tags.length || entities.length) links.push({ source: source.id, target: target.id, tags, entities, weight: tags.length+entities.length });
    }
  }
  return { nodes, links };
}

export function hygiene(entries: Summary[], staleDays: number, now = Date.now()) {
  const duplicates = new Map<string, string[]>();
  const revisions = new Map<string, Map<string, string[]>>();
  const stale = [];
  const cutoff = now - staleDays * 86400000;
  for (const entry of entries) {
    const content = normalized(entry.content);
    const title = normalized(entry.title);
    const fingerprint = JSON.stringify([entry.collectionId, content]);
    const group = duplicates.get(fingerprint) ?? [];
    group.push(entry.id);
    duplicates.set(fingerprint, group);
    const topic = JSON.stringify([entry.collectionId, title]);
    const variants = revisions.get(topic) ?? new Map<string, string[]>();
    const matches = variants.get(content) ?? [];
    matches.push(entry.id);
    variants.set(content, matches);
    revisions.set(topic, variants);
    if (new Date(entry.updatedAt).getTime() < cutoff) stale.push({ memoryId: entry.id, updatedAt: entry.updatedAt });
  }
  return {
    duplicates: [...duplicates.values()].filter(group => group.length > 1).map(memoryIds => ({ memoryIds })),
    possibleConflicts: [...revisions.values()].filter(group => group.size > 1)
      .map(group => ({ memoryIds: [...group.values()].flat() })),
    stale
  };
}
