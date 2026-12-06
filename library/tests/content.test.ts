import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PDFDocument, PDFName } from "pdf-lib";
import { buildSampleEpub } from "../scripts/fixtures/sample-epub";
import { buildSamplePdf } from "../scripts/fixtures/sample-pdf";
import { buildEpubManifest, EpubError, openEpub, resolveHref } from "@/server/content/epub";
import { buildPdfManifest, buildPreviewPdf, openPdf, PdfError } from "@/server/content/pdf";
import { blockLength, blocks, body, contentRoot, parseXhtml, sanitize, sanitizeCss, serializeXhtml, truncateBlocks } from "@/server/content/xhtml";

describe("resolveHref", () => {
  it("resolves relative paths inside the package", () => {
    expect(resolveHref("OEBPS/text/ch1.xhtml", "../images/a.png")).toBe("OEBPS/images/a.png");
    expect(resolveHref("OEBPS/text/ch1.xhtml", "ch2.xhtml#x")).toBe("OEBPS/text/ch2.xhtml");
    expect(resolveHref("OEBPS/text/a.xhtml", "my%20file.png")).toBe("OEBPS/text/my file.png");
  });
  it("refuses traversal, absolute and remote paths", () => {
    expect(resolveHref("OEBPS/a.xhtml", "../../etc/passwd")).toBeNull();
    expect(resolveHref("OEBPS/a.xhtml", "/etc/passwd")).toBeNull();
    expect(resolveHref("OEBPS/a.xhtml", "https://x.test/a.png")).toBeNull();
    expect(resolveHref("OEBPS/a.xhtml", "javascript:alert(1)")).toBeNull();
    expect(resolveHref("OEBPS/a.xhtml", "%E0%A4%A")).toBeNull();
  });
});

describe("EPUB ingestion", async () => {
  const bytes = await buildSampleEpub();
  const pkg = await openEpub(bytes);
  const manifest = await buildEpubManifest(pkg);

  it("reads the spine, titles and nested table of contents", () => {
    expect(manifest.title).toBe("The Lamplighter's Almanac");
    expect(manifest.chapters).toHaveLength(7);
    expect(manifest.chapters[0].path).toBe("OEBPS/text/title.xhtml");
    expect(manifest.chapters[2].title).toBe("Chapter 2: The Harbour");
    const letter = manifest.toc.find((t) => t.title === "The letter");
    expect(letter).toMatchObject({ chapterIndex: 3, depth: 1, fragment: "ch3-letter" });
  });

  it("descends into wrapper sections when splitting blocks", () => {
    const ch3 = manifest.chapters[3];
    expect(ch3.blockLengths.length).toBeGreaterThan(5);
    expect(ch3.textLength).toBe(ch3.blockLengths.reduce((a, b) => a + b, 0));
  });

  it("records where each image is first used", () => {
    const harbour = manifest.resources.find((r) => r.path === "OEBPS/images/harbour.png");
    expect(harbour?.firstUse).toEqual({ chapterIndex: 2, blockIndex: 5 });
    expect(manifest.resources.find((r) => r.path === "OEBPS/images/cover.png")?.firstUse).toEqual({ chapterIndex: 0, blockIndex: 0 });
    expect(manifest.resources.find((r) => r.path === "OEBPS/styles/book.css")?.firstUse?.chapterIndex).toBe(0);
  });

  it("rejects files that are not EPUBs", async () => {
    await expect(openEpub(new TextEncoder().encode("hello"))).rejects.toBeInstanceOf(EpubError);
    const zip = new JSZip();
    zip.file("mimetype", "text/plain");
    await expect(openEpub(await zip.generateAsync({ type: "uint8array" }))).rejects.toThrow(/mimetype/);
  });

  it("rejects a container that points outside the package", async () => {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip");
    zip.file("META-INF/container.xml", `<container><rootfiles><rootfile full-path="../evil.opf"/></rootfiles></container>`);
    await expect(openEpub(await zip.generateAsync({ type: "uint8array" }))).rejects.toThrow(/package document/);
  });

  it("rejects DRM-protected or encrypted EPUBs but accepts font obfuscation", async () => {
    const withFile = async (name: string, content: string) => {
      const zip = await JSZip.loadAsync(bytes);
      zip.file(name, content);
      return zip.generateAsync({ type: "uint8array" });
    };
    const enc = (alg: string) =>
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${alg}"/><enc:CipherData><enc:CipherReference URI="OEBPS/text/ch1.xhtml"/></enc:CipherData></enc:EncryptedData></encryption>`;
    await expect(openEpub(await withFile("META-INF/rights.xml", "<rights/>"))).rejects.toThrow(/DRM/);
    await expect(openEpub(await withFile("META-INF/encryption.xml", enc("http://www.w3.org/2001/04/xmlenc#aes128-cbc")))).rejects.toThrow(/encrypted or protected/);
    await expect(openEpub(await withFile("META-INF/encryption.xml", enc("http://www.idpf.org/2008/embedding")))).resolves.toBeTruthy();
  });
});

