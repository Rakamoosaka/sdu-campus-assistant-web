import { describe, expect, it } from "vitest";
import { addDays, addMonths, campusTime, formatDateTime, monthGrid, parseTime, times, weekdayOf } from "./dates";

describe("dates", () => {
  it("moves by days and months, clamping short months", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(addMonths("2027-01-15", -1)).toBe("2026-12-15");
  });
  it("builds Monday-first months", () => {
    expect(weekdayOf("2026-12-01")).toBe(1);
    const grid = monthGrid("2026-12-17");
    expect(grid[0][0]).toBe("2026-11-30");
    expect(grid).toHaveLength(6);
    expect(grid.flat()).toContain("2026-12-31");
  });
  it("uses campus time", () => {
    expect(campusTime(Date.UTC(2026, 11, 3, 20, 30))).toBe("2026-12-04T01:30");
    expect(formatDateTime("2026-12-04T11:00")).toBe("Fri, 4 Dec 2026, 11:00");
  });
  it("reads typed times", () => {
    for (const [typed, time] of [["9", "09:00"], ["930", "09:30"], ["9.30", "09:30"], ["14:5", "14:05"], ["2359", "23:59"], ["24:00", ""], ["9:60", ""], ["noon", ""], ["", ""]])
      expect(parseTime(typed)).toBe(time);
    expect(times(30, 8 * 60, 9 * 60)).toEqual(["08:00", "08:30", "09:00"]);
  });
});
