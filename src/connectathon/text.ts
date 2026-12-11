// Confluence field text to Markdown. The extraction kept one line per paragraph, list item or line
// break, without the list markers, so lists are recovered from the shape of the lines:
//   - a line ending with ":" followed by two or more lines of the same kind (all ending a sentence, or none)
//   - a short title-case line followed by two or more short sentences (a title and its items)
//   - three or more lines in a row that do not end a sentence (and are not long); a title-case line
//     followed by a long sentence is a title, not an item
//   - lines that already start with •, -, *, "1.", "a)" (numbered stay numbered; "- " lines after a
//     numbered item or a recovered list are nested under its last item)
// Other lines are paragraphs; a line broken mid-sentence (the next starts in lower case) is joined back.
// "<Patient>"-style placeholders are escaped so Markdown does not read them as HTML.

const ENDS = /[.!?]["'”’)\]]*$/;
const BULLET = /^[•*·–-]\s+(.*)$/;
const NUMBERED = /^(\d{1,2})[.)]\s+(.*)$/;
const LETTERED = /^[a-z]\)\s+(.*)$/;
const LONG = 160;
/** "Testing Expanded Clinical Scenarios": most longer words capitalized. */
const titleCase = (s: string) => { const w = s.split(/\s+/).filter((x) => /^[A-Za-z]{4,}/.test(x)); return w.length > 0 && w.filter((x) => /^[A-Z]/.test(x)).length >= 0.7 * w.length; };

type Line = { kind: "bullet" | "num" | "lead" | "line"; text: string; n?: string };

function classify(raw: string): Line {
  const b = BULLET.exec(raw) ?? LETTERED.exec(raw);
  if (b) return { kind: "bullet", text: b[1] };
  const n = NUMBERED.exec(raw);
  if (n) return { kind: "num", text: n[2], n: n[1] };
  return { kind: /:$/.test(raw) ? "lead" : "line", text: raw };
}

/** Markdown-safe inline text: "<Patient>" and a leading "#" or ">" stay text. */
const escape = (s: string) => s.replace(/<(?!(?:https?:|mailto:)[^>\s]*>|[\w.+-]+@[\w.-]+>)(?=[A-Za-z/!])/g, "\\<").replace(/^(#{1,6}\s|>)/, "\\$1");

export function textToMarkdown(text: string): string {
  const raw = text.replace(/\r/g, "").replace(/\u00a0/g, " ").split("\n").map((l) => l.replace(/\s+/g, " ").trim());
  // A nested list's first item run onto its lead-in ("Areas of interest include:SMART on FHIR") goes on its own line.
  // So does a first sub-item written on the same line ("creates Task with: - Task.input: …").
  const split = raw.flatMap((l) => {
    const m = /^(.*?[a-z)\]]):(?=[A-Z<])(.+)$/.exec(l) ?? /^(.*?):\s+(-\s+.+)$/.exec(l);
    return m && !m[1].includes("://") ? [`${m[1]}:`, m[2]] : [l];
  });
  // Join a line broken mid-sentence.
  const lines: string[] = [];
  for (const l of split) {
    const prev = lines[lines.length - 1];
    if (prev && l && /^[a-z]/.test(l) && !/[.!?:;]$/.test(prev) && classify(prev).kind === "line" && classify(l).kind === "line") lines[lines.length - 1] = `${prev} ${l}`;
    else lines.push(l);
  }

  const out: string[] = []; // blocks; a list is one block
  let list: string[] = [], inNumbered = false, afterRun = false;
  const flush = () => { if (list.length) out.push(list.join("\n")); list = []; };
  const para = (s: string) => { flush(); inNumbered = false; out.push(escape(s)); };
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i]) { flush(); inNumbered = false; afterRun = false; continue; }
    const l = classify(lines[i]);
    // "- " lines right after a recovered list nest under its last item.
    if (l.kind === "bullet" && afterRun) { out[out.length - 1] += `\n  - ${escape(l.text)}`; continue; }
    afterRun = false;
    if (l.kind === "num") { if (!inNumbered) flush(); inNumbered = true; list.push(`${l.n}. ${escape(l.text)}`); continue; }
    if (l.kind === "bullet") { if (!inNumbered && list.length && /^\d/.test(list[0])) flush(); list.push(`${inNumbered ? "   " : ""}- ${escape(l.text)}`); continue; }
    // Runs of plain lines (see the top of the file).
    const plain = (j: number) => Boolean(lines[j]) && classify(lines[j]).kind === "line";
    const sentence = (j: number) => plain(j) && ENDS.test(lines[j]);
    const titled = (j: number) => plain(j) && !sentence(j) && titleCase(lines[j]) && sentence(j + 1) && lines[j + 1].length > 60;
    const items = (from: number, ok: (j: number) => boolean) => { const run: string[] = []; for (let j = from; ok(j); j++) run.push(lines[j]); return run; };
    const emit = (title: string | undefined, run: string[]) => { if (title) para(title); else { flush(); inNumbered = false; } out.push(run.map((x) => `- ${escape(x)}`).join("\n")); i += run.length - (title ? 0 : 1); afterRun = true; };
    if (l.kind === "lead") {
      const ended = sentence(i + 1);
      const run = items(i + 1, (j) => plain(j) && sentence(j) === ended && (ended || !titled(j)));
      // The last item of an unpunctuated list often ends with a full stop ("…, and C.").
      if (!ended && run.length && sentence(i + 1 + run.length) && lines[i + 1 + run.length].length <= LONG) run.push(lines[i + 1 + run.length]);
      if (run.length >= 2) { emit(l.text, run); continue; }
    } else if (!ENDS.test(l.text) && l.text.length <= 60 && titleCase(l.text)) {
      const run = items(i + 1, (j) => sentence(j) && lines[j].length <= LONG);
      if (run.length >= 2) { emit(l.text, run); continue; }
    }
    if (l.kind === "line") {
      const run = items(i, (j) => plain(j) && !sentence(j) && lines[j].length <= LONG && !titled(j));
      if (run.length >= 3) { emit(undefined, run); continue; }
    }
    para(l.text);
  }
  flush();
  return out.join("\n\n");
}
