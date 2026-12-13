import { Fragment, useState } from "react";
import { flushSync } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  MapPin,
  Printer,
  Route,
  SearchX,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { StateBox } from "../MapWorkspace";
import { EmptyState } from "./EmptyState";
import { PlacePicker } from "./PlacePicker";
import { useToast } from "./Toaster";
import { Field } from "../lib/form";
import { api, errorMessage, get, type Place } from "../lib/api";

interface Insights {
  title: string;
  total: number;
  previous_total: number;
  previous_label: string;
  stats: {
    searches: number;
    previous: number | null;
    found: number;
    no_results: number;
    routes: number;
    assistant_unanswered: number;
  };
  busiest_time: { day: string; time: string } | null;
  daily: [string, number][];
  assistant_gaps: { query: string; count: number }[];
  summary: string[];
  todo: (
    | { kind: "missing"; query: string; count: number; text: string }
    | { kind: "route"; start_id: number; destination_id: number; text: string }
  )[];
  top_places: { id: number; name: string; count: number }[];
  not_found: { query: string; count: number }[];
  top_routes: {
    start: string;
    destination: string;
    count: number;
    issues: string[];
  }[];
  per_day: [string, number][];
  busiest: { weekday: string; hour: number; count: number }[];
}

const PERIODS = [
  [7, "Last 7 days"],
  [30, "Last 30 days"],
  [0, "All time"],
] as const;

