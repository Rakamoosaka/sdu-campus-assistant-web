"""Draws the ER diagram (img/erd.svg) from the table list below. Run: python3 build_erd.py"""
from pathlib import Path

W, ROW, HEAD = 215, 15, 22
COLORS = {"id": ("#e8f0fe", "#3b6fd8"), "per": ("#e9f7ee", "#2f9e57"), "campus": ("#fff6e0", "#c88a12"),
          "content": ("#f3ecff", "#7c3aed"), "sys": ("#f1f2f4", "#6b7280")}

# name: (group, x, y, [fields])  PK first; "FK" marks a logical foreign key
T = {
    "user": ("id", 20, 70, ["PK id", "full_name", "email (unique)", "role", "faculty · active", "created_at"]),
    "authaccount": ("id", 20, 215, ["PK id", "sdu_id (unique)", "password_hash", "FK user_id (unique)"]),
    "browsersession": ("id", 20, 330, ["PK id", "subject (sdu_id or guest key)", "csrf · expires_at · revoked"]),
    "guestsession": ("id", 20, 430, ["PK id", "session_key (unique)", "created_at"]),
    "roleoverride": ("id", 20, 530, ["PK id", "FK email → user.email", "role · reason"]),

    "preference": ("per", 275, 70, ["PK id", "FK user_id", "accessible_routes"]),
    "guestpreference": ("per", 275, 160, ["PK FK session_key", "accessible_routes"]),
    "favorite": ("per", 275, 240, ["PK id", "FK user_id", "FK location_id"]),
    "weeklyclass": ("per", 275, 330, ["PK id", "FK user_id", "weekday · starts · ends", "course · section · kind", "room · term"]),
    "announcementsseen": ("per", 275, 470, ["PK FK user_id", "seen_at"]),

    "location": ("campus", 530, 70, ["PK id", "name · category", "block · floor", "x · y (map position)", "opening_hours · contact",
                                      "aliases (search words)", "step_free_access"]),
    "campusclass": ("campus", 530, 245, ["PK id", "FK owner_email → user.email", "course · room · starts_at", "FK location_id · kind"]),
    "searchlog": ("campus", 530, 365, ["PK id", "actor · query · source", "results", "FK selected_location_id", "created_at"]),
    "routelog": ("campus", 530, 500, ["PK id", "FK start_location_id", "FK destination_location_id", "created_at"]),
    "dismissedquery": ("campus", 530, 620, ["PK query"]),

    "announcement": ("content", 785, 70, ["PK id", "kind · title · body", "starts_at · ends_at", "event_starts · event_ends",
                                          "pinned · published_at", "FK location_id", "FK author_id → user", "FK image_id"]),
    "announcementimage": ("content", 785, 245, ["PK id (random)", "content_type · data", "created_at"]),
    "inaccuracyreport": ("content", 785, 335, ["PK id", "author (sdu_id or guest key)", "kind · message · status", "FK location_id",
                                              "edge_a · edge_b (path)", "resolution_note", "reporter_unread · updated_at"]),
    "pathstatus": ("content", 785, 520, ["PK id", "edge_a · edge_b", "state (closed / not step-free)", "FK report_id",
                                        "active · reopens_at"]),
}
SYS = [("assistantconversation", "actor · title · messages · expires_at (30 days)"), ("assistantcontext", "actor · choices_json · expires_at"),
       ("datamigration", "key"), ("route, routestep", "older tables, no longer used")]


def h(name):
    return HEAD + ROW * len(T[name][3]) + 8


def side(name, s):
    g, x, y, _ = T[name]
    return {"r": (x + W, y + h(name) / 2), "l": (x, y + h(name) / 2), "t": (x + W / 2, y), "b": (x + W / 2, y + h(name))}[s]


# (from, side, to, side, label at "from" end, label at "to" end)
LINKS = [
    ("user", "b", "authaccount", "t", "1", "1"),
    ("user", "r", "preference", "l", "1", "0..1"),
    ("user", "r", "favorite", "l", "1", "0..5"),
    ("user", "r", "weeklyclass", "l", "1", "N"),
    ("user", "r", "announcementsseen", "l", "1", "0..1"),
    ("guestsession", "r", "guestpreference", "l", "1", "0..1"),
    ("favorite", "r", "location", "l", "N", "1"),
    ("location", "r", "announcement", "l", "1", "N"),
    ("location", "r", "inaccuracyreport", "l", "1", "N"),
    ("location", "b", "campusclass", "t", "1", "N"),
    ("announcementimage", "t", "announcement", "b", "1", "0..1"),
    ("inaccuracyreport", "b", "pathstatus", "t", "1", "N"),
]

