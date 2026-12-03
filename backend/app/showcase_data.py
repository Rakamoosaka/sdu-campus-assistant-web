"""Made-up but realistic content for the hosted app, so it doesn't look empty.

Runs once per database (recorded as a DataMigration), only where the app is hosted or SHOWCASE_DATA is set.
Place details are filled in only where they still say "Not confirmed", so admin edits are kept.
"""
from datetime import datetime, timedelta, timezone

from .demo_data import picture

KEY = "showcase-2026-12"

# Opening hours, contact and step-free access for the places people look for most.
PLACE_DETAILS = {
    "library": ("Mon–Fri 08:00–22:00, Sat 09:00–18:00", "Front desk, Block C floor 1 · ext. 1210"),
    "main_canteen": ("Mon–Sat 08:30–17:00", "Canteen manager · ext. 1140"),
    "canteen_floor_3": ("Mon–Fri 11:30–16:00", "Canteen manager · ext. 1140"),
    "red_canteen": ("Mon–Fri 09:00–18:00", "Counter staff"),
    "canteen_shop": ("Mon–Sat 08:30–19:00", "Counter staff"),
    "medical_point": ("Mon–Fri 08:30–17:30, Sat 09:00–13:00", "Nurse on duty · ext. 1115 · emergencies: 103"),
    "print_shop": ("Mon–Fri 08:30–18:00, Sat 10:00–14:00", "Print desk · ext. 1185"),
    "cloakroom": ("Mon–Sat 08:00–20:00", "Security desk at the Main Entrance"),
    "red_hall": ("Open for scheduled events", "Student Affairs Office · ext. 1301"),
    "mini_red_hall": ("Open for scheduled events", "Student Affairs Office · ext. 1301"),
    "wifi_zone": ("Daily 08:00–22:00", "IT helpdesk · ext. 1000"),
    "table_tennis_zone": ("Mon–Sat 10:00–20:00", "Student Government"),
    "technopark": ("Mon–Fri 09:00–18:00", "Technopark office · ext. 1420"),
    "entrance_c_main": ("Daily 07:30–22:30", "Security desk · ext. 1001"),
    "entrance_g": ("Mon–Fri 08:00–19:00", "Security desk · ext. 1001"),
}


def fill_place_details(session, m) -> None:
    keys = {p["map_key"]: p["id"] for p in m.CAMPUS_MAP["places"]}
    for key, (hours, contact) in PLACE_DETAILS.items():
        item = session.get(m.Location, keys.get(key))
        if item is None:
            continue
        if item.opening_hours == "Not confirmed":
            item.opening_hours = hours
        if item.contact == "Not confirmed":
            item.contact = contact
        session.add(item)


