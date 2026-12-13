"""Search and route analytics turned into a short, plain summary for campus staff.

Everything here is anonymous: words people searched, places they opened and routes they
asked for, with counts and times. The sentences are written by fixed rules from the numbers,
so they never say anything the data does not show.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timedelta, timezone

DAY_NAMES = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"]


def clean_query(query: str) -> str:
    return " ".join(query.lower().split())


def period_label(days: int | None) -> tuple[str, str]:
    # Rolling periods, named as such: "this week" would suggest Monday to today.
    if days == 7:
        return "Last 7 days", "the 7 days before"
    if days == 30:
        return "Last 30 days", "the 30 days before"
    return "All time", ""


def change_text(now: int, before: int, previous: str) -> str:
    if not previous or not before:
        return ""
    pct = round((now - before) / before * 100)
    if abs(pct) < 5:
        return f", about the same as {previous}"
    return f", {'up' if pct > 0 else 'down'} {abs(pct)}% from {previous}"


def part_of_day(hour: int) -> str:
    if 8 <= hour < 12:
        return "in the morning"
    if 12 <= hour < 14:
        return "around lunch"
    if 14 <= hour < 18:
        return "in the afternoon"
    if 18 <= hour < 23:
        return "in the evening"
    return "at night"


def names(items: list[str]) -> str:
    items = [f"**{i}**" for i in items]
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def build(searches: list, previous_count: int, routes: list, places: dict[int, str], tz, days: int | None,
          dismissed: set[str], route_issues) -> dict:
    """`searches`: rows with query, source, results, selected_location_id, created_at.
    `routes`: rows with start_location_id, destination_location_id, created_at.
    `route_issues(start, destination)` returns problems on that route (closures, open reports)."""
    title, previous = period_label(days)
    finished = [s for s in searches if s.source != "assistant"]
    total = len(finished)

    # What people looked for: the place they opened, or the destination they asked a route to.
    looked = Counter(s.selected_location_id for s in finished if s.selected_location_id in places)
    looked.update(r.destination_location_id for r in routes if r.destination_location_id in places)
    top_places = [{"id": pid, "name": places[pid], "count": n} for pid, n in looked.most_common(8)]

    # What they could not find: searches with no result, from the map, Find a place or the assistant.
    missing = Counter(clean_query(s.query) for s in searches if s.results == 0 and len(clean_query(s.query)) >= 2)
    not_found = [{"query": q, "count": n} for q, n in missing.most_common() if q not in dismissed][:8]

    pairs = Counter((r.start_location_id, r.destination_location_id) for r in routes
                    if r.start_location_id in places and r.destination_location_id in places)
    top_routes = []
    for (start, dest), n in pairs.most_common(5):
        top_routes.append({"start_id": start, "destination_id": dest, "start": places[start], "destination": places[dest],
                           "count": n, "issues": route_issues(start, dest)})

    per_day = Counter(s.created_at.astimezone(tz).date().isoformat() for s in finished)
    slots = Counter((s.created_at.astimezone(tz).weekday(), s.created_at.astimezone(tz).hour) for s in finished)

    # --- The summary, sentence by sentence ---------------------------------
    summary = []
    if total:
        summary.append(f"{total} search{'es' if total != 1 else ''}{change_text(total, previous_count, previous)}.")
    else:
        summary.append("No searches yet in this period.")
    if top_places:
        summary.append(f"Students mostly looked for {names([p['name'] for p in top_places[:3]])}.")
    if not_found:
        summary.append(f"They couldn't find {len(not_found)} thing{'s' if len(not_found) != 1 else ''}: "
                       + ", ".join(f"“{n['query']}” ({n['count']}×)" for n in not_found[:3])
                       + ("…" if len(not_found) > 3 else "."))
    if top_routes:
        r = top_routes[0]
        summary.append(f"The most requested route was **{r['start']} → {r['destination']}** ({r['count']}×).")
    if total >= 20:
        # Hour-by-hour slots are too thin to read; name the busiest day and part of the day.
        day = Counter(d for d, _ in slots.elements()).most_common(1)[0][0]
        part = Counter(part_of_day(h) for _, h in slots.elements()).most_common(1)[0][0]
        summary.append(f"Busiest day: {DAY_NAMES[day]}; most searches came {part}.")
    gaps = Counter(clean_query(s.query) for s in searches if s.source == "assistant" and s.results == 0)
    busiest = None
    if total >= 20:
        busiest = {"day": DAY_NAMES[Counter(d for d, _ in slots.elements()).most_common(1)[0][0]],
                   "time": Counter(part_of_day(h) for _, h in slots.elements()).most_common(1)[0][0]}
    if gaps:
        summary.append(f"The assistant had no answer for {sum(gaps.values())} question{'s' if sum(gaps.values()) != 1 else ''}.")

    todo = [{"kind": "missing", "query": n["query"], "count": n["count"],
             "text": f"Students searched “{n['query']}” {n['count']}× and found nothing."}
            for n in not_found if n["count"] >= 2]  # one-off searches are noise, not work
    todo += [{"kind": "route", "start_id": r["start_id"], "destination_id": r["destination_id"], "count": r["count"],
              "text": f"{r['start']} → {r['destination']} was asked for {r['count']}×, and {issue}."}
             for r in top_routes for issue in r["issues"][:1]]
    # The problems that affect the most people come first, whatever their kind.
    todo.sort(key=lambda t: -t["count"])

    # Every day of the period, quiet days included, so the chart shows gaps as gaps.
    # All time shows the last 60 days; a longer row of columns can't be read.
    today = datetime.now(tz).date()
    first = today - timedelta(days=(days or 60) - 1)
    if not days and per_day:
        first = max(first, min(datetime.fromisoformat(d).date() for d in per_day))
    every_day = [((first + timedelta(days=i)).isoformat(), per_day.get((first + timedelta(days=i)).isoformat(), 0))
                 for i in range((today - first).days + 1)]

    stats = {"searches": total, "previous": previous_count if previous else None,
             "found": sum(1 for s in finished if s.selected_location_id),
             "no_results": sum(1 for s in finished if s.results == 0),
             "routes": len(routes), "assistant_unanswered": sum(gaps.values())}

    return {"title": title, "days": days, "total": total, "previous_total": previous_count,
            "previous_label": previous, "stats": stats, "busiest_time": busiest, "daily": every_day,
            "assistant_gaps": [{"query": q, "count": n} for q, n in gaps.most_common(6) if q not in dismissed],
            "summary": summary, "todo": todo, "top_places": top_places, "not_found": not_found,
            "top_routes": top_routes, "per_day": sorted(per_day.items()),
            "busiest": [{"weekday": DAY_NAMES[d], "hour": h, "count": n} for (d, h), n in slots.most_common(3)]}
