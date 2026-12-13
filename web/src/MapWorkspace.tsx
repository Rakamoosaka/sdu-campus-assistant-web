import { Link, useLocation, useNavigate } from "react-router-dom";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  TransformWrapper,
  TransformComponent,
  type ReactZoomPanPinchRef,
} from "react-zoom-pan-pinch";
import {
  Search,
  ArrowUpRight,
  Info,
  ListOrdered,
  MapPin,
  Navigation,
  X,
  Plus,
  Minus,
  Maximize,
  Bookmark,
  ChevronRight,
  ChevronLeft,
  ArrowUp,
  ArrowDown,
  Flag,
  ArrowLeft,
  SlidersHorizontal,
  Accessibility,
  Check,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { ShareDestination } from "./components/MapActions";
import { PathPicker } from "./components/PathPicker";
import { ReportProgress } from "./components/ReportProgress";
import { features } from "./features";
import { searchSavedMap } from "./lib/offlineMap";
import {
  get,
  api,
  errorMessage,
  type Person,
  type Place,
  type CampusMap,
  type MapPlace,
  type PathResult,
  type Report,
  type PathPart,
  type PathState,
  localTime,
} from "./lib/api";
import { useNews } from "./lib/news";
import { isPhone, useBackToClose } from "./lib/useBackToClose";
import { Field, useErrors } from "./lib/form";
import { useToast } from "./components/Toaster";
import { NewsCard } from "./components/NewsCard";
import floor0 from "../../assets/maps/floor-0-background.svg?url";
import floor1 from "../../assets/maps/floor-1-background.svg?url";
import floor2 from "../../assets/maps/floor-2-background.svg?url";
import { useSearchLog } from "./lib/searchLog";
import { PlacePicker } from "./components/PlacePicker";
import floor3 from "../../assets/maps/floor-3-background.svg?url";

// The directory shows the places people look for most first; rooms, stairs and lifts last.
const DIRECTORY_ORDER = [
  "Health",
  "Hall",
  "Food",
  "Study",
  "Service",
  "Printer",
  "Recreation",
  "Entrance",
  "Restroom",
  "Classroom",
  "Lift",
  "Stairs",
];
// Pinned to the very top, in this order.
const DIRECTORY_TOP = [
  "Medical Point",
  "Red Hall",
  "Library",
  "Canteen",
  "Mini Red Hall",
  "Red Canteen",
  "Food / drinks point",
  "Canteen — Floor 3",
  "Print & Stationery",
  "WiFi Zone",
  "Cloakroom",
  "Main Entrance",
];
const directoryRank = (place: { name: string; category: string }) => {
  const top = DIRECTORY_TOP.indexOf(place.name);
  if (top >= 0) return top - 100;
  const i = DIRECTORY_ORDER.indexOf(place.category);
  return i < 0 ? DIRECTORY_ORDER.length - 3 : i;
};
const FLOOR_BACKGROUNDS: Record<number, string> = {
  0: floor0,
  1: floor1,
  2: floor2,
  3: floor3,
};
// "Library · Floor 2" -> "Library" where a list is already grouped by floor.
function withoutFloor(name: string) {
  return name.replace(/\s*[·—-]\s*Floor \d+$/, "");
}
// Catalogue fields hold placeholders such as "Not confirmed" until an admin fills them in.
function isKnown(value?: string | null) {
  return (
    !!value &&
    !/^(not (confirmed|verified)|unknown|unavailable)/i.test(value.trim())
  );
}
export function StateBox({
  error,
  empty,
  retry,
}: {
  error?: unknown;
  empty?: string;
  retry?: () => void;
}) {
  return (
    <div
      className={
        error ? "state-box error-box" : "state-box" + (empty ? "" : " loading")
      }
      role={error ? "alert" : "status"}
    >
      {error ? (
        errorMessage(error)
      ) : empty ? (
        empty
      ) : (
        <>
          <span className="sr-only">Loading campus…</span>
          <span className="skeleton-lines" aria-hidden>
            <i />
            <i />
            <i />
          </span>
        </>
      )}
      {retry && (
        <Button size="sm" variant="outline" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}
export interface MapProps {
  person: Person;
  selected: number | null;
  onSelect: (id: number | null) => void;
  all: Place[];
  map: CampusMap;
  favorites: Place[];
  onSave: (place: Place) => void;
  onLogin: () => void;
  savePending: boolean;
  sharedDestination: boolean;
  offlineDate?: string;
  onRetryConnection?: () => void;
  offlineControl: ReactNode;
}
export function MapWorkspace({
  person,
  selected,
  onSelect,
  all,
  map,
  favorites,
  onSave,
  onLogin,
  savePending,
  sharedDestination,
  offlineDate,
  onRetryConnection,
  offlineControl,
}: MapProps) {
  const location = useLocation(),
    navigate = useNavigate(),
    qc = useQueryClient();
  const incomingRoute = location.state?.assistantRoute as
    PathResult | undefined;
  // Administrators open a reported path from Reports to see where it is.
  const [shownPath, setShownPath] = useState(
    () =>
      (location.state?.showPath as
        | { a: string; b: string; label: string }
        | undefined) ?? null,
  );
  const shownLine = useMemo(() => {
    const from = shownPath && map.routing.nodes[shownPath.a],
      to = shownPath && map.routing.nodes[shownPath.b];
    if (!shownPath || !from || !to) return null;
    const part = map.network?.find(
      (c) =>
        (c.a === shownPath.a && c.b === shownPath.b) ||
        (c.a === shownPath.b && c.b === shownPath.a),
    );
    return { from, to, floor: part?.from_floor ?? 1, label: shownPath.label };
  }, [shownPath, map]);
  const [floor, setFloor] = useState(
      incomingRoute?.route_floors?.[0] ?? shownLine?.floor ?? 1,
    ),
    [query, setQuery] = useState(""),
    [debounced, setDebounced] = useState(""),
    [category, setCategory] = useState("All"),
    [start, setStart] = useState(incomingRoute?.start_location_id || 1),
    [route, setRoute] = useState<PathResult | null>(incomingRoute || null),
    [routeError, setRouteError] = useState(""),
    [panelOpen, setPanelOpen] = useState(false),
    [sheet, setSheet] = useState<"peek" | "half" | "full">("half"),
    [dragH, setDragH] = useState<number | null>(null),
    [keyOpen, setKeyOpen] = useState(false),
    [reportOpen, setReportOpen] = useState(false),
    [report, setReport] = useState(""),
    [reportKind, setReportKind] = useState<"location" | "path">("location"),
    [reportEdge, setReportEdge] = useState(""),
    [reportDone, setReportDone] = useState<Report | null>(null),
    [draftAvoid, setDraftAvoid] = useState<boolean | null>(null);
  const zoom = useRef<ReactZoomPanPinchRef>(null),
    viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  // The clear part of the screen, between the floor switch, key and buttons.
  // The map itself runs behind them; fitting and centring aim for this part.
  const safeArea = () => {
    const el = viewport.current;
    if (!el) return null;
    const css = getComputedStyle(el);
    const px = (name: string) => parseFloat(css.getPropertyValue(name)) || 0;
    const top = px("--safe-top"),
      side = px("--safe-x");
    let bottom = px("--safe-bottom");
    // Phones: an open half or peek sheet covers the lower map, so aim above it.
    // Read from the page, as the sheet may have changed since this render.
    const panel = panelRef.current;
    if (isPhone() && panel?.classList.contains("mobile-open")) {
      const share = { peek: 0.34, half: 0.56 }[panel.dataset.sheet ?? ""];
      if (share) {
        const sheetTop =
          panel.getBoundingClientRect().bottom - share * window.innerHeight;
        bottom = Math.max(
          bottom,
          el.getBoundingClientRect().bottom - sheetTop + 16,
        );
      }
    }
    return {
      left: side,
      top,
      width: Math.max(1, el.clientWidth - 2 * side),
      height: Math.max(1, el.clientHeight - top - bottom),
    };
  };
  /** Puts map point (x, y) in the middle of the clear area at zoom s. */
  const centreOn = (x: number, y: number, s: number, ms = 350) => {
    const a = safeArea();
    if (a)
      zoom.current?.setTransform(
        a.left + a.width / 2 - x * s,
        a.top + a.height / 2 - y * s,
        s,
        ms,
      );
  };
  // A drag may start on a room; letting go must not then open that room.
  const pressAt = useRef<[number, number] | null>(null);
  const wasDrag = (e: React.MouseEvent) =>
    !!pressAt.current &&
    Math.hypot(e.clientX - pressAt.current[0], e.clientY - pressAt.current[1]) >
      8;
  // Route floor labels keep their size while zooming; only they need the zoom level.
  const zoomLevel = useRef(0.5),
    transfers = useRef<SVGGElement | null>(null);
  useEffect(() => {
    if (incomingRoute || shownPath)
      navigate(location.pathname, { replace: true, state: null });
  }, []);
  // Centre on the reported path once the map has its size.
  useEffect(() => {
    if (!shownLine) return;
    setFloor(shownLine.floor);
    const timer = setTimeout(
      () =>
        centreOn(
          (shownLine.from[0] + shownLine.to[0]) / 2,
          (shownLine.from[1] + shownLine.to[1]) / 2,
          Math.max(scale * 3, 2),
        ),
      200,
    );
    return () => clearTimeout(timer);
  }, [shownLine, scale]);
  const selectedPlace = all.find((p) => p.id === selected),
    mapPlace = map.places.find((p) => p.id === selected);
  const offline = !!offlineDate;
  const searchInput = useRef<HTMLInputElement>(null);
  const search = useQuery({
    queryKey: ["search", debounced],
    queryFn: () => get<Place[]>("/search?q=" + encodeURIComponent(debounced)),
    enabled: !offline && debounced.length > 0,
  });
  const searchLog = useSearchLog("map");
  const searchDone = !debounced || offline || !search.isFetching;
  const results = debounced
    ? offline
      ? searchSavedMap(all, debounced)
      : search.data || []
    : all
        .filter((p) => category === "All" || p.category === category)
        .sort(
          (a, b) =>
            directoryRank(a) - directoryRank(b) ||
            a.name.localeCompare(b.name, undefined, { numeric: true }),
        );
  useEffect(() => {
    if (searchDone && !(debounced && search.isError))
      searchLog.seen(debounced, results.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, searchDone, results.length]);
  const saved = favorites.some((p) => p.id === selected);
  const routePlaces = all.filter((p) =>
    map.places.some(
      (m) =>
        m.id === p.id &&
        m.access === "public" &&
        m.map_key in map.routing.attachments,
    ),
  );
  const canRoute = routePlaces.some((p) => p.id === selected);
  // Start choices: entrances first, then one group per floor with rooms and
  // services before staircases and lifts, each in natural order (D101 < D110).
  const startGroups = (() => {
    const byName = (a: Place, b: Place) =>
      a.name.localeCompare(b.name, undefined, { numeric: true });
    const isTransit = (p: Place) =>
      p.category === "Stairs" || p.category === "Lift";
    const entrances = routePlaces.filter((p) => p.category === "Entrance");
    const floors = [...new Set(routePlaces.map((p) => p.floor))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true }),
    );
    return [
      { label: "Entrances", places: [...entrances].sort(byName) },
      ...floors.map((f) => {
        const here = routePlaces.filter(
          (p) => p.floor === f && p.category !== "Entrance",
        );
        return {
          label: f,
          places: [
            ...here.filter((p) => !isTransit(p)).sort(byName),
            ...here.filter(isTransit).sort(byName),
          ],
        };
      }),
    ].filter((g) => g.places.length);
  })();
  const startFloor = routePlaces.find((p) => p.id === start)?.floor;
  const previousSelected = useRef(selected);
  const routeEndpoints = useRef({ start, selected });
  routeEndpoints.current = { start, selected };
  const planning = useMutation({
    mutationFn: (endpoints: { start: number; destination: number }) =>
      get<PathResult>(
        `/routes?start=${endpoints.start}&destination=${endpoints.destination}`,
      ),
    onSuccess: (data, endpoints) => {
      if (
        routeEndpoints.current.start !== endpoints.start ||
        routeEndpoints.current.selected !== endpoints.destination
      )
        return;
      setRoute(data);
      setRouteError("");
      if (data.route_floors?.length) setFloor(data.route_floors[0]);
      // Phones: let the map show the route; the steps are one tap away on the floor bar.
      setPanelOpen(false);
      setSheet("half");
    },
    onError: (e, endpoints) => {
      if (
        routeEndpoints.current.start === endpoints.start &&
        routeEndpoints.current.selected === endpoints.destination
      )
        setRouteError(errorMessage(e));
    },
  });
  const news = useNews(features.announcements && !offline);
  const placeNews = (id: number | null) =>
    (!offline &&
      news.data?.filter((n) => id !== null && n.location_id === id)) ||
    [];
  const nearbyPaths = useQuery({
    queryKey: ["nearby-paths", selected],
    queryFn: () => get<PathPart[]>(`/locations/${selected}/nearby-paths`),
    enabled: reportOpen && selected !== null,
  });
  const pathStates = useQuery({
    queryKey: ["path-states"],
    queryFn: () => get<PathState[]>("/paths/status"),
    enabled: reportOpen,
  });
  const routeParts =
    route?.destination_location_id === selected ? route?.connections || [] : [];
  const nearbyParts = (nearbyPaths.data || []).filter(
    (n) =>
      !routeParts.some(
        (r) => (r.a === n.a && r.b === n.b) || (r.a === n.b && r.b === n.a),
      ),
  );
  const pref = useQuery({
    queryKey: ["preferences"],
    queryFn: () => get<{ accessible_routes: boolean }>("/users/me/preferences"),
    enabled: !offline,
  });
  const toast = useToast();
  const savePref = useMutation({
    mutationFn: (value: boolean) =>
      api.put("/users/me/preferences", { accessible_routes: value }),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ["preferences"] });
      setDraftAvoid(null);
    },
    onSuccess: (_, avoid) => {
      toast(
        avoid
          ? "Routes now avoid stairs and use lifts."
          : "Routes can use stairs again.",
      );
      if (route && selected !== null)
        planning.mutate({ start, destination: selected });
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const reportForm = useErrors();
  const reporting = useMutation({
    mutationFn: () => {
      const [edge_a, edge_b] = reportEdge.split("|");
      return api.post<Report>(
        "/reports",
        reportKind === "path"
          ? {
              kind: "path",
              message: report,
              location_id: selected,
              edge_a,
              edge_b,
              route_start_id: route?.start_location_id,
              route_destination_id: route?.destination_location_id,
            }
          : { kind: "location", message: report, location_id: selected },
      );
    },
    onSuccess: (result) => {
      setReportDone(result.data);
      setReport("");
      qc.invalidateQueries({ queryKey: ["my-reports"] });
      qc.invalidateQueries({ queryKey: ["path-states"] });
    },
  });
  function openReport(kind: "location" | "path") {
    setReportKind(kind);
    setReportEdge("");
    setReportDone(null);
    reporting.reset();
    setReportOpen(true);
  }
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const a = safeArea();
      if (!a) return;
      setScale(
        Math.max(
          0.2,
          Math.min((a.width - 36) / map.width, (a.height - 30) / map.height),
        ),
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [map]);
  const fit = () => {
    const a = safeArea();
    if (!a) return;
    const s = Math.max(
      0.15,
      Math.min((a.width - 36) / map.width, (a.height - 30) / map.height),
    );
    centreOn(map.width / 2, map.height / 2, s, 250);
  };
  // Phones open on the main corridor, close enough to tap places; Fit map still shows everything.
  const startView = () => {
    if (!isPhone()) return fit();
    centreOn(545, 1010, Math.max(scale * 2.6, 0.5), 0);
  };
  useEffect(() => {
    startView();
  }, [scale]);
  useEffect(() => {
    if (selected !== previousSelected.current) {
      setRoute(null);
      setRouteError("");
      previousSelected.current = selected;
    }
    if (selected === null) return;
    if (
      mapPlace?.map_floor != null &&
      route?.destination_location_id !== selected
    )
      setFloor(mapPlace.map_floor);
    setPanelOpen(!sharedDestination);
    setSheet("half");
  }, [selected, sharedDestination, mapPlace?.map_floor]);
  const floorSegments = useMemo(
    () => (!offline && route?.segments.filter((s) => s.floor === floor)) || [],
    [route, floor, offline],
  );
  // The route line draws itself from start to end, about 0.6 s per floor.
  const drawTiming = useMemo(() => {
    const lengths = floorSegments.map((s) =>
      Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]),
    );
    const total = lengths.reduce((a, b) => a + b, 0) || 1;
    let before = 0;
    return lengths.map((length) => {
      const timing = {
        delay: (before / total) * 0.6,
        duration: Math.max(0.05, (length / total) * 0.6),
      };
      before += length;
      return timing;
    });
  }, [floorSegments]);
  useEffect(() => {
    if ((!route || offline) && mapPlace?.has_position) {
      const timer = setTimeout(() => {
        const el = document.getElementById(
          "place-" + selected,
        ) as SVGGraphicsElement | null;
        if (!el) return;
        const box = el.getBBox();
        centreOn(
          box.x + box.width / 2,
          box.y + box.height / 2,
          Math.max(scale * 1.6, 0.8),
        );
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [selected, floor, scale, offline, mapPlace?.has_position]);
  useEffect(() => {
    if (floorSegments.length) {
      const timer = setTimeout(() => {
        const a = safeArea();
        if (!a || !routeBounds) return;
        const s = Math.min(
          a.width / routeBounds.width,
          a.height / routeBounds.height,
          2.5,
        );
        centreOn(
          routeBounds.x + routeBounds.width / 2,
          routeBounds.y + routeBounds.height / 2,
          s,
        );
      }, 150);
      return () => clearTimeout(timer);
    } else if (route && !offline) {
      fit();
    }
  }, [route, floor, scale, offline]);
  // The route split into one leg per floor, in walking order, with the
  // staircase or lift that links each leg to the next.
  const routeLegs = useMemo(() => {
    if (!route || offline) return [];
    const legs: { floor: number; from: number[]; to: number[] }[] = [];
    for (const s of route.segments) {
      const last = legs[legs.length - 1];
      if (last && last.floor === s.floor) last.to = s.to;
      else legs.push({ floor: s.floor, from: s.from, to: s.to });
    }
    return legs.map((leg, i) => ({
      ...leg,
      via: i < legs.length - 1 ? route.transfers?.[i] : undefined,
    }));
  }, [route, offline]);
  const legIndex = routeLegs.findIndex((leg) => leg.floor === floor);
  const routeBounds = useMemo(() => {
    const points = floorSegments.flatMap((s) => [s.from, s.to]);
    if (!points.length) return null;
    const xs = points.map((p) => p[0]),
      ys = points.map((p) => p[1]);
    return {
      x: Math.min(...xs) - 60,
      y: Math.min(...ys) - 60,
      width: Math.max(...xs) - Math.min(...xs) + 120,
      height: Math.max(...ys) - Math.min(...ys) + 120,
    };
  }, [floorSegments]);
  function choose(id: number) {
    // Tapping the open place again brings its details back, route and all.
    if (id === selected) {
      setPanelOpen(true);
      setSheet("half");
      return;
    }
    searchLog.picked(id);
    setRoute(null);
    setRouteError("");
    onSelect(id);
  }
  // Fade the list's top and bottom edges only where more places are hidden.
  const panelRef = useRef<HTMLElement>(null);
  // Phones: Back closes the sheet instead of leaving the map.
  useBackToClose(panelOpen && isPhone(), () => setPanelOpen(false));
  function startSheetDrag(e: React.PointerEvent) {
    const panel = panelRef.current;
    if (!panel || !isPhone()) return;
    const startY = e.clientY,
      startH = panel.getBoundingClientRect().height;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > 4) moved = true;
      if (moved)
        setDragH(Math.max(80, Math.min(window.innerHeight - 130, startH - dy)));
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moved) return;
      const h = startH - (ev.clientY - startY),
        vh = window.innerHeight;
      // Snap to the nearest size; dragging well below the smallest closes it.
      if (h < vh * 0.18) setPanelOpen(false);
      else setSheet(h < vh * 0.4 ? "peek" : h < vh * 0.68 ? "half" : "full");
      setDragH(null);
      // A drag is not a tap.
      panel
        .querySelector(".sheet-handle")
        ?.addEventListener("click", (c) => c.stopImmediatePropagation(), {
          once: true,
          capture: true,
        });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  function markEdges(el: HTMLElement) {
    el.classList.toggle("more-above", el.scrollTop > 4);
    el.classList.toggle(
      "more-below",
      el.scrollTop + el.clientHeight < el.scrollHeight - 4,
    );
  }
  const listEdges = (el: HTMLDivElement | null) => {
    if (!el) return;
    markEdges(el);
    const observer = new ResizeObserver(() => markEdges(el));
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  };
  function renderPlace(p: MapPlace) {
    const live = all.find((item) => item.id === p.id);
    if (!live) return null;
    const active = selected === p.id;
    const isSaved = favorites.some((item) => item.id === p.id);
    const isStair = p.category === "Stairs";
    const geometry = p.geometry;
    const x = live.x * map.width,
      y = live.y * map.height;
    const handlers = {
      onClick: (e: React.MouseEvent) => {
        if (!wasDrag(e)) choose(p.id);
      },
      onKeyDown: (e: React.KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          choose(p.id);
        }
      },
    };
    const label = live.name;
    const here = placeNews(p.id);
    const service = here.some((n) => n.kind === "service");
    // Top right corner of the marker or room.
    const [badgeX, badgeY] = !geometry
      ? [x + 10, y - 10]
      : "r" in geometry
        ? [x + geometry.r * 0.7, y - geometry.r * 0.7]
        : "points" in geometry
          ? [x + 16, y - 11]
          : [geometry.x + geometry.width - 3, geometry.y + 3];
    const outline = {
      stroke: active ? "#123276" : isSaved ? "#b69247" : "#899cbb",
      strokeWidth: active ? 3 : 1,
    };
    return (
      <g
        key={p.id}
        id={"place-" + p.id}
        className={"map-place " + (active ? "active" : "")}
        role="button"
        tabIndex={0}
        aria-label={
          `${label}, ${live.floor}` +
          (here.length
            ? `, ${here.length} announcement${here.length > 1 ? "s" : ""}`
            : "")
        }
        {...handlers}
      >
        <title>
          {label} · {p.position_status}
        </title>
        {geometry ? (
          <>
            {"r" in geometry ? (
              // The drawing underneath shows through until it is selected or saved.
              <circle
                className="round-room"
                {...geometry}
                fill={active ? "#2662df" : isSaved ? "#fff4d6" : "transparent"}
                {...outline}
              />
            ) : "points" in geometry ? (
              <polygon
                points={geometry.points.map((p) => p.join()).join(" ")}
                fill={active ? "#2662df" : isSaved ? "#fff4d6" : "#f6f8fd"}
                strokeLinejoin="round"
                {...outline}
              />
            ) : (
              <rect
                {...geometry}
                rx={3}
                fill={active ? "#2662df" : isSaved ? "#fff4d6" : "#f6f8fd"}
                {...outline}
              />
            )}
            <text
              x={"width" in geometry ? geometry.x + geometry.width / 2 : x}
              // In a round room the name goes below the drawn rows of seats.
              y={
                "r" in geometry
                  ? y + geometry.r * 0.38
                  : ("height" in geometry
                      ? geometry.y + geometry.height / 2
                      : y) + 3
              }
              textAnchor="middle"
              fontSize={"r" in geometry ? 13 : 9}
              fontWeight={"r" in geometry ? 700 : 600}
              fill={active ? "white" : "r" in geometry ? "#2b2005" : "#273f69"}
            >
              {label}
            </text>
          </>
        ) : (
          <>
            <circle
              cx={x}
              cy={y}
              r={active ? 14 : isStair ? 13 : 11}
              fill={active ? "#2662df" : "#fff"}
              stroke={isSaved ? "#b69247" : "#364e75"}
              strokeWidth={active ? 3 : 1.7}
            />
            {isStair ? (
              <path
                className="stair-icon"
                d="M-8 5h5V0h5v-5h6"
                transform={`translate(${x} ${y})`}
                fill="none"
                stroke={active ? "#fff" : "#30476c"}
                strokeWidth={2.6}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              />
            ) : (
              <text
                x={x}
                y={y + 3}
                textAnchor="middle"
                fill={active ? "#fff" : "#30476c"}
                fontSize={8}
                fontWeight={700}
              >
                {p.category === "Lift"
                  ? "L"
                  : p.category === "Entrance"
                    ? "↗"
                    : p.category === "Study"
                      ? "B"
                      : p.category === "Health"
                        ? "+"
                        : p.category === "Food"
                          ? "F"
                          : p.category === "Printer"
                            ? "P"
                            : "•"}
              </text>
            )}
            {(active ||
              ["Entrance", "Study", "Health", "Printer", "Food"].includes(
                p.category,
              )) && (
              <text
                x={x + 16}
                y={y + 3}
                fontSize={10}
                fill="#1a3158"
                fontWeight={600}
                paintOrder="stroke"
                stroke="#f0f4f8"
                strokeWidth={3}
              >
                {label}
              </text>
            )}
          </>
        )}
        {active && (
          <circle
            className="place-pulse"
            cx={x}
            cy={y}
            r={geometry && "r" in geometry ? geometry.r : 14}
            fill="none"
            stroke="#2662df"
            strokeWidth={3}
            aria-hidden
          />
        )}
        {!!here.length && (
          <g
            className="news-marker"
            aria-hidden
            transform={`translate(${badgeX} ${badgeY})`}
          >
            <circle
              r={7.5}
              fill={service ? "#b45309" : "#172c59"}
              stroke="#fff"
              strokeWidth={2}
            />
            <text
              y={3.8}
              textAnchor="middle"
              fontSize={11}
              fontWeight={800}
              fill="#fff"
            >
              {service ? "!" : "i"}
            </text>
          </g>
        )}
      </g>
    );
  }
  return (
    <div className="map-workspace">
      <aside
        ref={panelRef}
        className={
          "explore-panel " +
          (panelOpen ? "mobile-open" : "") +
          (dragH !== null ? " dragging" : "")
        }
        data-sheet={sheet}
        style={
          dragH !== null
            ? ({ "--sheet-h": `${dragH}px` } as React.CSSProperties)
            : undefined
        }
      >
        {/* Phones: drag the handle to resize the sheet, or tap it to switch between half and full. */}
        <button
          type="button"
          className="sheet-handle"
          aria-label={
            sheet === "full"
              ? "Make the panel smaller"
              : "Make the panel bigger"
          }
          onClick={() => setSheet(sheet === "full" ? "half" : "full")}
          onPointerDown={startSheetDrag}
        >
          <span aria-hidden />
        </button>
        <div className={"panel-heading" + (selectedPlace ? " compact" : "")}>
          {!selectedPlace && (
            <div>
              <h2>Where to?</h2>
            </div>
          )}
          <button
            className="mobile-panel-close icon-button"
            aria-label="Close explore panel"
            onClick={() => setPanelOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="search-field">
          <Search size={19} />
          <input
            ref={searchInput}
            aria-label="Search campus"
            placeholder="Room, place or service…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              onSelect(null);
              setRoute(null);
            }}
          />
          {query && (
            <button aria-label="Clear search" onClick={() => setQuery("")}>
              <X size={15} />
            </button>
          )}
        </div>
        {!selectedPlace && (
          <>
            <div className="category-list">
              {[
                "All",
                "Classroom",
                "Study",
                "Food",
                "Health",
                "Printer",
                "Lift",
              ].map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    setCategory(c);
                    setQuery("");
                  }}
                  className={category === c ? "selected" : ""}
                >
                  {c === "All" ? "Explore all" : c}
                </button>
              ))}
            </div>
            <div className="results-heading">
              <span>{debounced ? "SEARCH RESULTS" : "CAMPUS DIRECTORY"}</span>
              <span>{results.length} places</span>
            </div>
            <div
              className="location-list"
              ref={listEdges}
              onScroll={(e) => markEdges(e.currentTarget)}
            >
              {!offline && search.isFetching && debounced ? (
                <StateBox />
              ) : !offline && search.isError && debounced ? (
                <StateBox error={search.error} retry={() => search.refetch()} />
              ) : results.length === 0 ? (
                <StateBox empty="No places found. Try a room code like D201 or a service name." />
              ) : (
                results.map((place) => (
                  <button
                    key={place.id}
                    className="location-row"
                    onClick={() => choose(place.id)}
                  >
                    <span
                      className={
                        "location-icon category-" + place.category.toLowerCase()
                      }
                    >
                      <MapPin size={18} />
                    </span>
                    <span>
                      <strong>{place.name}</strong>
                      <small>
                        {place.block} · {place.floor}
                      </small>
                    </span>
                    <ChevronRight size={16} />
                  </button>
                ))
              )}
            </div>
          </>
        )}
        {selectedPlace && (
          <div className="location-details">
            <button
              className="back-link"
              onClick={() => {
                onSelect(null);
                setRoute(null);
              }}
            >
              <ArrowLeft size={15} /> Back to places
            </button>
            <header className="place-head">
              <h3>{selectedPlace.name}</h3>
              <p className="place-meta">
                <span className="category-tag">{selectedPlace.category}</span>
                {selectedPlace.block} · {selectedPlace.floor}
              </p>
            </header>
            <div className="place-actions">
              <ShareDestination
                key={selectedPlace.id}
                place={selectedPlace}
                compact
              />
              {!offline &&
                (person.role === "guest" ? (
                  <Button
                    variant="outline"
                    aria-label="Log in to save"
                    onClick={onLogin}
                  >
                    <Bookmark size={16} /> Save
                  </Button>
                ) : (
                  <Button
                    variant={saved ? "secondary" : "outline"}
                    aria-label={`${saved ? "Remove saved" : "Save place"} (${favorites.length}/5 saved)`}
                    disabled={savePending || (!saved && favorites.length >= 5)}
                    onClick={() => onSave(selectedPlace)}
                  >
                    <Bookmark
                      key={String(saved)}
                      className={saved ? "bookmark-pop" : undefined}
                      size={16}
                      fill={saved ? "currentColor" : "none"}
                    />
                    {saved ? "Saved" : "Save"}
                  </Button>
                ))}
            </div>
            {!offline &&
              person.role !== "guest" &&
              !saved &&
              favorites.length >= 5 && (
                <p className="place-note">
                  All five saved slots are filled. Remove a place in Saved to
                  make room.
                </p>
              )}
            {!!placeNews(selected).length && (
              <section
                className="place-announcements"
                aria-label="Announcements for this place"
              >
                {placeNews(selected).map((n) => (
                  <NewsCard key={n.id} item={n} compact heading="h4" />
                ))}
              </section>
            )}
            <section className="route-card" aria-label="Plan your route">
              <div className="route-stops">
                <label className="route-stop">
                  <span className="route-stop-dot" aria-hidden />
                  <span className="route-stop-body">
                    <small>From{startFloor && ` · ${startFloor}`}</small>
                    <PlacePicker
                      variant="inline"
                      disabled={offline}
                      places={routePlaces}
                      groups={startGroups}
                      label={(p) => withoutFloor(p.name)}
                      value={start}
                      onChange={(id) => {
                        if (id === null) return;
                        setStart(id);
                        setRoute(null);
                        setRouteError("");
                      }}
                      aria-label="Route start"
                    />
                  </span>
                </label>
                <div className="route-stop">
                  <span className="route-stop-dot to" aria-hidden>
                    <MapPin size={12} />
                  </span>
                  <span className="route-stop-body">
                    <small>To</small>
                    <strong>{selectedPlace.name}</strong>
                  </span>
                </div>
              </div>
              {!offline && (
                <label className="route-toggle">
                  <Accessibility size={17} />
                  <span>
                    <strong>Avoid stairs</strong>
                    <small
                      title={`Saved to your ${person.role === "guest" ? "guest session" : "account"}`}
                    >
                      Route by lift instead
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={
                      draftAvoid ?? pref.data?.accessible_routes ?? false
                    }
                    disabled={
                      pref.isPending || pref.isError || savePref.isPending
                    }
                    onChange={(e) => {
                      setDraftAvoid(e.target.checked);
                      savePref.mutate(e.target.checked);
                    }}
                  />
                </label>
              )}
              {savePref.isError && <StateBox error={savePref.error} />}
              <Button
                className="w-full"
                disabled={
                  offline ||
                  planning.isPending ||
                  !canRoute ||
                  selected === null
                }
                onClick={() =>
                  selected !== null &&
                  planning.mutate({ start, destination: selected })
                }
              >
                <Navigation size={16} />
                {planning.isPending ? "Finding a route…" : "Find route"}
              </Button>
              {(offline || !canRoute || !route) && (
                <p className="route-hint">
                  {offline
                    ? "Reconnect to find a route."
                    : canRoute
                      ? "Pick where you are. There's no live indoor positioning."
                      : "This place has no public mapped approach yet. Choose another destination."}
                </p>
              )}
              {!offline && routeError && (
                <div role="alert" className="error-box">
                  {routeError}
                </div>
              )}
            </section>
            {!offline && route && (
              <section className="route-result" aria-label="Route directions">
                <div className="route-result-head">
                  <strong>
                    {route.status === "schematic_draft"
                      ? "Your route"
                      : "Route information"}
                  </strong>
                  {!!route.route_floors?.length && (
                    <span className="route-result-floors">
                      {route.route_floors.length > 1
                        ? `Floors ${route.route_floors.join(" → ")}`
                        : `Floor ${route.route_floors[0]} only`}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setRoute(null)}
                  >
                    Clear route
                  </Button>
                </div>
                {route.avoid_stairs && (
                  <span className="category-tag">
                    Step-free preference · stairs excluded
                  </span>
                )}
                {!!route.warnings?.length && (
                  <ul className="route-warnings">
                    {route.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                <ol className="route-steps">
                  {route.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                <p className="route-note">
                  {route.message}
                  {route.status === "schematic_draft" &&
                    " Distance and walking time aren't shown: the schematic has no measured scale."}
                </p>
              </section>
            )}
            <section className="place-about" aria-label="About this place">
              <h4>About this place</h4>
              {(() => {
                const facts = [
                  ["Opening hours", selectedPlace.opening_hours],
                  ["Contact", selectedPlace.contact],
                  ["Step-free access", selectedPlace.step_free_access],
                ] as const;
                const known = facts.filter(([, v]) => isKnown(v));
                const missing = facts
                  .filter(([, v]) => !isKnown(v))
                  .map(([k]) => k.toLowerCase());
                return (
                  <>
                    {!!known.length && (
                      <div className="detail-facts">
                        {known.map(([k, v]) => (
                          <div key={k}>
                            <span>{k}</span>
                            <strong>{v}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                    {!!missing.length && (
                      <p className="place-note">
                        Not confirmed yet: {missing.join(", ")}.
                      </p>
                    )}
                    {!mapPlace?.has_position && (
                      <p className="place-note">
                        This place isn't drawn on the map yet.
                      </p>
                    )}
                  </>
                );
              })()}
            </section>
          </div>
        )}
      </aside>
      <section
        className={"map-canvas" + (routeLegs.length ? " has-route" : "")}
        aria-label="Interactive campus map"
      >
        <div className="map-topbar">
          <h2 className="sr-only">Campus map</h2>
          <Button
            variant="outline"
            className="mobile-explore"
            onClick={() => setPanelOpen(true)}
          >
            <Search size={16} /> Explore
          </Button>
          <div
            className="floor-switch"
            role="group"
            aria-label="Select map floor"
          >
            <span className="floor-label" aria-hidden>
              Floor
            </span>
            {map.mapped_floors.map((f) => {
              const onRoute = routeLegs.some((leg) => leg.floor === f);
              return (
                <button
                  key={f}
                  aria-pressed={floor === f}
                  data-route={
                    routeLegs.length ? (onRoute ? "on" : "off") : undefined
                  }
                  title={
                    routeLegs.length
                      ? onRoute
                        ? "Your route uses this floor"
                        : "Your route doesn't use this floor"
                      : undefined
                  }
                  onClick={() => setFloor(f)}
                >
                  <span className="sr-only">Floor </span>
                  {f}
                  {onRoute && <span className="route-dot" aria-hidden />}
                </button>
              );
            })}
          </div>
          {!offline && selectedPlace && (
            <Button
              variant="outline"
              className="map-report"
              aria-label={`Report a problem with ${selectedPlace.name}`}
              // With a route on screen, a blocked corridor is the likelier report.
              onClick={() =>
                openReport(routeParts.length ? "path" : "location")
              }
            >
              <Flag size={16} />
              <span className="map-report-label">Report a problem</span>
            </Button>
          )}
          {(offline || shownLine || (sharedDestination && !selectedPlace)) && (
            <div className="map-notices">
              {shownLine && (
                <p role="status" className="shown-path-notice">
                  <span className="shown-path-swatch" aria-hidden />
                  Reported path: {shownLine.label}
                  {shownLine.floor !== floor && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setFloor(shownLine.floor)}
                    >
                      Go to floor {shownLine.floor}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShownPath(null)}
                  >
                    Hide
                  </Button>
                </p>
              )}
              {offline && (
                <p role="status">
                  Offline · Using map saved on{" "}
                  {new Date(offlineDate!).toLocaleDateString()}
                  {onRetryConnection && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={onRetryConnection}
                    >
                      Retry connection
                    </Button>
                  )}
                </p>
              )}
              {sharedDestination && !selectedPlace && (
                <div role="alert">
                  {offline
                    ? "This destination isn’t in your saved map."
                    : "This destination is unavailable."}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPanelOpen(true);
                      requestAnimationFrame(() => searchInput.current?.focus());
                    }}
                  >
                    {offline ? "Browse saved map" : "Search campus"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        {routeLegs.length > 0 && (
          <nav className="route-journey" aria-label="Route floors">
            <ol>
              {routeLegs.map((leg, i) => (
                <li key={i}>
                  <button
                    aria-current={i === legIndex ? "step" : undefined}
                    onClick={() => setFloor(leg.floor)}
                  >
                    <span className="route-journey-num">{i + 1}</span>
                    <span>
                      <strong>Floor {leg.floor}</strong>
                      <small>
                        {i === 0
                          ? `From ${route?.start ?? "start"}`
                          : i === routeLegs.length - 1
                            ? `To ${route?.destination ?? "destination"}`
                            : "Pass through"}
                      </small>
                    </span>
                  </button>
                  {leg.via && (
                    <span className="route-journey-via">
                      {leg.via.to_floor > leg.via.from_floor ? (
                        <ArrowUp size={13} />
                      ) : (
                        <ArrowDown size={13} />
                      )}
                      {leg.via.kind === "lift" ? "Lift" : "Stairs"}
                    </span>
                  )}
                </li>
              ))}
            </ol>
            <Button
              size="sm"
              variant="outline"
              className="route-steps-button"
              onClick={() => {
                setPanelOpen(true);
                setSheet("full");
                requestAnimationFrame(() =>
                  document
                    .querySelector(".route-result")
                    ?.scrollIntoView({ block: "start" }),
                );
              }}
            >
              <ListOrdered size={15} aria-hidden /> Steps
            </Button>
            {routeLegs.length > 1 && (
              <div className="route-journey-nav">
                <Button
                  size="sm"
                  variant="outline"
                  aria-label="Previous route floor"
                  disabled={legIndex <= 0}
                  onClick={() => setFloor(routeLegs[legIndex - 1].floor)}
                >
                  <ChevronLeft size={15} />
                </Button>
                {legIndex === routeLegs.length - 1 ? (
                  <span className="route-journey-end">
                    <MapPin size={14} /> Destination floor
                  </span>
                ) : (
                  <Button
                    size="sm"
                    onClick={() =>
                      setFloor(routeLegs[legIndex < 0 ? 0 : legIndex + 1].floor)
                    }
                  >
                    {legIndex < 0
                      ? `Go to floor ${routeLegs[0].floor}`
                      : `Next: floor ${routeLegs[legIndex + 1].floor}`}
                    <ChevronRight size={15} />
                  </Button>
                )}
              </div>
            )}
          </nav>
        )}
        {sharedDestination && selectedPlace && !panelOpen && (
          <button
            className="shared-place-card"
            onClick={() => setPanelOpen(true)}
          >
            <MapPin size={17} />
            <span>
              <strong>{selectedPlace.name}</strong>
              <small>
                {selectedPlace.floor} ·{" "}
                {mapPlace?.has_position
                  ? "View details"
                  : "Map position unavailable"}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        )}
        <div
          ref={viewport}
          className="map-viewport"
          onPointerDownCapture={(e) =>
            (pressAt.current = [e.clientX, e.clientY])
          }
        >
          <TransformWrapper
            ref={zoom}
            initialScale={0.5}
            minScale={0.15}
            maxScale={5}
            limitToBounds={false}
            centerOnInit
            doubleClick={{ disabled: true }}
            onTransform={(_, state) => {
              zoomLevel.current = state.scale;
              transfers.current?.style.setProperty(
                "--map-zoom",
                String(state.scale),
              );
            }}
          >
            <TransformComponent
              wrapperStyle={{ width: "100%", height: "100%" }}
              contentStyle={{ width: map.width, height: map.height }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width={map.width}
                height={map.height}
                viewBox={`0 0 ${map.width} ${map.height}`}
                className="campus-svg"
                aria-label={`Schematic floor ${floor}`}
              >
                <image
                  key={floor}
                  className="floor-image"
                  href={FLOOR_BACKGROUNDS[floor] ?? floor1}
                  width={map.width}
                  height={map.height}
                />
                {map.labels
                  ?.filter(
                    (label) => !label.floors || label.floors.includes(floor),
                  )
                  .map((label, i) => (
                    <text
                      key={i}
                      x={label.x}
                      y={label.y}
                      fill={label.color || "#3b506e"}
                      fontSize={label.size}
                      textAnchor={
                        label.align === "middle" || label.align === "end"
                          ? label.align
                          : "start"
                      }
                      fontWeight={label.bold ? 700 : 400}
                    >
                      {label.text}
                    </text>
                  ))}
                {shownLine && shownLine.floor === floor && (
                  <g className="shown-path" pointerEvents="none">
                    <line
                      x1={shownLine.from[0]}
                      y1={shownLine.from[1]}
                      x2={shownLine.to[0]}
                      y2={shownLine.to[1]}
                      stroke="#dc2626"
                      strokeOpacity={0.22}
                      strokeWidth={22}
                      strokeLinecap="round"
                    />
                    <line
                      x1={shownLine.from[0]}
                      y1={shownLine.from[1]}
                      x2={shownLine.to[0]}
                      y2={shownLine.to[1]}
                      stroke="#dc2626"
                      strokeWidth={6}
                      strokeLinecap="round"
                      strokeDasharray="10 8"
                    />
                    {[shownLine.from, shownLine.to].map(([x, y], i) => (
                      <circle key={i} cx={x} cy={y} r={7} fill="#fff" stroke="#dc2626" strokeWidth={4} />
                    ))}
                  </g>
                )}
                {routeBounds && (
                  <rect
                    id="route-bounds"
                    {...routeBounds}
                    fill="transparent"
                    pointerEvents="none"
                  />
                )}
                {floorSegments.map((segment, i) => (
                  <g
                    key={`${route?.destination_location_id}-${route?.start_location_id}-${floor}-${i}`}
                    pointerEvents="none"
                    className="route-draw"
                    style={{
                      ["--draw-delay" as string]: `${drawTiming[i]?.delay ?? 0}s`,
                      ["--draw-time" as string]: `${drawTiming[i]?.duration ?? 0.2}s`,
                    }}
                  >
                    <line
                      className="route-line"
                      x1={segment.from[0]}
                      y1={segment.from[1]}
                      x2={segment.to[0]}
                      y2={segment.to[1]}
                      pathLength={1}
                      stroke="white"
                      strokeWidth={9}
                      strokeLinecap="round"
                    />
                    <line
                      x1={segment.from[0]}
                      y1={segment.from[1]}
                      x2={segment.to[0]}
                      y2={segment.to[1]}
                      pathLength={segment.approximate_door ? undefined : 1}
                      className={
                        segment.approximate_door ? "route-door" : "route-main"
                      }
                      stroke={segment.approximate_door ? "#af8330" : "#2563eb"}
                      strokeWidth={5}
                      strokeLinecap="round"
                      strokeDasharray={
                        segment.approximate_door ? "6 6" : undefined
                      }
                    />
                  </g>
                ))}
                {map.places
                  .filter(
                    (p) =>
                      p.has_position &&
                      p.map_floor === floor &&
                      (category === "All" ||
                        p.category === category ||
                        p.id === selected ||
                        route),
                  )
                  .map(renderPlace)}
                <g
                  ref={(g) => {
                    transfers.current = g;
                    g?.style.setProperty(
                      "--map-zoom",
                      String(zoomLevel.current),
                    );
                  }}
                >
                  {routeLegs.map((leg, i) => {
                    if (leg.floor !== floor) return null;
                    const markers = [];
                    if (leg.via) {
                      const next = routeLegs[i + 1].floor;
                      markers.push({
                        at: leg.to,
                        target: next,
                        up: next > floor,
                        text: `${leg.via.kind === "lift" ? "Lift" : "Stairs"} to floor ${next}`,
                      });
                    }
                    if (i > 0) {
                      const prev = routeLegs[i - 1].floor;
                      markers.push({
                        at: leg.from,
                        target: prev,
                        up: prev > floor,
                        text: `Arrive from floor ${prev}`,
                      });
                    }
                    return markers.map((m, j) => {
                      const w = m.text.length * 7.2 + 34;
                      // Point the label into the route, where the view has room for it.
                      const centre = routeBounds
                        ? routeBounds.x + routeBounds.width / 2
                        : map.width / 2;
                      const left =
                        Math.abs(m.at[0] - centre) < 20
                          ? m.at[0] > map.width / 2
                          : m.at[0] > centre;
                      return (
                        <g
                          key={`${i}-${j}`}
                          className="route-transfer"
                          role="button"
                          tabIndex={0}
                          aria-label={`${m.text}. Show floor ${m.target}`}
                          transform={`translate(${m.at[0]} ${m.at[1]})`}
                          onClick={(e) => {
                            if (!wasDrag(e)) setFloor(m.target);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setFloor(m.target);
                            }
                          }}
                        >
                          <g className="route-transfer-body">
                            <circle
                              r={9}
                              fill="#2563eb"
                              stroke="white"
                              strokeWidth={3}
                            />
                            <rect
                              x={left ? -14 - w : 14}
                              y={-15}
                              width={w}
                              height={30}
                              rx={15}
                              fill={j === 0 && leg.via ? "#203965" : "white"}
                              stroke="#203965"
                              strokeWidth={1.5}
                            />
                            <text
                              x={left ? -w : 28}
                              y={5}
                              fontSize={13}
                              fontWeight={600}
                              fill={j === 0 && leg.via ? "white" : "#203965"}
                            >
                              {(m.up ? "↑ " : "↓ ") + m.text}
                            </text>
                          </g>
                        </g>
                      );
                    });
                  })}
                </g>
              </svg>
            </TransformComponent>
          </TransformWrapper>
        </div>
        <div className="map-controls">
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom in"
            onClick={() => zoom.current?.zoomIn()}
          >
            <Plus size={20} />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom out"
            onClick={() => zoom.current?.zoomOut()}
          >
            <Minus size={20} />
          </Button>
          <span />
          <Button
            variant="outline"
            size="icon"
            aria-label="Fit map"
            onClick={fit}
          >
            <Maximize size={18} />
          </Button>
          {offlineControl}
        </div>
        <button
          type="button"
          className="legend-toggle"
          aria-expanded={keyOpen}
          aria-controls="map-key"
          onClick={() => setKeyOpen(!keyOpen)}
        >
          <Info size={15} aria-hidden /> Key
        </button>
        <div
          id="map-key"
          className={"map-legend" + (keyOpen ? " open" : "")}
          aria-label="Map key"
        >
          <span>
            <i className="legend-room" />
            Classroom
          </span>
          <span>
            <i className="legend-service" />
            Campus service
          </span>
          <span>
            <svg className="legend-icon" viewBox="-12 -12 24 24" aria-hidden>
              <circle r={10.5} fill="#fff" stroke="#364e75" strokeWidth={1.7} />
              <path
                d="M-6 4h4V0h4v-4h4.5"
                fill="none"
                stroke="#30476c"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Stairs
          </span>
          <span>
            <svg className="legend-icon" viewBox="-12 -12 24 24" aria-hidden>
              <circle r={10.5} fill="#fff" stroke="#364e75" strokeWidth={1.7} />
              <text
                y={3.5}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill="#30476c"
              >
                L
              </text>
            </svg>
            Lift
          </span>
          <span>
            <svg className="legend-icon" viewBox="-12 -12 24 24" aria-hidden>
              <circle r={10.5} fill="#fff" stroke="#364e75" strokeWidth={1.7} />
              <text
                y={3.5}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill="#30476c"
              >
                ↗
              </text>
            </svg>
            Entrance
          </span>
          <span>
            <i className="legend-exit" />
            Exit
          </span>
          <span>
            <i className="legend-bochka" />
            Lecture hall (Bochka)
          </span>
          {features.announcements &&
            !offline &&
            !!news.data?.some((n) => n.location_id) && (
              <span>
                <svg className="legend-icon" viewBox="-9 -9 18 18" aria-hidden>
                  <circle
                    r={7.5}
                    fill="#172c59"
                    stroke="#fff"
                    strokeWidth={2}
                  />
                  <text
                    y={3.8}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={800}
                    fill="#fff"
                  >
                    i
                  </text>
                </svg>
                Announcement
              </span>
            )}
          {!offline && route && (
            <>
              <span>
                <i className="legend-route" />
                Route
              </span>
              <span>
                <i className="legend-approx" />
                Approximate connection
              </span>
            </>
          )}
        </div>
      </section>
      <Dialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        title={reportDone ? "Report sent" : "Report a problem"}
        description={
          reportDone
            ? `Report #${reportDone.id} about ${selectedPlace?.name}`
            : `About ${selectedPlace?.name}. The campus team reviews every report.`
        }
      >
        {reportDone ? (
          <div className="report-done" role="status">
            <div className="report-done-head">
              <span className="report-done-icon">
                <Check size={22} strokeWidth={3} />
              </span>
              <div>
                <strong>Thanks, report #{reportDone.id} received</strong>
                <span>
                  The campus team will look into it. You'll see each update in
                  My reports.
                </span>
              </div>
            </div>
            <ReportProgress status={reportDone.status} />
            {person.role === "guest" && (
              <p className="report-done-note">
                You're in guest mode. Sign in on this device later and the
                report moves to your account.
              </p>
            )}
            <div className="report-done-actions">
              <Button variant="outline" asChild>
                <Link to="/reports">View my reports</Link>
              </Button>
              <Button onClick={() => setReportOpen(false)}>Done</Button>
            </div>
          </div>
        ) : (
          <form
            ref={reportForm.form}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              const ok = reportForm.check({
                path:
                  reportKind === "path" &&
                  !reportEdge &&
                  "Choose the part that's blocked.",
                message: !report.trim()
                  ? reportKind === "path"
                    ? "Describe what you saw."
                    : "Describe what's wrong."
                  : report.trim().length < 5 && "Add a few more words.",
              });
              if (ok) reporting.mutate();
            }}
          >
            <fieldset className="report-kind">
              <legend>What's the problem?</legend>
              <label>
                <input
                  type="radio"
                  name="report-kind"
                  checked={reportKind === "location"}
                  onChange={() => {
                    setReportKind("location");
                    reportForm.reset();
                  }}
                />
                <span>
                  Wrong information about {selectedPlace?.name}
                  <small>Name, opening hours, contact, step-free access…</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name="report-kind"
                  checked={reportKind === "path"}
                  onChange={() => {
                    setReportKind("path");
                    reportForm.reset();
                  }}
                />
                <span>
                  A corridor, staircase or lift is blocked
                  <small>Closed, under repair, or not usable</small>
                </span>
              </label>
            </fieldset>
            {reportKind === "path" &&
              (nearbyPaths.isPending && !routeParts.length ? (
                <StateBox />
              ) : routeParts.length || nearbyParts.length ? (
                <PathPicker
                  routeParts={routeParts}
                  nearbyParts={nearbyParts}
                  states={pathStates.data || []}
                  map={map}
                  place={mapPlace}
                  value={reportEdge}
                  onChange={(edge) => {
                    setReportEdge(edge);
                    reportForm.clear("path");
                  }}
                  error={reportForm.errors.path}
                />
              ) : (
                <p className="field-hint">
                  {selectedPlace?.name} isn't connected to the mapped corridors,
                  so a blocked path can't be pinned here. Open a nearby room or
                  corridor on the map and report it from there.
                </p>
              ))}
            <Field
              label={
                reportKind === "path" ? "What did you see?" : "What's wrong?"
              }
              error={reportForm.errors.message}
              count={[report.length, 2000]}
            >
              {(props) => (
                <textarea
                  {...props}
                  maxLength={2000}
                  value={report}
                  onChange={(e) => {
                    setReport(e.target.value);
                    reportForm.clear("message");
                  }}
                  placeholder={
                    reportKind === "path"
                      ? "e.g. The corridor is closed for repairs until Friday"
                      : "e.g. It's open 9:00–17:00, not 8:00–18:00"
                  }
                />
              )}
            </Field>
            {reporting.isError && <StateBox error={reporting.error} />}
            <Button
              type="submit"
              disabled={
                reporting.isPending ||
                (reportKind === "path" &&
                  !nearbyPaths.isPending &&
                  !routeParts.length &&
                  !nearbyParts.length)
              }
            >
              {reporting.isPending ? "Sending…" : "Submit report"}
            </Button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
