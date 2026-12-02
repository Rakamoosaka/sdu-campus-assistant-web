import { useEffect } from "react";

/** Clears a short confirmation after a while, so it doesn't stay on the page. */
export function useAutoClear<T>(value: T, clear: () => void, ms = 6000) {
  useEffect(() => {
    if (!value) return;
    const timer = setTimeout(clear, ms);
    return () => clearTimeout(timer);
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
}