describe("XHTML blocks, truncation and sanitising", () => {
  const src = `<?xml version="1.0"?><!DOCTYPE html [<!ENTITY lol "lol">]><html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title>
<meta http-equiv="refresh" content="0;url=https://evil.test"/><link rel="stylesheet" href="https://evil.test/x.css"/><link rel="stylesheet" href="../s.css"/></head>
<body><section><h1>One</h1><p onclick="x()">Two <a href="javascript:alert(1)">bad</a> <a href="https://ok.test/">ok</a></p>
<script>alert(1)</script><img src="https://t.test/p.gif"/><img src="../i.png"/><p style="background:url(https://t.test/a.png)">Three</p><iframe src="x.html"></iframe></section></body></html>`;

  it("splits and truncates on the same blocks", () => {
    const doc = parseXhtml(src);
    const root = contentRoot(body(doc)!);
    const all = blocks(root);
    expect(all.length).toBe(7);
    truncateBlocks(root, 2);
    expect(blocks(root).map(blockLength)).toEqual(all.slice(0, 2).map(blockLength));
    expect(serializeXhtml(doc)).not.toContain("Three");
  });

  it("removes active and remote content but keeps safe markup", () => {
    const doc = parseXhtml(src);
    sanitize(doc);
    const out = serializeXhtml(doc);
    for (const bad of ["<script", "onclick", "javascript:", "http-equiv", "evil.test", "t.test", "<iframe"]) {
      expect(out, bad).not.toContain(bad);
    }
    expect(out).toContain('href="https://ok.test/"');
    expect(out).toContain('src="../i.png"');
    expect(out).toContain('href="../s.css"');
    expect(out).toContain("Three");
  });

  it("cleans CSS", () => {
    const css = sanitizeCss(`@import url("https://x.test/a.css"); a { background: url(https://x.test/p.png); width: expression(alert(1)); }`);
    expect(css).not.toMatch(/https:|expression\(/);
  });
});

describe("PDF ingestion and previews", async () => {
  const bytes = await buildSamplePdf();
  const doc = await openPdf(bytes);

  it("reads page count and outline", async () => {
    const m = await buildPdfManifest(doc);
    expect(m.pageCount).toBe(21);
    expect(m.toc.map((t) => t.page)).toEqual([2, 6, 10, 14, 18]);
    expect(m.toc[0]).toMatchObject({ title: "Chapter 1", depth: 0 });
  });

  it("builds a separate preview file with exactly the allowed pages", async () => {
    const preview = await buildPreviewPdf(bytes, 9, "T");
    const p = await PDFDocument.load(preview);
    expect(p.getPageCount()).toBe(9);
    expect(p.catalog.get(PDFName.of("Outlines"))).toBeUndefined();
    expect(preview.length).toBeLessThan(bytes.length);
  });

  it("rejects non-PDF input", async () => {
    await expect(openPdf(new TextEncoder().encode("not a pdf"))).rejects.toBeInstanceOf(PdfError);
  });
});
