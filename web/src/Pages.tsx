import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronRight,
  Clock,
  Construction,
  Flag,
  MapPin,
  Send,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { StateBox } from "./MapWorkspace";
import { features } from "./features";
import { Field, useErrors } from "./lib/form";
import { AdminReports } from "./components/AdminReports";
import { Timetable } from "./components/Timetable";
import { ReportProgress } from "./components/ReportProgress";
import { Link, useLocation } from "react-router-dom";
import { Announcements } from "./components/Announcements";
import { AdminAnnouncements } from "./components/AdminAnnouncements";

const OPEN_REPORT = ["new", "reviewing"];
import {
  api,
  get,
  errorMessage,
  localTime,
  type Person,
  type Place,
  type Answer,
  type Report,
  type PathResult,
  type PathClosure,
  STEP_FREE_STATES,
  reportStatusLabel,
} from "./lib/api";
interface Props {
  person: Person;
  places: Place[];
  openPlace: (id: number, route?: PathResult) => void;
  onLogin: () => void;
}
export function PageIntro({
  title,
  children,
}: {
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-intro">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </div>
  );
}
export function PlaceActions({
  place,
  openPlace,
}: {
  place: Place;
  openPlace: (id: number, route?: PathResult) => void;
}) {
  return (
    <Button variant="outline" size="sm" onClick={() => openPlace(place.id)}>
      <MapPin size={14} /> {place.name}
      <ArrowUpRight size={14} />
    </Button>
  );
}
export function AssistantPage({ person, openPlace }: Props) {
  const [conversationId, setConversationId] = useState<string | undefined>();
  const status = useQuery({
    queryKey: ["assistant-status"],
    queryFn: () =>
      get<{ configured: boolean; model: string | null }>("/assistant/status"),
  });
  const [text, setText] = useState(""),
    [messages, setMessages] = useState<{ user?: string; reply?: Answer }[]>([]);
  const send = useMutation({
    mutationFn: (body: {
      question?: string;
      context_id?: string;
      selection_id?: number;
    }) =>
      api
        .post<Answer>(
          "/assistant/query",
          { ...body, conversation_id: conversationId },
          { timeout: 95000 },
        )
        .then((r) => r.data),
    onSuccess: (data) => {
      setConversationId(data.conversation_id);
      setMessages((m) => [...m, { reply: data }]);
    },
  });
  function ask(question: string) {
    if (!question.trim()) return;
    setMessages((m) => [...m, { user: question }]);
    setText("");
    send.mutate({ question });
  }
  return (
    <div className="content-page assistant-page">
      <PageIntro title="Assistant" />
      <div className="assistant-toolbar">
        <Button
          variant="ghost"
          size="sm"
          disabled={send.isPending}
          onClick={() => {
            setConversationId(undefined);
            setMessages([]);
            setText("");
            send.reset();
          }}
        >
          New chat
        </Button>
      </div>
      <div className="assistant-layout">
        <section className="chat-panel">
          <div className="assistant-welcome">
            <span className="assistant-emblem">
              <Sparkles size={26} />
            </span>
            <h2>
              Hi{" "}
              {person.role === "guest"
                ? "there"
                : person.full_name?.split(" ")[0] || person.name}
              . Where can I help you go?
            </h2>
            <div className="prompt-chips">
              {[
                "Where is D201?",
                "I feel sick",
                "Where can I print?",
                ...(features.timetable ? ["Where is my next class?"] : []),
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => ask(q)}
                  disabled={send.isPending}
                >
                  {q}
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          </div>
          <div className="messages" aria-live="polite">
            {messages.map((message, i) =>
              message.user ? (
                <div className="user-message" key={i}>
                  {message.user}
                </div>
              ) : (
                <div className="assistant-message" key={i}>
                  <span className="mini-spark">
                    <Sparkles size={16} />
                  </span>
                  <div>
                    <p>{message.reply?.answer}</p>
                    <small className="answer-source">
                      {message.reply?.engine === "openrouter"
                        ? "DeepSeek · grounded campus tools"
                        : "Campus catalogue"}
                      {message.reply?.fallback_reason
                        ? " · AI unavailable; basic fallback used"
                        : ""}
                    </small>
                    {message.reply?.route && message.reply.location ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          openPlace(
                            message.reply!.location!.id,
                            message.reply!.route,
                          )
                        }
                      >
                        Open route on map <ArrowUpRight size={14} />
                      </Button>
                    ) : (
                      message.reply?.location && (
                        <PlaceActions
                          place={message.reply.location}
                          openPlace={openPlace}
                        />
                      )
                    )}
                    {message.reply?.locations
                      ?.filter((p) => p.id !== message.reply?.location?.id)
                      .map((p) => (
                        <PlaceActions
                          key={p.id}
                          place={p}
                          openPlace={openPlace}
                        />
                      ))}
                    <div className="choice-list">
                      {message.reply?.choices.map((p) => (
                        <Button
                          key={p.id}
                          variant="outline"
                          size="sm"
                          disabled={send.isPending}
                          onClick={() => {
                            setMessages((m) => [
                              ...m,
                              { user: p.name + " · " + p.floor },
                            ]);
                            send.mutate({
                              context_id: message.reply?.context_id,
                              selection_id: p.id,
                            });
                          }}
                        >
                          {p.name} · {p.floor}
                          <ChevronRight size={13} />
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              ),
            )}
            {send.isPending && (
              <StateBox
                empty={
                  status.data?.configured
                    ? "Checking campus data with DeepSeek…"
                    : "Checking the campus catalogue…"
                }
              />
            )}
            {send.isError && (
              <StateBox error={send.error} retry={() => send.reset()} />
            )}
          </div>
          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault();
              ask(text);
            }}
          >
            <input
              aria-label="Ask the campus assistant"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={500}
              placeholder="Ask a campus question…"
            />
            <Button
              size="icon"
              type="submit"
              aria-label="Send question"
              disabled={send.isPending || !text.trim()}
            >
              <Send size={18} />
            </Button>
          </form>
        </section>
        <aside className="context-card">
          <span className="eyebrow">GOOD TO KNOW</span>
          <h3>Grounded in campus data.</h3>
          <p>
            {status.data?.configured
              ? `DeepSeek interprets your question using your stored profile, saved places, preferences, ${features.timetable ? "timetable, " : ""}reports and campus tools. Basic assistance remains available if AI is unavailable.`
              : "This assistant finds catalogue matches and helps you choose when a request is ambiguous. No AI key is configured on this server."}
          </p>
          <hr />
          <p>
            Room layouts and routes are schematic. Hours, contacts and
            accessibility may be unconfirmed.
          </p>
        </aside>
      </div>
    </div>
  );
}
export function SavedPage({
  person,
  openPlace,
  onLogin,
  favorites,
  onSave,
  pending,
}: {
  person: Person;
  openPlace: (id: number, route?: PathResult) => void;
  onLogin: () => void;
  favorites: Place[];
  onSave: (p: Place) => void;
  pending: boolean;
}) {
  return (
    <div className="content-page">
      <PageIntro title="Saved places">
        {person.role !== "guest" && `${favorites.length} of 5 saved`}
      </PageIntro>
      {person.role === "guest" ? (
        <LoginPrompt onLogin={onLogin} />
      ) : favorites.length === 0 ? (
        <div className="empty-card">
          <Bookmark size={32} />
          <h2>Your campus shortcuts start here.</h2>
          <p>Explore the map and save up to five places you visit often.</p>
          <Button onClick={() => openPlace(1)}>
            Explore campus <ArrowUpRight size={16} />
          </Button>
        </div>
      ) : (
        <div className="cards-grid">
          {favorites.map((p) => (
            <article className="place-card" key={p.id}>
              <span className="location-icon">
                <MapPin size={23} />
              </span>
              <span className="category-tag">{p.category}</span>
              <h2>{p.name}</h2>
              <p>
                {p.block} · {p.floor}
              </p>
              <div className="card-actions">
                <Button variant="outline" onClick={() => openPlace(p.id)}>
                  Open on map
                  <ArrowUpRight size={15} />
                </Button>
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => onSave(p)}
                >
                  Remove
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
export function LoginPrompt({ onLogin }: { onLogin: () => void }) {
  return (
    <div className="empty-card">
      <UserRound size={30} />
      <h2>Make campus yours.</h2>
      <p>
        Sign in for saved places
        {features.timetable && ", personal schedules"} and account preferences.
      </p>
      <Button onClick={onLogin}>
        Log in or create an account
        <ArrowUpRight size={16} />
      </Button>
    </div>
  );
}
export function AnnouncementsPage({ person, places, openPlace }: Props) {
  return <Announcements person={person} places={places} openPlace={openPlace} />;
}
export function SchedulePage({ person, onLogin, openPlace, places }: Props) {
  return (
    <div className="content-page">
      <PageIntro
        title={person.role === "teacher" ? "Teaching schedule" : "Timetable"}
      />
      {person.role === "guest" ? (
        <LoginPrompt onLogin={onLogin} />
      ) : (
        <Timetable person={person} places={places} openPlace={openPlace} />
      )}
    </div>
  );
}
export function MyReportsPage({ person }: Props) {
  const qc = useQueryClient();
  const [fresh, setFresh] = useState<number[] | null>(null),
    [confirmWithdraw, setConfirmWithdraw] = useState<number | null>(null),
    [view, setView] = useState<"all" | "open" | "closed" | "withdrawn">("all"),
    [withdrawnNote, setWithdrawnNote] = useState(false);
  const myReports = useQuery({
    queryKey: ["my-reports"],
    queryFn: () => get<Report[]>("/reports/me"),
  });
  useEffect(() => {
    // Remember which reports were new on arrival, then clear the sidebar badge.
    if (!myReports.data || fresh !== null) return;
    const unread = myReports.data.filter((r) => r.reporter_unread);
    setFresh(unread.map((r) => r.id));
    if (unread.length)
      api.post("/reports/me/seen").then(() =>
        qc.setQueryData<Report[]>(["my-reports"], (rows) =>
          rows?.map((r) => ({ ...r, reporter_unread: false })),
        ),
      );
  }, [myReports.data]);
  const withdraw = useMutation({
    mutationFn: (id: number) => api.post(`/reports/${id}/withdraw`),
    onSuccess: () => {
      setConfirmWithdraw(null);
      setWithdrawnNote(true);
      qc.invalidateQueries({ queryKey: ["my-reports"] });
      qc.invalidateQueries({ queryKey: ["path-states"] });
    },
  });
  return (
    <div className="content-page narrow">
      <PageIntro title="My reports" />
      <section className="report-list" aria-label="Your reports">
        {withdraw.isError && <StateBox error={withdraw.error} />}
        {withdrawnNote && (
          <p role="status" className="success-text">
            <Check size={16} /> Report withdrawn. You'll find it under Withdrawn.
          </p>
        )}
        {myReports.isError ? (
          <StateBox
            error={myReports.error}
            retry={() => myReports.refetch()}
          />
        ) : myReports.isPending ? (
          <StateBox />
        ) : !myReports.data.length ? (
          <div className="reports-empty-state">
            <span className="reports-empty-icon">
              <Flag size={22} />
            </span>
            <strong>No reports yet</strong>
            <span>
              Spotted wrong details or a blocked corridor? Open the place on
              the map and choose Report.
            </span>
            <Button asChild>
              <Link to="/map">
                <MapPin size={16} /> Open the map
              </Link>
            </Button>
          </div>
        ) : (
          (() => {
            const rows = myReports.data;
            const open = rows.filter((r) => OPEN_REPORT.includes(r.status));
            const closed = rows.filter(
              (r) => !OPEN_REPORT.includes(r.status) && r.status !== "withdrawn",
            );
            const withdrawn = rows.filter((r) => r.status === "withdrawn");
            const views = [
              ["all", "All", open.length + closed.length],
              ["open", "Open", open.length],
              ["closed", "Closed", closed.length],
              ["withdrawn", "Withdrawn", withdrawn.length],
            ] as const;
            const sections = (
              view === "all"
                ? [["Open", open], ["Closed", closed]]
                : view === "open"
                  ? [["Open", open]]
                  : view === "closed"
                    ? [["Closed", closed]]
                    : [["Withdrawn", withdrawn]]
            ) as [string, Report[]][];
            return (
              <>
                <div
                  className="filter-chips"
                  role="group"
                  aria-label="Filter your reports"
                >
                  {views.map(([value, label, count]) => (
                    <button
                      key={value}
                      aria-pressed={view === value}
                      onClick={() => setView(value)}
                    >
                      {label} <span>{count}</span>
                    </button>
                  ))}
                </div>
                {sections.every(([, list]) => !list.length) && (
                  <p className="report-guest-note">Nothing here.</p>
                )}
                {sections
            .filter(([, rows]) => rows.length)
            .map(([heading, rows]) => (
              <div className="report-section" key={heading}>
                <h2>
                  {heading} <span>{rows.length}</span>
                </h2>
                {rows.map((r) => {
                  const isPath = r.kind === "path";
                  const isFresh = fresh?.includes(r.id);
                  return (
                    <article
                      className={"report-card" + (isFresh ? " fresh" : "")}
                      key={r.id}
                    >
                      <header>
                        <span className={"report-card-icon " + r.kind}>
                          {isPath ? <Construction size={17} /> : <MapPin size={17} />}
                        </span>
                        <div className="report-card-title">
                          <h3>
                            {(isPath ? r.connection_label : r.location_name) ||
                              "Campus"}
                          </h3>
                          <small>
                            {isPath ? "Blocked path" : "Place information"} · #
                            {r.id} · Sent {localTime(r.created_at)}
                          </small>
                        </div>
                        {isFresh && <span className="new-tag">New update</span>}
                        <span className={"report-status " + r.status}>
                          {reportStatusLabel(r.status)}
                        </span>
                      </header>
                      <blockquote className="report-card-message">
                        <span>You wrote</span>
                        {r.message}
                      </blockquote>
                      <ReportProgress status={r.status} />
                      {r.resolution_note && (
                        <div className="report-reply">
                          <span>
                            Campus team
                            {r.updated_at && ` · ${localTime(r.updated_at)}`}
                          </span>
                          <p>{r.resolution_note}</p>
                        </div>
                      )}
                      {r.path_status && (
                        <p className="report-path-state">
                          <Construction size={14} />
                          {r.path_status.state === "closed"
                            ? "Routes currently go around this path"
                            : "Step-free routes currently avoid this path"}
                          {r.path_status.reopens_at
                            ? ` until ${localTime(r.path_status.reopens_at)}.`
                            : "."}
                        </p>
                      )}
                      {r.status === "withdrawn" && (
                        <p className="report-path-state">You withdrew this report.</p>
                      )}
                      {OPEN_REPORT.includes(r.status) && (
                        <footer>
                          {confirmWithdraw === r.id ? (
                            <>
                              <span>Withdraw this report?</span>
                              <Button
                                size="sm"
                                variant="destructive"
                                disabled={withdraw.isPending}
                                onClick={() => withdraw.mutate(r.id)}
                              >
                                Withdraw report
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setConfirmWithdraw(null)}
                              >
                                Keep it
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirmWithdraw(r.id)}
                            >
                              Withdraw
                            </Button>
                          )}
                        </footer>
                      )}
                    </article>
                  );
                })}
              </div>
            ))}
              </>
            );
          })()
        )}
        {person.role === "guest" && !!myReports.data?.length && (
          <p className="report-guest-note">
            You're using guest mode. Sign in on this device and these reports
            move to your account, so you can keep following them.
          </p>
        )}
      </section>
    </div>
  );
}
export function initials(person: Person) {
  return (person.full_name || person.name || "Guest")
    .split(" ")
    .slice(0, 2)
    .map((x) => x[0])
    .join("")
    .toUpperCase();
}
export function roleLabel(role: string) {
  return (
    (
      {
        admin: "Administrator",
        student: "Student",
        teacher: "Teacher",
        guest: "Guest",
      } as Record<string, string>
    )[role] || role
  );
}

export function AdminPage({ places }: Props) {
  const qc = useQueryClient();
  const [tab, setTab] = useState<string>(useLocation().state?.tab ?? "Locations"),
    [editing, setEditing] = useState<Place | null>(null),
    [message, setMessage] = useState(""),
    [filter, setFilter] = useState(""),
    [fixing, setFixing] = useState<Report | null>(null);
  const details = useErrors();
  useEffect(() => details.reset(), [editing?.id]);
  const analytics = useQuery({
    queryKey: ["analytics"],
    queryFn: () =>
      get<{ query: string; count: number }[]>(
        "/admin/analytics/popular-searches",
      ),
  });
  const reports = useQuery({
    queryKey: ["reports"],
    queryFn: () => get<Report[]>("/admin/reports"),
  });
  const closures = useQuery({
    queryKey: ["path-status"],
    queryFn: () => get<PathClosure[]>("/admin/path-status"),
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => get<Person[]>("/admin/users"),
  });
  const update = useMutation({
    mutationFn: ({
      url,
      data,
      method = "put",
    }: {
      url: string;
      data?: unknown;
      method?: "put" | "post" | "delete";
    }) => (method === "delete" ? api.delete(url) : api[method](url, data)),
    onSuccess: () => {
      setEditing(null);
      setFixing(null);
      setMessage(
        fixing
          ? "Details saved. The report is resolved and the reporter was told."
          : "Changes saved to the database.",
      );
      qc.invalidateQueries();
    },
    onError: () => setMessage(""),
  });
  function saveLocation(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const ok = details.check({
      name: !values.name.trim() && "Enter the name.",
      block: !values.block.trim() && "Enter the block.",
      floor: !values.floor.trim() && "Enter the floor.",
      opening_hours: !values.opening_hours.trim() && "Enter the hours, or “Not confirmed”.",
      contact: !values.contact.trim() && "Enter a contact, or “Not confirmed”.",
    });
    if (!ok) return;
    update.mutate({
      url: `/admin/locations/${editing.id}`,
      data: {
        ...values,
        report_id: fixing?.id ?? null,
      },
    });
  }
  return (
    <div className="content-page">
      <PageIntro title="Administration" />
      <div className="admin-stats">
        <div>
          <span>Catalogue locations</span>
          <strong>{places.length}</strong>
        </div>
        <div>
          <span>Submitted reports</span>
          <strong>{reports.data?.length ?? "—"}</strong>
        </div>
        <div>
          <span>Registered accounts</span>
          <strong>{users.data?.length ?? "—"}</strong>
        </div>
        <div>
          <span>Logged searches</span>
          <strong>
            {analytics.data?.reduce((total, a) => total + a.count, 0) ?? "—"}
          </strong>
        </div>
      </div>
      <div className="admin-tabs">
        {[
          "Locations",
          ...(features.announcements ? ["Announcements"] : []),
          "Reports",
          "Search analytics",
          "Roles",
        ].map(
          (t) => (
            <button
              className={tab === t ? "selected" : ""}
              key={t}
              onClick={() => {
                setTab(t);
                setMessage("");
                update.reset();
              }}
            >
              {t}
            </button>
          ),
        )}
      </div>
      {message && (
        <p role="status" className="success-text">
          <Check size={16} />
          {message}
        </p>
      )}
      {update.isError && <StateBox error={update.error} />}
      {tab === "Locations" && (
        <section className="admin-section">
          <div className="admin-toolbar">
            <input
              placeholder="Filter locations…"
              aria-label="Filter admin locations"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <p className="muted">
            Positions and categories come from the map file.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Location</th>
                  <th>Category</th>
                  <th>Position</th>
                  <th>Hours</th>
                  <th>Step-free</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {places
                  .filter((p) =>
                    (p.name + " " + p.block)
                      .toLowerCase()
                      .includes(filter.toLowerCase()),
                  )
                  .map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong>
                        <small>{p.block}</small>
                      </td>
                      <td>{p.category}</td>
                      <td>{p.floor}</td>
                      <td>{p.opening_hours}</td>
                      <td>{p.step_free_access || "Not verified"}</td>
                      <td>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(p);
                            update.reset();
                          }}
                        >
                          Edit <ArrowUpRight size={13} />
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === "Announcements" && features.announcements && (
        <AdminAnnouncements places={places} onSaved={setMessage} />
      )}
      {tab === "Reports" &&
        (reports.isError || closures.isError ? (
          <StateBox
            error={reports.error || closures.error}
            retry={() => {
              reports.refetch();
              closures.refetch();
            }}
          />
        ) : reports.isPending || closures.isPending ? (
          <StateBox />
        ) : (
          <AdminReports
            reports={reports.data}
            closures={closures.data}
            places={places}
            onFix={(report, place) => {
              setFixing(report);
              setEditing(place);
              setMessage("");
              update.reset();
            }}
            onSaved={setMessage}
          />
        ))}
      {tab === "Search analytics" && (
        <section className="admin-section">
          <h2>Top searches</h2>
          {analytics.isError ? (
            <StateBox
              error={analytics.error}
              retry={() => analytics.refetch()}
            />
          ) : analytics.isPending ? (
            <StateBox />
          ) : !analytics.data.length ? (
            <StateBox empty="No searches have been logged yet." />
          ) : (
            analytics.data.map((a) => (
              <div className="analytics-row" key={a.query}>
                <span>{a.query}</span>
                <div
                  style={{
                    width:
                      Math.max(
                        1,
                        (a.count /
                          Math.max(...analytics.data.map((x) => x.count))) *
                          50,
                      ) + "%",
                  }}
                />
                <strong>{a.count}</strong>
              </div>
            ))
          )}
        </section>
      )}
      {tab === "Roles" && (
        <section className="admin-section">
          {users.isError ? (
            <StateBox error={users.error} retry={() => users.refetch()} />
          ) : users.isPending ? (
            <StateBox />
          ) : (
            users.data.map((u) => (
              <div className="admin-list-row" key={u.id}>
                <div>
                  <h3>{u.full_name}</h3>
                  <small>Account #{u.id}</small>
                </div>
                <select
                  aria-label={`${u.full_name} role`}
                  value={u.role}
                  disabled={update.isPending}
                  onChange={(e) =>
                    update.mutate({
                      url: `/admin/users/${u.id}/roles`,
                      data: { role: e.target.value },
                    })
                  }
                >
                  {["student", "teacher", "admin"].map((r) => (
                    <option value={r} key={r}>
                      {roleLabel(r)}
                    </option>
                  ))}
                </select>
              </div>
            ))
          )}
        </section>
      )}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
            setFixing(null);
          }
        }}
        title={fixing ? `Fix the details of ${editing?.name}` : "Edit location details"}
        description={
          editing
            ? `${editing.category} · ${editing.floor}. Category, map position and route connections come from the campus map file.`
            : undefined
        }
      >
        {editing && (
          <form
            key={editing.id}
            ref={details.form}
            noValidate
            onSubmit={saveLocation}
            onChange={(e) => details.clear((e.target as unknown as HTMLInputElement).name)}
            className="admin-form"
          >
            {fixing && (
              <p className="report-note">
                <strong>Reported (#{fixing.id}):</strong> {fixing.message}
              </p>
            )}
            <Field label="Name" error={details.errors.name}>
              {(props) => (
                <input {...props} name="name" maxLength={120} defaultValue={editing.name} />
              )}
            </Field>
            <div className="form-grid">
              <Field label="Block" error={details.errors.block}>
                {(props) => (
                  <input {...props} name="block" maxLength={60} defaultValue={editing.block} />
                )}
              </Field>
              <Field label="Floor label" error={details.errors.floor}>
                {(props) => (
                  <input {...props} name="floor" maxLength={40} defaultValue={editing.floor} />
                )}
              </Field>
              <Field label="Step-free access">
                {(props) => (
                  <select
                    {...props}
                    name="step_free_access"
                    defaultValue={editing.step_free_access || "Not verified"}
                  >
                    {STEP_FREE_STATES.map((state) => (
                      <option key={state}>{state}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Search aliases" optional>
                {(props) => (
                  <input
                    {...props}
                    name="aliases"
                    maxLength={1000}
                    placeholder="Comma-separated, e.g. books, reading room"
                    defaultValue={editing.aliases
                      .split(",")
                      .filter((alias) => !alias.startsWith("["))
                      .join(", ")}
                  />
                )}
              </Field>
            </div>
            <Field label="Opening hours" error={details.errors.opening_hours}>
              {(props) => (
                <input
                  {...props}
                  name="opening_hours"
                  maxLength={200}
                  defaultValue={editing.opening_hours}
                />
              )}
            </Field>
            <Field label="Contact" error={details.errors.contact}>
              {(props) => (
                <input {...props} name="contact" maxLength={200} defaultValue={editing.contact} />
              )}
            </Field>
            {fixing && (
              <>
                <label>
                  Message to the reporter
                  <textarea
                    name="resolution_note"
                    maxLength={1000}
                    defaultValue={`We updated the details for ${editing.name}. Thanks for reporting it!`}
                  />
                </label>
              </>
            )}
            {update.isError && <StateBox error={update.error} />}
            <Button type="submit" disabled={update.isPending}>
              {fixing ? "Save and resolve report" : "Save details"}
            </Button>
          </form>
        )}
      </Dialog>
    </div>
  );
}
