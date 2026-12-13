import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  CheckCircle2,
  Construction,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  Pencil,
  RotateCcw,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { useToast } from "./Toaster";
import { matches, NoMatches, SearchField } from "./SearchField";
import { DateTimePicker } from "./ui/datetime";
import { Field } from "../lib/form";
import { campusTime, toCampusIso } from "../lib/dates";
import {
  ago,
  api,
  errorMessage,
  localTime,
  type PathClosure,
  type Place,
  type Report,
} from "../lib/api";

const OPEN = ["new", "reviewing"];

const reporter = (author: string) =>
  /^\d{9}$/.test(author) ? `SDU ID ${author}` : "Guest visitor";

// Reports about the same place or path are one problem: acting on it answers
// everyone who reported it.
const problemKey = (r: Report) =>
  r.kind === "path"
    ? `path:${[r.edge_a, r.edge_b].sort().join("|")}`
    : `place:${r.location_id}`;

const problemName = (r: Report) =>
  r.kind === "path"
    ? r.connection_label || `Path near ${r.location_name || "campus"}`
    : r.location_name || "Campus";

const searchText = (r: Report) => [
  problemName(r),
  r.location_name,
  r.connection_label,
  r.message,
  r.resolution_note,
  reporter(r.author),
  `#${r.id}`,
  r.kind === "path" ? "blocked path" : "wrong details",
];

const DONE_LABEL: Record<string, string> = {
  resolved: "Resolved",
  rejected: "Declined",
  withdrawn: "Withdrawn",
};

type Tab = "todo" | "closed" | "done";

const STATUS_CHIPS: Record<Tab, [string, string][]> = {
  todo: [
    ["all", "All"],
    ["new", "New"],
    ["replied", "Replied"],
  ],
  closed: [],
  done: [
    ["all", "All"],
    ["resolved", "Resolved"],
    ["rejected", "Declined"],
    ["withdrawn", "Withdrawn"],
  ],
};

