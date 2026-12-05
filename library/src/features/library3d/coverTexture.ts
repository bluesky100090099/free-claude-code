import * as THREE from "three";
import type { FeaturedBook } from "./LibraryScene";

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await img.decode();
  return img;
}

/** Cover texture: the uploaded cover if there is one, otherwise a typographic cover. */
export async function makeCoverTexture(book: FeaturedBook): Promise<THREE.Texture> {
  const W = 512;
  const H = 768;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;

  let drewImage = false;
  if (book.hasCoverImage) {
    try {
      ctx.drawImage(await loadImage(`/api/covers/${book.id}`), 0, 0, W, H);
      drewImage = true;
    } catch {
      /* fall back to the generated cover */
    }
  }
  if (!drewImage) {
    try {
      await document.fonts.load('500 64px "Cormorant Garamond"');
    } catch {
      /* system serif fallback */
    }
    ctx.fillStyle = book.coverColor;
    ctx.fillRect(0, 0, W, H);
    const grad = ctx.createRadialGradient(W * 0.3, H * 0.2, 10, W * 0.3, H * 0.2, W);
    grad.addColorStop(0, "rgba(255,255,255,0.16)");
    grad.addColorStop(1, "rgba(0,0,0,0.12)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = book.coverAccent;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.globalAlpha = 1;
    ctx.fillStyle = book.coverAccent;
    ctx.textAlign = "center";
    ctx.font = '500 64px "Cormorant Garamond", Georgia, serif';
    const lines = wrap(ctx, book.title, W - 140);
    const startY = H * 0.42 - ((lines.length - 1) * 70) / 2;
    lines.forEach((l, i) => ctx.fillText(l, W / 2, startY + i * 70));
    ctx.font = '600 22px "Inter Variable", system-ui, sans-serif';
    ctx.fillText(book.authors.join(" & ").toUpperCase(), W / 2, H - 90);
    ctx.font = '28px Georgia, serif';
    ctx.fillText("✦", W / 2, H * 0.68);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