out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1020 760" font-family="Arial, Helvetica, sans-serif" font-size="11">',
       '<rect width="1020" height="760" fill="#fff"/>']
lines = []
for a, sa, b, sb, la, lb in LINKS:
    (x1, y1), (x2, y2) = side(a, sa), side(b, sb)
    if sa in "rl":
        mx = (x1 + x2) / 2
        d = f"M{x1},{y1} H{mx} V{y2} H{x2}"
        lp1, lp2 = (x1 + 4, y1 - 4), (x2 - 22, y2 - 4)
    else:
        d = f"M{x1},{y1} V{(y1 + y2) / 2} H{x2} V{y2}"
        lp1, lp2 = (x1 + 5, y1 + (12 if sa == "b" else -4)), (x2 + 5, y2 + (-4 if sb == "t" else 12))
    lines.append(f'<path d="{d}" fill="none" stroke="#555" stroke-width="1.2"/>')
    lines.append(f'<text x="{lp1[0]}" y="{lp1[1]}" font-weight="bold" fill="#333">{la}</text>')
    lines.append(f'<text x="{lp2[0]}" y="{lp2[1]}" font-weight="bold" fill="#333">{lb}</text>')

for name, (g, x, y, fields) in T.items():
    fill, stroke = COLORS[g]
    hh = h(name)
    out.append(f'<rect x="{x}" y="{y}" width="{W}" height="{hh}" rx="5" fill="#fff" stroke="{stroke}" stroke-width="1.4"/>')
    out.append(f'<path d="M{x},{y + HEAD} V{y + 5} a5,5 0 0 1 5,-5 H{x + W - 5} a5,5 0 0 1 5,5 V{y + HEAD} z" fill="{fill}" stroke="{stroke}" stroke-width="1.4"/>')
    out.append(f'<text x="{x + 8}" y="{y + 15}" font-size="12.5" font-weight="bold">{name}</text>')
    for i, f in enumerate(fields):
        ty = y + HEAD + 14 + i * ROW
        if f.startswith("PK FK "):
            out.append(f'<text x="{x + 8}" y="{ty}"><tspan font-weight="bold" fill="#1d4ed8">PK FK</tspan> {f[6:]}</text>')
        elif f.startswith("PK "):
            out.append(f'<text x="{x + 8}" y="{ty}"><tspan font-weight="bold" fill="#1d4ed8">PK</tspan> {f[3:]}</text>')
        elif f.startswith("FK "):
            out.append(f'<text x="{x + 8}" y="{ty}"><tspan font-weight="bold" fill="#b45309">FK</tspan> {f[3:]}</text>')
        else:
            out.append(f'<text x="{x + 8}" y="{ty}" fill="#333">{f}</text>')

# group titles
for label, x, color in [("IDENTITY AND SESSIONS", 20, "#1d4ed8"), ("PERSONAL DATA", 275, "#15803d"),
                        ("CAMPUS AND ANALYTICS", 530, "#a16207"), ("CONTENT AND REPORTS", 785, "#6d28d9")]:
    out.append(f'<text x="{x}" y="55" font-size="12.5" font-weight="bold" fill="{color}">{label}</text>')
out.append('<text x="20" y="25" font-size="16" font-weight="bold">SDU Campus Assistant: data model (PostgreSQL, 24 tables)</text>')

# system tables
sx, sy = 20, 640
out.append(f'<rect x="{sx}" y="{sy}" width="480" height="{30 + 15 * len(SYS)}" rx="5" fill="#fafafa" stroke="#9ca3af" stroke-dasharray="4,3"/>')
out.append(f'<text x="{sx + 8}" y="{sy + 16}" font-weight="bold" font-size="12">Supporting tables (no links drawn)</text>')
for i, (n, f) in enumerate(SYS):
    out.append(f'<text x="{sx + 8}" y="{sy + 33 + i * 15}"><tspan font-weight="bold">{n}</tspan>: {f}</text>')
out.append(f'<text x="530" y="700" fill="#555">PK primary key · FK logical foreign key (checked by the API)</text>')
out.append(f'<text x="530" y="716" fill="#555">1, N, 0..1, 0..5: how many rows on each side</text>')

out[2:2] = lines
out.append("</svg>")
Path(__file__).with_name("img").joinpath("erd.svg").write_text("\n".join(out))
print("written")
