import assert from "node:assert/strict";
import { test } from "node:test";
import { vendorTranscripts } from "../src/vendor-import.js";
function node(text: string, parent = "", role = "user") {
  return { parent, message: { author: { role }, content: { parts: [text] } } };
}

test("Follow only the selected ChatGPT branch in conversation order", () => {
  const mapping = { start: node("Question"), old: node("Old", "start"), end: node("Answer", "start", "assistant") };
  assert.deepEqual(vendorTranscripts("chatgpt", [{ mapping, current_node: "end" }]), ["user: Question\n\nassistant: Answer"]);
});

test("Terminate cyclic ChatGPT parent chains without repeating turns", () => {
  const mapping = { current: node("Once", "current") };
  assert.deepEqual(vendorTranscripts("chatgpt", [{ mapping, current_node: "current" }]), ["user: Once"]);
});

test("Skip hidden messages and system roles in ChatGPT exports", () => {
  const hidden = { ...node("Hidden", "system").message, metadata: { is_visually_hidden_from_conversation: true } };
  const mapping = { start: node("Visible"), system: node("Internal", "start", "system"), end: { message: hidden, parent: "system" } };
  assert.deepEqual(vendorTranscripts("chatgpt", [{ mapping, current_node: "end" }]), ["user: Visible"]);
});

test("Prefer Claude message text over duplicate content blocks", () => {
  const message = { sender: "human", text: "Primary", content: [{ type: "text", text: "Fallback" }] };
  assert.deepEqual(vendorTranscripts("claude", [{ chat_messages: [message] }]), ["human: Primary"]);
});

test("Extract text blocks without importing Claude tool output", () => {
  const content = [{ type: "tool_result", text: "Skip" }, { type: "text", text: "Keep" }];
  const item = { chat_messages: [{ sender: "assistant", content }] };
  assert.deepEqual(vendorTranscripts("claude", { conversations: [item] }), ["assistant: Keep"]);
});

test("Preserve Gemini multipart text and ignore nontext parts", () => {
  const entries = [{ role: "model", parts: [{ text: "A" }, { data: "image" }, { text: "B" }] }];
  assert.deepEqual(vendorTranscripts("gemini", [{ entries }]), ["model: A\n\nB"]);
});

test("Convert Gemini activity prompts and details into dialog", () => {
  const item = { title: "Prompted Hello", details: [{ description: "Welcome" }] };
  assert.deepEqual(vendorTranscripts("gemini", [item]), ["user: Hello\n\nmodel: Welcome"]);
});

test("Reject empty and oversized vendor conversation batches", () => {
  for (const batch of [[], Array(501).fill({ title: "Prompt" })]) {
    assert.throws(() => vendorTranscripts("gemini", batch), /1 to 500/);
  }
});

test("Keep long imported transcripts intact across capture chunks", () => {
  const title = "x".repeat(48000);
  const parts = vendorTranscripts("gemini", [{ title }]);
  assert.deepEqual(parts.map(part => part.length), [24000, 24000, 6]);
  assert.equal(parts.join(""), "user: " + title);
});

test("Screen imported conversations before splitting sensitive fields", () => {
  const title = "x".repeat(23988) + " password=" + "z".repeat(16);
  assert.throws(() => vendorTranscripts("gemini", [{ title }]), /sensitive data/);
});
