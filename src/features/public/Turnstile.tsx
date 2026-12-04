import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { publicApi } from "./api";

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loader: Promise<TurnstileApi> | null = null;
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loader) {
    loader = new Promise<TurnstileApi>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SRC;
      s.async = true;
      s.defer = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile")));
      s.onerror = () => {
        loader = null;
        s.remove();
        reject(new Error("turnstile"));
      };
      document.head.appendChild(s);
    });
  }
  return loader;
}

/** Public config (Turnstile on/off + site key); cached for the session. */
export function usePublicConfig() {
  const q = useQuery({ queryKey: ["pub", "config"], queryFn: publicApi.config, staleTime: Infinity, retry: 1 });
  return { enabled: !!q.data?.turnstile.enabled && !!q.data.turnstile.siteKey, siteKey: q.data?.turnstile.siteKey ?? "", loading: q.isPending };
}

export interface TurnstileHandle {
  reset: () => void;
}
interface Props {
  lang: "fr" | "en";
  onToken: (token: string) => void;
  onExpire?: () => void;
  onError?: () => void;
  className?: string;
}

/** Renders nothing and loads nothing unless Turnstile is enabled in the public config. */
export const Turnstile = forwardRef<TurnstileHandle, Props>(function Turnstile({ lang, onToken, onExpire, onError, className }, ref) {
  const { enabled, siteKey } = usePublicConfig();
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const cb = useRef({ onToken, onExpire, onError });
  cb.current = { onToken, onExpire, onError };

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (widget.current && window.turnstile) window.turnstile.reset(widget.current);
    },
  }));

  useEffect(() => {
    if (!enabled || !box.current) return;
    let cancelled = false;
    const el = box.current;
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        widget.current = api.render(el, {
          sitekey: siteKey,
          language: lang,
          theme: "light",
          callback: (tok: string) => cb.current.onToken(tok),
          "expired-callback": () => cb.current.onExpire?.(),
          "error-callback": () => cb.current.onError?.(),
        });
      })
      .catch(() => cb.current.onError?.());
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [enabled, siteKey, lang]);

  if (!enabled) return null;
  return <div ref={box} className={className} />;
});
