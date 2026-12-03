import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  CheckCircle2,
  Clock,
  Construction,
  Link2,
  MapPin,
  MoreHorizontal,
  Pencil,
  RotateCcw,
} from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { Button } from "./ui/button";
import { reportTitle } from "./MyReportCard";
import { useToast } from "./Toaster";
import { matches, NoMatches, SearchField } from "./SearchField";
import { DateTimePicker } from "./ui/datetime";
import { Field } from "../lib/form";
import { campusTime, toCampusIso } from "../lib/dates";
import { StateBox } from "../MapWorkspace";
import {
  ago,
  api,
  errorMessage,
  localTime,
  reportStatusLabel,
  type PathClosure,
  type Place,
  type Report,
} from "../lib/api";

const OPEN = ["new", "reviewing"];

const reporter = (author: string) =>
  /^\d{9}$/.test(author) ? `SDU ID ${author}` : "Guest visitor";

// Reports about the same place or path are listed next to each other; fixing
// the problem resolves all of them on the server.
const problemKey = (r: Report) =>
  r.kind === "path"
    ? `path:${[r.edge_a, r.edge_b].sort().join("|")}`
    : `place:${r.location_id}`;

export function AdminReports({
  reports: allReports,
  closures,
  places,
  onFix,
  onSaved,
}: {
  reports: Report[];
  closures: PathClosure[];
  places: Place[];
  onFix: (report: Report, place: Place) => void;
  onSaved: (message: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [view, setView] = useState("todo"),
    [replying, setReplying] = useState<number | null>(null),
    [reply, setReply] = useState(""),
    [timing, setTiming] = useState<number | null>(null),
    [reopenAt, setReopenAt] = useState("");
  const act = useMutation({
    mutationFn: async (calls: (() => Promise<unknown>)[]) => {
      for (const call of calls) await call();
    },
    onSuccess: () => {
      setReplying(null);
      setReply("");
      setTiming(null);
      setReopenAt("");
      qc.invalidateQueries();
    },
  });
  // Problems are shown on the card that was acted on.
  const [acting, setActing] = useState<number | null>(null);
  function run(
    message: string,
    calls: (() => Promise<unknown>)[],
    report: number | null = null,
  ) {
    setActing(report);
    act.mutate(calls, { onSuccess: () => onSaved(message) });
  }

  const [query, setQuery] = useState("");
  // Everything below works on the reports that match the search.
  const reports = query.trim()
    ? allReports.filter((r) =>
        matches(
          query,
          reportTitle(r),
          r.location_name,
          r.connection_label,
          r.message,
          r.resolution_note,
          reporter(r.author),
          `#${r.id}`,
          r.kind === "path" ? "blocked path" : "wrong details",
        ),
      )
    : allReports;
  const open = reports.filter((r) => OPEN.includes(r.status));
  const groups: Report[][] = [];
  for (const r of [...open].reverse()) {
    const group = groups.find((g) => problemKey(g[0]) === problemKey(r));
    if (group) group.push(r);
    else groups.push([r]);
  }
  const counts = {
    todo: open.length,
    resolved: reports.filter((r) => r.status === "resolved").length,
    rejected: reports.filter((r) => r.status === "rejected").length,
    withdrawn: reports.filter((r) => r.status === "withdrawn").length,
    all: reports.length,
  };
  const views: [keyof typeof counts, string][] = [
    ["todo", "To do"],
    ["resolved", "Resolved"],
    ["rejected", "Declined"],
    ["withdrawn", "Withdrawn"],
    ["all", "All"],
  ];

  return (
    <section className="admin-section reports-admin">
      <div className="reports-summary">
        <div className={counts.todo ? "attention" : ""}>
          <span>Waiting for you</span>
          <strong>{counts.todo}</strong>
          <small>
            {open.length} report{open.length === 1 ? "" : "s"} about{" "}
            {groups.length} problem{groups.length === 1 ? "" : "s"}
          </small>
        </div>
        <div>
          <span>Paths closed now</span>
          <strong>{closures.length}</strong>
          <small>Routes currently avoid them</small>
        </div>
        <div>
          <span>Resolved so far</span>
          <strong>{counts.resolved}</strong>
          <small>Reporters have been told</small>
        </div>
      </div>

      {closures.length > 0 && (
        <div className="closed-paths">
          <h2>Closed paths right now</h2>
          {closures.map((c) => (
            <div className="closed-path" key={c.id}>
              <Ban size={16} />
              <div>
                <strong>{c.label}</strong>
                <small>
                  {c.state === "closed"
                    ? "Closed: every route goes around it"
                    : "Not step-free: only step-free routes avoid it"}
                  {c.reopens_at
                    ? ` · reopens by itself ${localTime(c.reopens_at)}`
                    : " · stays closed until you reopen it"}
                </small>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={act.isPending}
                onClick={() => {
                  setActing(null);
                  act.mutate([() => api.delete(`/admin/path-status/${c.id}`)], {
                    onSuccess: () =>
                      toast({
                        message: "Path reopened. Routes can use it again.",
                        action: {
                          label: "Undo",
                          onClick: () =>
                            act.mutate(
                              [
                                () =>
                                  api.post("/admin/path-status", {
                                    edge_a: c.edge_a,
                                    edge_b: c.edge_b,
                                    state: c.state,
                                    note: c.note,
                                    reopens_at: c.reopens_at,
                                  }),
                              ],
                              { onSuccess: () => toast("Path closed again.") },
                            ),
                        },
                      }),
                  });
                }}
              >
                <RotateCcw size={14} /> Reopen now
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="list-tools">
        <div className="filter-chips" role="group" aria-label="Filter reports">
          {views.map(([value, label]) => (
            <button
              key={value}
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {label} <span>{counts[value]}</span>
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
      {act.isError && acting === null && <StateBox error={act.error} />}

      {view === "todo" ? (
        !open.length && query.trim() ? (
          <NoMatches query={query} onClear={() => setQuery("")} />
        ) : !open.length ? (
          <div className="reports-empty">
            <CheckCircle2 size={28} />
            <strong>Nothing to do</strong>
            <span>
              New reports from students and visitors will appear here.
            </span>
          </div>
        ) : (
          groups.flatMap((group) =>
            group.map((r) => {
              const isPath = r.kind === "path";
              const place = places.find((p) => p.id === r.location_id);
              const others = group.filter((o) => o.id !== r.id);
              const answer = (status: string, note: string) => [
                () =>
                  api.put(`/admin/reports/${r.id}`, {
                    status,
                    resolution_note: note,
                  }),
              ];
              const told =
                group.length === 1
                  ? "the reporter was told."
                  : `all ${group.length} reporters were told.`;
              const closePath = (state: string) =>
                run(
                  (state === "closed"
                    ? "Path closed. Routes now go around it, and "
                    : "Path marked not step-free, and ") + told,
                  [
                    () =>
                      api.post("/admin/path-status", {
                        edge_a: r.edge_a,
                        edge_b: r.edge_b,
                        state,
                        report_id: r.id,
                        reopens_at:
                          timing === r.id ? toCampusIso(reopenAt) : null,
                      }),
                  ],
                  r.id,
                );
              const reviewing = r.status === "reviewing";
              return (
                <article
                  className={
                    "admin-report compact-admin" +
                    (others.length ? " related" : "")
                  }
                  key={r.id}
                  data-problem={problemKey(r)}
                >
                  <header>
                    <span className={"report-card-icon " + r.kind} aria-hidden>
                      {isPath ? (
                        <Construction size={17} />
                      ) : (
                        <MapPin size={17} />
                      )}
                    </span>
                    <div className="report-card-title">
                      <h3>{reportTitle(r)}</h3>
                      <small>
                        {isPath &&
                          r.connection_label &&
                          `${r.connection_label} · `}
                        {reporter(r.author)} · {ago(r.created_at)} · #{r.id}
                      </small>
                    </div>
                    <span
                      className={
                        "report-status " + (reviewing ? "reviewing" : "new")
                      }
                    >
                      {reviewing ? "Under review" : "New"}
                    </span>
                    <ReportMenu
                      items={[
                        ...(!reviewing
                          ? [
                              {
                                label: "Mark as under review",
                                onSelect: () =>
                                  run(
                                    "Marked as under review. The reporter can see it.",
                                    answer("reviewing", r.resolution_note),
                                    r.id,
                                  ),
                              },
                            ]
                          : []),
                        {
                          label: "Reply or decline…",
                          onSelect: () => {
                            setReplying(r.id);
                            setReply("");
                          },
                        },
                      ]}
                    />
                  </header>
                  <div className="admin-report-body">
                    <p className="report-said">“{r.message}”</p>
                    {r.route && (
                      <small className="muted">On the route {r.route}</small>
                    )}
                    {!!others.length && (
                      <p className="report-related">
                        <Link2 size={13} aria-hidden /> Also reported in{" "}
                        {others.map((o) => `#${o.id}`).join(", ")}. Acting here
                        answers all of them.
                      </p>
                    )}
                    {act.isError && acting === r.id && (
                      <div role="alert" className="error-box">
                        {errorMessage(act.error)}
                      </div>
                    )}
                    {replying === r.id ? (
                      <div className="reply-box">
                        <Field
                          label="Message to the reporter"
                          count={[reply.length, 1000]}
                        >
                          {(props) => (
                            <textarea
                              {...props}
                              autoFocus
                              maxLength={1000}
                              value={reply}
                              placeholder="e.g. We checked, and the hours shown are correct."
                              onChange={(e) => setReply(e.target.value)}
                            />
                          )}
                        </Field>
                        <div className="row-actions start">
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={act.isPending || !reply.trim()}
                            onClick={() =>
                              run(
                                "Report declined, and the reporter was told why.",
                                answer("rejected", reply),
                                r.id,
                              )
                            }
                          >
                            Decline with this message
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={act.isPending || !reply.trim()}
                            onClick={() =>
                              run(
                                "Message sent. The report stays open.",
                                answer("reviewing", reply),
                                r.id,
                              )
                            }
                          >
                            Send and keep open
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setReplying(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="admin-report-actions">
                        {isPath ? (
                          <>
                            <Button
                              size="sm"
                              disabled={act.isPending}
                              title="Every route goes around it"
                              onClick={() => closePath("closed")}
                            >
                              <Ban size={14} aria-hidden /> Close path
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={act.isPending}
                              title="Only routes that avoid stairs go around it"
                              onClick={() => closePath("not_step_free")}
                            >
                              Mark not step-free
                            </Button>
                            {timing !== r.id && (
                              <button
                                className="link-button"
                                onClick={() => {
                                  setTiming(r.id);
                                  setReopenAt("");
                                }}
                              >
                                Reopen automatically…
                              </button>
                            )}
                          </>
                        ) : (
                          <Button
                            size="sm"
                            disabled={act.isPending || !place}
                            onClick={() => place && onFix(r, place)}
                          >
                            <Pencil size={14} aria-hidden /> Fix the details
                          </Button>
                        )}
                      </div>
                    )}
                    {isPath && timing === r.id && replying !== r.id && (
                      <Field
                        className="reopen-field"
                        label="Reopen automatically on"
                        hint="Almaty time. Then choose Close path or Mark not step-free."
                      >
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
                  </div>
                </article>
              );
            }),
          )
        )
      ) : (
        (() => {
          const shown = reports.filter(
            (r) => view === "all" || r.status === view,
          );
          if (!shown.length && query.trim())
            return <NoMatches query={query} onClear={() => setQuery("")} />;
          if (!shown.length)
            return (
              <div className="reports-empty">
                <strong>No reports here</strong>
              </div>
            );
          return shown.map((r) => (
            <article className="admin-report compact-admin done" key={r.id}>
              <header>
                <span className={"report-card-icon " + r.kind} aria-hidden>
                  {r.kind === "path" ? (
                    <Construction size={17} />
                  ) : (
                    <MapPin size={17} />
                  )}
                </span>
                <div className="report-card-title">
                  <h3>{reportTitle(r)}</h3>
                  <small>
                    {r.kind === "path" &&
                      r.connection_label &&
                      `${r.connection_label} · `}
                    {reporter(r.author)} · {localTime(r.created_at)} · #{r.id}
                  </small>
                </div>
                <span className={"report-status " + r.status}>
                  {r.status === "rejected"
                    ? "Declined"
                    : reportStatusLabel(r.status)}
                </span>
              </header>
              <div className="admin-report-body">
                {r.resolution_note && (
                  <p className="report-reply-line">
                    <span>Your answer:</span> {r.resolution_note}
                  </p>
                )}
                <p className="report-said">“{r.message}”</p>
                {r.status === "withdrawn" && (
                  <small className="muted">
                    The reporter withdrew this report.
                  </small>
                )}
                {r.path_status && (
                  <small className="muted">
                    {r.path_status.state === "closed"
                      ? "Closed right now."
                      : "Not step-free right now."}{" "}
                    Reopen it under “Closed paths right now”.
                  </small>
                )}
              </div>
            </article>
          ));
        })()
      )}
    </section>
  );
}

/** The less common actions on a report, kept out of the way. */
function ReportMenu({
  items,
}: {
  items: { label: string; onSelect: () => void }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="icon-button report-more-button"
          aria-label="More actions"
        >
          <MoreHorizontal size={18} aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="menu-popover neutral"
          align="end"
          sideOffset={4}
          role="menu"
        >
          {items.map((item, i) => (
            <button
              type="button"
              role="menuitem"
              key={item.label}
              autoFocus={i === 0}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
