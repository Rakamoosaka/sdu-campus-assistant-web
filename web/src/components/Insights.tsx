import { Fragment, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, MapPin, Printer, Route, SearchX, Sparkles, X } from "lucide-react";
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
  summary: string[];
  todo: ({ kind: "missing"; query: string; count: number; text: string } |
    { kind: "route"; start_id: number; destination_id: number; text: string })[];
  top_places: { id: number; name: string; count: number }[];
  not_found: { query: string; count: number }[];
  top_routes: { start: string; destination: string; count: number; issues: string[] }[];
  per_day: [string, number][];
  busiest: { weekday: string; hour: number; count: number }[];
}

const PERIODS = [
  [7, "This week"],
  [30, "Last 30 days"],
  [0, "All time"],
] as const;

// "**Library**" in a summary sentence becomes bold.
const Rich = ({ text }: { text: string }) => (
  <>
    {text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>))}
  </>
);

function Bars({ rows }: { rows: { label: string; count: number }[] }) {
  const most = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="insight-bars">
      {rows.map((r) => (
        <li key={r.label}>
          <span>{r.label}</span>
          <i style={{ width: `${(r.count / most) * 100}%` }} aria-hidden />
          <strong>{r.count}</strong>
        </li>
      ))}
    </ul>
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
  const [days, setDays] = useState<number>(7),
    [teaching, setTeaching] = useState<string | null>(null),
    [placeId, setPlaceId] = useState(""),
    [aiText, setAiText] = useState<{ days: number; text: string } | null>(null);
  const data = useQuery({
    queryKey: ["insights", days],
    queryFn: () => get<Insights>(`/admin/analytics${days ? `?days=${days}` : ""}`),
  });
  const ai = useQuery({
    queryKey: ["assistant-status"],
    queryFn: () => get<{ configured: boolean }>("/assistant/status"),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["insights"] });
  const dismiss = useMutation({
    mutationFn: (query: string) => api.post("/admin/analytics/dismiss", { query }),
    onSuccess: (_, query) => {
      refresh();
      toast(`“${query}” won't be listed again.`);
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const teach = useMutation({
    mutationFn: ({ id, alias }: { id: number; alias: string }) =>
      api.post<{ name: string }>(`/admin/locations/${id}/aliases`, { alias }).then((r) => r.data),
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
      api.post<{ text: string }>(`/admin/analytics/ai-summary${days ? `?days=${days}` : ""}`).then((r) => r.data.text),
    onSuccess: (text) => setAiText({ days, text }),
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const d = data.data;
  const details = useRef<HTMLDetailsElement>(null);
  // The printed report always includes the details.
  function print() {
    const el = details.current,
      was = el?.open;
    if (el) el.open = true;
    window.print();
    if (el) el.open = !!was;
  }
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  return (
    <section className="admin-section insights">
      <div className="insights-bar">
        <div className="filter-chips" role="group" aria-label="Period">
          {PERIODS.map(([value, label]) => (
            <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>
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
          <article className="insight-summary">
            <h3>{d.title}</h3>
            <ul>
              {d.summary.map((s) => (
                <li key={s}>
                  <Rich text={s} />
                </li>
              ))}
            </ul>
            {aiText?.days === days ? (
              <div className="insight-ai">
                <span>
                  <Sparkles size={14} aria-hidden /> Written by AI from the numbers above
                </span>
                <p>{aiText.text}</p>
              </div>
            ) : (
              ai.data?.configured &&
              d.total > 0 && (
                <button
                  type="button"
                  className="link-button no-print"
                  disabled={reword.isPending}
                  onClick={() => reword.mutate()}
                >
                  <Sparkles size={13} aria-hidden /> {reword.isPending ? "Writing…" : "Make it read better"}
                </button>
              )
            )}
          </article>

          <div className="insight-todo">
            <h3>
              To do <span>{d.todo.length}</span>
            </h3>
            {!d.todo.length ? (
              <EmptyState icon={<CheckCircle2 size={22} />} title="Nothing to fix right now">
                Students found what they searched for.
              </EmptyState>
            ) : (
              <ul>
                {d.todo.map((t) =>
                  t.kind === "missing" ? (
                    <li key={"m" + t.query}>
                      <SearchX size={17} aria-hidden />
                      <span>{t.text}</span>
                      <div className="no-print">
                        <Button size="sm" variant="outline" onClick={() => setTeaching(t.query)}>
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
                        <Button size="sm" variant="outline" onClick={() => openPlace(t.destination_id)}>
                          <MapPin size={14} aria-hidden /> Show on map
                        </Button>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>

          <details className="insight-details" ref={details}>
            <summary>Details</summary>
            <div className="insight-grid">
              <section>
                <h4>Searches per day</h4>
                {d.per_day.length ? (
                  <Bars
                    rows={d.per_day.slice(-14).map(([day, count]) => ({
                      label: new Date(day + "T00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }),
                      count,
                    }))}
                  />
                ) : (
                  <p className="muted">No searches.</p>
                )}
              </section>
              <section>
                <h4>Most looked-for places</h4>
                {d.top_places.length ? (
                  <Bars rows={d.top_places.map((p) => ({ label: p.name, count: p.count }))} />
                ) : (
                  <p className="muted">None yet.</p>
                )}
              </section>
              <section>
                <h4>Most requested routes</h4>
                {d.top_routes.length ? (
                  <Bars rows={d.top_routes.map((r) => ({ label: `${r.start} → ${r.destination}`, count: r.count }))} />
                ) : (
                  <p className="muted">None yet.</p>
                )}
              </section>
              <section>
                <h4>Couldn't find</h4>
                {d.not_found.length ? (
                  <Bars rows={d.not_found.map((n) => ({ label: `“${n.query}”`, count: n.count }))} />
                ) : (
                  <p className="muted">Nothing.</p>
                )}
              </section>
            </div>
          </details>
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
            if (teaching && placeId) teach.mutate({ id: Number(placeId), alias: teaching });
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
