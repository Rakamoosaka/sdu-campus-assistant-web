import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  Eye,
  MapPin,
  Megaphone,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Send,
  Square,
  Trash2,
} from "lucide-react";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { EventTime, NewsCard } from "./NewsCard";
import { StateBox } from "../MapWorkspace";
import {
  ago,
  almatyInputValue,
  api,
  errorMessage,
  get,
  localTime,
  type News,
  type NewsKind,
  type Place,
} from "../lib/api";
import { KIND_ORDER, NEWS_KINDS } from "../lib/news";
import { campusTime, toCampusIso } from "../lib/dates";
import { Field, useErrors } from "../lib/form";
import { imageUrl, uploadImage } from "../lib/image";
import { DateTimePicker } from "./ui/datetime";
import { ImageField } from "./ImageField";
import { useToast } from "./Toaster";
import { matches, NoMatches, SearchField } from "./SearchField";

const STATES = {
  showing: "Showing",
  scheduled: "Scheduled",
  expired: "Ended",
} as const;
type State = keyof typeof STATES;

export function AdminAnnouncements({
  places,
  onSaved,
}: {
  places: Place[];
  onSaved: (message: string) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const news = useQuery({
    queryKey: ["admin-news"],
    queryFn: () => get<News[]>("/admin/announcements"),
  });
  const [view, setView] = useState<State>("showing"),
    [editing, setEditing] = useState<News | "new" | null>(null),
    [deleting, setDeleting] = useState<number | null>(null),
    [leaving, setLeaving] = useState<number | null>(null);
  function saved(message: string, state?: State) {
    setDeleting(null);
    if (state) setView(state);
    if (message) toast(message);
    qc.invalidateQueries({ queryKey: ["admin-news"] });
    qc.invalidateQueries({ queryKey: ["news"] });
  }
  const act = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: number;
      action: "end" | "show" | "delete";
    }) =>
      action === "delete"
        ? api.delete(`/admin/announcements/${id}`)
        : api.post(`/admin/announcements/${id}/${action}`),
    onSuccess: (_, { id, action }) => {
      if (action === "end") {
        saved("");
        toast({
          message: "Announcement ended. It's under Ended now.",
          action: { label: "Undo", onClick: () => act.mutate({ id, action: "show" }) },
        });
      } else
        saved(action === "delete" ? "Announcement deleted." : "Announcement is showing now.", action === "show" ? "showing" : undefined);
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const create = (
    <Button onClick={() => setEditing("new")}>
      <Plus size={16} aria-hidden /> New announcement
    </Button>
  );
  const [query, setQuery] = useState("");
  const rows = (news.data || []).filter(
    (n) =>
      !query.trim() ||
      matches(
        query,
        n.title,
        n.body,
        NEWS_KINDS[n.kind].label,
        places.find((p) => p.id === n.location_id)?.name,
      ),
  );
  const shown = rows.filter((n) => n.state === view);
  return (
    <section className="admin-section announcements-admin">
      <div className="announcements-bar">
        <div
          className="filter-chips"
          role="group"
          aria-label="Filter announcements"
        >
          {(Object.keys(STATES) as State[]).map((state) => (
            <button
              key={state}
              aria-pressed={view === state}
              onClick={() => setView(state)}
            >
              {STATES[state]}{" "}
              <span>{rows.filter((n) => n.state === state).length}</span>
            </button>
          ))}
        </div>
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search announcements"
          placeholder="Title, words or place"
        />
        {create}
      </div>
      {act.isError && <StateBox error={act.error} />}
      {news.isError ? (
        <StateBox error={news.error} retry={() => news.refetch()} />
      ) : news.isPending ? (
        <StateBox />
      ) : !shown.length && query.trim() ? (
        <NoMatches query={query} onClear={() => setQuery("")} />
      ) : !shown.length ? (
        <div className="reports-empty">
          <Megaphone size={26} aria-hidden />
          <strong>
            {view === "showing"
              ? "Nothing is showing"
              : view === "scheduled"
                ? "Nothing is scheduled"
                : "No ended announcements"}
          </strong>
          {view === "showing" && (
            <span>New announcements appear to everyone straight away.</span>
          )}
        </div>
      ) : (
        shown.map((n) => {
          const kind = NEWS_KINDS[n.kind];
          const place = places.find((p) => p.id === n.location_id)?.name;
          return (
            <article
              className={"admin-report" + (leaving === n.id && !act.isError ? " leaving" : "")}
              key={n.id}
            >
              <header>
                <span className={"kind-badge " + n.kind}>
                  <kind.icon size={14} aria-hidden /> {kind.label}
                </span>
                <span className="news-tags">
                  {n.pinned && (
                    <span className="pin-tag">
                      <Pin size={12} aria-hidden /> Pinned
                    </span>
                  )}
                  <span className={"window-state " + n.state}>
                    {STATES[n.state as State]}
                  </span>
                </span>
              </header>
              <div className="announcement-main">
                {n.image_id && (
                  <img src={imageUrl(n.image_id)} alt="" loading="lazy" />
                )}
                <div>
                  <h3>{n.title}</h3>
                  <EventTime item={n} />
                  <p className="news-excerpt">{n.body}</p>
                </div>
              </div>
              <p className="group-meta">
                <span>
                  <CalendarClock size={13} aria-hidden />
                  {n.state === "scheduled"
                    ? `Shows ${localTime(n.starts_at!)}`
                    : `Shown ${ago(n.shown_at)}`}
                  {n.ends_at
                    ? ` · ${n.state === "expired" ? "ended" : "until"} ${localTime(n.ends_at)}`
                    : n.kind === "event"
                      ? n.state === "expired"
                        ? " · event over"
                        : " · until the event is over"
                      : " · no end date"}
                </span>
                {place && (
                  <span>
                    <MapPin size={13} aria-hidden /> {place}
                  </span>
                )}
              </p>
              <div className="announcement-actions">
                {deleting === n.id ? (
                  <>
                    <span role="status">Delete it for good?</span>
                    <Button
                      size="sm"
                      variant="destructive"
                      autoFocus
                      disabled={act.isPending}
                      onClick={() => {
                        setLeaving(n.id);
                        setTimeout(() => act.mutate({ id: n.id, action: "delete" }), 180);
                      }}
                    >
                      Delete permanently
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleting(null)}
                    >
                      Keep it
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditing(n)}
                    >
                      <Pencil size={14} aria-hidden /> Edit
                    </Button>
                    {n.state === "showing" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={act.isPending}
                        onClick={() => act.mutate({ id: n.id, action: "end" })}
                      >
                        <Square size={13} aria-hidden /> End now
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={act.isPending}
                        onClick={() => act.mutate({ id: n.id, action: "show" })}
                      >
                        {n.state === "scheduled" ? (
                          <>
                            <Send size={14} aria-hidden /> Publish now
                          </>
                        ) : (
                          <>
                            <RotateCcw size={14} aria-hidden /> Show again
                          </>
                        )}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="push"
                      onClick={() => setDeleting(n.id)}
                    >
                      <Trash2 size={14} aria-hidden /> Delete
                    </Button>
                  </>
                )}
              </div>
            </article>
          );
        })
      )}
      {editing && (
        <AnnouncementForm
          key={editing === "new" ? "new" : editing.id}
          item={editing === "new" ? null : editing}
          places={places}
          onClose={() => setEditing(null)}
          onSaved={(item) => {
            setEditing(null);
            saved(
              editing !== "new"
                ? "Announcement saved."
                : item.state === "scheduled"
                  ? `Scheduled for ${localTime(item.starts_at!)}.`
                  : "Announcement published.",
              item.state as State,
            );
          }}
        />
      )}
    </section>
  );
}

