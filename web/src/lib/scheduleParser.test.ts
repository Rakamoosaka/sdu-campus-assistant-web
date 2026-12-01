import { describe, expect, it } from "vitest";
import { cleanRoom, combineReadings, parseSchedule, parseSlots, type Word } from "./scheduleParser";

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa"];
const word = (text: string, x: number, y: number): Word => ({ text, x: x - text.length * 4, y, width: text.length * 8 });

function page(cells: Record<string, string[]>, skip: string[] = []) {
  const words = DAYS.map((d, i) => word(d, 200 + i * 150, 50));
  for (let h = 8; h < 14; h++) {
    const y = 100 + (h - 8) * 100;
    words.push(word(`${String(h).padStart(2, "0")}:30`, 60, y - 12));
    words.push(word(`${String(h + 1).padStart(2, "0")}:20`, 60, y + 12));
  }
  for (const [key, lines] of Object.entries(cells)) {
    const [day, start] = key.split(" ");
    lines.forEach((line, i) =>
      words.push(word(line, 200 + DAYS.indexOf(day) * 150, 100 + (Number(start.slice(0, 2)) - 8) * 100 - 15 + i * 28)),
    );
  }
  return words.filter((w) => !skip.includes(w.text));
}
const brief = (words: Word[]) =>
  parseSchedule(words).classes.map((c) => `${c.weekday} ${c.starts}-${c.ends} ${c.course} ${c.section} ${c.kind} ${c.room}`);

describe("schedule parser", () => {
  const cells = {
    "Mo 08:30": ["INF 304 [04-P]", ": F202"],
    "Tu 09:30": ["INF 376 [03-N]", ": I 110, I 111"],
    "Tu 10:30": ["INF 376 [03-N]", ": I 110, I 111"],
    "Sa 13:30": ["INF 369 [02-P]", ": VR 72"],
  };
  const expected = [
    "0 08:30-09:20 INF 304 04-P practice F202",
    "1 09:30-11:20 INF 376 03-N lecture I 110, I 111",
    "5 13:30-14:20 INF 369 02-P practice VR 72",
  ];
  it("places classes by position and joins back-to-back slots", () =>
    expect(brief(page(cells))).toEqual(expected));
  it("fills in days and hours that were not recognised", () =>
    expect(brief(page(cells, ["We", "Sa", "10:30", "11:20"]))).toEqual(expected));
  it("keeps separate classes separate", () =>
    expect(brief(page({ "Mo 08:30": ["INF 304 [04-P]", ": F202"], "Mo 09:30": ["INF 304 [04-P]", ": F204"] }))).toHaveLength(2));
  it("reads a group that wrapped onto the next line", () => {
    expect(brief(page({ "Mo 08:30": ["INF 304 [04-", "P]", ": F202"] }))).toEqual(expected.slice(0, 1));
    expect(brief(page({ "Mo 08:30": ["INF 304", "[04-P] : F202"] }))).toEqual(["0 08:30-09:20 INF 304 04-P practice : F202".replace(": ", "")]);
  });
  it("finds nothing in an unrelated page", () =>
    expect(parseSchedule([word("Hello", 10, 10), word("08:30", 60, 80)]).classes).toEqual([]));
});

describe("text recognition fixes", () => {
  it.each([
    ["1202", "I202", true],
    ["1110", "I110", true],
    ["AHO1", "H01", false],
    ["VR74", "VR 74", true],
    ["VRT72", "VR 72", false],
    ["F2O2", "F202", false],
    ["G104", "G104", true],
    ["A110", "A110", false],
  ])("%s becomes %s", (raw, room, sure) => expect(cleanRoom(raw)).toEqual({ room, sure }));
  it("takes the clear reading of each slot and flags disagreement", () => {
    const read = (room: string) => parseSlots(page({ "Mo 08:30": ["INF 304 [04-P]", `: ${room}`] }), true);
    const pick = (...rooms: string[]) => combineReadings(rooms.map(read)).classes[0];
    expect(pick("VRT2", "VR 72")).toMatchObject({ room: "VR 72", doubtful: false });
    expect(pick("F202", "F204", "F204")).toMatchObject({ room: "F204", doubtful: true });
    expect(pick("F2O2")).toMatchObject({ room: "F202", doubtful: true });
  });
});
