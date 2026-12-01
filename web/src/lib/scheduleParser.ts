// Turns positioned words from the SDU portal's schedule (PDF text or OCR) into weekly classes.

export interface Word {
  text: string;
  x: number; // left edge
  y: number; // vertical centre, growing downward
  width: number;
}
export interface ParsedClass {
  weekday: number; // 0 is Monday
  starts: string;
  ends: string;
  course: string;
  section: string;
  kind: "" | "lecture" | "practice";
  room: string;
  doubtful: boolean; // text recognition may have misread it
}
type Open = ParsedClass & { rooms: string[] };
export interface ParsedSchedule {
  term: string;
  classes: ParsedClass[];
}

const DAYS = ["mo", "tu", "we", "th", "fr", "sa", "su"];
const COURSE = /\b([A-Z]{2,4})\s?(\d{3}[A-Z]?)\b/i;
const SECTION = /\[\s*([\dOIl]{1,2})\s*[-–—]\s*([A-Z])\s*\]?/i;
const KINDS: Record<string, ParsedClass["kind"]> = { N: "lecture", P: "practice" };

const middle = (w: Word) => w.x + w.width / 2;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The x centre of each day's column; days that were not recognised are filled in from the spacing. */
function dayColumns(words: Word[]) {
  const found = words
    .map((w) => ({ day: DAYS.indexOf(w.text.toLowerCase().slice(0, 2)), w }))
    .filter(({ day, w }) => day >= 0 && /^(mo|tu|we|th|fr|sa|su|mon|tue|wed|thu|fri|sat|sun)$/i.test(w.text));
  let row: typeof found = [];
  for (const { w } of found) {
    const line = found.filter((other) => Math.abs(other.w.y - w.y) < 12);
    const unique = line.filter((a, i) => line.findIndex((b) => b.day === a.day) === i);
    if (unique.length > row.length) row = unique;
  }
  if (row.length < 3) return null;
  row.sort((a, b) => a.day - b.day);
  const first = row[0], last = row[row.length - 1];
  const step = (middle(last.w) - middle(first.w)) / (last.day - first.day);
  if (step <= 0) return null;
  const known = new Map(row.map(({ day, w }) => [day, middle(w)]));
  const count = Math.max(6, last.day + 1);
  const centres = Array.from(
    { length: count },
    (_, day) => known.get(day) ?? middle(first.w) + (day - first.day) * step,
  );
  return { centres, step, y: median(row.map(({ w }) => w.y)) };
}

/** The hour rows down the left side, with unrecognised rows filled in between their neighbours. */
function hourRows(words: Word[], left: number, top: number) {
  const times = words
    .filter((w) => middle(w) < left && w.y > top && /^\d{1,2}[:.]\d{2}$/.test(w.text))
    .map((w) => ({ at: minutes(w.text.replace(".", ":").padStart(5, "0")), y: w.y }))
    .sort((a, b) => a.y - b.y);
  if (times.length < 2) return null;
  // An end time follows its start by a lesson (40-55 minutes).
  const isEnd = times.map((t, i) => i > 0 && t.at - times[i - 1].at >= 40 && t.at - times[i - 1].at <= 55);
  const ends = times.filter((_, i) => isEnd[i]);
  const length = ends.length ? median(times.flatMap((t, i) => (isEnd[i] ? [t.at - times[i - 1].at] : []))) : 50;
  const startMinute = median(times.filter((_, i) => !isEnd[i]).map((t) => t.at % 60));
  const starts = times.filter((t) => t.at % 60 === startMinute);
  if (starts.length < 2) return null;
  const drop = ends.length
    ? median(times.flatMap((t, i) => (isEnd[i] ? [t.y - times[i - 1].y] : [])))
    : 0;
  const rows: { at: number; y: number }[] = [];
  starts.forEach((start, i) => {
    if (i) {
      const before = starts[i - 1];
      const missing = Math.round((start.at - before.at) / 60) - 1;
      for (let k = 1; k <= missing; k++)
        rows.push({
          at: before.at + 60 * k,
          y: before.y + ((start.y - before.y) * k) / (missing + 1),
        });
    }
    rows.push(start);
  });
  const pitch = median(rows.slice(1).map((r, i) => r.y - rows[i].y));
  return { rows: rows.map((r) => ({ ...r, y: r.y + drop / 2 })), pitch, length };
}

