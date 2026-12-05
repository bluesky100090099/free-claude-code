"use client";

import { usePathname } from "next/navigation";
import { useEffect, useId, useRef } from "react";
import { SEASON_CONFIGS } from "@/domain/seasons/config";
import { SEASONS } from "@/domain/seasons/schedule";
import { SOUNDSCAPE_OPTIONS, useAmbience, type Soundscape } from "@/features/audio/AudioProvider";
import { useSeason } from "./SeasonProvider";

/**
 * Persistent, keyboard-accessible controls for the seasonal environment and audio.
 * Lives in the root layout so it is available on every page.
 */
export function AtmosphereDock() {
  const dialog = useRef<HTMLDialogElement>(null);
  const { season, transition, skipTransition } = useSeason();
  const audio = useAmbience();
  const pathname = usePathname();

  // The reader has its own sound control and needs the whole screen.
  if (pathname?.startsWith("/read/")) return null;

  const soundLabel = !audio.prefs.enabled ? "Turn on ambient sound" : audio.prefs.muted ? "Unmute sound" : "Mute all sound";

  return (
    <>
      <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 print:hidden" role="region" aria-label="Atmosphere controls">
        {transition ? (
          <button type="button" onClick={skipTransition} className="btn rounded-full bg-walnut/90 px-4 text-sm text-paper shadow-lg hover:bg-walnut">
            Skip transition
          </button>
        ) : null}
        {audio.supported ? (
          <button
            type="button"
            onClick={() => (audio.prefs.enabled ? audio.toggleMute() : void audio.enable())}
            aria-pressed={audio.prefs.enabled && !audio.prefs.muted}
            aria-label={soundLabel}
            title={soundLabel}
            className="grid h-12 w-12 place-items-center rounded-full bg-walnut/90 text-paper shadow-lg hover:bg-walnut"
          >
            <SpeakerIcon on={audio.prefs.enabled && !audio.prefs.muted} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => dialog.current?.showModal()}
          className="flex h-12 items-center gap-2 rounded-full bg-walnut/90 px-4 text-sm font-medium text-paper shadow-lg hover:bg-walnut"
          aria-haspopup="dialog"
        >
          <span aria-hidden className="text-base">{SEASON_GLYPH[season]}</span>
          <span>
            {SEASON_CONFIGS[season].label}
            <span className="sr-only"> environment settings</span>
          </span>
        </button>
      </div>
      <p className="sr-only" aria-live="polite">
        {transition ? `The library is changing to ${SEASON_CONFIGS[transition.to].label}.` : ""}
      </p>
      <AtmosphereDialog ref={dialog} />
    </>
  );
}

const SEASON_GLYPH = { winter: "❄", spring: "✿", summer: "☀", autumn: "❦" } as const;

function AtmosphereDialog({ ref }: { ref: React.RefObject<HTMLDialogElement | null> }) {
  const { prefs, setPrefs, season, hemisphere, reducedMotion } = useSeason();
  const audio = useAmbience();
  const id = useId();

  // Close when clicking the backdrop.
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onClick = (e: MouseEvent) => {
      if (e.target === d) d.close();
    };
    d.addEventListener("click", onClick);
    return () => d.removeEventListener("click", onClick);
  }, [ref]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-line bg-paper-raised p-0 text-ink shadow-2xl backdrop:bg-walnut/50 backdrop:backdrop-blur-sm sm:mb-6 sm:mr-6"
    >
      <div className="max-h-[85vh] overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow">Atmosphere</p>
            <h2 id={`${id}-title`} className="mt-1 text-3xl">
              Seasons &amp; sound
            </h2>
          </div>
          <button type="button" onClick={() => ref.current?.close()} className="btn btn-secondary h-10 min-h-0 px-4 text-sm">
            Close
          </button>
        </div>

        <fieldset className="mt-6">
          <legend className="text-sm font-semibold">Season</legend>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5" role="radiogroup">
            <SeasonChoice label="Automatic" checked={prefs.mode === "auto"} onChange={() => setPrefs({ mode: "auto" })} name={`${id}-season`} />
            {SEASONS.map((s) => (
              <SeasonChoice
                key={s}
                label={`${SEASON_GLYPH[s]} ${SEASON_CONFIGS[s].label}`}
                checked={prefs.mode === "manual" && prefs.manualSeason === s}
                onChange={() => setPrefs({ mode: "manual", manualSeason: s })}
                name={`${id}-season`}
              />
            ))}
          </div>
          <p className="mt-2 text-sm text-muted">
            Now showing <strong className="text-ink">{SEASON_CONFIGS[season].label}</strong>: {SEASON_CONFIGS[season].mood}
          </p>
          {prefs.mode === "auto" ? (
            <div className="mt-3 flex items-center gap-3">
              <label htmlFor={`${id}-hemi`} className="text-sm">
                Your hemisphere
              </label>
              <select
                id={`${id}-hemi`}
                className="field h-10 min-h-0 w-auto py-1 text-sm"
                value={prefs.hemisphere ?? hemisphere}
                onChange={(e) => setPrefs({ hemisphere: e.target.value as "northern" | "southern" })}
              >
                <option value="northern">Northern</option>
                <option value="southern">Southern</option>
              </select>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="mt-6 space-y-3">
          <legend className="text-sm font-semibold">Environment</legend>
          <Toggle label="Calm reading environment" hint="Same room, no weather or wildlife, softer sound." checked={prefs.calm} onChange={(v) => setPrefs({ calm: v })} />
          <Toggle label="Weather effects" hint="Snow, rain, leaves and petals outside the windows." checked={prefs.weather} onChange={(v) => setPrefs({ weather: v })} disabled={prefs.calm} />
          <Toggle
            label="Environmental animation"
            hint={reducedMotion ? "Your device asks for reduced motion, so animation is paused." : "Moving foliage, butterflies, birds and water."}
            checked={prefs.animations && !reducedMotion}
            onChange={(v) => setPrefs({ animations: v })}
            disabled={reducedMotion}
          />
          <Toggle label="Season transitions" hint="A slow 10–20 second change between seasons." checked={prefs.transitions} onChange={(v) => setPrefs({ transitions: v })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="3D library"
              value={prefs.render3d}
              onChange={(v) => setPrefs({ render3d: v as typeof prefs.render3d })}
              options={[
                ["auto", "Automatic"],
                ["on", "Always 3D"],
                ["off", "2D (lighter)"],
              ]}
            />
            <SelectField
              label="Graphics quality"
              value={prefs.quality}
              onChange={(v) => setPrefs({ quality: v as typeof prefs.quality })}
              options={[
                ["auto", "Automatic"],
                ["high", "High"],
                ["medium", "Balanced"],
                ["low", "Low power"],
              ]}
            />
          </div>
        </fieldset>

        <fieldset className="mt-6 space-y-3">
          <legend className="text-sm font-semibold">Sound</legend>
          {!audio.supported ? (
            <p className="text-sm text-muted">Your browser doesn’t support Web Audio, so the library is silent.</p>
          ) : (
            <>
              <Toggle
                label="Ambient sound"
                hint={audio.prefs.enabled ? audio.layersLabel || "Quiet" : "Off until you turn it on."}
                checked={audio.prefs.enabled}
                onChange={(v) => (v ? void audio.enable() : audio.disable())}
              />
              <Toggle label="Mute everything" checked={audio.prefs.muted} onChange={(v) => audio.setPrefs({ muted: v })} />
              <Slider label="Ambience volume" value={audio.prefs.volume} onChange={(v) => audio.setPrefs({ volume: v })} />
              <SelectField
                label="Soundscape"
                value={audio.prefs.soundscape}
                onChange={(v) => audio.setPrefs({ soundscape: v as Soundscape })}
                options={SOUNDSCAPE_OPTIONS.map((o) => [o.value, o.label])}
              />
              <Toggle label="Interface sounds" hint="Soft page turns in the reader." checked={audio.prefs.uiSounds} onChange={(v) => audio.setPrefs({ uiSounds: v })} />
              {audio.prefs.uiSounds ? <Slider label="Interface volume" value={audio.prefs.uiVolume} onChange={(v) => audio.setPrefs({ uiVolume: v })} /> : null}
              <Toggle label="Lower ambience while reading" checked={audio.prefs.duckInReader} onChange={(v) => audio.setPrefs({ duckInReader: v })} />
            </>
          )}
        </fieldset>
      </div>
    </dialog>
  );
}

function SeasonChoice({ label, checked, onChange, name }: { label: string; checked: boolean; onChange: () => void; name: string }) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center justify-center rounded-xl border px-2 text-center text-sm transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-[var(--focus)] ${
        checked ? "border-brass bg-brass text-brass-ink" : "border-line hover:bg-parchment"
      }`}
    >
      <input type="radio" name={name} checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={`flex items-start justify-between gap-4 ${disabled ? "opacity-60" : ""}`}>
      <label htmlFor={id} className="text-sm">
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-muted">{hint}</span> : null}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors ${checked ? "bg-moss" : "bg-[#857865]"}`}
      >
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left] ${checked ? "left-6" : "left-1"}`} />
      </button>
    </div>
  );
}

function Slider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-4">
      <label htmlFor={id} className="w-40 shrink-0 text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={1}
        value={Math.round(value * 100)}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
        aria-valuetext={`${Math.round(value * 100)}%`}
        className="w-full accent-[var(--brass)]"
      />
    </div>
  );
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="field h-10 min-h-0 py-1 text-sm">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" stroke="none" />
      {on ? (
        <>
          <path d="M16 9.5a3.5 3.5 0 0 1 0 5" />
          <path d="M18.5 7a7 7 0 0 1 0 10" />
        </>
      ) : (
        <path d="M17 9l5 6M22 9l-5 6" />
      )}
    </svg>
  );
}
