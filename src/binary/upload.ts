// Pasting or dropping images into a Markdown editor (docs/fhir-design.md, "Images"). The editor
// supplies an ImageTarget (its text, insert at the cursor, replace a placeholder); this module
// downscales and re-encodes each image in the browser, uploads it as a FHIR Binary and swaps
// the placeholder for ![alt](/fhir/Binary/<id>).
import { FHIR_BASE, FhirError, actingAsId, fhir } from "../fhir";
import { requireAccount, toast } from "../store";
import { MAX_IMAGE_BYTES, MAX_IMAGE_SIDE, altFor, imageMarkdown, isImageType, uploadPlaceholder } from "./model";

export interface ImageTarget {
  /** The editor's current text. */
  text(): string;
  /** Insert at the cursor (replacing the selection). */
  insert(s: string): void;
  /** Replace exactly this placeholder; false when it is no longer there. */
  replace(placeholder: string, replacement: string): boolean;
  /** Upload progress for a status line; null when done. */
  status?(text: string | null): void;
}

/** The image files in a paste or drop (none: let the editor handle it as usual). */
export function imageFiles(dt: DataTransfer | null): File[] {
  return [...(dt?.files ?? [])].filter((f) => /^image\//.test(f.type));
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob | null>((res) => c.toBlob(res, type, quality));

/** Few distinct colours (a screenshot, a diagram): PNG may beat WebP. Samples at most ~60k pixels. */
function fewColours(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const px = ctx.getImageData(0, 0, w, h).data;
  const step = Math.max(1, Math.floor((w * h) / 60_000));
  const seen = new Set<number>();
  for (let i = 0; i < w * h; i += step) {
    seen.add((px[i * 4] << 24) ^ (px[i * 4 + 1] << 16) ^ (px[i * 4 + 2] << 8) ^ px[i * 4 + 3]);
    if (seen.size > 256) return false;
  }
  return true;
}

/**
 * The bytes to upload: at most MAX_IMAGE_SIDE on the longest side, re-encoded as WebP (or PNG
 * when that is smaller, for screenshots with few colours). Re-encoding drops EXIF and GPS
 * metadata; createImageBitmap applies the EXIF orientation first. A GIF under the size cap is
 * kept as it is (it may be animated).
 */
export async function prepareImage(file: Blob): Promise<Blob> {
  if (file.type === "image/gif" && file.size <= MAX_IMAGE_BYTES) return file;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const out: Blob[] = [];
  const webp = await toBlob(canvas, "image/webp", 0.9);
  if (webp?.type === "image/webp") out.push(webp);
  if (!out.length || fewColours(ctx, w, h)) { const png = await toBlob(canvas, "image/png"); if (png) out.push(png); }
  if (!out.some((b) => b.size <= MAX_IMAGE_BYTES)) {
    const smaller = (await toBlob(canvas, "image/webp", 0.7)) ?? (await toBlob(canvas, "image/jpeg", 0.8));
    if (smaller && isImageType(smaller.type)) out.push(smaller);
  }
  const best = out.filter((b) => isImageType(b.type)).sort((a, b) => a.size - b.size)[0];
  if (!best) throw new Error("this browser could not re-encode the image");
  if (best.size > MAX_IMAGE_BYTES) throw new Error(`the image is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB even after resizing`);
  return best;
}

const base64Of = (b: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ""));
  r.onerror = () => rej(r.error);
  r.readAsDataURL(b);
});

/** POST the image as a Binary belonging to `context`; resolves to its id. XHR, for upload progress. */
export async function uploadImage(blob: Blob, context: string, onProgress?: (fraction: number) => void): Promise<string> {
  const body = JSON.stringify({ resourceType: "Binary", contentType: blob.type, securityContext: { reference: context }, data: await base64Of(blob) });
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", `${FHIR_BASE}/Binary`);
    x.setRequestHeader("content-type", "application/fhir+json");
    x.setRequestHeader("accept", "application/fhir+json");
    if (actingAsId()) x.setRequestHeader("x-stoke-acting-as", actingAsId());
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      let json: any = null;
      try { json = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status === 201 && json?.id) resolve(json.id);
      else reject(new FhirError(x.status, json));
    };
    x.onerror = () => reject(new Error("the network request failed"));
    x.send(body);
  });
}

/** Placeholders of uploads still running (in any editor), so a new one never repeats one. */
const pending = new Set<string>();

/**
 * Paste or drop: a placeholder per image at the cursor, then each is uploaded and its
 * placeholder replaced by the image (or removed, with an error toast, if the upload fails).
 * Without an account, asks for one first, as other writes do.
 */
export async function pasteImages(files: File[], fromClipboard: boolean, context: string, t: ImageTarget) {
  if (!files.length || !(await requireAccount())) return;
  const jobs = files.map((file) => {
    const alt = altFor(file.name, fromClipboard);
    const ph = uploadPlaceholder(fromClipboard && alt === "Screenshot" ? alt : file.name || alt, (s) => pending.has(s) || t.text().includes(s));
    pending.add(ph);
    return { file, alt, ph, done: 0 };
  });
  t.insert(jobs.map((j) => j.ph).join("\n"));
  const report = () => {
    const left = jobs.filter((j) => j.done < 1);
    if (!left.length) return t.status?.(null);
    const pct = Math.round((100 * jobs.reduce((a, j) => a + j.done, 0)) / jobs.length);
    t.status?.(`Uploading ${left.length === 1 ? left[0].alt : `${left.length} images`}… ${pct}%`);
  };
  report();
  await Promise.all(jobs.map(async (j) => {
    try {
      const blob = await prepareImage(j.file);
      j.done = 0.05; report();
      const id = await uploadImage(blob, context, (f) => { j.done = 0.05 + 0.9 * f; report(); });
      if (!t.replace(j.ph, imageMarkdown(j.alt, id))) {
        // The placeholder was deleted while uploading: take the upload back.
        fhir("DELETE", `Binary/${id}`, undefined, {}, true).catch(() => {});
      }
    } catch (e: any) {
      t.replace(j.ph, "");
      toast(`Could not upload ${j.file.name || "the image"}: ${e?.message ?? e}`, "error");
    } finally {
      pending.delete(j.ph);
      j.done = 1; report();
    }
  }));
}
