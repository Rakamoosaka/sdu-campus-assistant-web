import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Bookmark,
  Check,
  ChevronRight,
  Clock,
  Construction,
  Flag,
  History,
  MapPin,
  Plus,
  Send,
  Sparkles,
  UserRound,
} from "lucide-react";
import { Button } from "./components/ui/button";
import { Dialog } from "./components/ui/dialog";
import { StateBox } from "./MapWorkspace";
import { features } from "./features";
import { Field, useErrors } from "./lib/form";
import { useToast } from "./components/Toaster";
import { EmptyState } from "./components/EmptyState";
import { Insights } from "./components/Insights";
import { matches, NoMatches, SearchField } from "./components/SearchField";
import { AdminReports } from "./components/AdminReports";
import { Timetable } from "./components/Timetable";
import { MyReportCard, reportTitle } from "./components/MyReportCard";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ChatHistory, CHATS_KEY, fetchChats } from "./components/ChatHistory";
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
  type SavedChat,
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
/** Every page starts the same way: the title, an optional line under it, and an optional button. */
export function PageIntro({
  title,
  children,
  action,
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-intro">
      <div>
        <h1>{title}</h1>
        {children && <p>{children}</p>}
      </div>
      {action}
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
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const chatId = params.get("chat") || undefined;
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [showChats, setShowChats] = useState(false);
  const status = useQuery({
    queryKey: ["assistant-status"],
    queryFn: () =>
      get<{ configured: boolean; model: string | null }>("/assistant/status"),
  });
  const [text, setText] = useState(""),
    [messages, setMessages] = useState<{ user?: string; reply?: Answer }[]>([]);
  // The open chat lives in the address (?chat=…), so a refresh or the back button brings it back.
  const saved = useQuery({
    queryKey: ["assistant-chat", chatId],
    queryFn: () => get<SavedChat>(`/assistant/chats/${chatId}`),
    enabled: !!chatId && chatId !== conversationId,
    retry: false,
  });
  // Leaving a chat through the address (Back, or another chat) clears the screen. A chat's first
  // answer only adds the ID to the address, which must not clear it. Runs before the load below.
  const lastChat = useRef(chatId);
  useEffect(() => {
    if (lastChat.current && lastChat.current !== chatId) {
      setConversationId(undefined);
      setMessages([]);
    }
    lastChat.current = chatId;
  }, [chatId]);
  useEffect(() => {
    if (saved.data && saved.data.id === chatId) {
      setMessages(saved.data.messages);
      setConversationId(saved.data.id);
    }
  }, [saved.data, chatId]);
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
      if (data.conversation_id && data.conversation_id !== chatId)
        setParams({ chat: data.conversation_id }, { replace: true });
      client.invalidateQueries({ queryKey: CHATS_KEY });
    },
  });
  function ask(question: string) {
    if (!question.trim()) return;
    setMessages((m) => [...m, { user: question }]);
    setText("");
    send.mutate({ question });
  }
  function startNew() {
    setConversationId(undefined);
    setMessages([]);
    setText("");
    send.reset();
    setShowChats(false);
    if (chatId) setParams({});
  }
  function openChat(id: string) {
    setShowChats(false);
    if (id === conversationId) return;
    send.reset();
    setConversationId(undefined);
    setMessages([]);
    setParams({ chat: id });
  }
  // The list only takes room once there is something in it: until then the chat keeps the full width.
  const chats = useQuery({ queryKey: CHATS_KEY, queryFn: fetchChats });
  const hasChats = !!chats.data?.length;
  useEffect(() => {
    if (!hasChats) setShowChats(false);
  }, [hasChats]);
  const history = (
    <ChatHistory
      current={conversationId}
      onOpen={openChat}
      onDeleted={(id) => id === conversationId && startNew()}
    />
  );
  return (
    <div className="content-page assistant-page">
      <PageIntro
        title="Assistant"
        action={
          <div className="assistant-actions">
            {hasChats && (
              <Button
                variant="outline"
                size="sm"
                className="chats-button"
                onClick={() => setShowChats(true)}
              >
                <History size={15} aria-hidden /> Chats
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={send.isPending}
              onClick={startNew}
            >
              <Plus size={15} aria-hidden /> New chat
            </Button>
          </div>
        }
      />
      <Dialog
        open={showChats}
        onOpenChange={setShowChats}
        title="Recent chats"
        description="Open a chat to read it again and carry on. Chats are kept for 30 days."
      >
        {history}
      </Dialog>
      <div className="assistant-layout">
        <section className={"chat-panel" + (hasChats ? " with-history" : "")}>
          {hasChats && <aside className="chat-history-aside">{history}</aside>}
          <div className="chat-main">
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
              {!messages.length && (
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
              )}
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
              {saved.isFetching && <StateBox empty="Opening your chat…" />}
              {saved.isError && !messages.length && (
                <StateBox error={saved.error} />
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
          </div>
        </section>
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
        <EmptyState
          icon={<Bookmark size={22} />}
          title="No saved places yet"
          actions={
            <Button onClick={() => openPlace(1)}>
              <MapPin size={16} /> Open the map
            </Button>
          }
        >
          Open a place on the map and choose Save. You can keep up to five.
        </EmptyState>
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
    <EmptyState
      icon={<UserRound size={22} />}
      title="Sign in to use this"
      actions={
        <Button onClick={onLogin}>
          Log in or create an account <ArrowUpRight size={16} />
        </Button>
      }
    >
      Saved places{features.timetable && ", your timetable"} and your
      preferences are kept with your account.
    </EmptyState>
  );
}
export function AnnouncementsPage({ person, places, openPlace }: Props) {
  return (
    <Announcements person={person} places={places} openPlace={openPlace} />
  );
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
    [view, setView] = useState<"all" | "open" | "closed" | "withdrawn">("all"),
    [reportQuery, setReportQuery] = useState("");
  const toast = useToast();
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
      api
        .post("/reports/me/seen")
        .then(() =>
          qc.setQueryData<Report[]>(["my-reports"], (rows) =>
            rows?.map((r) => ({ ...r, reporter_unread: false })),
          ),
        );
  }, [myReports.data]);
  const withdraw = useMutation({
    mutationFn: (id: number) => api.post(`/reports/${id}/withdraw`),
    onSuccess: () => {
      toast({
        message: "Report withdrawn. You'll find it under Withdrawn.",
        action: { label: "Show", onClick: () => setView("withdrawn") },
      });
      qc.invalidateQueries({ queryKey: ["my-reports"] });
      qc.invalidateQueries({ queryKey: ["path-states"] });
    },
  });
  return (
    <div className="content-page">
      <PageIntro title="My reports" />
      <section className="report-list" aria-label="Your reports">
        {withdraw.isError && <StateBox error={withdraw.error} />}
        {myReports.isError ? (
          <StateBox error={myReports.error} retry={() => myReports.refetch()} />
        ) : myReports.isPending ? (
          <StateBox />
        ) : !myReports.data.length ? (
          <EmptyState
            icon={<Flag size={22} />}
            title="No reports yet"
            actions={
              <Button asChild>
                <Link to="/map">
                  <MapPin size={16} /> Open the map
                </Link>
              </Button>
            }
          >
            Spotted wrong details or a blocked corridor? Open the place on the
            map and choose Report.
          </EmptyState>
        ) : (
          (() => {
            const rows = myReports.data.filter(
              (r) =>
                !reportQuery.trim() ||
                matches(
                  reportQuery,
                  reportTitle(r),
                  r.location_name,
                  r.connection_label,
                  r.message,
                  r.resolution_note,
                  reportStatusLabel(r.status),
                  `#${r.id}`,
                ),
            );
            const open = rows.filter((r) => OPEN_REPORT.includes(r.status));
            const closed = rows.filter(
              (r) =>
                !OPEN_REPORT.includes(r.status) && r.status !== "withdrawn",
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
                ? [
                    ["Open", open],
                    ["Closed", closed],
                  ]
                : view === "open"
                  ? [["Open", open]]
                  : view === "closed"
                    ? [["Closed", closed]]
                    : [["Withdrawn", withdrawn]]
            ) as [string, Report[]][];
            return (
              <>
                <div className="list-tools">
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
                  <SearchField
                    value={reportQuery}
                    onChange={setReportQuery}
                    label="Search your reports"
                    placeholder="Search your reports"
                  />
                </div>
                {sections.every(([, list]) => !list.length) &&
                  (reportQuery.trim() ? (
                    <NoMatches
                      query={reportQuery}
                      onClear={() => setReportQuery("")}
                    />
                  ) : (
                    <EmptyState icon={<Flag size={22} />} title="Nothing here" status />
                  ))}
                {sections
                  .filter(([, rows]) => rows.length)
                  .map(([heading, rows]) => (
                    <div className="report-section" key={heading}>
                      <h2>
                        {heading} <span>{rows.length}</span>
                      </h2>
                      {rows.map((r) => (
                        <MyReportCard
                          key={r.id}
                          report={r}
                          fresh={!!fresh?.includes(r.id)}
                          withdrawing={withdraw.isPending}
                          onWithdraw={() => withdraw.mutate(r.id)}
                        />
                      ))}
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

/** Each part of administration is its own page: /admin/reports, /admin/places and so on. */
const ADMIN_SECTIONS: Record<string, { title: string; intro?: string }> = {
  reports: {
    title: "Reports",
    intro: "Problems people reported from the map, and the paths that are closed right now.",
  },
  places: { title: "Places" },
  announcements: { title: "Announcements" },
  insights: { title: "Insights" },
  users: { title: "Users", intro: "Every account, and the role it has in the app." },
};
export function AdminPage({ places, openPlace }: Props) {
  const qc = useQueryClient();
  const { section = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<Place | null>(null),
    [filter, setFilter] = useState(""),
    [fixing, setFixing] = useState<Report | null>(null);
  const details = useErrors();
  const [people, setPeople] = useState("");
  const adminToast = useToast();
  const setMessage = (message: string) => {
    if (message) adminToast(message);
  };
  useEffect(() => details.reset(), [editing?.id]);
  // Each page loads only what it shows.
  const reports = useQuery({
    queryKey: ["reports"],
    queryFn: () => get<Report[]>("/admin/reports"),
    enabled: section === "reports",
  });
  const closures = useQuery({
    queryKey: ["path-status"],
    queryFn: () => get<PathClosure[]>("/admin/path-status"),
    enabled: section === "reports",
  });
  const users = useQuery({
    queryKey: ["users"],
    queryFn: () => get<Person[]>("/admin/users"),
    enabled: section === "users",
  });
  // A place's editor has its own address (/admin/places?edit=17), so it survives a refresh.
  // It opens only when that value changes, so closing never races the address and reopens it.
  const editParam = section === "places" ? Number(params.get("edit")) : 0;
  const openedFor = useRef(0);
  useEffect(() => {
    if (!editParam) {
      openedFor.current = 0;
      return;
    }
    if (openedFor.current === editParam) return;
    const place = places.find((p) => p.id === editParam);
    if (place) {
      openedFor.current = editParam;
      setEditing(place);
    }
  }, [editParam, places]);
  function closeEditor() {
    setEditing(null);
    setFixing(null);
    if (params.has("edit")) {
      params.delete("edit");
      setParams(params, { replace: true });
    }
  }
  const update = useMutation({
    mutationFn: ({
      url,
      data,
      method = "put",
    }: {
      url: string;
      data?: unknown;
      method?: "put" | "post" | "delete";
      quiet?: boolean;
    }) => (method === "delete" ? api.delete(url) : api[method](url, data)),
    onSuccess: (_, variables) => {
      closeEditor();
      if (!variables.quiet)
        setMessage(
          fixing
            ? "Details saved. The report is resolved and the reporter was told."
            : editing
              ? `${editing.name} saved.`
              : "Changes saved.",
        );
      qc.invalidateQueries();
    },
    onError: (e) => adminToast({ message: errorMessage(e), kind: "error" }),
  });
  function saveLocation(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    const ok = details.check({
      name: !values.name.trim() && "Enter the name.",
      block: !values.block.trim() && "Enter the block.",
      floor: !values.floor.trim() && "Enter the floor.",
      opening_hours:
        !values.opening_hours.trim() && "Enter the hours, or “Not confirmed”.",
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
  const page = ADMIN_SECTIONS[section];
  // The page used to be called People.
  if (section === "people") return <Navigate to="/admin/users" replace />;
  if (!page || (section === "announcements" && !features.announcements))
    return <Navigate to="/admin/reports" replace />;
  return (
    <div className="content-page wide admin-page">
      <PageIntro title={page.title}>
        {section === "places"
          ? `${places.length} places in the campus catalogue. Positions and categories come from the map file.`
          : page.intro}
      </PageIntro>
      {section === "places" && (
        <section className="admin-section">
          <div className="admin-toolbar">
            <input
              placeholder="Filter locations…"
              aria-label="Filter admin locations"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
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
                            openedFor.current = p.id;
                            setParams({ edit: String(p.id) }, { replace: true });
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
      {section === "announcements" && (
        <AdminAnnouncements places={places} onSaved={setMessage} />
      )}
      {section === "reports" &&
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
            openPlace={(id) => openPlace(id)}
          />
        ))}
      {section === "insights" && <Insights places={places} openPlace={openPlace} />}
      {section === "users" && (
        <section className="admin-section">
          {users.isError ? (
            <StateBox error={users.error} retry={() => users.refetch()} />
          ) : users.isPending ? (
            <StateBox />
          ) : (
            <>
              <SearchField
                value={people}
                onChange={setPeople}
                label="Search accounts"
                placeholder="Name or SDU ID"
              />
              {(() => {
                const shown = users.data.filter((u) =>
                  matches(
                    people,
                    u.full_name,
                    u.email?.split("@")[0],
                    roleLabel(u.role),
                  ),
                );
                if (!shown.length)
                  return (
                    <NoMatches query={people} onClear={() => setPeople("")} />
                  );
                return shown.map((u) => (
                  <div className="admin-list-row" key={u.id}>
                    <div>
                      <h3>{u.full_name}</h3>
                      <small>SDU ID {u.email?.split("@")[0] ?? "—"}</small>
                    </div>
                    <select
                      aria-label={`${u.full_name} role`}
                      value={u.role}
                      disabled={update.isPending}
                      onChange={(e) => {
                        const role = e.target.value,
                          before = u.role;
                        update.mutate(
                          {
                            url: `/admin/users/${u.id}/roles`,
                            data: { role },
                            quiet: true,
                          },
                          {
                            onSuccess: () =>
                              adminToast({
                                message: `${u.full_name} is now ${role === "admin" ? "an administrator" : `a ${role}`}.`,
                                action: {
                                  label: "Undo",
                                  onClick: () =>
                                    update.mutate(
                                      {
                                        url: `/admin/users/${u.id}/roles`,
                                        data: { role: before },
                                        quiet: true,
                                      },
                                      {
                                        onSuccess: () =>
                                          adminToast(`${u.full_name} is ${before === "admin" ? "an administrator" : `a ${before}`} again.`),
                                      },
                                    ),
                                },
                              }),
                          },
                        );
                      }}
                    >
                      {["student", "teacher", "admin"].map((r) => (
                        <option value={r} key={r}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  </div>
                ));
              })()}
            </>
          )}
        </section>
      )}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) closeEditor();
        }}
        title={
          fixing
            ? `Fix the details of ${editing?.name}`
            : "Edit location details"
        }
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
            onChange={(e) =>
              details.clear((e.target as unknown as HTMLInputElement).name)
            }
            className="admin-form"
          >
            {fixing && (
              <p className="report-note">
                <strong>Reported (#{fixing.id}):</strong> {fixing.message}
              </p>
            )}
            <Field label="Name" error={details.errors.name}>
              {(props) => (
                <input
                  {...props}
                  name="name"
                  maxLength={120}
                  defaultValue={editing.name}
                />
              )}
            </Field>
            <div className="form-grid">
              <Field label="Block" error={details.errors.block}>
                {(props) => (
                  <input
                    {...props}
                    name="block"
                    maxLength={60}
                    defaultValue={editing.block}
                  />
                )}
              </Field>
              <Field label="Floor label" error={details.errors.floor}>
                {(props) => (
                  <input
                    {...props}
                    name="floor"
                    maxLength={40}
                    defaultValue={editing.floor}
                  />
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
                <input
                  {...props}
                  name="contact"
                  maxLength={200}
                  defaultValue={editing.contact}
                />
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
                  <small className="field-count">Up to 1000 characters</small>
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
