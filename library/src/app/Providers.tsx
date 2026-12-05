"use client";

import type { ReactNode } from "react";
import { AudioProvider } from "@/features/audio/AudioProvider";
import { AtmosphereDock } from "@/features/seasons/AtmosphereDock";
import { SeasonProvider, type EnvironmentServerSettings } from "@/features/seasons/SeasonProvider";

export function Providers({ environment, accountHemisphere, children }: { environment: EnvironmentServerSettings; accountHemisphere: "northern" | "southern" | null; children: ReactNode }) {
  return (
    <SeasonProvider settings={environment} accountHemisphere={accountHemisphere}>
      <AudioProvider>
        {children}
        <AtmosphereDock />
      </AudioProvider>
    </SeasonProvider>
  );
}
