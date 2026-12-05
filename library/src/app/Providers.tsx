"use client";

import type { ReactNode } from "react";
import { AudioProvider } from "@/features/audio/AudioProvider";
import { AtmosphereDock } from "@/features/seasons/AtmosphereDock";
import { SeasonProvider, type EnvironmentServerSettings } from "@/features/seasons/SeasonProvider";

export function Providers({ environment, children }: { environment: EnvironmentServerSettings; children: ReactNode }) {
  return (
    <SeasonProvider settings={environment}>
      <AudioProvider>
        {children}
        <AtmosphereDock />
      </AudioProvider>
    </SeasonProvider>
  );
}
