import { useEffect, useRef } from "react";
import { api } from "./api";

type Source = "map" | "finder";

function send(source: Source, query: string, results: number, selected: number | null) {
  api
    .post("/search/log", { query, source, results, selected_location_id: selected })
    .catch(() => undefined);
}

/**
 * Logs one finished search: the words a student settled on, how many places
 * matched, and which place they picked (or none, if they gave up).
 * Typing "g", "gy", "gym" is one search, not three.
 */
export function useSearchLog(source: Source) {
  const pending = useRef<{ query: string; results: number } | null>(null);
  const flush = () => {
    const p = pending.current;
    pending.current = null;
    if (p) send(source, p.query, p.results, null);
  };
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return {
    /** The results currently shown for this query. Empty query = gave up. */
    seen(query: string, results: number) {
      const q = query.trim();
      if (!q) return flush();
      pending.current = { query: q, results };
    },
    picked(id: number) {
      const p = pending.current;
      pending.current = null;
      if (p) send(source, p.query, p.results, id);
    },
    flush,
  };
}
