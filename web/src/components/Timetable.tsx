import { useEffect, useRef, useState, type DragEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  MapPin,
  Navigation,
  Pencil,
  Plus,
  Trash2,
  Upload,
  Video,
} from "lucide-react";
import { Button } from "./ui/button";
import { TimeField } from "./ui/datetime";
import { Field, useErrors } from "../lib/form";
import { parseTime } from "../lib/dates";
import { useToast } from "./Toaster";
import { EmptyState } from "./EmptyState";
import { Dialog } from "./ui/dialog";
import { StateBox } from "../MapWorkspace";
import {
  api,
  errorMessage,
  get,
  type PathResult,
  type Person,
  type Place,
  type WeeklyClass,
} from "../lib/api";
import type { ParsedClass, ParsedSchedule } from "../lib/scheduleParser";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOUR = 68; // pixels per hour in the week grid
const MAIN_ENTRANCE = 1;

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const kindLabel = (kind: string) =>
  kind === "lecture" ? "Lecture" : kind === "practice" ? "Practice" : "";
// Calm tints with dark text: [bar and text accent, fill].
const COURSE_COLOURS = [
  ["#0f766e", "#dcf2ee"],
  ["#6d28d9", "#ece6fb"],
  ["#b45309", "#fcefd9"],
  ["#be185d", "#fbe3ed"],
  ["#1d4ed8", "#e2eafd"],
  ["#15803d", "#e1f2e6"],
  ["#0e7490", "#dbf0f5"],
  ["#c2410c", "#fde6da"],
];
const courseKey = (course: string) => course.trim().toUpperCase().replace(/\s+/g, " ");
/** One colour per course, given in alphabetical order so it stays the same between visits. */
export function courseColours(classes: { course: string }[]) {
  const courses = [...new Set(classes.map((c) => courseKey(c.course)))].sort();
  return (course: string) => {
    const [accent, tint] = COURSE_COLOURS[Math.max(0, courses.indexOf(courseKey(course))) % COURSE_COLOURS.length];
    return { "--c": accent, "--t": tint } as React.CSSProperties;
  };
}
const kindTag = (kind: string) => (kind === "lecture" ? "Lec" : kind === "practice" ? "Prac" : "");
const roomCount = (n: number) => `${n} class${n === 1 ? "" : "es"}`;

// Campus time (Asia/Almaty, UTC+5), whatever the device is set to.
function campusNow() {
  const now = new Date(Date.now() + 5 * 3600000);
  return {
    weekday: (now.getUTCDay() + 6) % 7,
    minute: now.getUTCHours() * 60 + now.getUTCMinutes(),
  };
}

function until(total: number, weekday: number, today: number) {
  if (total < 60) return `in ${total} min`;
  if (total < 12 * 60 && weekday === today)
    return `in ${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ""}`;
  if (weekday === (today + 1) % 7) return "tomorrow";
  return weekday === today ? "next week" : `on ${DAY_NAMES[weekday]}`;
}

/** The class happening now, or the next one within the coming week. */
export function currentOrNext(classes: WeeklyClass[], now: ReturnType<typeof campusNow>) {
  const current = classes.find(
    (c) => c.weekday === now.weekday && minutes(c.starts) <= now.minute && now.minute < minutes(c.ends),
  );
  if (current) return { item: current, now: true, wait: 0 };
  const coming = classes
    .map((item) => ({
      item,
      now: false,
      wait: (((item.weekday - now.weekday) * 1440 + minutes(item.starts) - now.minute) % 10080 + 10080) % 10080,
    }))
    .sort((a, b) => a.wait - b.wait);
  return coming[0] ?? null;
}

