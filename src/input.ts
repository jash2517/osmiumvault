import { z } from "zod";

export class Problem extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const id = z.uuid();
const text = (max: number) => z.string().trim().min(1).max(max);
export const collection = z.object({ name: text(100), description: z.string().trim().max(1000).default("") });
export const memoryType = z.enum(["fact", "preference", "decision", "snippet", "project_context"]);
const date = z.iso.datetime({ offset: true });
const memoryFields = z.object({
  title: text(200).optional(), content: text(24000),
  tags: z.array(text(48)).max(20), collectionId: id,
  projectId: id.nullable().optional(), type: memoryType.optional(),
  summary: z.string().trim().max(1000).optional(), pinned: z.boolean().optional(),
  importance: z.number().int().min(0).max(5).optional(), expiresAt: date.nullable().optional()
});
export const memory = memoryFields.extend({ tags: memoryFields.shape.tags.default([]) });
export const patchFields = memoryFields.partial();
export const changes = patchFields.refine(value => Object.keys(value).length > 0, "Provide at least one change");
export const search = z.object({
  order: z.enum(["ranked", "updated"]).optional(),
  query: z.string().trim().max(500).default(""),
  collectionId: id.optional(), projectId: id.optional(), toolId: id.optional(),
  tag: text(48).optional(), type: memoryType.optional(), from: date.optional(), to: date.optional(),
  state: z.enum(["active", "archived", "all"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(100000).default(0)
});
export const context = search.omit({ limit: true, offset: true, state: true }).extend({
  query: text(500), tokenBudget: z.number().int().min(128).max(16000).default(2000)
});
const grant = z.object({ collectionId: id, access: z.enum(["read", "write"]) });
export const grants = z.array(grant).max(100).refine(
  entries => new Set(entries.map(entry => entry.collectionId)).size === entries.length,
  "Provide each collection only once"
);
export const toolKey = z.object({ name: text(100), grants });
export const project = text(100);

const sensitive = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|ovk_[A-Za-z0-9_-]{43})\b/,
  /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s/:]+:[^\s@]+@/i,
  /\b(?:password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\s*[:=]\s*(?!\[|<)[^\s,;]{6,}/i,
  /\b(?:ssn|social security number)\s*[:=]?\s*\d{3}[- ]?\d{2}[- ]?\d{4}\b/i,
  /\b\d{3}-\d{2}-\d{4}\b/
];

export function guard(fields: string[]) {
  if (fields.some(field => sensitive.some(pattern => pattern.test(field)))) {
    throw new Problem(422, "Possible sensitive data detected. Remove it before saving.");
  }
}