function AnnouncementForm({
  item,
  places,
  onClose,
  onSaved,
}: {
  item: News | null;
  places: Place[];
  onClose: () => void;
  onSaved: (item: News) => void;
}) {
  const first = {
    kind: (item?.kind ?? "news") as NewsKind,
    title: item?.title ?? "",
    body: item?.body ?? "",
    event_starts: almatyInputValue(item?.event_starts ?? null),
    event_ends: almatyInputValue(item?.event_ends ?? null),
    location_id: item?.location_id ? String(item.location_id) : "",
    pinned: item?.pinned ?? false,
    starts_at: almatyInputValue(item?.starts_at ?? null),
    ends_at: almatyInputValue(item?.ends_at ?? null),
    image_id: item?.image_id ?? null,
    image_alt: item?.image_alt ?? "",
  };
  const [v, setV] = useState(first),
    [later, setLater] = useState(!!first.starts_at),
    [untilSet, setUntilSet] = useState(!!first.ends_at),
    [picked, setPicked] = useState<{ blob: Blob; url: string } | null>(null),
    [preview, setPreview] = useState(false),
    [asking, setAsking] = useState(false);
  const { errors, form, check, clear } = useErrors();
  const opened = useRef(JSON.stringify([first, later, untilSet]));
  const dirty =
    !!picked || JSON.stringify([v, later, untilSet]) !== opened.current;
  const set = (change: Partial<typeof v>) => {
    setV((old) => ({ ...old, ...change }));
    clear(...Object.keys(change));
  };
  useEffect(
    () => () => void (picked && URL.revokeObjectURL(picked.url)),
    [picked],
  );
  useEffect(() => {
    // Closing the tab mid-way asks first, like closing the form does.
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const body = {
    kind: v.kind,
    title: v.title.trim(),
    body: v.body.trim(),
    location_id: v.location_id ? Number(v.location_id) : null,
    event_starts: v.kind === "event" ? toCampusIso(v.event_starts) : null,
    event_ends: v.kind === "event" ? toCampusIso(v.event_ends) : null,
    starts_at: later ? toCampusIso(v.starts_at) : null,
    ends_at: untilSet ? toCampusIso(v.ends_at) : null,
    pinned: v.pinned,
    image_id: v.image_id,
    image_alt: v.image_alt.trim(),
  };
  const uploaded = useRef<{ blob: Blob; id: string } | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      let image_id = v.image_id;
      if (picked) {
        // If saving fails after the upload, trying again does not upload twice.
        if (uploaded.current?.blob !== picked.blob)
          uploaded.current = {
            blob: picked.blob,
            id: await uploadImage(picked.blob),
          };
        image_id = uploaded.current.id;
      }
      const data = { ...body, image_id };
      return (
        item
          ? await api.put<News>(`/admin/announcements/${item.id}`, data)
          : await api.post<News>("/admin/announcements", data)
      ).data;
    },
    onSuccess: onSaved,
  });
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const now = campusTime();
    const event = v.kind === "event";
    const over =
      v.event_ends ||
      (v.event_starts && v.event_starts.slice(0, 10) + "T23:59");
    const ok = check({
      title: !body.title && "Add a title.",
      body: !body.body && "Add a message.",
      event_starts:
        event &&
        (!v.event_starts
          ? "Choose when the event starts."
          : !item && over < now && "This event is already over."),
      event_ends:
        event &&
        v.event_ends &&
        v.event_ends <= v.event_starts &&
        "The event must end after it starts.",
      starts_at:
        later &&
        (!v.starts_at
          ? "Choose when to start showing it."
          : v.starts_at <= now &&
            v.starts_at !== first.starts_at &&
            "Choose a time in the future."),
      ends_at:
        untilSet &&
        (!v.ends_at
          ? "Choose when to stop showing it."
          : later && v.ends_at <= v.starts_at
            ? "This must be after it starts showing."
            : v.ends_at <= now &&
              v.ends_at !== first.ends_at &&
              "Choose a time in the future."),
    });
    if (ok) save.mutate();
    else setPreview(false);
  }
  const floors = [...new Set(places.map((p) => p.floor))].sort();
  const place = places.find((p) => p.id === body.location_id);
  const shownAt = new Date().toISOString();
  const src = picked?.url ?? (v.image_id ? imageUrl(v.image_id) : null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || save.isPending) return;
        if (dirty && !asking) setAsking(true);
        else if (!dirty) onClose();
      }}
      title={item ? "Edit announcement" : "New announcement"}
      description="Times are Almaty time."
    >
      <form ref={form} className="news-form" onSubmit={submit} noValidate>
        {preview ? (
          <div className="news-preview">
            <span>How it will look</span>
            <NewsCard
              item={{
                ...body,
                title: body.title || "Title",
                body: body.body || "Message",
                published_at: shownAt,
                shown_at: body.starts_at ?? item?.shown_at ?? shownAt,
              }}
              picture={picked?.url}
              placeName={place?.name}
            />
          </div>
        ) : (
          <>
            <fieldset className="kind-choice">
              <legend>Type</legend>
              {KIND_ORDER.map((kind) => {
                const { icon: Icon, label, hint } = NEWS_KINDS[kind];
                return (
                  <label key={kind}>
                    <input
                      type="radio"
                      name="kind"
                      value={kind}
                      checked={v.kind === kind}
                      onChange={() => {
                        set({ kind });
                        clear("event_starts", "event_ends");
                      }}
                    />
                    <Icon size={18} aria-hidden />
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </label>
                );
              })}
            </fieldset>
            <Field
              label="Title"
              error={errors.title}
              count={[v.title.length, 120]}
            >
              {(props) => (
                <input
                  {...props}
                  maxLength={120}
                  value={v.title}
                  autoFocus
                  placeholder={
                    v.kind === "event"
                      ? "e.g. Career fair in the Red Hall"
                      : v.kind === "service"
                        ? "e.g. Block F lift is out of order"
                        : "e.g. Library open until 22:00"
                  }
                  onChange={(e) => set({ title: e.target.value })}
                />
              )}
            </Field>
            <Field
              label="Message"
              error={errors.body}
              count={[v.body.length, 4000]}
            >
              {(props) => (
                <textarea
                  {...props}
                  rows={5}
                  maxLength={4000}
                  value={v.body}
                  onChange={(e) => set({ body: e.target.value })}
                />
              )}
            </Field>
            <ImageField
              src={src}
              onPick={(blob) =>
                setPicked({ blob, url: URL.createObjectURL(blob) })
              }
              onRemove={() => {
                setPicked(null);
                set({ image_id: null, image_alt: "" });
              }}
            />
            {src && (
              <Field
                label="Describe the picture"
                optional
                hint="Read out to people who can't see it."
                count={[v.image_alt.length, 200]}
              >
                {(props) => (
                  <input
                    {...props}
                    maxLength={200}
                    value={v.image_alt}
                    placeholder="e.g. Students at the career fair stands"
                    onChange={(e) => set({ image_alt: e.target.value })}
                  />
                )}
              </Field>
            )}
            {v.kind === "event" && (
              <div className="form-grid">
                <Field label="Event starts" error={errors.event_starts}>
                  {(props) => (
                    <DateTimePicker
                      {...props}
                      value={v.event_starts}
                      onChange={(event_starts) => set({ event_starts })}
                    />
                  )}
                </Field>
                <Field label="Event ends" optional error={errors.event_ends}>
                  {(props) => (
                    <DateTimePicker
                      {...props}
                      value={v.event_ends}
                      min={v.event_starts}
                      onChange={(event_ends) => set({ event_ends })}
                    />
                  )}
                </Field>
              </div>
            )}
            <Field label="Place" optional>
              {(props) => (
                <select
                  {...props}
                  value={v.location_id}
                  onChange={(e) => set({ location_id: e.target.value })}
                >
                  <option value="">No specific place</option>
                  {floors.map((floor) => (
                    <optgroup key={floor} label={floor}>
                      {places
                        .filter((p) => p.floor === floor)
                        .sort((a, b) =>
                          a.name.localeCompare(b.name, undefined, {
                            numeric: true,
                          }),
                        )
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              )}
            </Field>
            {v.kind === "service" && (
              <p className="news-hint">
                <AlertTriangle size={15} aria-hidden /> This tells people but
                doesn't change routes. Paths are closed in Reports.
              </p>
            )}
            <div className="news-timing">
              <label className="check">
                <input
                  type="checkbox"
                  checked={later}
                  onChange={(e) => {
                    setLater(e.target.checked);
                    clear("starts_at", "ends_at");
                  }}
                />
                Start showing later
              </label>
              {later && (
                <Field label="Show from" error={errors.starts_at}>
                  {(props) => (
                    <DateTimePicker
                      {...props}
                      value={v.starts_at}
                      min={campusTime()}
                      onChange={(starts_at) => set({ starts_at })}
                    />
                  )}
                </Field>
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={untilSet}
                  onChange={(e) => {
                    setUntilSet(e.target.checked);
                    clear("ends_at");
                  }}
                />
                Stop showing at a set time
              </label>
              {untilSet ? (
                <Field label="Show until" error={errors.ends_at}>
                  {(props) => (
                    <DateTimePicker
                      {...props}
                      value={v.ends_at}
                      min={later && v.starts_at ? v.starts_at : campusTime()}
                      onChange={(ends_at) => set({ ends_at })}
                    />
                  )}
                </Field>
              ) : (
                v.kind === "event" && (
                  <small>
                    Events stop showing by themselves once they're over.
                  </small>
                )
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={v.pinned}
                  onChange={(e) => set({ pinned: e.target.checked })}
                />
                Pin to the top
              </label>
            </div>
          </>
        )}
        <div className="news-form-actions">
          {save.isError && (
            <div role="alert" className="error-box">
              {errorMessage(save.error)}
            </div>
          )}
          {asking ? (
            <>
              <span role="alert">Discard your changes?</span>
              {/* Keys stop React turning this button into the submit button mid-click. */}
              <Button
                key="keep"
                type="button"
                variant="ghost"
                autoFocus
                onClick={() => setAsking(false)}
              >
                Keep editing
              </Button>
              <Button
                key="discard"
                type="button"
                variant="destructive"
                onClick={onClose}
              >
                Discard
              </Button>
            </>
          ) : (
            <>
              <Button
                key="preview"
                type="button"
                variant="outline"
                onClick={() => setPreview(!preview)}
              >
                {preview ? (
                  <>
                    <Pencil size={15} aria-hidden /> Back to editing
                  </>
                ) : (
                  <>
                    <Eye size={16} aria-hidden /> Preview
                  </>
                )}
              </Button>
              <Button key="save" type="submit" disabled={save.isPending}>
                {save.isPending
                  ? "Saving…"
                  : item
                    ? "Save changes"
                    : later
                      ? "Schedule"
                      : "Publish"}
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
