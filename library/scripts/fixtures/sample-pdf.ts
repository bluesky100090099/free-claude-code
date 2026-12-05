/** A multi-page sample PDF with a real outline (bookmarks), generated with pdf-lib. */
import { PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, rgb, type PDFRef } from "pdf-lib";

export async function buildSamplePdf(opts: { title?: string; chapters?: number; pagesPerChapter?: number } = {}) {
  const title = opts.title ?? "The Cartographer of Small Hours";
  const chapters = opts.chapters ?? 5;
  const per = opts.pagesPerChapter ?? 4;
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);

  const titlePage = doc.addPage([432, 648]);
  titlePage.drawText(title, { x: 48, y: 420, size: 26, font: bold, color: rgb(0.12, 0.16, 0.27) });
  titlePage.drawText("Rowan Ellery", { x: 48, y: 380, size: 14, font: serif });

  const starts: { title: string; ref: PDFRef }[] = [];
  let pageNo = 1;
  for (let c = 1; c <= chapters; c++) {
    for (let p = 0; p < per; p++) {
      const page = doc.addPage([432, 648]);
      pageNo++;
      if (p === 0) {
        page.drawText(`Chapter ${c}`, { x: 48, y: 560, size: 22, font: bold });
        starts.push({ title: `Chapter ${c}`, ref: page.ref });
      }
      const lines = Array.from({ length: 22 }, (_, i) => `Chapter ${c}, page ${p + 1}. Line ${i + 1} of the map of the small hours.`);
      lines.forEach((l, i) => page.drawText(l, { x: 48, y: 520 - i * 20, size: 11, font: serif }));
      page.drawText(String(pageNo), { x: 210, y: 30, size: 10, font: serif });
    }
  }

  // Outline: a linked list of items under /Outlines in the catalog.
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const itemRefs = starts.map(() => ctx.nextRef());
  starts.forEach((s, i) => {
    const dict = ctx.obj({
      Title: PDFString.of(s.title),
      Parent: outlinesRef,
      Dest: [s.ref, PDFName.of("Fit")],
    });
    if (i > 0) dict.set(PDFName.of("Prev"), itemRefs[i - 1]);
    if (i < starts.length - 1) dict.set(PDFName.of("Next"), itemRefs[i + 1]);
    ctx.assign(itemRefs[i], dict);
  });
  ctx.assign(
    outlinesRef,
    ctx.obj({ Type: "Outlines", First: itemRefs[0], Last: itemRefs[itemRefs.length - 1], Count: PDFNumber.of(starts.length) }),
  );
  doc.catalog.set(PDFName.of("Outlines"), outlinesRef);
  return doc.save();
}
