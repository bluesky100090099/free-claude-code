"use client";

import Script from "next/script";
import { useCallback, useState } from "react";

type PaddleGlobal = {
  Environment: { set(env: "sandbox" | "production"): void };
  Initialize(o: { token: string; checkout?: { settings?: Record<string, unknown> } }): void;
  Checkout: { open(o: { transactionId: string; customer?: { email: string }; settings?: Record<string, unknown> }): void };
};

export function PaddleCheckout({ token, sandbox, transactionId, successUrl, email }: { token: string; sandbox: boolean; transactionId: string; successUrl: string; email: string }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const open = useCallback(() => {
    const P = (window as unknown as { Paddle?: PaddleGlobal }).Paddle;
    if (!P) return setFailed(true);
    P.Checkout.open({ transactionId, customer: { email }, settings: { successUrl, displayMode: "overlay", allowLogout: false } });
  }, [transactionId, successUrl, email]);

  return (
    <div className="mt-6">
      <Script
        src="https://cdn.paddle.com/paddle/v2/paddle.js"
        strategy="afterInteractive"
        onLoad={() => {
          const P = (window as unknown as { Paddle?: PaddleGlobal }).Paddle;
          if (!P || !token) return setFailed(true);
          if (sandbox) P.Environment.set("sandbox");
          P.Initialize({ token, checkout: { settings: { successUrl } } });
          setReady(true);
          open();
        }}
        onError={() => setFailed(true)}
      />
      <button type="button" className="btn btn-primary" onClick={open} disabled={!ready}>
        {ready ? "Open checkout" : "Loading secure checkout…"}
      </button>
      {failed ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          The checkout couldn’t load. Check your connection or disable content blockers for this page, then reload.
        </p>
      ) : null}
      <p className="mt-6 text-xs text-muted">Payment confirmation can take a minute. Your book or membership appears in your library once Paddle confirms it.</p>
    </div>
  );
}
