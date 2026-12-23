import { posix } from "node:path";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { fromBuffer, type Entry, type ZipFile } from "yauzl";
import { Problem, guard } from "./input.js";
import { vendorTranscripts, vendor } from "./vendor-import.js";
import type { z } from "zod";

type Node = DefaultTreeAdapterMap["node"];
type Vendor = z.infer<typeof vendor>;
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 * 1024 * 1024;

export function geminiHtml(html: string) {
  const rows: string[] = [];
  const links = new Set<string>();
  function text(node: Node): string {
    if ("tagName" in node && ["script", "style", "template", "noscript"].includes(node.tagName)) return "";
    if ("value" in node) return node.value;
    if ("tagName" in node && node.tagName === "br") return "\n";
    return "childNodes" in node ? node.childNodes.map(text).join("") : "";
  }
  function visit(node: Node) {
    if ("tagName" in node && ["script", "style", "template", "noscript"].includes(node.tagName)) return;
    if ("attrs" in node) {
      const classes = node.attrs.find(attr => attr.name === "class")?.value.split(/\s+/) ?? [];
      if (classes.includes("outer-cell")) {
        const row = text(node).trim();
        if (/\bPrompted\b/i.test(row)) rows.push(row);
      }
      const href = node.attrs.find(attr => attr.name === "href" || attr.name === "src")?.value;
      if (href && !/^(\w+:|[\\/#])/i.test(href)) links.add(href);
    }
    if ("childNodes" in node) for (const child of node.childNodes) visit(child);
  }
  visit(parse(html));
  if (!rows.length) throw new Problem(422, "No Gemini activity rows found");
  return { rows, links };
}

function readArchive(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) { reject(error); return; }
      const files = new Map<string, Buffer>();
      let total = 0;
      let count = 0;
      const fail = (error: unknown) => { zip.close(); reject(error); };
      zip.on("error", fail);
      zip.on("end", () => resolve(files));
      zip.on("entry", (entry: Entry) => {
        total += entry.uncompressedSize;
        if (++count > 1000 || total > limit) { fail(new Problem(413, "Archive exceeds import limits")); return; }
        if (entry.fileName.endsWith("/")) { zip.readEntry(); return; }
        if (files.has(entry.fileName) || entry.isEncrypted()) { fail(new Problem(422, "Duplicate or encrypted ZIP entry")); return; }
        readEntry(zip, entry).then(buffer => { files.set(entry.fileName, buffer); zip.readEntry(); }, fail);
      });
      zip.readEntry();
    });
  });
}

function readEntry(zip: ZipFile, entry: Entry): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) { reject(error); return; }
      const chunks: Buffer[] = [];
      stream.on("data", chunk => chunks.push(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  });
}

function split(text: string) {
  guard([text]);
  const chunks = [];
  for (let index = 0; index < text.length; index += 24000) chunks.push(text.slice(index, index + 24000));
  return chunks;
}

export async function uploadedTranscripts(source: Vendor, body: Buffer, format: "zip" | "html") {
  try {
    if (!body.length) throw new Problem(400, "Upload a nonempty export file");
    if (format === "html") {
      if (source !== "gemini") throw new Problem(415, "HTML upload is supported for Gemini activity");
      const { rows, links } = geminiHtml(textDecoder.decode(body));
      return { transcripts: rows.flatMap(split), attachmentsIncluded: [], attachmentsSkipped: [...links] };
    }
    const files = await readArchive(body);
    const transcripts: string[] = [];
    const references = new Set<string>();
    const direct = [];
    for (const [name, file] of files) {
      const base = posix.basename(name);
      if (source === "gemini" && /^my\s*activity\.html?$/i.test(base)) {
        const { rows, links } = geminiHtml(textDecoder.decode(file));
        transcripts.push(...rows.flatMap(split));
        for (const href of links) {
          const path = posix.normalize(posix.join(posix.dirname(name), decodeURIComponent(href.split(/[?#]/, 1)[0])));
          if (!path.startsWith("../")) references.add(path);
        }
      } else if (source === "gemini" ? /^my\s*activity\.json$/i.test(base) : /^conversations(?:-\d+)?\.json$/i.test(base)) {
        direct.push(file);
      }
    }
    for (const file of direct) {
      const data: unknown = JSON.parse(textDecoder.decode(file));
      transcripts.push(...vendorTranscripts(source, data));
    }
    if (!transcripts.length) throw new Problem(422, "No supported conversation or activity files found");
    const attachmentsIncluded = [];
    const attachmentsSkipped = [];
    for (const name of new Set([...references, ...[...files.keys()].filter(path => /(?:^|\/)(?:attachments|uploads)\//i.test(path))])) {
      const file = files.get(name);
      if (!file || file.length > 256 * 1024 || !/\.(txt|md|csv|log)$/i.test(name)) {
        attachmentsSkipped.push(name);
        continue;
      }
      const content = textDecoder.decode(file).trim();
      if (!content || content.includes("\0")) { attachmentsSkipped.push(name); continue; }
      transcripts.push(...split("Attachment: " + posix.basename(name) + "\n" + content));
      attachmentsIncluded.push(name);
    }
    return { transcripts, attachmentsIncluded, attachmentsSkipped };
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(422, "Invalid or unsupported export archive");
  }
}
