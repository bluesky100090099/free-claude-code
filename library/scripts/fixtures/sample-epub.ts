/**
 * Builds a real, standards-shaped EPUB 3 used for development and tests.
 * All text is original placeholder prose written for this project.
 */
import JSZip from "jszip";
import { makePng } from "./png";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const PARAGRAPHS = [
  "The lamps of Port Adair were lit from the harbour upward, the way water fills a glass. Ines began at the breakwater, where the wind came straight off the sea, and worked her way up the hill with the ladder over her shoulder and the long brass pole in her hand.",
  "She had done it for forty years. People set their clocks by her, though she had never once looked at a clock herself; she went by the colour of the sky above the lighthouse, which turned from pewter to a deep, clean blue at the same moment every evening, give or take a minute for the season.",
  "There were one hundred and twelve lamps. She knew which ones stuck, which ones hissed, which one on Chandler Street had been knocked crooked by a cart in the winter of the great storm and had leaned ever since, like an old man listening at a door.",
  "On the evening the letter came, she lit them all as usual. Only afterwards, sitting in her kitchen with her boots off and the window open, did she unfold it and read that the council had voted, five to two, to replace the gas lamps with electric ones by the end of the year.",
  "She read it twice, folded it into quarters, and put it under the sugar bowl, where she kept everything she intended to deal with later. Then she took a fresh notebook from the drawer, wrote the date at the top of the first page, and began to list what the lamps had seen.",
  "The first entry was short. Lamp forty-one, at the corner of Rope Walk: a boy and a girl, perhaps sixteen, arguing about a bicycle, then not arguing about anything at all. She remembered it because the boy had stood on the pedals to reach the girl's height.",
  "By midnight she had filled eleven pages. She had not known she remembered so much. It came back the way the tide comes back, not all at once but in a steady, patient advance, each small wave reaching a little further up the sand than the one before.",
  "In the morning the harbour master knocked on her door to ask if she had heard. She said she had. He stood on the step turning his cap in his hands, and when he could not think of anything else to say, he asked whether she would like help carrying the ladder that evening.",
  "She said no, and then, because he looked so stricken, she said that he could walk with her if he liked, as far as the chapel, where the hill was steepest and the lamps were spaced furthest apart, and where she had always, privately, wished for company.",
  "They did not speak much. At the chapel he held the ladder while she climbed, and when the mantle caught and the light swelled out over the graves and the yew trees, he made a small sound in his throat, as if he had never seen it happen before, though he must have seen it a thousand times.",
];

function chapterText(n: number, count: number): string[] {
  return Array.from({ length: count }, (_, i) => PARAGRAPHS[(n * 3 + i) % PARAGRAPHS.length]);
}

type Chapter = { file: string; title: string; xhtml: string };

function page(title: string, bodyInner: string, extraHead = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${esc(title)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/book.css"/>
  ${extraHead}
</head>
<body>
${bodyInner}
</body>
</html>`;
}

export type SampleEpubOptions = { title?: string; author?: string; chapters?: number };

export async function buildSampleEpub(opts: SampleEpubOptions = {}): Promise<Uint8Array> {
  const title = opts.title ?? "The Lamplighter's Almanac";
  const author = opts.author ?? "Rowan Ellery";
  const total = opts.chapters ?? 6;
  const chapters: Chapter[] = [];

  chapters.push({
    file: "text/title.xhtml",
    title: "Title page",
    xhtml: page(title, `<section epub:type="titlepage" class="titlepage"><img src="../images/cover.png" alt="Cover"/><h1>${esc(title)}</h1><p class="author">${esc(author)}</p></section>`),
  });

  for (let n = 1; n <= total; n++) {
    const paras = chapterText(n, 8 + (n % 3) * 3).map((p) => `<p>${esc(p)}</p>`);
    let inner: string;
    if (n === 2) {
      // An illustrated chapter: the image sits in the middle of the chapter.
      paras.splice(4, 0, `<figure><img src="../images/harbour.png" alt="The harbour at dusk"/><figcaption>The harbour at dusk.</figcaption></figure>`);
      inner = `<h1 id="ch${n}">Chapter ${n}: The Harbour</h1>\n${paras.join("\n")}`;
    } else if (n === 3) {
      // Hostile markup that the server must strip before delivery.
      inner = `<section id="ch${n}"><h1>Chapter ${n}: Rope Walk</h1>\n${paras.slice(0, 4).join("\n")}
<h2 id="ch3-letter">The letter</h2>
<p onclick="alert('xss')">A paragraph with an inline event handler.</p>
<script>window.__epubScriptRan = true;</script>
<img src="https://tracker.example.com/pixel.gif" alt=""/>
<p><a href="javascript:alert(1)">A javascript link</a> and <a href="https://example.org/">a normal web link</a>.</p>
${paras.slice(4).join("\n")}</section>`;
    } else {
      inner = `<h1 id="ch${n}">Chapter ${n}: ${["", "Evening", "", "", "The Chapel", "Low Tide", "The Vote", "Morning"][n] || "Lamps"}</h1>\n${paras.join("\n")}`;
    }
    chapters.push({ file: `text/chapter-${n}.xhtml`, title: `Chapter ${n}`, xhtml: page(`Chapter ${n}`, inner) });
  }

  const nav = page(
    "Contents",
    `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>
<li><a href="title.xhtml">Title page</a></li>
${chapters
  .slice(1)
  .map((c, i) =>
    i + 1 === 3
      ? `<li><a href="chapter-3.xhtml">Chapter 3: Rope Walk</a><ol><li><a href="chapter-3.xhtml#ch3-letter">The letter</a></li></ol></li>`
      : `<li><a href="${c.file.replace("text/", "")}">${esc(
          c.xhtml.match(/<h1[^>]*>([^<]+)<\/h1>/)?.[1] ?? c.title,
        )}</a></li>`,
  )
  .join("\n")}
</ol></nav>`,
  );

  const css = `body { font-family: serif; line-height: 1.5; }
h1 { font-size: 1.6em; margin: 1.5em 0 1em; }
.titlepage { text-align: center; }
.titlepage img { max-width: 60%; }
figure { margin: 1.5em 0; text-align: center; }
figure img { max-width: 100%; }
@import url("https://fonts.example.com/remote.css");
p.remote { background: url(https://tracker.example.com/bg.png); }`;

  const manifestItems = [
    `<item id="nav" href="text/nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="css" href="styles/book.css" media-type="text/css"/>`,
    `<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>`,
    `<item id="harbour" href="images/harbour.png" media-type="image/png"/>`,
    ...chapters.map((c, i) => `<item id="c${i}" href="${c.file}" media-type="application/xhtml+xml"/>`),
  ];
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:7a1c6f2e-2f3a-4c55-9f3e-2b6b2f6f0c11</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    <dc:creator>${esc(author)}</dc:creator>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    ${manifestItems.join("\n    ")}
  </manifest>
  <spine>
    ${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join("\n    ")}
  </spine>
</package>`;

  const zip = new JSZip();
  // The mimetype entry must be first and stored uncompressed.
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file("OEBPS/content.opf", opf);
  zip.file("OEBPS/text/nav.xhtml", nav);
  zip.file("OEBPS/styles/book.css", css);
  zip.file("OEBPS/images/cover.png", makePng(300, 450, [47, 59, 74]));
  zip.file("OEBPS/images/harbour.png", makePng(480, 270, [38, 75, 82]));
  for (const c of chapters) zip.file(`OEBPS/${c.file}`, c.xhtml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", mimeType: "application/epub+zip" });
}
