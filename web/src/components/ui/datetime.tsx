import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "./button";
import {
  addDays,
  addMonths,
  campusTime,
  formatDate,
  formatDateTime,
  monthGrid,
  parseTime,
  times,
  weekdayOf,
} from "../../lib/dates";
import type { ControlProps } from "../../lib/form";

// A dialog behind the popover locks scrolling; let the popover's own lists scroll.
const scrollable = {
  onWheel: (e: React.SyntheticEvent) => e.stopPropagation(),
  onTouchMove: (e: React.SyntheticEvent) => e.stopPropagation(),
};

function Calendar({
  value,
  min,
  onPick,
}: {
  value: string;
  min: string;
  onPick: (date: string) => void;
}) {
  const today = campusTime().slice(0, 10);
  const [at, setAt] = useState(value || (min > today ? min : today));
  const grid = useRef<HTMLTableElement>(null);
  const moved = useRef(false);
  const heading = useId();
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLElement>(`[data-date="${at}"]`)?.focus();
  }, [at]);
  const go = (date: string, focus: boolean) => {
    moved.current = focus;
    setAt(date);
  };
  const keys: Record<string, (shift: boolean) => string> = {
    ArrowLeft: () => addDays(at, -1),
    ArrowRight: () => addDays(at, 1),
    ArrowUp: () => addDays(at, -7),
    ArrowDown: () => addDays(at, 7),
    Home: () => addDays(at, -weekdayOf(at)),
    End: () => addDays(at, 6 - weekdayOf(at)),
    PageUp: (shift) => addMonths(at, shift ? -12 : -1),
    PageDown: (shift) => addMonths(at, shift ? 12 : 1),
  };
  return (
    <div className="calendar">
      <div className="calendar-head">
        <button
          type="button"
          aria-label="Previous month"
          disabled={!!min && at.slice(0, 7) <= min.slice(0, 7)}
          onClick={() => go(addMonths(at, -1), false)}
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <strong id={heading} aria-live="polite">
          {formatDate(at, { month: "long", year: "numeric" })}
        </strong>
        <button type="button" aria-label="Next month" onClick={() => go(addMonths(at, 1), false)}>
          <ChevronRight size={18} aria-hidden />
        </button>
      </div>
      <table
        ref={grid}
        role="grid"
        aria-labelledby={heading}
        onKeyDown={(e) => {
          const next = keys[e.key]?.(e.shiftKey);
          if (!next) return;
          e.preventDefault();
          go(min && next < min ? min : next, true);
        }}
      >
        <thead>
          <tr>
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => (
              <th key={day} scope="col" abbr={day}>
                {day.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthGrid(at).map((week) => (
            <tr key={week[0]}>
              {week.map((date) => (
                <td key={date} role="gridcell" aria-selected={date === value}>
                  <button
                    type="button"
                    data-date={date}
                    tabIndex={date === at ? 0 : -1}
                    disabled={!!min && date < min}
                    aria-label={formatDate(date, {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}
                    aria-current={date === today ? "date" : undefined}
                    className={
                      (date.slice(0, 7) === at.slice(0, 7) ? "" : "outside ") +
                      (date === value ? "selected" : "")
                    }
                    onClick={() => {
                      go(date, false);
                      onPick(date);
                    }}
                  >
                    {Number(date.slice(8))}
                  </button>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const HALF_HOURS = times(30);

/** A date and time button that opens a calendar. `value` and `min` are campus wall-clock strings. */
export function DateTimePicker({
  value,
  onChange,
  min = "",
  placeholder = "Choose date and time",
  id,
  ...aria
}: ControlProps & {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const date = value.slice(0, 10),
    time = value.slice(11);
  const minTime = date && date === min.slice(0, 10) ? min.slice(11) : "";
  useEffect(() => setTyped(time), [time, open]);
  function scrollTimes() {
    const box = list.current;
    const item = box?.querySelector<HTMLElement>(`[data-time="${time || "09:00"}"]`);
    if (!box || !item) return;
    box.scrollTop = item.offsetTop - box.clientHeight / 2 + 18;
    box.scrollLeft = item.offsetLeft - box.clientWidth / 2 + 30;
  }
  useLayoutEffect(scrollTimes, [time]);
  function firstTime(day: string) {
    // A sensible start: the next half hour today, otherwise 09:00, never before the minimum.
    const now = campusTime();
    const floor = day === min.slice(0, 10) ? min.slice(11) : "";
    const from = day === now.slice(0, 10) ? now.slice(11) : "08:59";
    return HALF_HOURS.find((t) => t > from && t > floor) || "23:30";
  }
  function setTime(next: string) {
    const day = date || (min > campusTime() ? min : campusTime()).slice(0, 10);
    onChange(`${day}T${next}`);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div className="date-field">
        <Popover.Trigger asChild>
          <button
            type="button"
            id={id}
            className={"date-trigger" + (value ? "" : " empty")}
            aria-labelledby={`${id}-label ${id}-value`}
            {...aria}
          >
            <CalendarDays size={17} aria-hidden />
            <span id={`${id}-value`}>{value ? formatDateTime(value) : placeholder}</span>
          </button>
        </Popover.Trigger>
        {value && (
          <button
            type="button"
            className="date-clear"
            aria-label="Clear date"
            onClick={() => onChange("")}
          >
            <X size={15} aria-hidden />
          </button>
        )}
      </div>
      <Popover.Portal>
        <Popover.Content
          className="date-popover"
          align="start"
          sideOffset={6}
          collisionPadding={10}
          aria-label="Choose date and time"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            scrollTimes();
            (e.currentTarget as HTMLElement)
              .querySelector<HTMLElement>('.calendar td button[tabindex="0"]')
              ?.focus();
          }}
          {...scrollable}
        >
          <Calendar
            value={date}
            min={min.slice(0, 10)}
            onPick={(day) => {
              const keep = time && !(day === min.slice(0, 10) && time <= min.slice(11));
              onChange(`${day}T${keep ? time : firstTime(day)}`);
            }}
          />
          <div className="time-side">
            <input
              aria-label="Time"
              inputMode="numeric"
              placeholder="--:--"
              value={typed}
              aria-invalid={(typed && !parseTime(typed)) || undefined}
              onChange={(e) => {
                setTyped(e.target.value);
              }}
              onBlur={() => {
                const next = parseTime(typed);
                if (next) setTime(next);
                setTyped(next || time);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const next = parseTime(typed);
                if (next) {
                  setTime(next);
                  setOpen(false);
                }
              }}
            />
            <div className="time-list" ref={list} role="group" aria-label="Times">
              {HALF_HOURS.map((t) => (
                <button
                  type="button"
                  key={t}
                  data-time={t}
                  tabIndex={t === time || (!time && t === "09:00") ? 0 : -1}
                  aria-pressed={t === time}
                  disabled={!!minTime && t <= minTime}
                  onClick={() => setTime(t)}
                  onKeyDown={(e) => {
                    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
                    if (!step) return;
                    e.preventDefault();
                    const next = step > 0 ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
                    (next as HTMLElement | null)?.focus();
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          <div className="date-foot">
            <small>Almaty time</small>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A time you can type ("9", "930") or choose from a list. */
export function TimeField({
  value,
  onChange,
  step = 10,
  className = "",
  ...control
}: Partial<ControlProps> & {
  value: string;
  onChange: (value: string) => void;
  step?: number;
  className?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false),
    [text, setText] = useState(value),
    [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const options = times(step, 7 * 60, 22 * 60);
  useEffect(() => setText(value), [value]);
  function scrollToActive() {
    const item = list.current?.children[Math.max(active, 0)] as HTMLElement | undefined;
    if (item) list.current!.scrollTop = item.offsetTop - list.current!.clientHeight / 2 + 18;
  }
  useLayoutEffect(scrollToActive, [active]);
  function show() {
    const now = parseTime(text) || "09:00";
    const near = options.findIndex((t) => t >= now);
    setActive(near < 0 ? options.length - 1 : near);
    setOpen(true);
  }
  function commit(next: string) {
    setOpen(false);
    setText(next);
    if (next !== value) onChange(next);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className={"time-field " + className} ref={box}>
          <input
            {...control}
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="none"
            aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
            inputMode="numeric"
            autoComplete="off"
            placeholder="--:--"
            value={text}
            onClick={show}
            onChange={(e) => {
              setText(e.target.value);
              setOpen(false);
              // Complete times count at once; the rest is tidied when leaving the field.
              if (/^\d\d:\d\d$/.test(e.target.value) && parseTime(e.target.value))
                onChange(e.target.value);
            }}
            onBlur={() => {
              setOpen(false);
              const next = parseTime(text);
              setText(next || text);
              if ((next || text.trim()) !== value) onChange(next || text.trim());
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (!open) show();
                else
                  setActive((i) =>
                    Math.min(options.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1))),
                  );
              } else if (e.key === "Enter" && open) {
                e.preventDefault();
                commit(options[active]);
              } else if (e.key === "Escape" && open) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(false);
              }
            }}
          />
          <ChevronDown size={15} aria-hidden />
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          role="presentation"
          className="time-popover"
          align="start"
          sideOffset={4}
          collisionPadding={10}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            scrollToActive();
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (box.current?.contains(e.target as Node)) e.preventDefault();
          }}
          {...scrollable}
        >
          <div className="time-list" role="listbox" id={listId} aria-label="Times" ref={list}>
            {options.map((t, i) => (
              <button
                type="button"
                key={t}
                id={`${listId}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={t === value}
                className={i === active ? "active" : ""}
                // Keep the focus in the field so leaving it does not undo the choice.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => commit(t)}
              >
                {t}
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
