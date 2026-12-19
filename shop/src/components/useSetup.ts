"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/paths";
import { normalisePostcode, type Setup } from "@/lib/installation";

type Result = { key: string; setup?: Setup; error?: string };

export function useSetup(postcode: string) {
  const code = normalisePostcode(postcode);
  const [attempt, retry] = useState(0);
  const key = code + "/" + attempt;
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!code) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(api("/setup"), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ postcode: code }), signal: request.signal,
        });
        const data = await response.json();
        if (request.signal.aborted) return;
        if (!response.ok || !data.setup) throw new Error();
        setResult({ key, setup: data.setup });
      } catch {
        if (!request.signal.aborted) setResult({ key, error: "We couldn’t confirm your setup fee. Check the postcode or try again." });
      }
    }, 500);
    return () => { clearTimeout(timer); request.abort(); };
  }, [code, key]);

  const current = result?.key === key ? result : undefined;
  return {
    setup: current?.setup,
    message: !code ? "Enter your installation postcode for your full price." : current?.error ?? (current?.setup ? "" : "Calculating setup…"),
    failed: !!current?.error, retry: () => retry(n => n + 1),
  };
}
