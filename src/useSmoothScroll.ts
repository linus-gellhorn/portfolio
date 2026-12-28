import Lenis from "lenis";
import { useCallback, useEffect, useRef } from "react";

export type ScrollTo = (top: number, seconds: number) => void;

/** Smooths wheel scrolling, and returns a function for animated scrolling. */
export function useSmoothScroll(enabled: boolean): ScrollTo {
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const lenis = new Lenis({ lerp: 0.1, autoRaf: true });
    lenisRef.current = lenis;
    return () => {
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [enabled]);

  return useCallback((top, seconds) => {
    if (!lenisRef.current) return window.scrollTo({ top });
    lenisRef.current.scrollTo(top, {
      duration: seconds,
      easing: (t) => (1 - Math.cos(Math.PI * t)) / 2,
    });
  }, []);
}