export function AdminReports({
  reports: allReports,
  closures: allClosures,
  places,
  onFix,
  onSaved,
  openPlace,
}: {
  reports: Report[];
  closures: PathClosure[];
  places: Place[];
  onFix: (report: Report, place: Place) => void;
  onSaved: (message: string) => void;
  openPlace: (id: number) => void;
}) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (
    ["closed", "done"].includes(params.get("tab") ?? "")
      ? params.get("tab")
      : "todo"
  ) as Tab;
  // The tab and its filters live in the address, so Back and refresh keep them.
  const kind = ["place", "path"].includes(params.get("kind") ?? "")
    ? (params.get("kind") as "place" | "path")
    : "all";
  const statuses = STATUS_CHIPS[tab];
  const status = statuses.some(([value]) => value === params.get("status"))
    ? params.get("status")!
    : "all";
  const setTab = (next: Tab) => {
    const keep = new URLSearchParams();
    if (next !== "todo") keep.set("tab", next);
    if (next !== "closed" && kind !== "all") keep.set("kind", kind);
    setParams(keep, { replace: true });
  };
  const setFilter = (key: "status" | "kind", value: string) => {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  const [query, setQuery] = useState("");
  const searching = !!query.trim();

  const reports = searching
    ? allReports.filter((r) => matches(query, ...searchText(r)))
    : allReports;
  const closures = searching
    ? allClosures.filter((c) => matches(query, c.label, c.note))
    : allClosures;

  // Open reports, one card per problem, the most recent activity first.
  const problems: Report[][] = [];
  for (const r of reports.filter((r) => OPEN.includes(r.status))) {
    const group = problems.find((g) => problemKey(g[0]) === problemKey(r));
    if (group) group.push(r);
    else problems.push([r]);
  }
  const latest = (g: Report[]) =>
    Math.max(...g.map((r) => new Date(r.created_at).getTime()));
  problems.sort((a, b) => latest(b) - latest(a));
  for (const g of problems)
    g.sort((a, b) => b.created_at.localeCompare(a.created_at));

  const done = reports
    .filter((r) => !OPEN.includes(r.status))
    .sort((a, b) =>
      (b.updated_at || b.created_at).localeCompare(
        a.updated_at || a.created_at,
      ),
    );

  const kindOf = (r: Report) => (r.kind === "path" ? "path" : "place");
  const statusOf = (item: Report | Report[]) =>
    Array.isArray(item)
      ? item.some((r) => r.status === "new")
        ? "new"
        : "replied"
      : item.status;
  const firstOf = (item: Report | Report[]) =>
    Array.isArray(item) ? item[0] : item;
  // Each chip counts what it would show alongside the other filter.
  const list: (Report | Report[])[] = tab === "done" ? done : problems;
  const ofKind = (k: string) =>
    list.filter((x) => k === "all" || kindOf(firstOf(x)) === k);
  const ofStatus = (st: string) =>
    list.filter((x) => st === "all" || statusOf(x) === st);
  const shown = ofKind(kind).filter(
    (x) => status === "all" || statusOf(x) === status,
  );
  const filtered = status !== "all" || kind !== "all";
  const filterChips = tab !== "closed" && list.length > 0 && (
    <div className="report-filters">
      <div className="filter-chips" role="group" aria-label="Filter by status">
        {statuses.map(([value, label]) => (
          <button
            key={value}
            aria-pressed={status === value}
            onClick={() => setFilter("status", value)}
          >
            {label}{" "}
            <span>
              {
                ofKind(kind).filter(
                  (x) => value === "all" || statusOf(x) === value,
                ).length
              }
            </span>
          </button>
        ))}
      </div>
      <div className="filter-chips" role="group" aria-label="Filter by type">
        {(
          [
            ["all", "Any type"],
            ["place", "Places"],
            ["path", "Paths"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={kind === value}
            onClick={() => setFilter("kind", value)}
          >
            {label}{" "}
            <span>
              {
                ofStatus(status).filter(
                  (x) => value === "all" || kindOf(firstOf(x)) === value,
                ).length
              }
            </span>
          </button>
        ))}
      </div>
    </div>
  );
  const noneFiltered = list.length > 0 && !shown.length && (
    <div className="reports-empty">
      <strong>Nothing matches these filters</strong>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          const next = new URLSearchParams(params);
          next.delete("status");
          next.delete("kind");
          setParams(next, { replace: true });
        }}
      >
        Show all
      </Button>
    </div>
  );

  const showPath = (a: string, b: string, label: string) =>
    navigate("/map", { state: { showPath: { a, b, label } } });

  const tabs: [Tab, string, number][] = [
    ["todo", "To do", problems.length],
    ["closed", "Closed paths", closures.length],
    ["done", "Done", done.length],
  ];

  return (
    <section className="admin-section reports-admin">
      <div className="list-tools">
        <div className="report-tabs" role="tablist" aria-label="Reports">
          {tabs.map(([value, label, count]) => (
            <button
              key={value}
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
            >
              {label} <span>{count}</span>
            </button>
          ))}
        </div>
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search reports"
          placeholder="Place, words, SDU ID or #number"
        />
      </div>

      <div role="tabpanel" className="report-list">
        {filterChips}
        {filtered && noneFiltered}
        {tab === "todo" &&
          !(filtered && noneFiltered) &&
          (shown.length ? (
            (shown as Report[][]).map((group) => (
              <ProblemCard
                key={problemKey(group[0])}
                group={group}
                place={places.find((p) => p.id === group[0].location_id)}
                onFix={onFix}
                onSaved={onSaved}
                onShow={() => {
                  const r = group[0];
                  if (r.kind === "path" && r.edge_a && r.edge_b)
                    showPath(r.edge_a, r.edge_b, problemName(r));
                  else if (r.location_id) openPlace(r.location_id);
                }}
              />
            ))
          ) : searching ? (
            <NoMatches query={query} onClear={() => setQuery("")} />
          ) : (
            <div className="reports-empty">
              <CheckCircle2 size={28} />
              <strong>Nothing to do</strong>
              <span>
                New reports from students and visitors will appear here.
              </span>
            </div>
          ))}

        {tab === "closed" &&
          (closures.length ? (
            closures.map((c) => (
              <ClosedPath
                key={c.id}
                closure={c}
                onShow={() => showPath(c.edge_a, c.edge_b, c.label)}
              />
            ))
          ) : searching ? (
            <NoMatches query={query} onClear={() => setQuery("")} />
          ) : (
            <div className="reports-empty">
              <CheckCircle2 size={28} />
              <strong>Every path is open</strong>
              <span>
                Paths you close from a report are listed here until they reopen.
              </span>
            </div>
          ))}

        {tab === "done" &&
          !(filtered && noneFiltered) &&
          (shown.length ? (
            (shown as Report[]).map((r) => <DoneReport key={r.id} report={r} />)
          ) : searching ? (
            <NoMatches query={query} onClear={() => setQuery("")} />
          ) : (
            <div className="reports-empty">
              <strong>Nothing answered yet</strong>
            </div>
          ))}
      </div>
    </section>
  );
}

