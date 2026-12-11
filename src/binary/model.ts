// Images in Markdown (docs/fhir-design.md, "Images"): each is a FHIR Binary, uploaded with
// POST /fhir/Binary (securityContext = what it belongs to) and referenced from Markdown as
// ![alt](/fhir/Binary/<id>). Shared by the proxy (rules, serving, sweeper) and the editors.

/** The image types accepted; no SVG (it is a document that can carry script). */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];
export const isImageType = (t: string | undefined): t is ImageType => IMAGE_TYPES.includes(t as ImageType);

/** Largest image, decoded. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** Largest POST Binary body: the base64 of MAX_IMAGE_BYTES plus room for the JSON around it. */
export const MAX_IMAGE_BODY = Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 16_384;
/** Longest side of an image after the editor downscales it. */
export const MAX_IMAGE_SIDE = 2000;

/** Resource types an image may belong to (securityContext); a page is its page id, never its draft. */
export const IMAGE_CONTEXT_TYPES = ["Composition", "Task", "Communication", "Group", "Questionnaire", "QuestionnaireResponse", "Basic"] as const;

/** What the bytes are, by their magic numbers; undefined if none of IMAGE_TYPES. */
export function sniffImage(b: Uint8Array): ImageType | undefined {
  const at = (off: number, sig: number[]) => b.length >= off + sig.length && sig.every((x, k) => b[off + k] === x);
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(0, [0x47, 0x49, 0x46, 0x38]) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif"; // GIF87a / GIF89a
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp"; // RIFF....WEBP
}

/** Strictly base64 (what FHIR's base64Binary allows), so a decode can't silently skip junk. */
export const isBase64 = (s: string) => s.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(s);
/** Decoded size of a base64 string without decoding it. */
export const base64Size = (s: string) => (s.length / 4) * 3 - (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0);

const BINARY_REF = /\/fhir\/Binary\/([A-Za-z0-9.-]{1,64})/g;
/** The Binary ids a text (Markdown, or a resource's JSON) refers to as /fhir/Binary/<id>. */
export function binaryIdsIn(text: string): Set<string> {
  return new Set([...text.matchAll(BINARY_REF)].map((m) => m[1]));
}
export const binaryUrl = (id: string) => `/fhir/Binary/${id}`;

/** Alt text for an uploaded file: its name without extension, or "Screenshot" for a pasted clipboard image. */
export function altFor(name: string | undefined, fromClipboard: boolean): string {
  const generic = !name || /^image\.(png|jpe?g|gif|webp)$/i.test(name);
  const stem = (fromClipboard && generic) || !name ? "Screenshot" : name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
  return cleanAlt(stem) || "Image";
}
/** Alt text that can't break out of ![…]: no brackets, backslashes or line breaks. */
export const cleanAlt = (s: string) => s.replace(/[[\]\\\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export const imageMarkdown = (alt: string, id: string) => `![${cleanAlt(alt)}](${binaryUrl(id)})`;

/**
 * The placeholder for an upload in progress: `![Uploading <name>…]()`, made unique against the
 * text (and other pending placeholders) with " (2)", " (3)"… so its replacement is unambiguous.
 */
export function uploadPlaceholder(name: string, taken: (s: string) => boolean): string {
  const base = cleanAlt(name) || "image";
  for (let n = 1; ; n++) {
    const ph = `![Uploading ${base}${n > 1 ? ` (${n})` : ""}…]()`;
    if (!taken(ph)) return ph;
  }
}
/** The empty-target image a placeholder renders as; the Markdown renderer shows it as a status. */
export const isPlaceholderImage = (href: string | null | undefined, alt: string) => !href && /^Uploading .*…$/.test(alt);

/** Replace exactly one placeholder; undefined when it is no longer in the text (someone removed it). */
export function replacePlaceholder(text: string, placeholder: string, replacement: string): { text: string; at: number } | undefined {
  const at = text.indexOf(placeholder);
  if (at < 0) return;
  return { text: text.slice(0, at) + replacement + text.slice(at + placeholder.length), at };
}

/** Text to insert at `pos` so the placeholder sits on its own (a space before it when glued to a word). */
export function placeholderInsert(text: string, pos: number, placeholder: string): string {
  const before = text.slice(0, pos);
  const pad = before && !/\s$/.test(before) ? " " : "";
  return pad + placeholder;
}
