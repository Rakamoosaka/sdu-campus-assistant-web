import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, MapPin, Search } from "lucide-react";
import type { Place } from "../lib/api";
import { searchSavedMap } from "../lib/offlineMap";

export interface PlaceGroup {
  label: string;
  places: Place[];
}

const byName = (a: Place, b: Place) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** Places grouped by floor, for when nothing has been typed yet. */
export function floorGroups(places: Place[]): PlaceGroup[] {
  const floors = [...new Set(places.map((p) => p.floor))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
  return floors.map((label) => ({ label, places: places.filter((p) => p.floor === label).sort(byName) }));
}

/**
 * A place chooser you can type into: the same forgiving search as the map
 * ("libary", "d 201", "first aid"), with the whole list by floor before you type.
 */
export function PlacePicker({
  places,
  value,
  onChange,
  groups,
  placeholder = "Choose a place…",
  none,
  label = (p) => p.name,
  variant = "field",
  disabled,
  id,
  ...aria
}: {
  places: Place[];
  value: number | null;
  onChange: (id: number | null) => void;
  groups?: PlaceGroup[];
  placeholder?: string;
  /** Offer an empty choice with this label, e.g. "No specific place". */
  none?: string;
  label?: (p: Place) => string;
  variant?: "field" | "inline";
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const chosen = places.find((p) => p.id === value);
  const sections = useMemo<PlaceGroup[]>(() => {
    if (query.trim()) return [{ label: "", places: searchSavedMap(places, query) }];
    return groups ?? floorGroups(places);
  }, [query, places, groups]);
  const items: (Place | null)[] = [
    ...(none && !query.trim() ? [null] : []),
    ...sections.flatMap((s) => s.places),
  ];
  useEffect(() => {
    if (!open) return setQuery("");
    // Start on the current choice so Enter keeps it.
    const at = items.findIndex((p) => (p?.id ?? null) === value);
    setActive(Math.max(0, at));
    requestAnimationFrame(() =>
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open) setActive(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  useEffect(() => {
    list.current?.querySelector(`#${CSS.escape(`${uid}-${active}`)}`)?.scrollIntoView({ block: "nearest" });
  }, [active, uid]);
  function pick(place: Place | null) {
    onChange(place?.id ?? null);
    setOpen(false);
  }
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((i) => Math.min(items.length - 1, Math.max(0, i + step)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[active] !== undefined) pick(items[active]);
    }
  }
  let index = -1;
  const option = (place: Place | null) => {
    const i = ++index;
    const selected = (place?.id ?? null) === value;
    return (
      <button
        type="button"
        role="option"
        tabIndex={-1}
        key={place?.id ?? "none"}
        id={`${uid}-${i}`}
        aria-selected={selected}
        className={"place-option" + (i === active ? " active" : "") + (place ? "" : " none")}
        onMouseMove={() => setActive(i)}
        onClick={() => pick(place)}
      >
        <span>
          <strong>{place ? label(place) : none}</strong>
          {place && query.trim() && (
            <small>
              {place.block} · {place.floor}
            </small>
          )}
        </span>
        {selected && <Check size={15} aria-hidden />}
      </button>
    );
  };
  const text = chosen ? label(chosen) : value === null && none ? none : placeholder;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          className={variant === "inline" ? "place-trigger inline" : "place-trigger" + (chosen ? "" : " empty")}
          aria-haspopup="listbox"
          aria-labelledby={id && !aria["aria-label"] ? `${id}-label ${id}-value` : undefined}
          {...aria}
        >
          {variant === "field" && <MapPin size={16} aria-hidden />}
          <span id={id ? `${id}-value` : undefined}>{text}</span>
          <ChevronDown size={15} aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="place-popover"
          align="start"
          sideOffset={6}
          collisionPadding={10}
          aria-label={aria["aria-label"] ?? "Choose a place"}
        >
          <div className="place-popover-search">
            <Search size={15} aria-hidden />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
              placeholder="Type a room, place or service…"
              aria-label="Search places"
              role="combobox"
              aria-expanded
              aria-controls={`${uid}-list`}
              aria-activedescendant={items.length ? `${uid}-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="place-options" role="listbox" id={`${uid}-list`} ref={list}>
            {none && !query.trim() && option(null)}
            {sections.map((s) =>
              s.places.length ? (
                <div role="group" aria-label={s.label || "Matches"} key={s.label || "matches"}>
                  {s.label && <div className="place-group">{s.label}</div>}
                  {s.places.map(option)}
                </div>
              ) : null,
            )}
            {!items.length && (
              <p className="place-empty">No places match “{query.trim()}”. Try a room code like D201.</p>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