/** Classes that overlap sit side by side in the grid. */
function lanes(items: WeeklyClass[]) {
  const placed: { item: WeeklyClass; lane: number; of: number }[] = [];
  let group: typeof placed = [];
  let groupEnd = -1;
  const close = () => {
    const of = Math.max(...group.map((g) => g.lane + 1), 1);
    group.forEach((g) => (g.of = of));
    group = [];
  };
  for (const item of items) {
    if (minutes(item.starts) >= groupEnd) close();
    const taken = group.filter((g) => minutes(g.item.ends) > minutes(item.starts)).map((g) => g.lane);
    let lane = 0;
    while (taken.includes(lane)) lane++;
    const entry = { item, lane, of: 1 };
    placed.push(entry);
    group.push(entry);
    groupEnd = Math.max(groupEnd, minutes(item.ends));
  }
  close();
  return placed;
}

function RoomText({ item }: { item: { room: string; online: boolean } }) {
  if (!item.room) return <>No room</>;
  return <>{item.online ? `Online · ${item.room}` : item.room}</>;
}

export function Timetable({
  person,
  places,
  openPlace,
}: {
  person: Person;
  places: Place[];
  openPlace: (id: number, route?: PathResult) => void;
}) {
  const qc = useQueryClient();
  const key = ["schedule", person.id];
  const schedule = useQuery({
    queryKey: key,
    queryFn: () => get<WeeklyClass[]>("/students/me/timetable"),
  });
  const [now, setNow] = useState(campusNow);
  const [day, setDay] = useState(now.weekday);
  const [review, setReview] = useState<ParsedSchedule | null>(null);
  const [uploading, setUploading] = useState(false);
  const [shown, setShown] = useState<WeeklyClass | null>(null);
  const [editing, setEditing] = useState<WeeklyClass | "new" | null>(null);
  const toast = useToast();
  const setNotice = (message: string) => {
    if (message) toast(message);
  };
  useEffect(() => {
    const timer = setInterval(() => setNow(campusNow()), 30000);
    return () => clearInterval(timer);
  }, []);
  const refresh = (message: string) => {
    setNotice(message);
    setShown(null);
    setEditing(null);
    qc.invalidateQueries({ queryKey: key });
  };
  const directions = useMutation({
    mutationFn: async (item: WeeklyClass) => {
      const target = item.location_id!;
      // Start from the previous mapped class that day, otherwise the main entrance.
      const before = (schedule.data ?? [])
        .filter((c) => c.weekday === item.weekday && c.location_id && minutes(c.ends) <= minutes(item.starts))
        .pop();
      const start = before?.location_id ?? MAIN_ENTRANCE;
      if (start === target) return { target, route: undefined };
      const route = await get<PathResult>(`/routes?start=${start}&destination=${target}`);
      return { target, route: route.segments.length ? route : undefined };
    },
    onSuccess: ({ target, route }) => openPlace(target, route),
  });
  const remove = useMutation({
    mutationFn: (item: WeeklyClass) => api.delete(`/students/me/timetable/${item.id}`),
    onSuccess: (_, item) => {
      qc.invalidateQueries({ queryKey: key });
      setShown(null);
      toast({
        message: `${item.course} removed from your timetable.`,
        action: {
          label: "Undo",
          onClick: () =>
            api
              .post("/students/me/timetable", {
                weekday: item.weekday,
                starts: item.starts,
                ends: item.ends,
                course: item.course,
                section: item.section,
                kind: item.kind,
                room: item.room,
              })
              .then(() => {
                qc.invalidateQueries({ queryKey: key });
                toast(`${item.course} is back.`);
              })
              .catch((e) => toast({ message: errorMessage(e), kind: "error" })),
        },
      });
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });

  // Start over: removes every class, with Undo in case it was a slip.
  const clearAll = useMutation({
    mutationFn: async (all: WeeklyClass[]) => {
      await api.delete("/students/me/timetable");
      return all;
    },
    onSuccess: (all) => {
      qc.invalidateQueries({ queryKey: key });
      setShown(null);
      toast({
        message: "Timetable cleared.",
        action: {
          label: "Undo",
          onClick: () =>
            api
              .put("/students/me/timetable", {
                term: all.find((c) => c.term)?.term ?? "",
                classes: all.map(({ weekday, starts, ends, course, section, kind, room }) => ({
                  weekday, starts, ends, course, section, kind, room,
                })),
              })
              .then(() => {
                qc.invalidateQueries({ queryKey: key });
                toast("Your timetable is back.");
              })
              .catch((e) => toast({ message: errorMessage(e), kind: "error" })),
        },
      });
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });

  if (schedule.isPending) return <StateBox />;
  if (schedule.isError) return <StateBox error={schedule.error} retry={() => schedule.refetch()} />;
  const classes = schedule.data;
  if (review)
    return (
      <ReviewSchedule
        parsed={review}
        replaces={classes.length}
        onCancel={() => setReview(null)}
        onSaved={(saved) => {
          qc.setQueryData(key, saved);
          setReview(null);
          setNotice(`Timetable saved: ${roomCount(saved.length)} a week.`);
        }}
      />
    );
  const upload = (
    <UploadDialog
      open={uploading}
      onOpenChange={setUploading}
      onRead={(parsed) => {
        setUploading(false);
        setNotice("");
        setReview(parsed);
      }}
    />
  );
  const form = (
    <ClassDialog
      item={editing}
      classes={classes}
      onClose={() => setEditing(null)}
      onSaved={() => refresh("Class saved.")}
    />
  );
  if (!classes.length)
    return (
      <>
        <EmptyState
          icon={<Upload size={22} />}
          title="Add your timetable"
          actions={
            <>
              <Button onClick={() => setUploading(true)}>
                <Upload size={16} /> Upload schedule
              </Button>
              <Button variant="ghost" onClick={() => setEditing("new")}>
                <Plus size={16} /> Add a class by hand
              </Button>
            </>
          }
        >
          Upload the schedule from the SDU portal as a PDF or a screenshot.
        </EmptyState>
        {upload}
        {form}
      </>
    );

  const term = classes.find((c) => c.term)?.term;
  const dayCount = Math.max(6, ...classes.map((c) => c.weekday + 1));
  const first = Math.floor(Math.min(...classes.map((c) => minutes(c.starts))) / 60);
  const last = Math.ceil(Math.max(...classes.map((c) => minutes(c.ends))) / 60);
  const next = currentOrNext(classes, now);
  const colour = courseColours(classes);
  // The red line marks the current time, when today is on the grid and within its hours.
  const nowShown = now.weekday < dayCount && now.minute >= first * 60 && now.minute <= last * 60;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const mapped = (item: WeeklyClass) =>
    !!item.location_id && places.some((p) => p.id === item.location_id);
  const activeDay = Math.min(day, dayCount - 1);
  const today = classes.filter((c) => c.weekday === activeDay);
  return (
    <>
      <div className="timetable-bar">
        <span>{term}</span>
        <Button variant="outline" onClick={() => setEditing("new")}>
          <Plus size={16} /> Add class
        </Button>
        <Button variant="outline" onClick={() => setUploading(true)}>
          <Upload size={16} /> Upload schedule
        </Button>
        <Button
          variant="ghost"
          className="timetable-clear"
          disabled={clearAll.isPending}
          onClick={() => clearAll.mutate(classes)}
        >
          <Trash2 size={16} /> Clear timetable
        </Button>
      </div>
      {directions.isError && <StateBox error={directions.error} />}
      {next && (
        <section className="next-class" aria-label={next.now ? "Class now" : "Next class"}>
          <div>
            <small>{next.now ? "Now" : `Next, ${until(next.wait, next.item.weekday, now.weekday)}`}</small>
            <h2>{next.item.course}</h2>
            <p>
              {DAY_NAMES[next.item.weekday]} {next.item.starts}–{next.item.ends} ·{" "}
              {kindLabel(next.item.kind) && `${kindLabel(next.item.kind)} · `}
              <RoomText item={next.item} />
            </p>
          </div>
          {mapped(next.item) ? (
            <Button
              variant="outline"
              disabled={directions.isPending}
              onClick={() => directions.mutate(next.item)}
            >
              <Navigation size={16} /> Get directions
            </Button>
          ) : (
            next.item.room && !next.item.online && <span>Not on the map yet</span>
          )}
        </section>
      )}
      <div className="week-scroll">
        <div
          className="week-grid"
          style={{ gridTemplateColumns: `48px repeat(${dayCount}, minmax(0, 1fr))` }}
        >
          <span />
          {DAY_NAMES.slice(0, dayCount).map((name, i) => (
            <strong key={name} className={i === now.weekday ? "today" : ""}>
              {name.slice(0, 3)}
            </strong>
          ))}
          <div className="week-hours" style={{ height: (last - first) * HOUR }}>
            {Array.from({ length: last - first }, (_, i) => (
              <span key={i} style={{ top: i * HOUR }}>
                {String(first + i).padStart(2, "0")}:00
              </span>
            ))}
          </div>
          {Array.from({ length: dayCount }, (_, weekday) => (
            <div
              key={weekday}
              className={"week-day" + (weekday === now.weekday ? " today" : "")}
              style={{ height: (last - first) * HOUR }}
            >
              {weekday === now.weekday && nowShown && (
                <i
                  className="week-now"
                  title={`Now, ${hhmm(now.minute)}`}
                  style={{ top: ((now.minute - first * 60) / 60) * HOUR }}
                />
              )}
              {lanes(classes.filter((c) => c.weekday === weekday)).map(({ item, lane, of }) => (
                <button
                  key={item.id}
                  className={`week-class ${item.kind || "other"}`}
                  style={{
                    ...colour(item.course),
                    top: ((minutes(item.starts) - first * 60) / 60) * HOUR + 1,
                    height: ((minutes(item.ends) - minutes(item.starts)) / 60) * HOUR - 2,
                    left: `calc(${(lane / of) * 100}% + 2px)`,
                    width: `calc(${100 / of}% - 4px)`,
                  }}
                  aria-label={`${item.course}${kindLabel(item.kind) ? `, ${kindLabel(item.kind).toLowerCase()}` : ""}, ${DAY_NAMES[weekday]} ${item.starts} to ${item.ends}, ${item.room}`}
                  title={kindLabel(item.kind) ? `${item.course} · ${kindLabel(item.kind)}` : undefined}
                  onClick={() => setShown(item)}
                >
                  {kindTag(item.kind) &&
                    (minutes(item.ends) - minutes(item.starts) >= 40 ? (
                      <em className="kind-tag" aria-hidden>
                        {kindTag(item.kind)}
                      </em>
                    ) : (
                      // Too short for the full tag; phones can't hover for a tooltip.
                      <em className="kind-tag short" aria-hidden>
                        {kindTag(item.kind).charAt(0)}
                      </em>
                    ))}
                  <strong>{item.course}</strong>
                  <span>
                    <RoomText item={item} />
                  </span>
                  <small>
                    {item.starts}–{item.ends}
                  </small>
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="day-view">
        <div className="day-tabs" role="group" aria-label="Day">
          {DAY_NAMES.slice(0, dayCount).map((name, i) => (
            <button
              key={name}
              aria-pressed={i === activeDay}
              aria-label={name}
              className={i === now.weekday ? "today" : ""}
              onClick={() => setDay(i)}
            >
              {name.slice(0, 2)}
            </button>
          ))}
        </div>
        {!today.length && <p className="muted">No classes.</p>}
        {today.map((item) => (
          <button
            key={item.id}
            className={`day-class ${item.kind || "other"}`}
            style={colour(item.course)}
            onClick={() => setShown(item)}
          >
            <span>
              {item.starts}
              <small>{item.ends}</small>
            </span>
            <span>
              <strong>{item.course}</strong>
              <small>
                {kindLabel(item.kind) && `${kindLabel(item.kind)} · `}
                <RoomText item={item} />
              </small>
            </span>
          </button>
        ))}
      </div>
      <p className="week-key">
        <i className="lecture" /> Lecture <i className="practice" /> Practice
        <i className="now" /> Current time
      </p>
      <Dialog
        open={!!shown && !editing}
        onOpenChange={(open) => !open && setShown(null)}
        title={shown?.course ?? ""}
        description={
          shown
            ? `${DAY_NAMES[shown.weekday]} ${shown.starts}–${shown.ends}, every week`
            : undefined
        }
      >
        {shown && (
          <div className="class-details">
            <p>
              {shown.online ? <Video size={16} /> : <MapPin size={16} />}
              <RoomText item={shown} />
              {shown.room && !shown.online && !mapped(shown) && " · not on the map yet"}
            </p>
            {(shown.kind || shown.section) && (
              <p className="muted">
                {[kindLabel(shown.kind), shown.section && `group ${shown.section}`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            {mapped(shown) && (
              <div className="class-actions">
                <Button disabled={directions.isPending} onClick={() => directions.mutate(shown)}>
                  <Navigation size={16} /> Get directions
                </Button>
                <Button variant="outline" onClick={() => openPlace(shown.location_id!)}>
                  <MapPin size={16} /> Show on map
                </Button>
              </div>
            )}
            {(directions.isError || remove.isError) && (
              <StateBox error={directions.error ?? remove.error} />
            )}
            <div className="class-actions">
              <Button variant="ghost" onClick={() => setEditing(shown)}>
                <Pencil size={15} /> Edit
              </Button>
              <Button
                variant="ghost"
                disabled={remove.isPending}
                // No "are you sure?": the toast that follows offers Undo.
                onClick={() => remove.mutate(shown)}
              >
                <Trash2 size={15} /> Delete
              </Button>
            </div>
          </div>
        )}
      </Dialog>
      {upload}
      {form}
    </>
  );
}

function UploadDialog({
  open,
  onOpenChange,
  onRead,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRead: (parsed: ParsedSchedule) => void;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);
  const run = useRef(0);
  async function read(file?: File) {
    if (!file) return;
    const mine = ++run.current;
    setError("");
    setProgress(0);
    try {
      const { readSchedule, ScheduleError } = await import("../lib/scheduleReader");
      try {
        const parsed = await readSchedule(file, (part) => mine === run.current && setProgress(part));
        if (mine === run.current) onRead(parsed);
      } catch (e) {
        if (mine === run.current)
          setError(e instanceof ScheduleError ? e.message : "The file couldn't be read. Try the PDF from the portal.");
        console.error(e);
      }
    } catch {
      if (mine === run.current) setError("The reader didn't load. Check your connection and try again.");
    }
    if (mine === run.current) setProgress(null);
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (progress === null) void read(e.dataTransfer.files[0]);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) {
          run.current++;
          setProgress(null);
          setError("");
        }
        onOpenChange(value);
      }}
      title="Upload schedule"
      description="On the portal, press Print and save as PDF. A screenshot of the whole table works too."
    >
      <label
        className={"upload-drop" + (over ? " over" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <Upload size={24} />
        {progress === null ? (
          <>
            <strong>Choose a file or drop it here</strong>
            <span>PDF, PNG or JPG</span>
          </>
        ) : (
          <>
            <strong role="status">Reading your schedule…</strong>
            <progress value={progress || undefined} max={1} />
          </>
        )}
        <input
          type="file"
          aria-label="Schedule file"
          accept="application/pdf,image/*"
          disabled={progress !== null}
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      {error && (
        <div role="alert" className="error-box">
          {error}
        </div>
      )}
    </Dialog>
  );
}

function ReviewSchedule({
  parsed,
  replaces,
  onCancel,
  onSaved,
}: {
  parsed: ParsedSchedule;
  replaces: number;
  onCancel: () => void;
  onSaved: (saved: WeeklyClass[]) => void;
}) {
  const [rows, setRows] = useState(() => parsed.classes.map((c, id) => ({ ...c, id })));
  const save = useMutation({
    mutationFn: async () =>
      (
        await api.put<WeeklyClass[]>("/students/me/timetable", {
          term: parsed.term,
          classes: rows.map(({ id: _id, doubtful: _doubtful, ...item }) => item),
        })
      ).data,
    onSuccess: onSaved,
  });
  const { errors, form, check, clear } = useErrors();
  const change = (id: number, values: Partial<ParsedClass>) => {
    setRows((all) => all.map((r) => (r.id === id ? { ...r, ...values } : r)));
    clear(...Object.keys(values).map((key) => `${id}-${key}`));
  };
  const doubtful = rows.filter((r) => r.doubtful).length;
  const invalid = (id: number, key: string) =>
    errors[`${id}-${key}`]
      ? { "aria-invalid": true as const, "aria-describedby": `review-${id}-${key}` }
      : {};
  return (
    <form
      ref={form}
      className="schedule-review"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const found: Record<string, string | false> = {};
        for (const r of rows) {
          const starts = timeProblem(r.starts),
            ends = timeProblem(r.ends);
          found[`${r.id}-starts`] = starts;
          found[`${r.id}-ends`] =
            ends || (!starts && r.ends <= r.starts && "The class must end after it starts.");
          found[`${r.id}-course`] = !r.course.trim() && "Add the course.";
        }
        if (!check(found)) return;
        if (
          !replaces ||
          window.confirm(`Replace your current timetable (${roomCount(replaces)}) with this one?`)
        )
          save.mutate();
      }}
    >
      <h2>Check your classes</h2>
      <p className="muted">
        {parsed.term && `${parsed.term} · `}
        {roomCount(rows.length)} found
      </p>
      {doubtful > 0 && (
        <p className="review-warning" role="status">
          <AlertTriangle size={16} /> {doubtful === 1 ? "1 class was" : `${doubtful} classes were`} hard
          to read. Compare the highlighted ones with your schedule.
        </p>
      )}
      {DAY_NAMES.map((name, weekday) => {
        const list = rows.filter((r) => r.weekday === weekday);
        return (
          !!list.length && (
            <fieldset key={name}>
              <legend>{name}</legend>
              {list.map((row) => (
                <div key={row.id} className={"review-row" + (row.doubtful ? " doubtful" : "")}>
                  <span className="review-times">
                    <TimeField
                      aria-label={`${row.course} start`}
                      {...invalid(row.id, "starts")}
                      value={row.starts}
                      onChange={(starts) => change(row.id, { starts })}
                    />
                    <TimeField
                      aria-label={`${row.course} end`}
                      {...invalid(row.id, "ends")}
                      value={row.ends}
                      onChange={(ends) => change(row.id, { ends })}
                    />
                  </span>
                  <input
                    maxLength={120}
                    aria-label="Course"
                    {...invalid(row.id, "course")}
                    value={row.course}
                    onChange={(e) => change(row.id, { course: e.target.value })}
                  />
                  <select
                    aria-label={`${row.course} type`}
                    value={row.kind}
                    onChange={(e) => change(row.id, { kind: e.target.value as ParsedClass["kind"] })}
                  >
                    <option value="">Other</option>
                    <option value="lecture">Lecture</option>
                    <option value="practice">Practice</option>
                  </select>
                  <input
                    maxLength={60}
                    aria-label={`${row.course} room`}
                    placeholder="Room"
                    value={row.room}
                    onChange={(e) => change(row.id, { room: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove ${row.course}`}
                    onClick={() => setRows((all) => all.filter((r) => r.id !== row.id))}
                  >
                    <Trash2 size={16} />
                  </button>
                  {["starts", "ends", "course"].map(
                    (key) =>
                      errors[`${row.id}-${key}`] && (
                        <span
                          key={key}
                          className="field-error"
                          id={`review-${row.id}-${key}`}
                          role="alert"
                        >
                          {errors[`${row.id}-${key}`]}
                        </span>
                      ),
                  )}
                </div>
              ))}
            </fieldset>
          )
        );
      })}
      {save.isError && <StateBox error={save.error} />}
      <div className="review-actions">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending || !rows.length}>
          Save timetable
        </Button>
      </div>
    </form>
  );
}

function ClassDialog({
  item,
  classes,
  onClose,
  onSaved,
}: {
  item: WeeklyClass | "new" | null;
  classes: WeeklyClass[];
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog
      open={!!item}
      onOpenChange={(open) => !open && onClose()}
      title={item && item !== "new" ? "Edit class" : "Add class"}
      description="Repeats every week, in Almaty time."
    >
      {item && (
        <ClassForm
          key={item === "new" ? "new" : item.id}
          current={item === "new" ? null : item}
          classes={classes}
          onSaved={onSaved}
        />
      )}
    </Dialog>
  );
}

const timeProblem = (value: string) =>
  !value ? "Add a time." : parseTime(value) !== value && "Write the time as 09:30.";

function ClassForm({
  current,
  classes,
  onSaved,
}: {
  current: WeeklyClass | null;
  classes: WeeklyClass[];
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    course: current?.course ?? "",
    weekday: current?.weekday ?? 0,
    starts: current?.starts ?? "08:30",
    ends: current?.ends ?? "09:20",
    kind: current?.kind ?? "",
    section: current?.section ?? "",
    room: current?.room ?? "",
  });
  const { errors, form, check, clear } = useErrors();
  const set = (change: Partial<typeof v>) => {
    setV((old) => ({ ...old, ...change }));
    clear(...Object.keys(change));
  };
  const save = useMutation({
    mutationFn: () =>
      current
        ? api.put(`/students/me/timetable/${current.id}`, v)
        : api.post("/students/me/timetable", v),
    onSuccess: onSaved,
  });
  const clash = classes.find(
    (c) =>
      c.id !== current?.id && c.weekday === v.weekday && c.starts < v.ends && v.starts < c.ends,
  );
  return (
    <form
      ref={form}
      className="class-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const ok = check({
          course: !v.course.trim() && "Add the course.",
          starts: timeProblem(v.starts),
          ends:
            timeProblem(v.ends) ||
            (!timeProblem(v.starts) && v.ends <= v.starts && "The class must end after it starts."),
        });
        if (ok) save.mutate();
      }}
    >
      <Field label="Course" error={errors.course} count={[v.course.length, 120]}>
        {(props) => (
          <input
            {...props}
            maxLength={120}
            value={v.course}
            placeholder="e.g. INF 304"
            onChange={(e) => set({ course: e.target.value })}
          />
        )}
      </Field>
      <Field label="Day">
        {(props) => (
          <select
            {...props}
            name="weekday"
            value={v.weekday}
            onChange={(e) => set({ weekday: Number(e.target.value) })}
          >
            {DAY_NAMES.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="class-form-row">
        <Field label="Starts" error={errors.starts}>
          {(props) => (
            <TimeField {...props} value={v.starts} onChange={(starts) => set({ starts })} />
          )}
        </Field>
        <Field label="Ends" error={errors.ends}>
          {(props) => <TimeField {...props} value={v.ends} onChange={(ends) => set({ ends })} />}
        </Field>
      </div>
      <div className="class-form-row">
        <Field label="Type">
          {(props) => (
            <select
              {...props}
              value={v.kind}
              onChange={(e) => set({ kind: e.target.value as WeeklyClass["kind"] })}
            >
              <option value="">Other</option>
              <option value="lecture">Lecture</option>
              <option value="practice">Practice</option>
            </select>
          )}
        </Field>
        <Field label="Group" optional>
          {(props) => (
            <input
              {...props}
              maxLength={20}
              value={v.section}
              placeholder="e.g. 04-P"
              onChange={(e) => set({ section: e.target.value })}
            />
          )}
        </Field>
      </div>
      <Field label="Room" optional>
        {(props) => (
          <input
            {...props}
            maxLength={60}
            value={v.room}
            placeholder="e.g. F202, or VR 74 for online"
            onChange={(e) => set({ room: e.target.value })}
          />
        )}
      </Field>
      {clash && (
        <p className="review-warning" role="status">
          <AlertTriangle size={16} /> Overlaps {clash.course}, {clash.starts}–{clash.ends}.
        </p>
      )}
      {save.isError && (
        <div role="alert" className="error-box">
          {errorMessage(save.error)}
        </div>
      )}
      <Button type="submit" disabled={save.isPending}>
        {save.isPending ? "Saving…" : "Save class"}
      </Button>
    </form>
  );
}
