import Link from "next/link";
import { SEASON_CONFIGS } from "@/domain/seasons/config";
import type { Season } from "@/domain/seasons/schedule";
import type { FeaturedBook } from "./LibraryScene";

/**
 * The library without WebGL: a lightweight illustrated reading room built from CSS,
 * with the same featured books as real links. Used when 3D is off, unsupported or failed.
 */
export function Library2D({ season, featured }: { season: Season; featured: FeaturedBook[] }) {
  const c = SEASON_CONFIGS[season];
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `linear-gradient(${c.palette.skyTop}, ${c.palette.skyBottom})` }}>
      {/* windows */}
      <div className="absolute inset-x-0 top-0 flex h-[78%] justify-center gap-[6%] bg-[#4a3828] px-[10%] pt-[6%]">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="relative h-full w-[22%] overflow-hidden rounded-t-full border-[6px] border-[#2a1f17]"
            style={{ background: `linear-gradient(${c.palette.skyTop}, ${c.palette.skyBottom} 70%, ${c.palette.ground} 70%)` }}
          >
            <div className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 bg-[#2a1f17]" />
            <div className="absolute inset-x-0 top-[55%] h-1 bg-[#2a1f17]" />
            <div className="absolute bottom-[25%] left-[10%] h-[18%] w-[30%] rounded-full opacity-90" style={{ background: c.palette.foliage[0] }} />
            <div className="absolute bottom-[27%] right-[8%] h-[24%] w-[36%] rounded-full opacity-90" style={{ background: c.palette.foliage[1] ?? c.palette.foliage[0] }} />
          </div>
        ))}
      </div>
      {/* shelves on both sides */}
      {(["left-0", "right-0"] as const).map((side) => (
        <div key={side} className={`absolute ${side} top-0 hidden h-full w-[14%] flex-col justify-around bg-[#2f2219] px-2 py-4 sm:flex`}>
          {Array.from({ length: 6 }).map((_, r) => (
            <div key={r} className="flex h-[12%] items-end gap-[2px] border-b-4 border-[#1c140e]">
              {Array.from({ length: 9 }).map((_, b) => (
                <span
                  key={b}
                  className="block flex-1 rounded-t-[1px]"
                  style={{ height: `${70 + ((r * 7 + b * 13) % 30)}%`, background: ["#6b2f2a", "#2f4a5c", "#3f5b3a", "#7a5a2a", "#4a3a5c", "#a3804c"][(r + b) % 6] }}
                />
              ))}
            </div>
          ))}
        </div>
      ))}
      {/* floor + table with featured books */}
      <div className="absolute inset-x-0 bottom-0 h-[26%] bg-[#5a3d27]" />
      <ul className="absolute inset-x-0 bottom-[14%] mx-auto flex max-w-xl items-end justify-center gap-3 px-6" aria-label="Books on the reading table">
        {featured.slice(0, 5).map((b) => (
          <li key={b.id}>
            <Link
              href={`/books/${b.slug}`}
              className="flex h-28 w-[4.5rem] items-center justify-center rounded-[2px_6px_6px_2px] p-1.5 text-center font-display text-[0.8rem] leading-tight shadow-lg transition-transform hover:-translate-y-1 sm:h-36 sm:w-24 sm:text-sm"
              style={{ background: b.coverColor, color: b.coverAccent }}
            >
              {b.title}
            </Link>
          </li>
        ))}
      </ul>
      <div className="absolute inset-x-[18%] bottom-[11%] h-3 rounded bg-[#3a271a] shadow-xl" />
    </div>
  );
}