function linesOf(words: Word[], gap: number) {
  const lines: Word[][] = [];
  for (const w of [...words].sort((a, b) => a.y - b.y)) {
    const line = lines.find((l) => Math.abs(l[0].y - w.y) < gap);
    if (line) line.push(w);
    else lines.push([w]);
  }
  return lines.map((l) =>
    l.sort((a, b) => a.x - b.x).map((w) => w.text).join(" "),
  );
}

/** Fix the usual misreadings in one room: the letter I read as 1, 0 as O, and so on. */
export function cleanRoom(raw: string) {
  const code = raw
    .toUpperCase()
    .replace(/[^A-Z0-9|]/g, "")
    // The house icon or colon before a room is often read as a letter.
    .replace(/^[AI1|](?=VR\d)|^A(?=[D-I][0-9O]{2,3}$)/, "");
  if (code.startsWith("VR")) {
    const digits = code.slice(2).replace(/\D/g, "");
    return { room: digits ? `VR ${digits}` : raw.trim(), sure: /^VR\d{2,3}$/.test(code) };
  }
  const digits = (text: string) =>
    text.replace(/[OQ]/g, "0").replace(/[IL|]/g, "1").replace(/Z/g, "2").replace(/S/g, "5").replace(/B/g, "8");
  const blockI = /^[1L|I](?=[0-9A-Z|]{3}$)/.test(code);
  const fixed = (blockI ? "I" : code.slice(0, 1)) + digits(code.slice(1));
  // No room starts with a digit, so a leading 1 can only be Block I.
  const same = fixed === code || (blockI && fixed.slice(1) === code.slice(1));
  return /^[A-I]\d{2,3}$/.test(fixed)
    ? { room: fixed, sure: same && fixed[0] >= "D" }
    : { room: raw.trim(), sure: false };
}