// "**Library**" in a summary sentence becomes bold.
const Rich = ({ text }: { text: string }) => (
  <>
    {text
      .split(/\*\*(.+?)\*\*/)
      .map((part, i) =>
        i % 2 ? (
          <strong key={i}>{part}</strong>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
  </>
);

const plural = (n: number, word: string) =>
  `${n} ${n === 1 ? word : word.endsWith("ch") ? word + "es" : word + "s"}`;

/** One headline number, with an optional comparison or note under it. */
function Tile({
  label,
  value,
  note,
  change,
}: {
  label: string;
  value: string;
  note?: string;
  change?: { up: boolean; text: string };
}) {
  return (
    <div className="insight-tile">
      <span>{label}</span>
      <strong>{value}</strong>
      {change ? (
        <small className={change.up ? "up" : "down"}>
          {change.up ? (
            <ArrowUpRight size={14} aria-hidden />
          ) : (
            <ArrowDownRight size={14} aria-hidden />
          )}
          {change.text}
        </small>
      ) : (
        note && <small>{note}</small>
      )}
    </div>
  );
}

/** Searches per day as columns; every bar tells its value on hover or focus. */
function DailyChart({ days }: { days: [string, number][] }) {
  const most = Math.max(1, ...days.map(([, n]) => n));
  const peak = days.findIndex(([, n]) => n === most);
  const label = (day: string, long = false) =>
    new Date(day + "T00:00").toLocaleDateString(
      "en-GB",
      long
        ? { weekday: "long", day: "numeric", month: "long" }
        : days.length <= 7
          ? { weekday: "short" }
          : { day: "numeric", month: "short" },
    );
  // With many days, name every seventh one so the labels never collide.
  const step = days.length <= 7 ? 1 : 7;
  return (
    <figure className="day-chart">
      <div
        className="day-chart-plot"
        style={{ ["--days" as string]: days.length }}
      >
        {days.map(([day, n], i) => (
          <div
            key={day}
            className="day-chart-col"
            tabIndex={0}
            aria-label={`${label(day, true)}: ${plural(n, "search")}`}
            data-tip={`${label(day, true)} · ${plural(n, "search")}`}
          >
            {i === peak && n > 0 && <b>{n}</b>}
            <i style={{ height: `${(n / most) * 100}%` }} />
          </div>
        ))}
      </div>
      <div
        className="day-chart-axis"
        aria-hidden
        style={{ ["--days" as string]: days.length }}
      >
        {days.map(([day], i) => (
          <span key={day}>
            {(days.length - 1 - i) % step === 0 ? label(day) : ""}
          </span>
        ))}
      </div>
    </figure>
  );
}

/** A ranked list with a bar per row; rows can be buttons. */
function RankedBars({
  rows,
  empty,
}: {
  rows: {
    key: string;
    label: string;
    count: number;
    onClick?: () => void;
    extra?: React.ReactNode;
  }[];
  empty: string;
}) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  const most = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ol className="ranked-bars">
      {rows.map((r) => {
        const body = (
          <>
            <span className="ranked-label">{r.label}</span>
            <span className="ranked-track" aria-hidden>
              <i style={{ width: `${(r.count / most) * 100}%` }} />
            </span>
            <strong>{r.count}</strong>
          </>
        );
        return (
          <li key={r.key}>
            {r.onClick ? (
              <button type="button" onClick={r.onClick} title="Show on map">
                {body}
              </button>
            ) : (
              <div>{body}</div>
            )}
            {r.extra}
          </li>
        );
      })}
    </ol>
  );
}

export function Insights({
  places,
  openPlace,
}: {
  places: Place[];
  openPlace: (id: number) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [allTodo, setAllTodo] = useState(false);
  const [days, setDays] = useState<number>(7),
    [teaching, setTeaching] = useState<string | null>(null),
    [placeId, setPlaceId] = useState(""),
    [aiText, setAiText] = useState<{ days: number; text: string } | null>(null);
  const data = useQuery({
    queryKey: ["insights", days],
    queryFn: () =>
      get<Insights>(`/admin/analytics${days ? `?days=${days}` : ""}`),
  });
  const ai = useQuery({
    queryKey: ["assistant-status"],
    queryFn: () => get<{ configured: boolean }>("/assistant/status"),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["insights"] });
  const dismiss = useMutation({
    mutationFn: (query: string) =>
      api.post("/admin/analytics/dismiss", { query }),
    onSuccess: (_, query) => {
      refresh();
      toast(`“${query}” won't be listed again.`);
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const teach = useMutation({
    mutationFn: ({ id, alias }: { id: number; alias: string }) =>
      api
        .post<{ name: string }>(`/admin/locations/${id}/aliases`, { alias })
        .then((r) => r.data),
    onSuccess: (place, { alias }) => {
      setTeaching(null);
      setPlaceId("");
      refresh();
      qc.invalidateQueries({ queryKey: ["places"] });
      toast(`Searching “${alias}” now finds ${place.name}.`);
    },
  });
  const reword = useMutation({
    mutationFn: () =>
      api
        .post<{ text: string }>(
          `/admin/analytics/ai-summary${days ? `?days=${days}` : ""}`,
        )
        .then((r) => r.data.text),
    onSuccess: (text) => setAiText({ days, text }),
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const d = data.data;
  // The printed report lists every item, not just the first few.
  const print = () => {
    flushSync(() => setAllTodo(true));
    window.print();
  };
  const today = new Date().toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return (
    <section className="admin-section insights">
      <div className="insights-bar">
        <div className="filter-chips" role="group" aria-label="Period">
          {PERIODS.map(([value, label]) => (
            <button
              key={value}
              aria-pressed={days === value}
              onClick={() => setDays(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <Button variant="outline" size="sm" onClick={print} disabled={!d}>
          <Printer size={15} aria-hidden /> Print report
        </Button>
      </div>
      {data.isError ? (
        <StateBox error={data.error} retry={() => data.refetch()} />
      ) : !d ? (
        <StateBox />
      ) : (
        <div className="insights-print">
          <header className="print-only">
            <strong>SDU Campus Assistant · Search report</strong>
            <span>
              {d.title} · {today}
            </span>
          </header>
          <ul className="print-only print-summary">
            {d.summary.map((line) => (
              <li key={line}>
                <Rich text={line} />
              </li>
            ))}
          </ul>

          <div className="insight-tiles">
            <Tile
              label="Searches"
              value={d.stats.searches.toLocaleString("en-GB")}
              change={
                d.stats.previous
                  ? {
                      up: d.stats.searches >= d.stats.previous,
                      text: `${Math.abs(d.stats.searches - d.stats.previous)} ${
                        d.stats.searches >= d.stats.previous ? "more" : "fewer"
                      } than ${d.previous_label}`,
                    }
                  : undefined
              }
              note={
                d.previous_label
                  ? `None in ${d.previous_label}`
                  : "Since the app started"
              }
            />
            <Tile
              label="Found a place"
              value={
                d.stats.searches
                  ? `${Math.round((d.stats.found / d.stats.searches) * 100)}%`
                  : "–"
              }
              note={`${d.stats.found} of ${plural(d.stats.searches, "search")} opened a place`}
            />
            <Tile
              label="Found nothing"
              value={String(d.stats.no_results)}
              note={
                d.stats.no_results
                  ? "Searches with no results"
                  : "Every search had results"
              }
            />
            <Tile
              label="Routes asked for"
              value={String(d.stats.routes)}
              note="Directions people requested"
            />
          </div>

          {aiText?.days === days ? (
            <div className="insight-ai">
              <span>
                <Sparkles size={14} aria-hidden /> Summary written by AI from
                these numbers
              </span>
              <p>{aiText.text}</p>
            </div>
          ) : (
            ai.data?.configured &&
            d.total > 0 && (
              <button
                type="button"
                className="link-button insight-ai-button no-print"
                disabled={reword.isPending}
                onClick={() => reword.mutate()}
              >
                <Sparkles size={13} aria-hidden />{" "}
                {reword.isPending
                  ? "Writing…"
                  : "Describe this period in words"}
              </button>
            )
          )}

          <div className="insight-todo">
            <h3>
              Needs your attention <span>{d.todo.length}</span>
            </h3>
            {!d.todo.length ? (
              <EmptyState
                icon={<CheckCircle2 size={22} />}
                title="Nothing to fix right now"
              >
                Students found what they searched for.
              </EmptyState>
            ) : (
              <ul>
                {(allTodo ? d.todo : d.todo.slice(0, 4)).map((t) =>
                  t.kind === "missing" ? (
                    <li key={"m" + t.query}>
                      <SearchX size={17} aria-hidden />
                      <span>{t.text}</span>
                      <div className="no-print">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setTeaching(t.query)}
                        >
                          Add as search word…
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Ignore “${t.query}”`}
                          disabled={dismiss.isPending}
                          onClick={() => dismiss.mutate(t.query)}
                        >
                          <X size={14} aria-hidden /> Ignore
                        </Button>
                      </div>
                    </li>
                  ) : (
                    <li key={`r${t.start_id}-${t.destination_id}`}>
                      <Route size={17} aria-hidden />
                      <span>{t.text}</span>
                      <div className="no-print">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openPlace(t.destination_id)}
                        >
                          <MapPin size={14} aria-hidden /> Show on map
                        </Button>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            )}
            {d.todo.length > 4 && (
              <button
                type="button"
                className="link-button no-print insight-more"
                onClick={() => setAllTodo(!allTodo)}
              >
                {allTodo ? "Show fewer" : `Show all ${d.todo.length}`}
              </button>
            )}
          </div>

          <section className="insight-card">
            <header>
              <h3>Searches per day</h3>
              <small>
                {days ? d.title : "Last 60 days"}
                {d.busiest_time &&
                  ` · busiest on ${d.busiest_time.day}, ${d.busiest_time.time}`}
              </small>
            </header>
            {d.total ? (
              <DailyChart days={d.daily} />
            ) : (
              <p className="muted">No searches in this period.</p>
            )}
          </section>

          <div className="insight-grid">
            <section className="insight-card">
              <header>
                <h3>Most looked-for places</h3>
                <small>
                  Opened from search, or chosen as a route's destination
                </small>
              </header>
              <RankedBars
                empty="None yet."
                rows={d.top_places.map((p) => ({
                  key: String(p.id),
                  label: p.name,
                  count: p.count,
                  onClick: () => openPlace(p.id),
                }))}
              />
            </section>
            <section className="insight-card">
              <header>
                <h3>Most requested routes</h3>
                <small>From → to, with any problem on the way</small>
              </header>
              <RankedBars
                empty="None yet."
                rows={d.top_routes.map((r) => ({
                  key: `${r.start}-${r.destination}`,
                  label: `${r.start} → ${r.destination}`,
                  count: r.count,
                  extra: r.issues.length ? (
                    <p className="ranked-issue">
                      <AlertTriangle size={13} aria-hidden /> {r.issues[0]}
                    </p>
                  ) : undefined,
                }))}
              />
            </section>
            <section className="insight-card">
              <header>
                <h3>Searches that found nothing</h3>
                <small>What people typed, and how often</small>
              </header>
              <RankedBars
                empty="Every search found something."
                rows={d.not_found.map((n) => ({
                  key: n.query,
                  label: `“${n.query}”`,
                  count: n.count,
                }))}
              />
            </section>
            <section className="insight-card">
              <header>
                <h3>Questions the assistant couldn't answer</h3>
                <small>
                  {plural(d.stats.assistant_unanswered, "question")} in this
                  period
                </small>
              </header>
              <RankedBars
                empty="The assistant answered everything."
                rows={d.assistant_gaps.map((n) => ({
                  key: n.query,
                  label: `“${n.query}”`,
                  count: n.count,
                }))}
              />
            </section>
          </div>
        </div>
      )}
      <Dialog
        open={teaching !== null}
        onOpenChange={(open) => {
          if (!open) {
            setTeaching(null);
            teach.reset();
          }
        }}
        title={`Which place is “${teaching ?? ""}”?`}
        description="Searching this word will then find the place you choose."
      >
        <form
          className="alias-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (teaching && placeId)
              teach.mutate({ id: Number(placeId), alias: teaching });
          }}
        >
          <Field label="Place">
            {(props) => (
              <PlacePicker
                {...props}
                places={places}
                value={placeId ? Number(placeId) : null}
                onChange={(id) => setPlaceId(id ? String(id) : "")}
              />
            )}
          </Field>
          {teach.isError && (
            <div role="alert" className="error-box">
              {errorMessage(teach.error)}
            </div>
          )}
          <Button type="submit" disabled={!placeId || teach.isPending}>
            Add search word
          </Button>
        </form>
      </Dialog>
    </section>
  );
}
