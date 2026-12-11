import { describe, expect, test } from "bun:test";
import { altFor, base64Size, binaryIdsIn, cleanAlt, imageMarkdown, isBase64, isPlaceholderImage, placeholderInsert, replacePlaceholder, sniffImage, uploadPlaceholder } from "./model";

const bytes = (...xs: (number | string)[]) => new Uint8Array(xs.flatMap((x) => (typeof x === "string" ? [...Buffer.from(x)] : [x])));

describe("sniffImage", () => {
  test("knows each accepted type by its magic numbers", () => {
    expect(sniffImage(bytes(0x89, "PNG\r\n", 0x1a, "\n", 0, 0))).toBe("image/png");
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe1, 0, 0))).toBe("image/jpeg");
    expect(sniffImage(bytes("GIF89a", 1, 0))).toBe("image/gif");
    expect(sniffImage(bytes("GIF87a", 1, 0))).toBe("image/gif");
    expect(sniffImage(bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 "))).toBe("image/webp");
  });
  test("refuses everything else", () => {
    expect(sniffImage(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeUndefined();
    expect(sniffImage(bytes("<html><script>"))).toBeUndefined();
    expect(sniffImage(bytes("RIFF", 1, 2, 3, 4, "WAVEfmt "))).toBeUndefined(); // a WAV is RIFF too
    expect(sniffImage(bytes("GIF8"))).toBeUndefined(); // too short
    expect(sniffImage(bytes(0x89, "PNG"))).toBeUndefined();
    expect(sniffImage(new Uint8Array())).toBeUndefined();
  });
});

describe("base64", () => {
  test("strict", () => {
    expect(isBase64("iVBORw0KGgo=")).toBe(true);
    expect(isBase64("")).toBe(true);
    expect(isBase64("not base64!")).toBe(false);
    expect(isBase64("abc")).toBe(false);
    expect(isBase64("ab=c")).toBe(false);
  });
  test("decoded size without decoding", () => {
    for (const n of [0, 1, 2, 3, 4, 5, 100]) expect(base64Size(Buffer.alloc(n).toString("base64"))).toBe(n);
  });
});

describe("references and alt text", () => {
  test("finds /fhir/Binary/<id> in Markdown and in JSON", () => {
    const md = "a ![x](/fhir/Binary/abc-1) b ![y](https://stoke.exe.xyz/fhir/Binary/d.e) ![z](/fhir/Binary/abc-1)";
    expect([...binaryIdsIn(md)].sort()).toEqual(["abc-1", "d.e"]);
    expect([...binaryIdsIn(JSON.stringify({ description: md }))].sort()).toEqual(["abc-1", "d.e"]);
    expect(binaryIdsIn("Binary/abc without the path").size).toBe(0);
  });
  test("alt text: the file name without extension, or Screenshot for a clipboard image", () => {
    expect(altFor("diagram.final.png", false)).toBe("diagram.final");
    expect(altFor("image.png", true)).toBe("Screenshot");
    expect(altFor("", true)).toBe("Screenshot");
    expect(altFor("holiday photo.JPG", true)).toBe("holiday photo");
    expect(altFor("image.png", false)).toBe("image");
    expect(altFor("[x]\n(y).png", false)).toBe("x (y)");
  });
  test("image Markdown can't be broken out of by the alt text", () => {
    expect(imageMarkdown("a]b(c", "id1")).toBe("![a b(c](/fhir/Binary/id1)");
    expect(cleanAlt("  two\r\nlines  ")).toBe("two lines");
  });
});

describe("placeholders", () => {
  test("unique against the text and other uploads", () => {
    const text = "x ![Uploading shot.png…]() y";
    const ph = uploadPlaceholder("shot.png", (s) => text.includes(s));
    expect(ph).toBe("![Uploading shot.png (2)…]()");
    expect(uploadPlaceholder("other.png", (s) => text.includes(s))).toBe("![Uploading other.png…]()");
  });
  test("render as a status, not as a broken image", () => {
    expect(isPlaceholderImage("", "Uploading shot.png…")).toBe(true);
    expect(isPlaceholderImage("/fhir/Binary/x", "Uploading shot.png…")).toBe(false);
    expect(isPlaceholderImage("", "a picture")).toBe(false);
  });
  test("insert pads with a space when glued to a word", () => {
    expect(placeholderInsert("word", 4, "P")).toBe(" P");
    expect(placeholderInsert("word ", 5, "P")).toBe("P");
    expect(placeholderInsert("", 0, "P")).toBe("P");
    expect(placeholderInsert("a\n", 2, "P")).toBe("P");
  });
  test("replace swaps exactly that placeholder, wherever it has moved", () => {
    const a = "![Uploading a.png…]()", b = "![Uploading a.png (2)…]()";
    let text = `start ${a}\n${b} end`;
    text = "typed by someone else meanwhile\n" + text;
    const r = replacePlaceholder(text, b, "![a](/fhir/Binary/2)")!;
    expect(r.text).toBe(`typed by someone else meanwhile\nstart ${a}\n![a](/fhir/Binary/2) end`);
    expect(replacePlaceholder(r.text, a, "")!.text).toBe("typed by someone else meanwhile\nstart \n![a](/fhir/Binary/2) end");
  });
  test("replace reports a placeholder that is gone", () => {
    expect(replacePlaceholder("nothing here", "![Uploading a.png…]()", "x")).toBeUndefined();
  });
});