/** One entry per slot of the table, before back-to-back slots are joined. */
export function parseSlots(words: Word[], recognised = false): ParsedSchedule {
  const days = dayColumns(words);
  const left = days ? days.centres[0] - days.step / 2 : 0;
  const hours = days && hourRows(words, left, days.y);
  if (!days || !hours) return { term: "", classes: [] };

  const cells = new Map<string, Word[]>();
  for (const w of words) {
    const x = middle(w);
    if (x < left || w.y < days.y + hours.pitch * 0.15) continue;
    const weekday = Math.round((x - days.centres[0]) / days.step);
    if (weekday < 0 || weekday >= days.centres.length) continue;
    let row = 0;
    hours.rows.forEach((r, i) => {
      if (Math.abs(r.y - w.y) < Math.abs(hours.rows[row].y - w.y)) row = i;
    });
    if (Math.abs(hours.rows[row].y - w.y) > hours.pitch * 0.55) continue;
    const key = `${weekday}|${row}`;
    cells.set(key, [...(cells.get(key) ?? []), w]);
  }

  const classes: ParsedClass[] = [];
  for (const [key, cell] of cells) {
    const [weekday, row] = key.split("|").map(Number);
    let open: Open | null = null;
    const finish = () => {
      if (!open) return;
      const { rooms, ...entry } = open;
      // Drop the house icon that stands before the colon.
      const text = rooms.join(" ").replace(/^[^:]*:\s*/, "").trim();
      if (recognised) {
        const parts = text.split(/[,;]/).filter((part) => part.trim()).map(cleanRoom);
        entry.room = parts.map((part) => part.room).join(", ");
        entry.doubtful ||= !parts.length || parts.some((part) => !part.sure);
      } else entry.room = text;
      classes.push(entry);
      open = null;
    };
    const setGroup = (entry: ParsedClass, group: RegExpMatchArray) => {
      const letter = group[2].toUpperCase();
      entry.section = `${group[1].replace(/O/gi, "0").replace(/[Il]/g, "1").padStart(2, "0")}-${letter}`;
      entry.kind = KINDS[letter] ?? "";
      entry.doubtful = false;
    };
    let heading = "";
    for (const line of linesOf(cell, hours.pitch * 0.12)) {
      const course = line.match(COURSE);
      // A room such as "VR 074" looks like a course, so a course needs to come first in its cell or with a group.
      if (course && (!open || SECTION.test(line))) {
        finish();
        heading = line;
        const entry: Open = {
          weekday,
          starts: clock(hours.rows[row].at),
          ends: clock(hours.rows[row].at + hours.length),
          course: `${course[1].toUpperCase()} ${course[2].toUpperCase()}`,
          section: "",
          kind: "",
          room: "",
          doubtful: recognised,
          rooms: [],
        };
        const group = line.match(SECTION);
        if (group) setGroup(entry, group);
        open = entry;
      } else if (open) {
        // In a narrow column the group can wrap onto the next line.
        const wrapped: RegExpMatchArray | null =
          open.section || open.rooms.length ? null : `${heading} ${line}`.match(SECTION);
        if (wrapped) {
          setGroup(open, wrapped);
          const rest = `${heading} ${line}`.slice(wrapped.index! + wrapped[0].length).trim();
          if (rest) open.rooms.push(rest);
        } else open.rooms.push(line);
      }
    }
    finish();
  }
  const text = linesOf(words, hours.pitch * 0.12).join("\n");
  const term = text.match(/(\d{4})\s*[-–]\s*(\d{4})\s+(\d)\s+term/i);
  return { term: term ? `${term[1]}-${term[2]} ${term[3]} term` : "", classes };
}

/** Back-to-back slots of the same class become one class. */
export function joinSlots({ term, classes }: ParsedSchedule): ParsedSchedule {
  const joined: ParsedClass[] = [];
  for (const item of [...classes].sort(
    (a, b) => a.weekday - b.weekday || a.starts.localeCompare(b.starts),
  )) {
    const same = joined.find((m) => {
      const gap = minutes(item.starts) - minutes(m.ends);
      return (
        m.weekday === item.weekday && m.course === item.course &&
        m.section === item.section && m.room === item.room && gap >= 0 && gap <= 15
      );
    });
    if (same) {
      same.ends = item.ends;
      same.doubtful ||= item.doubtful;
    } else joined.push({ ...item });
  }
  return { term, classes: joined };
}

export const parseSchedule = (words: Word[]) => joinSlots(parseSlots(words));

const sameReading = (a: ParsedClass, b: ParsedClass) =>
  a.course === b.course && a.section === b.section && a.room === b.room;

/** Combine several readings of one picture: the clearest reading of each slot wins, and disagreement is flagged. */
export function combineReadings(readings: ParsedSchedule[]): ParsedSchedule {
  const slots = new Map<string, ParsedClass[]>();
  for (const { classes } of readings) {
    // Two classes in one slot stay apart; they keep their order within the cell.
    const seen = new Map<string, number>();
    for (const item of classes) {
      const cell = `${item.weekday} ${item.starts}`;
      const index = seen.get(cell) ?? 0;
      seen.set(cell, index + 1);
      const key = `${cell} ${index}`;
      slots.set(key, [...(slots.get(key) ?? []), item]);
    }
  }
  const classes = [...slots.values()].map((options) => {
    const votes = (item: ParsedClass) => options.filter((o) => sameReading(o, item)).length;
    const clear = options.filter((o) => !o.doubtful);
    const best = [...(clear.length ? clear : options)].sort((a, b) => votes(b) - votes(a))[0];
    return {
      ...best,
      doubtful: !clear.length || clear.some((o) => !sameReading(o, best)),
    };
  });
  return joinSlots({ term: readings.find((r) => r.term)?.term ?? "", classes });
}
