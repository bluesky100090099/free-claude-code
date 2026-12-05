"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type { QualityTier } from "@/domain/seasons/config";
import { useSeason } from "@/features/seasons/SeasonProvider";
import { Library2D } from "./Library2D";
import type { FeaturedBook } from "./LibraryScene";
import { guessQuality, hasWebGL } from "./webgl";

// The 3D bundle (three.js + scene) is only downloaded when it will actually render.
const LibraryScene = dynamic(() => import("./LibraryScene"), { ssr: false, loading: () => null });

class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn("3D library failed; showing the 2D library instead.", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function LibraryExperience({ featured }: { featured: FeaturedBook[] }) {
  const { season, transition, prefs, reducedMotion, hydrated } = useSeason();
  const container = useRef<HTMLDivElement>(null);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [autoQuality, setAutoQuality] = useState<QualityTier>("medium");
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- capability detection needs the DOM
    setWebgl(hasWebGL());
    setAutoQuality(guessQuality());
  }, []);

  // Stop rendering when the library is scrolled out of view or the tab is hidden.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting && !document.hidden), { threshold: 0.05 });
    io.observe(el);
    const onVis = () => setVisible(!document.hidden && el.getBoundingClientRect().bottom > 0);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const quality: QualityTier = prefs.quality === "auto" ? autoQuality : prefs.quality;
  const use3d = hydrated && webgl === true && prefs.render3d !== "off";
  const fallback = <Library2D season={season} featured={featured} />;

  return (
    <div ref={container} className="absolute inset-0">
      {use3d ? (
        <SceneBoundary fallback={fallback}>
          {/* The 2D room shows underneath while the 3D bundle loads. */}
          {fallback}
          <div className="absolute inset-0">
            <LibraryScene
              season={season}
              transition={transition}
              weather={prefs.weather}
              animations={prefs.animations && !reducedMotion}
              calm={prefs.calm}
              quality={quality}
              featured={featured}
              active={visible}
              onQualityChange={(q) => (prefs.quality === "auto" ? setAutoQuality(q) : undefined)}
            />
          </div>
        </SceneBoundary>
      ) : (
        fallback
      )}
      {webgl === false && prefs.render3d !== "off" ? (
        <p className="sr-only">3D graphics aren’t available on this device, so the library is shown in 2D.</p>
      ) : null}
    </div>
  );
}