function ReportIcon({ kind }: { kind: Report["kind"] }) {
  return (
    <span className={"report-card-icon " + kind} aria-hidden>
      {kind === "path" ? <Construction size={17} /> : <MapPin size={17} />}
    </span>
  );
}

/** One problem, with what everyone said about it and what can be done. */
function ProblemCard({
  group,
  place,
  onFix,
  onSaved,
  onShow,
}: {
  group: Report[];
  place?: Place;
  onFix: (report: Report, place: Place) => void;
  onSaved: (message: string) => void;
  onShow: () => void;
}) {
  const qc = useQueryClient();
  const first = group[0];
  const isPath = first.kind === "path";
  const people =
    group.length === 1 ? "the reporter" : `all ${group.length} reporters`;
  const [mode, setMode] = useState<null | "reply" | "decline" | "close">(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<"closed" | "not_step_free">("closed");
  const [timed, setTimed] = useState(false);
  const [reopenAt, setReopenAt] = useState("");
  const [edited, setEdited] = useState(false);

  // The card leaves the list once answered, so the confirmation is part of
  // the action rather than a callback on this card.
  const act = useMutation({
    mutationFn: async ({
      calls,
    }: {
      calls: (() => Promise<unknown>)[];
      done: string;
    }) => {
      for (const call of calls) await call();
    },
    onSuccess: (_, { done }) => {
      onSaved(done);
      setMode(null);
      qc.invalidateQueries();
    },
  });
  const answerAll = (status: string) =>
    group.map(
      (r) => () =>
        api.put(`/admin/reports/${r.id}`, {
          status,
          resolution_note: text.trim(),
        }),
    );

  const until =
    timed && reopenAt
      ? ` until ${localTime(toCampusIso(reopenAt) ?? reopenAt)}`
      : "";
  const closeMessage =
    state === "closed"
      ? `This path is now closed${until}, and routes go around it. Thanks for reporting it!`
      : `This path is now marked as not step-free${until}; step-free routes avoid it. Thanks for reporting it!`;
  const message = mode === "close" && !edited ? closeMessage : text;

  function open(next: typeof mode) {
    act.reset();
    setMode(next);
    setEdited(false);
    setText("");
  }

  return (
    <article
      className="admin-report compact-admin problem-card"
      aria-label={`${isPath ? "Blocked path" : "Wrong details"}: ${problemName(first)}`}
    >
      <header>
        <ReportIcon kind={first.kind} />
        <div className="report-card-title">
          <h3>{problemName(first)}</h3>
          <small>
            {isPath ? "Blocked path" : "Wrong details"}
            {isPath && first.location_name && ` · near ${first.location_name}`}
            {" · "}
            {group.length === 1
              ? "1 report"
              : `${group.length} people reported this`}
          </small>
        </div>
        {group.some((r) => r.status === "new") ? (
          <span className="report-status new">New</span>
        ) : (
          <span className="report-status reviewing">Replied</span>
        )}
      </header>

      <ul className="problem-quotes">
        {group.map((r) => (
          <li key={r.id}>
            <p className="report-said">“{r.message}”</p>
            <small>
              {reporter(r.author)} · {ago(r.created_at)} · #{r.id}
              {r.route && ` · on the route ${r.route}`}
            </small>
            {r.status === "reviewing" && r.resolution_note && (
              <p className="report-reply-line">
                <span>You replied:</span> {r.resolution_note}
              </p>
            )}
          </li>
        ))}
      </ul>

      {!isPath && place && (
        <dl className="problem-now" aria-label="What the app shows now">
          <div>
            <dt>Opening hours</dt>
            <dd>{place.opening_hours || "Not set"}</dd>
          </div>
          <div>
            <dt>Contact</dt>
            <dd>{place.contact || "Not set"}</dd>
          </div>
          <div>
            <dt>Step-free</dt>
            <dd>{place.step_free_access || "Not verified"}</dd>
          </div>
        </dl>
      )}

      {act.isError && (
        <div role="alert" className="error-box">
          {errorMessage(act.error)}
        </div>
      )}

      {mode === null && (
        <div className="admin-report-actions">
          {isPath ? (
            <Button size="sm" onClick={() => open("close")}>
              <Ban size={14} aria-hidden /> Close path…
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={!place}
              onClick={() => place && onFix(first, place)}
            >
              <Pencil size={14} aria-hidden /> Fix the details
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => open("reply")}>
            <MessageSquare size={14} aria-hidden /> Reply
          </Button>
          <Button size="sm" variant="outline" onClick={() => open("decline")}>
            <X size={14} aria-hidden /> Decline
          </Button>
          <Button size="sm" variant="ghost" onClick={onShow}>
            <MapIcon size={14} aria-hidden /> Show on map
          </Button>
        </div>
      )}

      {mode === "close" && (
        <div className="problem-form">
          <fieldset>
            <legend>Which routes avoid it?</legend>
            <label>
              <input
                type="radio"
                checked={state === "closed"}
                onChange={() => setState("closed")}
              />
              Every route <small>The path is closed</small>
            </label>
            <label>
              <input
                type="radio"
                checked={state === "not_step_free"}
                onChange={() => setState("not_step_free")}
              />
              Only step-free routes <small>People can still walk it</small>
            </label>
          </fieldset>
          <fieldset>
            <legend>For how long?</legend>
            <label>
              <input
                type="radio"
                checked={!timed}
                onChange={() => setTimed(false)}
              />
              Until I reopen it
            </label>
            <label>
              <input
                type="radio"
                checked={timed}
                onChange={() => setTimed(true)}
              />
              Until a date
            </label>
            {timed && (
              <Field label="Reopens on" hint="Almaty time.">
                {(props) => (
                  <DateTimePicker
                    {...props}
                    value={reopenAt}
                    min={campusTime()}
                    onChange={setReopenAt}
                  />
                )}
              </Field>
            )}
          </fieldset>
          <MessageField
            label={`Message to ${people}`}
            value={message}
            onChange={(v) => {
              setEdited(true);
              setText(v);
            }}
          />
          <div className="row-actions start">
            <Button
              size="sm"
              disabled={
                act.isPending || !message.trim() || (timed && !reopenAt)
              }
              onClick={() =>
                act.mutate({
                  calls: [
                    () =>
                      api.post("/admin/path-status", {
                        edge_a: first.edge_a,
                        edge_b: first.edge_b,
                        state,
                        report_id: first.id,
                        reopens_at: timed ? toCampusIso(reopenAt) : null,
                        message: message.trim(),
                      }),
                  ],
                  done:
                    (state === "closed"
                      ? "Path closed. Routes now go around it, and "
                      : "Path marked not step-free, and ") +
                    `${people} ${group.length === 1 ? "was" : "were"} told.`,
                })
              }
            >
              {state === "closed" ? "Close path" : "Mark not step-free"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {(mode === "reply" || mode === "decline") && (
        <div className="problem-form">
          <MessageField
            label={`Message to ${people}`}
            value={text}
            onChange={setText}
            placeholder={
              mode === "decline"
                ? "e.g. We checked, and the hours shown are correct."
                : "e.g. Thanks, we're checking with the canteen."
            }
            hint={
              mode === "reply"
                ? "The report stays in To do."
                : "The report moves to Done."
            }
          />
          <div className="row-actions start">
            <Button
              size="sm"
              variant={mode === "decline" ? "destructive" : "default"}
              disabled={act.isPending || !text.trim()}
              onClick={() =>
                act.mutate({
                  calls: answerAll(
                    mode === "decline" ? "rejected" : "reviewing",
                  ),
                  done:
                    mode === "decline"
                      ? `Declined, and ${people} ${group.length === 1 ? "was" : "were"} told why.`
                      : `Reply sent to ${people}.`,
                })
              }
            >
              {mode === "decline" ? "Decline" : "Send reply"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

function MessageField({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <Field label={label} hint={hint} count={[value.length, 1000]}>
      {(props) => (
        <textarea
          {...props}
          autoFocus
          rows={3}
          maxLength={1000}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

function ClosedPath({
  closure: c,
  onShow,
}: {
  closure: PathClosure;
  onShow: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const act = useMutation({
    mutationFn: (call: () => Promise<unknown>) => call(),
    onSuccess: () => qc.invalidateQueries(),
  });
  return (
    <article
      className="admin-report compact-admin closed-path-card"
      aria-label={`Closed path: ${c.label}`}
    >
      <header>
        <span className="report-card-icon closed" aria-hidden>
          <Ban size={17} />
        </span>
        <div className="report-card-title">
          <h3>{c.label}</h3>
          <small>
            {c.state === "closed"
              ? "Closed: every route goes around it"
              : "Not step-free: only step-free routes avoid it"}
            {" · since "}
            {ago(c.created_at)}
          </small>
        </div>
        <span className="report-status reviewing">
          {c.reopens_at
            ? `Reopens ${localTime(c.reopens_at)}`
            : "Until you reopen it"}
        </span>
      </header>
      {act.isError && (
        <div role="alert" className="error-box">
          {errorMessage(act.error)}
        </div>
      )}
      <div className="admin-report-actions">
        <Button
          size="sm"
          variant="outline"
          disabled={act.isPending}
          onClick={() =>
            act.mutate(() => api.delete(`/admin/path-status/${c.id}`), {
              onSuccess: () =>
                toast({
                  message: "Path reopened. Routes can use it again.",
                  action: {
                    label: "Undo",
                    onClick: () =>
                      act.mutate(
                        () =>
                          api.post("/admin/path-status", {
                            edge_a: c.edge_a,
                            edge_b: c.edge_b,
                            state: c.state,
                            note: c.note,
                            reopens_at: c.reopens_at,
                          }),
                        { onSuccess: () => toast("Path closed again.") },
                      ),
                  },
                }),
            })
          }
        >
          <RotateCcw size={14} aria-hidden /> Reopen now
        </Button>
        <Button size="sm" variant="ghost" onClick={onShow}>
          <MapIcon size={14} aria-hidden /> Show on map
        </Button>
      </div>
    </article>
  );
}

function DoneReport({ report: r }: { report: Report }) {
  return (
    <article
      className="admin-report compact-admin done"
      aria-label={`Report #${r.id}`}
    >
      <header>
        <ReportIcon kind={r.kind} />
        <div className="report-card-title">
          <h3>{problemName(r)}</h3>
          <small>
            {r.kind === "path" ? "Blocked path" : "Wrong details"} ·{" "}
            {reporter(r.author)} · {localTime(r.created_at)} · #{r.id}
          </small>
        </div>
        <span className={"report-status " + r.status}>
          {DONE_LABEL[r.status] ?? r.status}
        </span>
      </header>
      <div className="admin-report-body">
        <p className="report-said">“{r.message}”</p>
        {r.status === "withdrawn" ? (
          <small className="muted">The reporter withdrew this report.</small>
        ) : (
          r.resolution_note && (
            <p className="report-reply-line">
              <span>Your answer:</span> {r.resolution_note}
            </p>
          )
        )}
      </div>
    </article>
  );
}