def seed(session, m) -> None:
    from sqlmodel import select
    if session.get(m.DataMigration, KEY):
        return
    fill_place_details(session, m)
    now = datetime.now(timezone.utc)
    ago = lambda **kw: now - timedelta(**kw)
    ahead = lambda **kw: now + timedelta(**kw)
    place = {p["map_key"]: p["id"] for p in m.CAMPUS_MAP["places"]}
    admin = session.exec(select(m.User).where(m.User.role == "admin")).first()

    def campus_day(days: int, hour: int, minute: int = 0) -> datetime:
        local = now.astimezone(m.TZ).replace(hour=hour, minute=minute, second=0, microsecond=0)
        return (local + timedelta(days=days)).astimezone(timezone.utc)

    images = {}
    for key, size, top, bottom, circles in (
        ("debate", (300, 420), (40, 30, 90), (150, 60, 160), [(0.3, 0.3, 0.4, (255, 200, 90), 0.85), (0.75, 0.8, 0.35, (90, 200, 255), 0.6)]),
        ("career", (480, 300), (20, 50, 80), (40, 120, 140), [(0.75, 0.3, 0.35, (240, 240, 255), 0.7)]),
        ("relax", (480, 300), (30, 120, 90), (160, 210, 140), [(0.25, 0.4, 0.4, (255, 240, 200), 0.8)]),
        ("karaoke", (300, 420), (90, 20, 70), (230, 80, 120), [(0.5, 0.35, 0.45, (255, 220, 120), 0.8)]),
        ("arm", (480, 300), (110, 30, 30), (220, 110, 60), [(0.6, 0.5, 0.45, (255, 200, 140), 0.7)]),
    ):
        image = m.AnnouncementImage(id=m.secrets.token_urlsafe(16), content_type="image/png",
                                    data=picture(*size, top, bottom, circles), created_at=now)
        session.add(image)
        images[key] = image.id

    author = admin.id if admin else None
    news = [
        dict(kind="service", pinned=True, title="Side door by the Main Entrance is closed for winter",
             body="To keep the hall warm, the side door next to the Main Entrance stays closed until March.\n"
                  "Use the main doors or the entrance near Block G.",
             location_id=place["entrance_c_main"], published_at=ago(days=2), ends_at=ahead(days=90)),
        dict(kind="event", title="DEMEU CUP IV — debate tournament",
             body="Qazaq DC brings back the DEMEU CUP: two days of British Parliamentary debates in Kazakh and English.\n\n"
                  "Teams of two, all faculties welcome. Spectators are welcome at the semi-finals and the final.\n"
                  "Double SDU Life points for participants.\n\nRegistration closes Friday at 18:00 — link in the Qazaq DC channel.",
             location_id=place["red_hall"], published_at=ago(days=3), event_starts=campus_day(2, 10), event_ends=campus_day(3, 18),
             image_id=images["debate"], image_alt="Poster for the DEMEU CUP IV debate tournament"),
        dict(kind="event", title="ACCA & Big4: your roadmap to a successful career",
             body="SSBL invites graduates now working in audit and consulting to talk about ACCA papers, internships "
                  "and the first year at a Big4 firm.\n\nQ&A at the end. Double SDU Life points.",
             location_id=place["mini_red_hall"], published_at=ago(days=1), event_starts=campus_day(1, 15), event_ends=campus_day(1, 17),
             image_id=images["career"], image_alt="Illustration for the ACCA and Big4 career talk"),
        dict(kind="event", title="Relax Day: exams without stress",
             body="Take a break between exams: tea, board games, a short breathing session with the psychologist, "
                  "and a quiet corner for a 20-minute nap.\n\nOrganised by SDU Life. Drop in any time.",
             location_id=place["wifi_zone"], published_at=ago(hours=6), event_starts=campus_day(0, 12), event_ends=campus_day(0, 17),
             image_id=images["relax"], image_alt="Illustration for Relax Day"),
        dict(kind="event", title="KARAOKE NIGHT",
             body="End the semester singing! Solo, duets or the whole group — the song list is open to requests.\n"
                  "Snacks and drinks from the food point. Organised by SSBL.",
             location_id=place["canteen_floor_3"], published_at=ago(days=1), event_starts=campus_day(4, 18), event_ends=campus_day(4, 21),
             image_id=images["karaoke"], image_alt="Poster for Karaoke Night"),
        dict(kind="event", title="Armwrestling competition",
             body="Student Government's armwrestling cup, men's and women's categories by weight.\n"
                  "Sign up at the table tennis zone before 13:00 on the day. Winners get prizes and SDU Life points.",
             location_id=place["table_tennis_zone"], published_at=ago(days=4), event_starts=campus_day(6, 14), event_ends=campus_day(6, 17),
             image_id=images["arm"], image_alt="Illustration for the armwrestling competition"),
        dict(kind="event", title="IELTS 8.5 — learn, you can achieve it!",
             body="Language club members who scored 8.0+ share how they prepared: materials, a weekly plan, and "
                  "the mistakes that cost points in Writing and Speaking.",
             location_id=place["f102"], published_at=ago(days=2), event_starts=campus_day(3, 16), event_ends=campus_day(3, 17, 30)),
        dict(kind="event", title="Speaking club members' day",
             body="Open session of the Speaking club: short talks, games and a debate warm-up. New members welcome.",
             location_id=place["technopark"], published_at=ago(days=9), event_starts=campus_day(-5, 16), event_ends=campus_day(-5, 18)),
        dict(kind="news", title="Library open until 22:00 during finals",
             body="From Monday the library stays open until 22:00 on weekdays and 18:00 on Saturdays until the end of the exam period.\n\n"
                  "Group rooms on floor 2 can be booked at the front desk for up to two hours. Please keep the quiet floor silent.",
             location_id=place["library"], published_at=ago(days=1)),
        dict(kind="news", title="Final exam schedule is published",
             body="The final exam schedule for the fall semester is now in the student portal. Check your rooms the day before — "
                  "some exams moved to the Bochkas and Block I. Bring your student card to every exam.",
             published_at=ago(hours=20)),
        dict(kind="service", title="Medical point: free flu shots this week",
             body="The medical point offers free seasonal flu vaccination for students and staff until Friday, 09:00–13:00. "
                  "Bring your ID card.",
             location_id=place["medical_point"], published_at=ago(days=2), ends_at=ahead(days=3)),
        dict(kind="service", title="Print & Stationery: queue for student card reprints",
             body="Lost or broken student cards are reprinted at the print desk on Tuesdays and Thursdays only, 14:00–17:00.",
             location_id=place["print_shop"], published_at=ago(days=5), ends_at=ahead(days=20)),
    ]
    for item in news:
        session.add(m.Announcement(author_id=author, **item))

    def edge(near: str, index: int = 0) -> tuple[str, str]:
        row = m.nearby_connections(m.CAMPUS_MAP, near)[index]
        return row["a"], row["b"]

    reports = [
        dict(author="230103117", location_id="canteen_shop", created_at=ago(minutes=40),
             message="The food point opens at 8:30 now, the sign on the door says so."),
        dict(author="240107021", location_id="canteen_shop", created_at=ago(hours=3),
             message="Hours are wrong, it's open earlier in the morning."),
        dict(author="guest", kind="path", location_id="d201", created_at=ago(hours=2), edge=edge("d201"),
             message="Desks from the D-block move are blocking half of this corridor."),
        dict(author="220101044", location_id="mini_red_hall", created_at=ago(hours=9),
             message="Mini Red Hall pin is a bit too far left, the door is next to the stairs."),
        dict(author="230105078", location_id="medical_point", created_at=ago(days=1), status="reviewing",
             message="Is the medical point open on Saturday? The app didn't say before.",
             note="We added Saturday morning hours; confirming with the nurse this week."),
        dict(author="240103210", kind="path", location_id="g101", created_at=ago(days=2), status="resolved", edge=edge("g101"),
             closure=("closed", ahead(days=3)), message="Floor is being redone here, the corridor is taped off.",
             note="Thanks! Routes go around it until the repair is finished."),
        dict(author="220107009", kind="path", location_id="stair_block_e", created_at=ago(days=4), status="resolved",
             edge=edge("e104"), closure=("not_step_free", None),
             message="New threshold at this door — a wheelchair can't get over it.",
             note="Marked as not step-free; step-free routes now avoid it."),
        dict(author="230101155", location_id="library", created_at=ago(days=5), status="rejected",
             message="Library closes at 18:00.", note="During finals the library is open until 22:00 on weekdays."),
        dict(author="240105033", location_id="print_shop", created_at=ago(days=3), status="resolved",
             message="The card printer on the left doesn't accept Kaspi QR anymore.",
             note="Fixed — the payment terminal was replaced."),
        dict(author="230107062", location_id="lift_block_f", created_at=ago(days=6), status="resolved",
             message="Block F lift stops between floors 2 and 3.", note="Repaired by the maintenance team."),
        dict(author="240101120", location_id="cloakroom", created_at=ago(days=7), status="withdrawn",
             message="Cloakroom is closed."),
    ]
    for r in reports:
        a, b = r.pop("edge", (None, None))
        closure = r.pop("closure", None)
        report = m.InaccuracyReport(author=r["author"], kind=r.get("kind", "location"), location_id=place[r["location_id"]],
                                    message=r["message"], created_at=r["created_at"], status=r.get("status", "new"),
                                    resolution_note=r.get("note", ""), edge_a=a, edge_b=b)
        if report.status != "new":
            report.updated_at = report.created_at + timedelta(hours=4)
        session.add(report)
        session.flush()
        if closure:
            session.add(m.PathStatus(edge_a=a, edge_b=b, state=closure[0], reopens_at=closure[1], report_id=report.id,
                                     note=report.resolution_note, created_at=report.updated_at))
    session.add(m.DataMigration(key=KEY))
