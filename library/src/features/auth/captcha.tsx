"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Cloudflare Turnstile widget, shown only when the server has a site key configured
 * (the key reaches the browser through CaptchaProvider; the secret never does).
 * Turnstile decides on its own whether to show a challenge; most visitors see a short
 * "verifying" box. Tokens are single-use, so the widget is reset after every attempt.
 */
type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SiteKey = createContext<string | null>(null);

export function CaptchaProvider({ siteKey, children }: { siteKey: string | null; children: ReactNode }) {
  return <SiteKey.Provider value={siteKey}>{children}</SiteKey.Provider>;
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function useCaptcha(action: string) {
  const siteKey = useContext(SiteKey);
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !box.current) return;
    let cancelled = false;
    const el = box.current;
    loadScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;
        widget.current = window.turnstile.render(el, {
          sitekey: siteKey,
          action,
          callback: (t: string) => setToken(t),
          "expired-callback": () => setToken(null),
          "error-callback": () => setToken(null),
        });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, action]);

  const reset = useCallback(() => {
    setToken(null);
    if (widget.current) window.turnstile?.reset(widget.current);
  }, []);

  const element = siteKey ? (
    <div>
      <div ref={box} data-testid="captcha" />
      {failed ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          The human check couldn’t load. Check your connection or disable blockers for this site, then reload.
        </p>
      ) : null}
    </div>
  ) : null;

  return {
    element,
    /** False while a configured check hasn't produced a token yet. */
    ready: !siteKey || Boolean(token),
    fetchOptions: siteKey && token ? { headers: { "x-captcha-response": token } } : undefined,
    reset,
  };
}
