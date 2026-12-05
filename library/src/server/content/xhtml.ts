/**
 * XHTML helpers shared by EPUB ingestion and delivery. Both sides split chapters into
 * "blocks" with the same function, so a preview boundary computed at upload time
 * truncates at exactly the same place when the chapter is served.
 */
import render from "dom-serializer";
import { Document, Element, isTag, isText, type ChildNode } from "domhandler";
import { getAttributeValue, textContent } from "domutils";
import { parseDocument } from "htmlparser2";

export function parseXhtml(source: string): Document {
  // DOCTYPEs can declare entities (billion-laughs); EPUB chapters never need them.
  const cleaned = source.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/i, "");
  return parseDocument(cleaned, { xmlMode: true, decodeEntities: true });
}

export function serializeXhtml(doc: Document): string {
  return render(doc, { xmlMode: true, encodeEntities: "utf8" });
}

const local = (name: string) => name.toLowerCase().replace(/^.*:/, "");

export function findFirst(nodes: ChildNode[], test: (e: Element) => boolean): Element | null {
  for (const n of nodes) {
    if (!isTag(n)) continue;
    if (test(n)) return n;
    const found = findFirst(n.children, test);
    if (found) return found;
  }
  return null;
}

export function findAll(nodes: ChildNode[], test: (e: Element) => boolean, out: Element[] = []): Element[] {
  for (const n of nodes) {
    if (!isTag(n)) continue;
    if (test(n)) out.push(n);
    findAll(n.children, test, out);
  }
  return out;
}

export const byName = (name: string) => (e: Element) => local(e.name) === name;

export function body(doc: Document): Element | null {
  return findFirst(doc.children, byName("body"));
}

const WRAPPERS = new Set(["div", "section", "article", "main"]);
const isBlank = (n: ChildNode) => isText(n) && n.data.trim() === "";
const isComment = (n: ChildNode) => n.type === "comment";

/**
 * The element whose children are the chapter's blocks: <body>, or the single wrapper
 * element many EPUBs put everything inside (<body><section>…</section></body>).
 */
export function contentRoot(bodyEl: Element): Element {
  let root = bodyEl;
  for (let depth = 0; depth < 4; depth++) {
    const meaningful = root.children.filter((n) => !isBlank(n) && !isComment(n));
    if (meaningful.length === 1 && isTag(meaningful[0]) && WRAPPERS.has(local(meaningful[0].name))) {
      root = meaningful[0];
    } else break;
  }
  return root;
}

export function blocks(root: Element): ChildNode[] {
  return root.children.filter((n) => !isBlank(n) && !isComment(n));
}

export function plainText(node: ChildNode | ChildNode[]): string {
  return textContent(node).replace(/\s+/g, " ").trim();
}

/** Blocks with an image but no text still count, so a picture-only page is never "empty". */
export function blockLength(node: ChildNode): number {
  const t = plainText(node).length;
  return t > 0 ? t : isTag(node) ? 1 : 0;
}

const IMAGE_TAGS = new Set(["img", "image"]);

/** Raw (unresolved) image references inside a node: <img src>, SVG <image href|xlink:href>. */
export function imageRefs(node: ChildNode): string[] {
  const refs: string[] = [];
  for (const e of findAll([node], (x) => IMAGE_TAGS.has(local(x.name)))) {
    const v = getAttributeValue(e, "src") ?? getAttributeValue(e, "href") ?? getAttributeValue(e, "xlink:href");
    if (v) refs.push(v);
  }
  return refs;
}

/** Keep only the first `limit` blocks of the content root. Returns the number removed. */
export function truncateBlocks(root: Element, limit: number): number {
  const keep = new Set(blocks(root).slice(0, limit));
  const before = root.children.length;
  // Drop trailing blocks and the whitespace between them.
  let seen = 0;
  root.children = root.children.filter((n) => {
    if (keep.has(n)) {
      seen++;
      return true;
    }
    return seen < keep.size && (isBlank(n) || isComment(n));
  });
  root.children.forEach((c, i) => {
    c.prev = root.children[i - 1] ?? null;
    c.next = root.children[i + 1] ?? null;
  });
  return before - root.children.length;
}

/* ------------------------------------------------------------------ sanitising */

const DROP_ELEMENTS = new Set([
  "script", "iframe", "frame", "frameset", "object", "embed", "applet", "form", "input",
  "button", "textarea", "select", "base", "portal", "noscript", "audio", "video", "source", "track",
]);
const URL_ATTRS = new Set(["href", "src", "xlink:href", "action", "formaction", "poster", "srcset", "data", "background"]);

function isUnsafeUrl(name: string, value: string, tag: string): boolean {
  const v = value.trim().toLowerCase().replace(/[\u0000- ]/g, "");
  if (v.startsWith("javascript:") || v.startsWith("vbscript:")) return true;
  if (v.startsWith("data:")) return !(tag === "img" || tag === "image") || !v.startsWith("data:image/") || v.startsWith("data:image/svg");
  // Remote resources (tracking pixels, remote fonts) are not loaded; plain links stay.
  if (/^(https?:)?\/\//.test(v)) return !(tag === "a" && local(name) === "href" && /^https?:/.test(v));
  return false;
}

/**
 * Remove active content from a chapter: scripts, embeds, forms, event handlers,
 * javascript: URLs, remote resources and <meta http-equiv>. The result is rendered
 * inside Readium's sandboxed blob iframe with its own CSP as a second layer.
 */
export function sanitize(doc: Document): void {
  const walk = (nodes: ChildNode[]) => {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      if (n.type === "directive" || n.type === "cdata") {
        nodes.splice(i, 1);
        continue;
      }
      if (!isTag(n)) continue;
      const tag = local(n.name);
      const remove =
        DROP_ELEMENTS.has(tag) ||
        (tag === "meta" && "http-equiv" in n.attribs) ||
        (tag === "link" && (!/stylesheet/i.test(n.attribs.rel ?? "") || isUnsafeUrl("href", n.attribs.href ?? "", tag)));
      if (remove) {
        nodes.splice(i, 1);
        continue;
      }
      for (const [name, value] of Object.entries(n.attribs)) {
        const lname = name.toLowerCase();
        if (lname.startsWith("on") || (URL_ATTRS.has(lname) && isUnsafeUrl(lname, value, tag))) delete n.attribs[name];
        else if (lname === "style" && /url\s*\(\s*['"]?\s*(https?:|\/\/|javascript:)|expression\s*\(/i.test(value)) delete n.attribs[name];
      }
      if (tag === "style") {
        for (const c of n.children) if (isText(c)) c.data = sanitizeCss(c.data);
      }
      walk(n.children);
    }
  };
  walk(doc.children);
}

/** Strip remote imports/URLs and legacy script hooks from CSS. */
export function sanitizeCss(css: string): string {
  return css
    .replace(/@import\s+(url\()?\s*['"]?\s*(https?:)?\/\/[^;]*;?/gi, "")
    .replace(/url\(\s*['"]?\s*((https?:)?\/\/|javascript:)[^)]*\)/gi, "none")
    .replace(/expression\s*\(/gi, "invalid(")
    .replace(/-moz-binding\s*:[^;]*;?/gi, "")
    .replace(/behavior\s*:[^;]*;?/gi, "");
}
