import type { CSSProperties } from "react";

type Props = {
  id: string;
  title: string;
  subtitle?: string | null;
  authors: string[];
  coverColor: string;
  coverAccent: string;
  hasCoverImage: boolean;
  /** Width in px used for the `sizes` hint; the cover itself is fluid. */
  size?: "sm" | "md" | "lg";
  priority?: boolean;
  className?: string;
};

/**
 * Uploaded cover if there is one, otherwise a typographic cover generated from the
 * book's colours, so every book always looks finished.
 */
export function BookCover({ id, title, subtitle, authors, coverColor, coverAccent, hasCoverImage, size = "md", priority, className = "" }: Props) {
  const base = `relative aspect-[2/3] w-full overflow-hidden rounded-[3px_8px_8px_3px] shadow-[0_1px_2px_rgb(0_0_0/0.25),0_12px_28px_-10px_rgb(42_31_23/0.55)] ${className}`;
  if (hasCoverImage) {
    return (
      <div className={base}>
        {/* eslint-disable-next-line @next/next/no-img-element -- served by our private cover route */}
        <img
          src={`/api/covers/${id}`}
          alt={`Cover of ${title}`}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          className="h-full w-full object-cover"
        />
        <Spine />
      </div>
    );
  }
  const style = { background: coverColor, color: coverAccent, "--accent": coverAccent } as CSSProperties;
  const titleSize = size === "lg" ? "text-3xl sm:text-4xl" : size === "sm" ? "text-base" : "text-xl sm:text-2xl";
  return (
    <div className={base} style={style} role="img" aria-label={`Cover of ${title}`}>
      <div
        className="absolute inset-0 opacity-[0.18] mix-blend-overlay"
        style={{
          backgroundImage:
            "radial-gradient(circle at 30% 20%, rgb(255 255 255 / 0.6), transparent 55%), repeating-linear-gradient(90deg, rgb(0 0 0 / 0.08) 0 1px, transparent 1px 4px)",
        }}
      />
      <div className="absolute inset-[7%] flex flex-col items-center border border-[color:var(--accent)]/50 px-[8%] py-[12%] text-center">
        <span aria-hidden className="mb-auto h-px w-1/3 bg-[color:var(--accent)]/70" />
        <span className={`font-display leading-[1.05] ${titleSize}`}>{title}</span>
        {subtitle && size !== "sm" ? <span className="mt-2 font-display text-sm italic opacity-80">{subtitle}</span> : null}
        <span aria-hidden className="my-[8%] text-xs">✦</span>
        <span className={`mt-auto font-sans uppercase tracking-[0.2em] ${size === "sm" ? "text-[0.5rem]" : "text-[0.62rem]"}`}>
          {authors.join(" & ")}
        </span>
      </div>
      <Spine />
    </div>
  );
}

function Spine() {
  return <span aria-hidden className="absolute inset-y-0 left-0 w-[6%] bg-gradient-to-r from-black/35 via-white/10 to-transparent" />;
}
