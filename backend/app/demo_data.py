"""Made-up content for trying the app locally, so every page has something to show.

Loaded only when DEMO_DATA is set and the server is not hosted (see main.py), and only into
an empty database. Nothing here is real campus information.
"""
from __future__ import annotations

import math
import secrets
import struct
import zlib
from datetime import datetime, timedelta, timezone


def picture(width: int, height: int, top: tuple, bottom: tuple, circles: list[tuple]) -> bytes:
    """A small PNG: a vertical gradient with soft circles, so no image files are needed."""
    rows = []
    for y in range(height):
        t = y / (height - 1)
        base = [round(a + (b - a) * t) for a, b in zip(top, bottom)]
        row = bytearray(b"\x00")
        for x in range(width):
            r, g, b = base
            for cx, cy, radius, colour, strength in circles:
                d = math.hypot(x - cx * width, y - cy * height) / (radius * width)
                if d < 1:
                    k = strength * (1 - d * d)
                    r, g, b = (round(c + (o - c) * k) for c, o in zip((r, g, b), colour))
            row += bytes((r, g, b))
        rows.append(bytes(row))
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b""))


def seed(session, m) -> None:
    """`m` is the app module, passed in to avoid a circular import."""
    from sqlmodel import select
    if session.exec(select(m.Announcement)).first() or session.exec(select(m.InaccuracyReport)).first():
        return
    now = datetime.now(timezone.utc)
    ago = lambda **kw: now - timedelta(**kw)
    ahead = lambda **kw: now + timedelta(**kw)
    place = {p["map_key"]: p["id"] for p in m.CAMPUS_MAP["places"]}
    user = {u.email.split("@")[0]: u for u in session.exec(select(m.User)).all()}
    admin, student, other, teacher = "240000002", "240103049", "240103050", "240000001"

    def campus_day(days: int, hour: int, minute: int = 0) -> datetime:
        local = now.astimezone(m.TZ).replace(hour=hour, minute=minute, second=0, microsecond=0)
        return (local + timedelta(days=days)).astimezone(timezone.utc)

    def class_hours(hours: int) -> datetime:
        """Roughly `hours` ago, moved into the school day (students search between classes)."""
        local = (now - timedelta(hours=hours)).astimezone(m.TZ)
        moved = local.replace(hour=9 + hours % 9, minute=hours * 7 % 60)
        return (moved if moved <= now else moved - timedelta(days=1)).astimezone(timezone.utc)

    # Pictures
    images = {}
    for key, top, bottom, circles in (
        ("fair", (31, 59, 110), (38, 98, 223), [(0.2, 0.3, 0.35, (213, 161, 74), 0.9), (0.8, 0.75, 0.45, (120, 170, 255), 0.6)]),
        ("library", (15, 110, 105), (98, 195, 193), [(0.7, 0.35, 0.4, (255, 244, 214), 0.8), (0.15, 0.85, 0.3, (20, 70, 90), 0.6)]),
        ("sport", (122, 31, 43), (220, 120, 70), [(0.5, 0.45, 0.5, (255, 210, 120), 0.75)]),
    ):
        image = m.AnnouncementImage(id=secrets.token_urlsafe(16), content_type="image/png",
                                    # The fair is a tall poster, like most real announcements.
                                    data=picture(*((300, 420) if key == "fair" else (480, 300)), top, bottom, circles),
                                    created_at=now)
        session.add(image)
        images[key] = image.id

    news = [
        dict(kind="service", pinned=True, title="Block F lift is out of order",
             body="The lift in the middle of the Block F corridor is being repaired.\nUse the lifts in Block D or Block H until it is back.",
             location_id=place["lift_block_f"], published_at=ago(hours=5), ends_at=ahead(days=4)),
        dict(kind="event", title="Career fair in the Red Hall",
             body="Meet more than 30 employers from tech, finance and education. Bring printed CVs and your student card.\n\nRegistration: https://sdu.edu.kz/career",
             location_id=place["red_hall"], published_at=ago(days=2), event_starts=campus_day(1, 11), event_ends=campus_day(1, 15),
             image_id=images["fair"], image_alt="Illustration for the career fair"),
        dict(kind="event", title="Chess club evening",
             body="Everyone is welcome, boards are provided. Beginners get a short lesson first.",
             location_id=place["wifi_zone"], published_at=ago(hours=3), event_starts=ago(minutes=40), event_ends=ahead(hours=2)),
        dict(kind="news", title="Library open until 22:00 during the exam weeks",
             body=("The library stays open later from Monday to Friday for the next two weeks.\n\n"
                   "Bring your student card after 20:00. The quiet floor is for silent study only, and group rooms on floor 2 "
                   "can be booked at the desk. Please take your things with you when you leave for lunch: seats are limited and "
                   "unattended places are cleared every hour."),
             location_id=place["library"], published_at=ago(days=1), image_id=images["library"],
             image_alt="Illustration for the library"),
        dict(kind="service", title="Print & Stationery closes early on Friday",
             body="It closes at 14:00 this Friday for stocktaking. Normal hours from Monday.",
             location_id=place["print_shop"], published_at=ago(days=3), ends_at=ahead(days=3)),
        dict(kind="event", title="University football final",
             body="Faculty of Engineering against SDU Business School. Come and support your team!",
             published_at=ago(days=1), event_starts=campus_day(5, 16), image_id=images["sport"],
             image_alt="Illustration for the football final"),
        dict(kind="news", title="Winter holiday opening hours",
             body="Campus opening hours for the winter holidays will be posted here.",
             published_at=ago(minutes=5), starts_at=ahead(days=3)),
        dict(kind="news", title="Student council elections",
             body="Voting has closed. Thank you to everyone who took part.",
             published_at=ago(days=12), ends_at=ago(days=2)),
    ]
    for item in news:
        session.add(m.Announcement(**item))

    # Reports: some waiting for the admin, some answered, and a few of the admin's own.
    def edge(near: str, index: int = 0) -> tuple[str, str]:
        row = m.nearby_connections(m.CAMPUS_MAP, near)[index]
        return row["a"], row["b"]
    reports = [
        dict(author=student, kind="location", location_id=place["canteen_shop"], created_at=ago(minutes=25),
             message="The food point now opens at 8:30, not 9:00. It says so on the door."),
        dict(author=other, kind="location", location_id=place["canteen_shop"], created_at=ago(hours=2),
             message="Opening hours are wrong, they open earlier now."),
        dict(author="guest", kind="path", location_id=place["d201"], created_at=ago(hours=1),
             edge=edge("d201"), message="Boxes from the move block this part of the corridor."),
        dict(author=student, kind="location", location_id=place["medical_point"], created_at=ago(days=1),
             status="reviewing", message="Is the medical point open on Saturdays? The app doesn't say.",
             resolution_note="We asked the medical point and will update the hours this week."),
        dict(author=other, kind="path", location_id=place["g101"], created_at=ago(days=2), status="resolved",
             edge=edge("g101"), closure=("closed", ahead(days=2)),
             message="The corridor is closed for floor repairs.",
             resolution_note="Thanks! Routes go around it until the repair is finished."),
        dict(author=student, kind="path", location_id=place["stair_block_e"], created_at=ago(days=3), status="resolved",
             edge=edge("e104"), closure=("not_step_free", None),
             message="There's a step at the doorway here now, wheelchairs can't pass.",
             resolution_note="Marked as not step-free. Step-free routes now avoid it."),
        dict(author=other, kind="location", location_id=place["library"], created_at=ago(days=4), status="rejected",
             message="The library closes at 18:00.",
             resolution_note="We checked: the library is open until 22:00 during exam weeks."),
        dict(author=student, kind="location", location_id=place["cloakroom"], created_at=ago(days=6), status="withdrawn",
             message="Cloakroom is closed."),
        dict(author=admin, kind="location", location_id=place["print_shop"], created_at=ago(days=1), status="resolved",
             unread=True, message="The printer on the left doesn't take cards any more.",
             resolution_note="Fixed on the spot, the card reader works again."),
        dict(author=admin, kind="path", location_id=place["h101"], created_at=ago(hours=6),
             edge=edge("h101"), message="The doors here are locked in the evening."),
        dict(author=admin, kind="location", location_id=place["red_canteen"], created_at=ago(days=5), status="reviewing",
             message="Red Canteen has more seats now, maybe update the description.",
             resolution_note="Thanks, we'll count them this week."),
    ]
    for r in reports:
        a, b = r.pop("edge", (None, None))
        closure = r.pop("closure", None)
        report = m.InaccuracyReport(
            author=r.pop("author"), kind=r.pop("kind"), location_id=r.pop("location_id"), message=r.pop("message"),
            created_at=r.pop("created_at"), status=r.pop("status", "new"), resolution_note=r.pop("resolution_note", ""),
            edge_a=a, edge_b=b, reporter_unread=r.pop("unread", False))
        if report.status != "new":
            report.updated_at = report.created_at + timedelta(hours=3)
        session.add(report)
        session.flush()
        if closure:
            session.add(m.PathStatus(edge_a=a, edge_b=b, state=closure[0], reopens_at=closure[1], report_id=report.id,
                                     note=report.resolution_note, created_at=report.updated_at))

    # Timetables, saved places and searches.
    week = [(0, "08:30", "09:20", "INF 304", "01-N", "lecture", "F202"),
            (0, "09:30", "11:20", "INF 304", "04-P", "practice", "I 202"),
            (1, "10:30", "11:20", "MAT 201", "02-N", "lecture", "D113/C1"),
            (1, "13:30", "15:20", "CSS 280", "02-N", "lecture", "VR 74"),
            (2, "09:30", "10:20", "INF 376", "01-N", "lecture", "I110/I111"),
            (2, "12:30", "14:20", "ENG 102", "05-P", "practice", "E203"),
            (3, "08:30", "10:20", "MDE 162", "05-P", "practice", "G104"),
            (3, "14:30", "15:20", "INF 321", "01-N", "lecture", "H 01"),
            (4, "10:30", "12:20", "INF 376", "03-P", "practice", "D218/A2"),
            (5, "09:30", "10:20", "HIS 101", "01-N", "lecture", "VR 12")]
    for sdu_id in (admin, student, teacher):
        if sdu_id in user:
            for day, starts, ends, course, section, kind, room in week:
                session.add(m.WeeklyClass(user_id=user[sdu_id].id, weekday=day, starts=starts, ends=ends, course=course,
                                          section=section, kind=kind, room=room, term="2026-2027 1 term"))
    for sdu_id, keys in ((admin, ["library", "main_canteen", "bochka_2", "i110_i111"]), (student, ["library", "f202", "medical_point"])):
        for key in keys:
            if sdu_id in user and key in place:
                session.add(m.Favorite(user_id=user[sdu_id].id, location_id=place[key]))
    # Searches over the last two weeks: what was opened, and what nobody could find.
    found = (("library", "library", 14), ("canteen", "main_canteen", 11), ("d113", "bochka_2", 8),
             ("printer", "print_shop", 7), ("medical", "medical_point", 5), ("i110", "i110_i111", 4),
             ("wifi zone", "wifi_zone", 3), ("red hall", "red_hall", 3), ("chill room", "chill_room_men", 2))
    for query, key, count in found:
        for n in range(count):
            session.add(m.SearchLog(actor="public", query=query, source="map" if n % 3 else "finder", results=3,
                                    selected_location_id=place.get(key), created_at=class_hours(n * 9 + 2)))
    for query, count in (("gym", 9), ("atm", 6), ("dean office", 5), ("parking", 3), ("prayer room", 2)):
        for n in range(count):
            session.add(m.SearchLog(actor="public", query=query, source="map", results=0, created_at=class_hours(n * 13 + 5)))
    for query in ("sports hall", "gym", "swimming pool"):
        session.add(m.SearchLog(actor="assistant", query=query, source="assistant", results=0, created_at=class_hours(30)))
    # Older searches, so "this week" can be compared with the week before.
    for n in range(28):
        session.add(m.SearchLog(actor="public", query="library", source="map", results=3,
                                selected_location_id=place["library"], created_at=ago(days=8, hours=n * 5)))
    # Routes people asked for.
    for start, dest, count in (("entrance_c_main", "bochka_2", 12), ("entrance_c_main", "library", 9),
                               ("entrance_c_main", "h101", 6), ("main_canteen", "d201", 4)):
        for n in range(count):
            session.add(m.RouteLog(start_location_id=place[start], destination_location_id=place[dest],
                                   created_at=class_hours(n * 11 + 3)))
