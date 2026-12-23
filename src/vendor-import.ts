import { z } from "zod";
import { Problem,guard } from "./input.js";

export const vendor = z.enum(["chatgpt","claude","gemini"]);
type Vendor = z.infer<typeof vendor>;
const asRecord = (value: unknown): Record<string,unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
const asList = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const asText = (value: unknown) => typeof value === "string" ? value.trim() : "";
const join = (lines: string[]) => lines.filter(Boolean).join("\n\n");

function chatgpt(value: Record<string,unknown>) {
  const nodes = asRecord(value.mapping);
  let current = asText(value.current_node);
  const visited = new Set<string>();
  const messages = [];
  while (current && Object.hasOwn(nodes,current) && !visited.has(current)) {
    visited.add(current);
    const node = asRecord(nodes[current]);
    const message = asRecord(node.message);
    const role = asText(asRecord(message.author).role);
    const body = join(asList(asRecord(message.content).parts).map(asText));
    if ((role === "user" || role === "assistant") && body && !asRecord(message.metadata).is_visually_hidden_from_conversation) {
      messages.push(role + ": " + body);
    }
    current = asText(node.parent);
  }
  return join(messages.reverse());
}

function claude(value: Record<string,unknown>) {
  return join(asList(value.chat_messages).map(item => {
    const message = asRecord(item);
    const role = asText(message.sender);
    if (role !== "human" && role !== "assistant") return "";
    const body = asText(message.text) || join(asList(message.content).map(part => {
      const block = asRecord(part);
      return block.type === "text" ? asText(block.text) : "";
    }));
    return body ? role + ": " + body : "";
  }));
}

function gemini(value: Record<string,unknown>) {
  const entries = asList(value.entries);
  if (entries.length) return join(entries.map(entry => {
    const item = asRecord(entry);
    const role = asText(item.role);
    const body = asText(item.text) || asText(item.content) || join(asList(item.parts).map(part => asText(asRecord(part).text)));
    return (role === "user" || role === "model") && body ? role + ": " + body : "";
  }));
  const prompt = asText(value.title).replace(/^Prompted\s+/i,"");
  const answer = asText(value.response) || join(asList(value.details).map(detail => asText(asRecord(detail).description)));
  return join([prompt ? "user: " + prompt : "",answer ? "model: " + answer : ""]);
}

const adapters = { chatgpt, claude, gemini };

export function vendorTranscripts(source: Vendor, payload: unknown) {
  const items = Array.isArray(payload) ? payload : asList(asRecord(payload).conversations);
  if (!items.length || items.length>500) throw new Problem(400,"Provide 1 to 500 conversations from an extracted JSON export");
  const transcripts = items.map(item => adapters[source](asRecord(item))).filter(Boolean);
  if (!transcripts.length) throw new Problem(422,"No supported text messages found in this export");
  return transcripts.flatMap(transcript => {
    guard([transcript]);
    const chunks = [];
    for (let start=0;start<transcript.length;start+=24000) chunks.push(transcript.slice(start,start+24000));
    return chunks;
  });
}
