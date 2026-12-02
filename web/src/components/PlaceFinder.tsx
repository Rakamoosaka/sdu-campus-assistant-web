import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useSearchLog } from "../lib/searchLog";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Bookmark, Clock, CornerDownLeft, MapPin, Search, Star, X } from "lucide-react";
import { searchSavedMap } from "../lib/offlineMap";
import { useBackToClose } from "../lib/useBackToClose";
import type { Place } from "../lib/api";

const RECENT_KEY = "sdu-recent-places";
// Places people look for most, shown before anything is typed.
const POPULAR = ["Library", "Canteen", "Medical Point", "Print & Stationery", "Main Entrance", "WiFi Zone", "Red Hall"];
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

function readRecent(): number[] {
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(ids) ? ids.filter(Number.isInteger) : [];
  } catch {
    return [];
  }
}
function remember(id: number) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 5)));
  } catch {
    /* Recent places are a convenience only. */
  }
}

/** Opens on Ctrl+K (⌘K on a Mac) from any page. */
export function useFinderShortcut(open: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      // Leave other open windows, such as a form, alone.
      if (document.querySelector('[role="dialog"]:not(.place-finder)')) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, enabled]);
}

export function PlaceFinder({
  open,
  onOpenChange,
  places,
  favorites,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  places: Place[];
  favorites: Place[];
  onPick: (id: number) => void;
}) {
  const [query, setQuery] = useState(""),
    [active, setActive] = useState(0),
    [recent, setRecent] = useState<number[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useBackToClose(open, () => onOpenChange(false));
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    setRecent(readRecent());
  }, [open]);
  const sections = useMemo(() => {
    const byId = new Map(places.map((p) => [p.id, p]));
    if (query.trim()) return [{ title: "Places", icon: MapPin, items: searchSavedMap(places, query).slice(0, 12) }];
    const used = new Set<number>();
    const pick = (items: (Place | undefined)[]) =>
      items.filter((p): p is Place => !!p && !used.has(p.id) && !!used.add(p.id)).slice(0, 5);
    return [
      { title: "Recent", icon: Clock, items: pick(recent.map((r) => byId.get(r))) },
      { title: "Saved", icon: Bookmark, items: pick(favorites.map((f) => byId.get(f.id))) },
      { title: "Popular", icon: Star, items: pick(POPULAR.map((name) => places.find((p) => p.name === name))) },
    ].filter((s) => s.items.length);
  }, [query, places, favorites, recent]);
  const flat = sections.flatMap((s) => s.items);
  const searchLog = useSearchLog("finder");
  const typed = query.trim() ? flat.length : 0;
  useEffect(() => {
    const t = setTimeout(() => searchLog.seen(query, typed), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, typed]);
  useEffect(() => {
    if (!open) searchLog.flush();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`#${CSS.escape(`${id}-${active}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id]);
  function choose(place: Place) {
    searchLog.seen(query, typed);
    searchLog.picked(place.id);
    remember(place.id);
    onOpenChange(false);
    onPick(place.id);
  }
  let index = -1;
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay finder-overlay" />
        <DialogPrimitive.Content className="place-finder" aria-describedby={undefined}>
          <DialogPrimitive.Title className="sr-only">Find a place</DialogPrimitive.Title>
          <div className="finder-input">
            <Search size={19} aria-hidden />
            <input
              autoFocus
              role="combobox"
              aria-label="Find a place"
              aria-expanded
              aria-controls={`${id}-list`}
              aria-activedescendant={flat.length ? `${id}-${active}` : undefined}
              aria-autocomplete="list"
              placeholder="Room, place or service…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (flat.length)
                    setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + flat.length) % flat.length);
                } else if (e.key === "Enter" && flat[active]) {
                  e.preventDefault();
                  choose(flat[active]);
                }
              }}
            />
            {query ? (
              <button type="button" className="finder-clear" aria-label="Clear" onClick={() => setQuery("")}>
                <X size={16} aria-hidden />
              </button>
            ) : (
              <kbd className="finder-esc">Esc</kbd>
            )}
            <DialogPrimitive.Close className="finder-cancel">Cancel</DialogPrimitive.Close>
          </div>
          <div className="finder-list" id={`${id}-list`} role="listbox" aria-label="Places" ref={list}>
            {!flat.length && (
              <p className="finder-empty" role="status">
                {query.trim()
                  ? `No places match “${query.trim()}”. Try a room code like D201 or a service.`
                  : "Start typing a room, place or service."}
              </p>
            )}
            {sections.map((section) => (
              <div role="group" aria-label={section.title} key={section.title}>
                {!query.trim() && (
                  <div className="finder-heading" aria-hidden>
                    <section.icon size={13} /> {section.title}
                  </div>
                )}
                {section.items.map((place) => {
                  index += 1;
                  const i = index;
                  return (
                    <div
                      key={place.id}
                      id={`${id}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      className="finder-option"
                      onMouseMove={() => i !== active && setActive(i)}
                      onClick={() => choose(place)}
                    >
                      <span className={"location-icon category-" + place.category.toLowerCase()}>
                        <MapPin size={17} aria-hidden />
                      </span>
                      <span className="finder-text">
                        <strong>{place.name}</strong>
                        <small>
                          {place.block} · {place.floor}
                        </small>
                      </span>
                      <span className="finder-category">{place.category}</span>
                      {i === active && <CornerDownLeft size={15} aria-hidden className="finder-enter" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="finder-foot" aria-hidden>
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> to move
            </span>
            <span>
              <kbd>Enter</kbd> to open on the map
            </span>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
