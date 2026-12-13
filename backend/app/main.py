from __future__ import annotations

import base64
import hashlib
import hmac
import os
import re
import secrets
import json
import zlib
from .routing import draft_route, network, nearby_connections, edge_key, connection_label, STEP_FREE_STATES
from . import ai_assistant, assistant_scope, assistant_answers, demo_data, insights, showcase_data
from collections import Counter
import sys
from pathlib import Path
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from difflib import SequenceMatcher
from typing import Annotated
from urllib.parse import urlsplit
from uuid import uuid4

import jwt
from fastapi import Depends, FastAPI, HTTPException, Query, status, Request, Response, Header
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel
from sqlalchemy import delete, or_, func, Column, DateTime, inspect, text
from sqlalchemy.types import TypeDecorator
from sqlmodel import Field, Session, SQLModel, create_engine, select

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./sdu_campus.db")
# Hosts such as Neon hand out postgres:// or postgresql:// addresses; use the installed psycopg 3 driver.
DATABASE_URL = re.sub(r"^postgres(ql)?://", "postgresql+psycopg://", DATABASE_URL)
JWT_SECRET = os.getenv("JWT_SECRET", "sdu-campus-course-demo-secret")
engine = create_engine(DATABASE_URL, echo=False, pool_pre_ping=True)
security = HTTPBearer(auto_error=False)
ALLOWED_ORIGINS = os.getenv("CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",")
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"
if COOKIE_SECURE and JWT_SECRET == "sdu-campus-course-demo-secret":
    # The demo secret is public in this repository; never sign real sessions with it.
    # A random secret is safe, but everyone is signed out whenever the server restarts.
    print("JWT_SECRET is not set; using a random secret for this run.")
    JWT_SECRET = secrets.token_urlsafe(48)
COOKIE_NAME = "sdu_session"
# Local development only: open the app signed in as this demo account. Ignored where cookies are secure (hosting).
AUTO_LOGIN = "" if COOKIE_SECURE else os.getenv("AUTO_LOGIN", "").strip()
SIGNED_OUT_COOKIE = "sdu_signed_out"
# Local development only: fill an empty database with made-up reports, announcements and timetables.
DEMO_DATA = not COOKIE_SECURE and os.getenv("DEMO_DATA", "").strip().lower() in {"1", "true", "yes"}
# Hosted app: add realistic sample announcements, reports and place details once.
SHOWCASE_DATA = COOKIE_SECURE or os.getenv("SHOWCASE_DATA", "").strip().lower() in {"1", "true", "yes"}
TZ = ZoneInfo("Asia/Almaty")
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
CAMPUS_MAP = json.loads((Path(__file__).parent / 'data/campus.json').read_text())
MAP_LOCATIONS = {p['id']: p for p in CAMPUS_MAP['places']}
MAP_IMPORT_MARKER = "[campus-map-v1]"
# Seed records replaced by the map, plus map records that a later map no longer contains.
RETIRED_LOCATION_IDS = [4, 5, 8, 9, 10, 11, 12, 1000 + zlib.crc32(b'stair_main_01') % 100000000]
RETIRED_LOCATION_IDS += [1000 + zlib.crc32(key.encode()) % 100000000 for key in ('h103', 'h104', 'h203', 'h204')]


class BrowserSession(SQLModel, table=True):
    id: str = Field(primary_key=True)
    subject: str = Field(index=True)
    csrf: str
    expires_at: datetime
    revoked: bool = False


class AssistantContext(SQLModel, table=True):
    id: str = Field(primary_key=True)
    actor: str
    choices_json: str
    route_intent: bool = False
    expires_at: datetime


class UTCDateTime(TypeDecorator):
    """Persist UTC even on SQLite, which drops the timezone from DateTime values."""
    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        return (value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)).replace(tzinfo=None)

    def process_result_value(self, value, dialect):
        return value.replace(tzinfo=timezone.utc) if value is not None else None


class AssistantConversation(SQLModel, table=True):
    id: str = Field(primary_key=True)
    actor: str = Field(index=True)
    messages_json: str = "[]"  # What the model reads back: the latest turns only.
    expires_at: datetime
    title: str = ""  # The first question, shown in the Recent chats list.
    display_json: str = "[]"  # Every message as the chat showed it, place cards included.
    updated_at: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))


class WeeklyClass(SQLModel, table=True):
    """One class that repeats every week, in campus time (Asia/Almaty)."""
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(index=True)
    weekday: int  # 0 is Monday
    starts: str   # HH:MM
    ends: str
    course: str
    section: str = ""
    kind: str = ""
    room: str = ""
    term: str = ""


class DataMigration(SQLModel, table=True):
    key: str = Field(primary_key=True)


class User(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    full_name: str
    email: str = Field(index=True, unique=True)
    role: str = Field(default="student", index=True)
    faculty: str = "SDU"
    active: bool = True
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class AuthAccount(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    sdu_id: str = Field(index=True, unique=True)
    password_hash: str
    user_id: int = Field(index=True, unique=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class GuestSession(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    session_key: str = Field(index=True, unique=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class RoleOverride(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    email: str = Field(index=True, unique=True)
    role: str
    reason: str = "Seeded course demonstration role"


class Preference(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(index=True)
    accessible_routes: bool = False


class GuestPreference(SQLModel, table=True):
    session_key: str = Field(primary_key=True)
    accessible_routes: bool = False


class Location(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(index=True)
    category: str = Field(index=True)
    block: str = Field(index=True)
    floor: str
    x: float
    y: float
    opening_hours: str = "Not confirmed"
    contact: str = "Not confirmed"
    accessible: bool = True
    aliases: str = ""
    step_free_access: str = "Not verified"


class Route(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    start_location_id: int
    destination_location_id: int
    distance_m: int
    duration_min: int
    accessible: bool = False


class RouteStep(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    route_id: int = Field(index=True)
    step_order: int
    instruction: str


class Favorite(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    user_id: int = Field(index=True)
    location_id: int = Field(index=True)


class CampusClass(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    owner_email: str = Field(index=True)
    course: str
    room: str
    starts_at: str
    location_id: int
    kind: str = "student"


class Announcement(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    title: str
    body: str
    published_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    location_id: int | None = None
    starts_at: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))
    ends_at: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))
    kind: str = "news"  # news, event or service
    event_starts: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))
    event_ends: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))
    pinned: bool = False
    author_id: int | None = None
    image_id: str | None = None
    image_alt: str = ""


class AnnouncementImage(SQLModel, table=True):
    """Kept in the database because the hosting container keeps no files."""
    id: str = Field(primary_key=True)  # random, so pictures of unpublished posts cannot be guessed
    content_type: str
    data: bytes
    created_at: datetime = Field(sa_column=Column(UTCDateTime(), nullable=False))


class AnnouncementsSeen(SQLModel, table=True):
    """How far an account has read the announcements."""
    user_id: int = Field(primary_key=True)
    seen_at: datetime = Field(sa_column=Column(UTCDateTime(), nullable=False))


class InaccuracyReport(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    author: str
    location_id: int | None = None
    message: str
    status: str = Field(default="new", index=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    kind: str = "location"
    edge_a: str | None = None
    edge_b: str | None = None
    route_start_id: int | None = None
    route_destination_id: int | None = None
    resolution_note: str = ""
    updated_at: datetime | None = None
    reporter_unread: bool = False


class PathStatus(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    edge_a: str = Field(index=True)
    edge_b: str = Field(index=True)
    state: str
    note: str = ""
    report_id: int | None = None
    active: bool = Field(default=True, index=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    reopens_at: datetime | None = Field(default=None, sa_column=Column(UTCDateTime(), nullable=True))


class SearchLog(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    actor: str
    query: str = Field(index=True)
    selected_location_id: int | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    source: str = "map"  # map, finder or assistant
    results: int | None = None


class RouteLog(SQLModel, table=True):
    """A route someone asked for. Anonymous: only the two places and the time."""
    id: int | None = Field(default=None, primary_key=True)
    start_location_id: int
    destination_location_id: int
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class DismissedQuery(SQLModel, table=True):
    """A "couldn't find" search an administrator chose to ignore."""
    query: str = Field(primary_key=True)


class LoginRequest(BaseModel):
    sdu_id: str
    password: str


class RegisterRequest(BaseModel):
    sdu_id: str
    full_name: str
    password: str


class ReportRequest(BaseModel):
    message: str
    location_id: int | None = None
    kind: str = "location"
    edge_a: str | None = None
    edge_b: str | None = None
    route_start_id: int | None = None
    route_destination_id: int | None = None


class ReportUpdateRequest(BaseModel):
    status: str
    resolution_note: str | None = None


class PathStatusRequest(BaseModel):
    edge_a: str
    edge_b: str
    state: str
    note: str = ""
    report_id: int | None = None
    reopens_at: datetime | None = None
    message: str | None = None  # What the reporters are told; a standard thank-you when empty.


class AssistantRequest(BaseModel):
    question: str = ""
    conversation_id: str | None = None
    context_id: str | None = None
    selection_id: int | None = None


class RoleRequest(BaseModel):
    role: str


class PreferenceRequest(BaseModel):
    accessible_routes: bool


class LocationDetailsRequest(BaseModel):
    """Editable details only. Category, position and route connections come from the campus map file."""
    name: str
    block: str
    floor: str
    opening_hours: str = "Not confirmed"
    contact: str = "Not confirmed"
    aliases: str = ""
    step_free_access: str = "Not verified"
    report_id: int | None = None
    resolution_note: str | None = None


def get_session():
    with Session(engine) as session:
        yield session


DbSession = Annotated[Session, Depends(get_session)]


def make_token(subject: str, role: str) -> str:
    payload = {"sub": subject, "role": role, "exp": datetime.now(timezone.utc) + timedelta(hours=12)}
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def normalize_sdu_id(value: str) -> str:
    sdu_id = value.strip()
    if not re.fullmatch(r"[0-9]{9}", sdu_id):
        raise HTTPException(status_code=422, detail="Enter your 9-digit SDU ID")
    return sdu_id


def hash_password(password: str) -> str:
    if len(password) < 8:
        raise HTTPException(status_code=422, detail="Password must be at least 8 characters")
    iterations = 600_000
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return "$".join([
        "pbkdf2-sha256",
        str(iterations),
        base64.urlsafe_b64encode(salt).decode(),
        base64.urlsafe_b64encode(digest).decode(),
    ])


def verify_password(password: str, encoded: str) -> bool:
    try:
        algorithm, raw_iterations, raw_salt, raw_digest = encoded.split("$", 3)
        if algorithm != "pbkdf2-sha256":
            return False
        salt = base64.urlsafe_b64decode(raw_salt.encode())
        expected = base64.urlsafe_b64decode(raw_digest.encode())
        actual = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, int(raw_iterations))
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def user_for_identity(identity: dict, session: Session) -> User | None:
    subject = identity["sub"]
    if re.fullmatch(r"[0-9]{9}", subject):
        account = session.exec(select(AuthAccount).where(AuthAccount.sdu_id == subject)).first()
        return session.get(User, account.user_id) if account else None
    if "@" in subject:
        return session.exec(select(User).where(User.email == subject)).first()
    return None


def resolve_identity(request: Request, session: Session, required: bool = True) -> dict | None:
    authorization = request.headers.get("authorization", "")
    token = authorization[7:] if authorization.lower().startswith("bearer ") else request.cookies.get(COOKIE_NAME)
    if not token:
        if required:
            raise HTTPException(401, "Authentication required")
        return None
    try:
        identity = jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise HTTPException(401, "Invalid or expired session") from exc
    if identity.get("jti"):
        record = session.get(BrowserSession, identity["jti"])
        if not record or record.revoked or as_utc(record.expires_at) <= datetime.now(timezone.utc):
            raise HTTPException(401, "Session has ended. Please log in again.")
        if not authorization and request.method not in {"GET", "HEAD", "OPTIONS"}:
            if not hmac.compare_digest(request.headers.get("x-csrf-token", ""), record.csrf):
                raise HTTPException(403, "Session security check failed. Refresh and try again.")
    elif not authorization:
        raise HTTPException(401, "Please sign in to create a browser session")
    user = user_for_identity(identity, session)
    if user:
        if not user.active:
            raise HTTPException(403, "This account is unavailable")
        identity["role"] = user.role
    elif identity.get("role") != "guest" or not session.exec(select(GuestSession).where(GuestSession.session_key == identity["sub"])).first():
        raise HTTPException(401, "Account not found")
    return identity


def current_identity(request: Request, session: DbSession,
                     credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)],
                     x_csrf_token: Annotated[str | None, Header()] = None) -> dict:
    return resolve_identity(request, session)


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def issue_session(subject: str, role: str, name: str, session: Session, response: Response) -> dict:
    key, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    expires = datetime.now(timezone.utc) + timedelta(hours=12)
    session.add(BrowserSession(id=key, subject=subject, csrf=csrf, expires_at=expires))
    session.commit()
    token = jwt.encode({"sub": subject, "role": role, "jti": key, "exp": expires}, JWT_SECRET, algorithm="HS256")
    response.set_cookie(COOKIE_NAME, token, httponly=True, secure=COOKIE_SECURE, samesite="lax", max_age=43200, path="/")
    response.headers["Cache-Control"] = "no-store"
    return {"access_token": token, "token_type": "bearer", "name": name, "sdu_id": subject if role != "guest" else None, "role": role, "csrf_token": csrf}


Identity = Annotated[dict, Depends(current_identity)]


def admin_only(identity: Identity) -> dict:
    if identity.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Administrator role required")
    return identity


AdminIdentity = Annotated[dict, Depends(admin_only)]


DEMO_USERS = {
    "240103049": "Yerassyl",
    "240103050": "Daulet",
    "240103051": "Omar",
    "240103052": "Aitore",
    "240103053": "Aidyn",
    "240000001": "Dr. Ayan",
    "240000002": "Campus Admin",
}
DEMO_PASSWORD = "Campus123!"

LOCATION_SEEDS = [
    ("Main Entrance", "Entrance", "Block C", "Ground floor", .72, .76, "entrance c,main door"),
    ("Library", "Study", "Block B", "1st floor", .49, .88, "books,reading room"),
    ("Food Court", "Food", "Block F", "1st floor", .74, .33, "cafeteria,canteen,eat,coffee"),
    ("Room 317", "Classroom", "Block F", "3rd floor", .43, .38, "317,f317"),
    ("Student Service Centre", "Office", "Block D", "1st floor", .51, .61, "ssc,student office"),
    ("Medical Point", "Health", "Block H", "1st floor", .44, .18, "doctor,clinic,first aid"),
    ("Printer — Engineering", "Printer", "Block F", "2nd floor", .31, .34, "copy,printing"),
    ("Accessible Restroom", "Restroom", "Block E", "1st floor", .48, .47, "toilet,wc"),
    ("ATM", "Finance", "Block G", "1st floor", .26, .23, "cash,bank"),
    ("Parking Entrance", "Parking", "Block H", "Outside", .80, .15, "car park,park"),
    ("Teacher Office 215", "Office", "Block D", "2nd floor", .39, .57, "office hours,teacher"),
    ("Wi-Fi Lounge", "Service", "Block C", "1st floor", .62, .78, "internet,lounge"),
]


NEW_COLUMNS = {
    "searchlog": [("source", "VARCHAR NOT NULL DEFAULT 'map'"), ("results", "INTEGER")],
    "location": [("step_free_access", "VARCHAR NOT NULL DEFAULT 'Not verified'")],
    "announcement": [("starts_at", "TIMESTAMP"), ("ends_at", "TIMESTAMP"), ("kind", "VARCHAR NOT NULL DEFAULT 'news'"),
                     ("event_starts", "TIMESTAMP"), ("event_ends", "TIMESTAMP"), ("pinned", "BOOLEAN NOT NULL DEFAULT FALSE"), ("author_id", "INTEGER"),
                     ("image_id", "VARCHAR"), ("image_alt", "VARCHAR NOT NULL DEFAULT ''")],
    "inaccuracyreport": [("kind", "VARCHAR NOT NULL DEFAULT 'location'"), ("edge_a", "VARCHAR"), ("edge_b", "VARCHAR"),
                         ("route_start_id", "INTEGER"), ("route_destination_id", "INTEGER"),
                         ("resolution_note", "VARCHAR NOT NULL DEFAULT ''"), ("updated_at", "TIMESTAMP"),
                         ("reporter_unread", "BOOLEAN NOT NULL DEFAULT FALSE")],
    "pathstatus": [("reopens_at", "TIMESTAMP")],
    "assistantconversation": [("title", "VARCHAR NOT NULL DEFAULT ''"), ("display_json", "TEXT NOT NULL DEFAULT '[]'"),
                              ("updated_at", "TIMESTAMP")],
}


SAMPLE_ANNOUNCEMENTS = [
    ("Library extended hours", "Open until 22:00 during assessment week."),
    ("Career fair", "Meet employers in the main atrium on Friday at 11:00."),
    ("Block F printer maintenance", "Use the printer in Block D until 14:00."),
]


def drop_paths_off_the_map(session: Session) -> None:
    """Delete path reports and closures whose path is not on the current campus map.

    They come from an earlier map: nobody can find those corridors any more, and routes never use them.
    """
    nodes = CAMPUS_MAP['routing']['node_floors']
    def gone(a: str | None, b: str | None) -> bool:
        return bool(a or b) and (a not in nodes or b not in nodes)
    for row in session.exec(select(PathStatus)).all():
        if gone(row.edge_a, row.edge_b):
            session.delete(row)
    for row in session.exec(select(InaccuracyReport).where(InaccuracyReport.kind == "path")).all():
        if gone(row.edge_a, row.edge_b):
            session.delete(row)
    session.commit()


def seed_database() -> None:
    SQLModel.metadata.create_all(engine)
    # create_all does not add columns to existing tables, so add the newer ones in place.
    with engine.begin() as connection:
        for table, columns in NEW_COLUMNS.items():
            existing = {column["name"] for column in inspect(connection).get_columns(table)}
            for name, definition in columns:
                if name not in existing:
                    connection.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {definition}"))
    with Session(engine) as session:
        drop_paths_off_the_map(session)
        if session.exec(select(RoleOverride)).first() is None:
            session.add_all([
                RoleOverride(email="240000001@sdu.edu.kz", role="teacher"),
                RoleOverride(email="240000002@sdu.edu.kz", role="admin"),
            ])
        for sdu_id, full_name in DEMO_USERS.items():
            email = f"{sdu_id}@sdu.edu.kz"
            role = "teacher" if sdu_id == "240000001" else "admin" if sdu_id == "240000002" else "student"
            user = session.exec(select(User).where(User.email == email)).first()
            if user is None:
                user = User(full_name=full_name, email=email, role=role)
                session.add(user)
                session.flush()
            account = session.exec(select(AuthAccount).where(AuthAccount.sdu_id == sdu_id)).first()
            if account is None:
                session.add(AuthAccount(sdu_id=sdu_id, password_hash=hash_password(DEMO_PASSWORD), user_id=user.id))
        if session.exec(select(Location)).first() is None:
            for name, category, block, floor, x, y, aliases in LOCATION_SEEDS:
                hours = "08:00–22:00" if name == "Library" else "08:00–18:00"
                session.add(Location(name=name, category=category, block=block, floor=floor, x=x, y=y, aliases=aliases, opening_hours=hours))
        # Earlier versions started with made-up announcements; remove the ones nobody has edited.
        for title, body in SAMPLE_ANNOUNCEMENTS:
            for item in session.exec(select(Announcement).where(Announcement.title == title, Announcement.body == body)).all():
                session.delete(item)
        if session.exec(select(CampusClass)).first() is None:
            for sdu_id in DEMO_USERS:
                email = f"{sdu_id}@sdu.edu.kz"
                session.add(CampusClass(owner_email=email, course="Project Management", room="317", starts_at="10:30", location_id=4, kind="teacher" if email == "240000001@sdu.edu.kz" else "student"))
        # Import confirmed map records once; preserve admin edits on later starts.
        for record in MAP_LOCATIONS.values():
            marker = MAP_IMPORT_MARKER
            item = session.get(Location, record['id'])
            if item is not None and marker in item.aliases:
                # Positions and categories come from the map file, so keep them current.
                item.x, item.y, item.category = record['x'], record['y'], record['category']
                if item.name == record.get('former_name'):  # renamed on the map, not by an admin
                    item.name, item.block = record['name'], record['block']
                    item.aliases = record['aliases'] + ',' + marker
                session.add(item)
                continue
            if item is None:
                item = Location(id=record['id'], name=record['name'], category=record['category'],
                                block=record['block'], floor=record['floor'], x=record['x'], y=record['y'])
            for field in ('name', 'category', 'block', 'floor', 'x', 'y', 'opening_hours', 'contact', 'accessible'):
                setattr(item, field, record[field])
            item.aliases = record['aliases'] + ',' + marker
            session.add(item)
        if DEMO_DATA:
            demo_data.seed(session, sys.modules[__name__])
        if SHOWCASE_DATA:
            showcase_data.seed(session, sys.modules[__name__])
        session.commit()


app = FastAPI(title="SDU Campus Assistant API", version="1.0.0", description="Course-project API for the map-first SDU campus assistant.")
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_credentials=True,
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type", "Authorization", "X-CSRF-Token"])


@app.middleware("http")
async def browser_origin_check(request: Request, call_next):
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        origin = request.headers.get("origin")
        same_site = origin and urlsplit(origin).netloc == request.headers.get("host")
        if origin and origin not in ALLOWED_ORIGINS and not same_site:
            return JSONResponse({"detail": "Origin is not allowed"}, status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    # When served under /api (app.server), the mount prefix is in root_path.
    path = request.url.path.removeprefix(request.scope.get("root_path", ""))
    if path.startswith(("/auth", "/users", "/admin", "/students", "/teachers")):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/auth/csrf", tags=["Authentication"])
def csrf_token(request: Request, session: DbSession):
    identity = resolve_identity(request, session)
    record = session.get(BrowserSession, identity.get("jti", ""))
    return {"csrf_token": record.csrf if record else None}


@app.post("/auth/logout", tags=["Authentication"])
def logout(identity: Identity, session: DbSession, response: Response):
    record = session.get(BrowserSession, identity.get("jti", ""))
    if record:
        record.revoked = True
        session.add(record)
        session.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    if AUTO_LOGIN:  # show the login page instead of signing straight back in
        response.set_cookie(SIGNED_OUT_COOKIE, "1", httponly=True, samesite="lax", path="/")
    return {"logged_out": True}


@app.on_event("startup")
def startup() -> None:
    seed_database()


@app.get("/health", tags=["System"])
def health() -> dict:
    return {"status": "ok", "database": DATABASE_URL.split(":", 1)[0]}


def adopt_guest_reports(request: Request, session: Session, sdu_id: str) -> None:
    """Move reports made in this browser's guest session to the account that just signed in."""
    try:
        identity = jwt.decode(request.cookies.get(COOKIE_NAME, ""), JWT_SECRET, algorithms=["HS256"])
    except jwt.PyJWTError:
        return
    if identity.get("role") != "guest" or not session.exec(select(GuestSession).where(GuestSession.session_key == identity["sub"])).first():
        return
    for report in session.exec(select(InaccuracyReport).where(InaccuracyReport.author == identity["sub"])).all():
        report.author = sdu_id
    session.commit()


@app.post("/auth/register", status_code=201, tags=["Authentication"])
def register(body: RegisterRequest, request: Request, session: DbSession, response: Response) -> dict:
    sdu_id = normalize_sdu_id(body.sdu_id)
    full_name = body.full_name.strip()
    if len(full_name) < 2:
        raise HTTPException(status_code=422, detail="Enter your full name")
    if session.exec(select(AuthAccount).where(AuthAccount.sdu_id == sdu_id)).first():
        raise HTTPException(status_code=409, detail="This SDU ID is already registered")
    email = f"{sdu_id}@sdu.edu.kz"
    role = "student"
    user = session.exec(select(User).where(User.email == email)).first()
    if user is None:
        user = User(full_name=full_name, email=email, role=role)
        session.add(user)
        session.flush()
    else:
        user.full_name = full_name
        user.role = "student"
    session.add(AuthAccount(sdu_id=sdu_id, password_hash=hash_password(body.password), user_id=user.id))
    session.commit()
    adopt_guest_reports(request, session, sdu_id)
    return issue_session(sdu_id, role, user.full_name, session, response)


@app.post("/auth/login", tags=["Authentication"])
def login(body: LoginRequest, request: Request, session: DbSession, response: Response) -> dict:
    sdu_id = normalize_sdu_id(body.sdu_id)
    account = session.exec(select(AuthAccount).where(AuthAccount.sdu_id == sdu_id)).first()
    if account is None or not verify_password(body.password, account.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect ID or password")
    user = session.get(User, account.user_id)
    if user is None or not user.active:
        raise HTTPException(status_code=403, detail="This account is unavailable")
    adopt_guest_reports(request, session, sdu_id)
    return issue_session(sdu_id, user.role, user.full_name, session, response)


@app.post("/auth/guest", tags=["Authentication"])
def guest(session: DbSession, response: Response) -> dict:
    key = str(uuid4())
    session.add(GuestSession(session_key=key))
    session.commit()
    return issue_session(key, "guest", "Guest", session, response)


@app.get("/users/me", tags=["Users"])
def me(request: Request, response: Response, session: DbSession,
       credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(security)],
       x_csrf_token: Annotated[str | None, Header()] = None) -> dict:
    try:
        identity = resolve_identity(request, session)
    except HTTPException as exc:
        user = user_for_identity({"sub": AUTO_LOGIN}, session) if AUTO_LOGIN else None
        if (exc.status_code != 401 or not user or not user.active or request.headers.get("authorization")
                or request.cookies.get(SIGNED_OUT_COOKIE)):
            raise
        issue_session(AUTO_LOGIN, user.role, user.full_name, session, response)
        identity = {"sub": AUTO_LOGIN, "role": user.role}
    user = user_for_identity(identity, session)
    if user:
        return {**user.model_dump(), "sdu_id": user.email.split("@", 1)[0]}
    return {"name": "Campus Visitor", "role": "guest", "session": identity["sub"]}


def saved_avoid_stairs(identity: dict, session: Session) -> bool | None:
    """The saved step-free preference for an account or guest session; None when nothing can be saved."""
    user = user_for_identity(identity, session)
    if user:
        preference = session.exec(select(Preference).where(Preference.user_id == user.id)).first()
        return preference.accessible_routes if preference else False
    if identity.get("role") == "guest":
        preference = session.get(GuestPreference, identity["sub"])
        return preference.accessible_routes if preference else False
    return None


@app.get("/users/me/preferences", tags=["Users"])
def get_preferences(identity: Identity, session: DbSession) -> dict:
    value = saved_avoid_stairs(identity, session)
    if value is None:
        raise HTTPException(status_code=403, detail="Sign in or continue as a guest to save preferences")
    return {"accessible_routes": value, "saved_for": "guest_session" if identity.get("role") == "guest" else "account"}


@app.put("/users/me/preferences", tags=["Users"])
def update_preferences(body: PreferenceRequest, identity: Identity, session: DbSession) -> dict:
    user = user_for_identity(identity, session)
    if user:
        preference = session.exec(select(Preference).where(Preference.user_id == user.id)).first()
        if preference is None:
            preference = Preference(user_id=user.id)
    elif identity.get("role") == "guest":
        preference = session.get(GuestPreference, identity["sub"]) or GuestPreference(session_key=identity["sub"])
    else:
        raise HTTPException(status_code=403, detail="Sign in or continue as a guest to save preferences")
    preference.accessible_routes = body.accessible_routes
    session.add(preference)
    session.commit()
    return {"accessible_routes": preference.accessible_routes, "saved_for": "account" if user else "guest_session"}


@app.get("/locations", response_model=list[Location], tags=["Campus"])
def locations(session: DbSession, category: str | None = None) -> list[Location]:
    statement = select(Location).where(Location.id.notin_(RETIRED_LOCATION_IDS))
    if category:
        statement = statement.where(Location.category == category)
    return list(session.exec(statement).all())


def current_path_rows(session: Session) -> list[PathStatus]:
    """Active path decisions whose automatic reopening time has not passed."""
    now = datetime.now(timezone.utc)
    rows = session.exec(select(PathStatus).where(PathStatus.active == True)).all()  # noqa: E712
    return [row for row in rows if not row.reopens_at or as_utc(row.reopens_at) > now]


def active_path_status(session: Session) -> dict:
    """Admin path decisions by connection; a closure outranks a not-step-free mark."""
    states = {}
    for row in current_path_rows(session):
        key = edge_key(row.edge_a, row.edge_b)
        if states.get(key) != "closed":
            states[key] = row.state
    return states


def live_campus(session: Session) -> dict:
    # Use current database metadata; preserve explicit graph attachments and geometry.
    live = {item.id: item for item in session.exec(select(Location)).all()}
    return {**CAMPUS_MAP, "places": [{**p, **(live[p['id']].model_dump() if p['id'] in live else {})} for p in CAMPUS_MAP['places']]}


@app.get('/campus-map', tags=['Campus'])
def campus_map(session: DbSession) -> dict:
    campus = live_campus(session)
    places = [{**p, "step_free_access": campus["places"][i].get("step_free_access", "Not verified")}
              for i, p in enumerate(CAMPUS_MAP["places"])]
    return {**CAMPUS_MAP, "places": places, "network": network(CAMPUS_MAP, active_path_status(session))}


OPEN_REPORT_STATUSES = ("new", "reviewing")


@app.get("/paths/status", tags=["Campus"])
def paths_status(session: DbSession) -> list[dict]:
    """Connections that are closed, not step-free or already reported, so people don't report them twice."""
    states = active_path_status(session)
    counts = {}
    for report in session.exec(select(InaccuracyReport).where(InaccuracyReport.kind == "path",
                                                              InaccuracyReport.status.in_(OPEN_REPORT_STATUSES))).all():
        if report.edge_a and report.edge_b:
            key = edge_key(report.edge_a, report.edge_b)
            counts[key] = counts.get(key, 0) + 1
    return [{"a": key[0], "b": key[1], "state": states.get(key), "open_reports": counts.get(key, 0)}
            for key in sorted(set(states) | set(counts))]


@app.get("/locations/{location_id}/nearby-paths", tags=["Campus"])
def nearby_paths(location_id: int) -> list[dict]:
    """Corridors, stairs and lifts around a place, so a blocked path can be reported without planning a route."""
    place = MAP_LOCATIONS.get(location_id)
    if not place or place.get('access', 'public') != 'public':
        return []
    return nearby_connections(CAMPUS_MAP, place['map_key'])


@app.get("/locations/{location_id}", response_model=Location, tags=["Campus"])
def location(location_id: int, session: DbSession) -> Location:
    item = session.get(Location, location_id)
    if not item:
        raise HTTPException(status_code=404, detail="Location not found")
    return item


def normalized(value: str) -> str:
    return re.sub(r"[^a-z0-9]", "", value.lower())


# Everyday words for a need, matched against every place of that category, so "coffee" finds
# all four food places rather than only those whose own name or aliases mention it.
CATEGORY_NEEDS = {
    "Food": "food,lunch,eat,meal,coffee,tea,cafe,cafeteria,canteen,drinks,snacks,breakfast,dinner",
    "Health": "doctor,clinic,first aid,sick,medical,nurse",
    "Printer": "printing,printer,print,photocopy,copy,scan",
    "Restroom": "toilet,wc,bathroom,restroom,washroom",
}
# Ways through the building. A search for a service should not list them unless asked.
PASSAGE_CATEGORIES = {"Stairs", "Lift"}
PASSAGE_WORDS = re.compile(r"\b(?:stair\w*|lift\w*|elevator\w*|steps?)\b", re.I)


def ranked_locations(q: str, session: Session) -> list[Location]:
    needle = normalized(q)
    if not needle:
        return []
    wants_passage = bool(PASSAGE_WORDS.search(q))
    ranked = []
    for item in locations(session):
        name = normalized(item.name)
        synonyms = {"Medical Point": "doctor,clinic,first aid,sick,medical", "Library": "books,reading,study",
                    "Print & Stationery": "printing,printer,photocopy,copy",
                    "Canteen": "food,lunch,eat,meal,coffee,tea,cafe,cafeteria",
                    "Food / drinks point": "coffee,tea,drinks,snacks,cafe,water"}.get(item.name, "")
        terms = [*[normalized(alias) for alias in synonyms.split(',') if alias], name, *[normalized(alias) for alias in item.aliases.split(',') if not alias.startswith('[')]]
        score = max([1 if needle == term else .88 if needle in term else SequenceMatcher(None, needle, term).ratio() * .8 for term in terms if term] or [0])
        if needle in normalized(item.category) or needle in normalized(item.block):
            score = max(score, .72)
        if needle in {normalized(word) for word in CATEGORY_NEEDS.get(item.category, "").split(",")}:
            score = max(score, .9)
        # Stairs and lifts named after a service ("Canteen stairs") sink below the service itself.
        if item.category in PASSAGE_CATEGORIES and not wants_passage:
            score -= .2
        if score >= .62:
            ranked.append((score + (.05 if name == needle else 0), item))
    return [item for _, item in sorted(ranked, key=lambda pair: (-pair[0], pair[1].name))][:30]


@app.get("/search", response_model=list[Location], tags=["Campus"])
def search_locations(session: DbSession, q: str = Query(min_length=1, max_length=200), actor: str = "public") -> list[Location]:
    # Not logged here: results come back while people type. The app logs the finished search.
    results = ranked_locations(q, session)
    for item in results:
        session.refresh(item)
    return results


@app.get("/services", response_model=list[Location], tags=["Campus"])
def services(session: DbSession) -> list[Location]:
    return [item for item in locations(session) if item.category != 'Classroom']


def hides_at(item: Announcement) -> datetime | None:
    """When it stops showing: the chosen end, otherwise once an event is over (or its day, if it has no end)."""
    if item.ends_at or item.kind != "event" or not item.event_starts:
        return item.ends_at
    if item.event_ends:
        return item.event_ends
    day = item.event_starts.astimezone(TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    return (day + timedelta(days=1)).astimezone(timezone.utc)


def announcement_state(item: Announcement, now: datetime) -> str:
    ends = hides_at(item)
    if ends and as_utc(ends) <= now:
        return "expired"
    return "scheduled" if item.starts_at and as_utc(item.starts_at) > now else "showing"


def shown_from(item: Announcement) -> datetime:
    """When readers could first see it; a start date set in the past does not backdate it."""
    published = as_utc(item.published_at)
    return max(as_utc(item.starts_at), published) if item.starts_at else published


def announcement_view(item: Announcement, now: datetime, reader: User | None = None, seen_at: datetime | None = None) -> dict:
    return {**item.model_dump(exclude={"author_id"}), "state": announcement_state(item, now), "shown_at": shown_from(item),
            "unread": bool(reader) and reader.id != item.author_id and (seen_at is None or shown_from(item) > seen_at)}


def showing_announcements(session: Session, location_id: int | None = None) -> list[Announcement]:
    """Currently showing: pinned first, then newest."""
    now = datetime.now(timezone.utc)
    statement = select(Announcement)
    if location_id is not None:
        statement = statement.where(Announcement.location_id == location_id)
    rows = [item for item in session.exec(statement).all() if announcement_state(item, now) == "showing"]
    return sorted(rows, key=lambda item: (item.pinned, shown_from(item), item.id), reverse=True)


def reader_account(request: Request, session: Session) -> User | None:
    """The signed-in account, if any. Announcements stay public when a session has ended."""
    try:
        identity = resolve_identity(request, session, required=False)
    except HTTPException:
        return None
    return user_for_identity(identity, session) if identity else None


@app.get("/announcements", tags=["Campus"])
def list_announcements(request: Request, session: DbSession, location_id: int | None = None) -> list[dict]:
    """Announcements currently showing; accounts also see which ones are new to them."""
    user, now = reader_account(request, session), datetime.now(timezone.utc)
    seen = session.get(AnnouncementsSeen, user.id) if user else None
    return [announcement_view(item, now, user, seen.seen_at if seen else None)
            for item in showing_announcements(session, location_id)]


class SeenRequest(BaseModel):
    up_to: datetime


@app.post("/announcements/seen", tags=["Campus"])
def mark_announcements_seen(body: SeenRequest, identity: Identity, session: DbSession) -> dict:
    """Everything shown up to this moment has been read; anything published since stays new."""
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(403, "Registered account required")
    up_to = min(as_utc(body.up_to), datetime.now(timezone.utc))
    seen = session.get(AnnouncementsSeen, user.id)
    if not seen:
        seen = AnnouncementsSeen(user_id=user.id, seen_at=up_to)
    seen.seen_at = max(as_utc(seen.seen_at), up_to)
    session.add(seen)
    session.commit()
    return {"seen_at": as_utc(up_to)}


@app.get("/routes", tags=["Navigation"])
def get_route(request: Request, session: DbSession, destination: int, start: int = 1, accessible: bool = False) -> dict:
    identity = resolve_identity(request, session, required=False)
    saved = saved_avoid_stairs(identity, session) if identity else None
    route = route_for_user(session, start, destination, accessible if saved is None else saved)
    if route.get("status") == "schematic_draft" and start != destination:
        session.add(RouteLog(start_location_id=start, destination_location_id=destination))
        session.commit()
    return route


class SearchLogRequest(BaseModel):
    query: str
    source: str = "map"
    results: int
    selected_location_id: int | None = None


@app.post("/search/log", status_code=204, tags=["Campus"])
def log_search(body: SearchLogRequest, session: DbSession) -> Response:
    """A finished search: a place was opened, or the person left without choosing one."""
    query = " ".join(body.query.lower().split())
    if 2 <= len(query) <= 100 and body.source in {"map", "finder"} and 0 <= body.results <= 1000:
        selected = body.selected_location_id if body.selected_location_id and session.get(Location, body.selected_location_id) else None
        session.add(SearchLog(actor="public", query=query, source=body.source, results=body.results, selected_location_id=selected))
        session.commit()
    return Response(status_code=204)


def route_for_user(session: Session, start: int, destination: int, accessible: bool = False) -> dict:
    route = draft_route(live_campus(session), start, destination, accessible, active_path_status(session))
    return {**route, "start_location_id": start, "destination_location_id": destination}


ROOMS = {re.sub(r"\s", "", part).upper(): p['id'] for p in CAMPUS_MAP['places']
         if p['category'] == 'Classroom' for part in p['name'].split('/')}
CLASS_KINDS = {"", "lecture", "practice"}
WEEK_LIMIT = 80


def room_codes(room: str) -> list[str]:
    return [code for part in re.split(r"[,/;]", room) if (code := re.sub(r"\s", "", part).upper())]


def class_view(item: WeeklyClass) -> dict:
    """A class with its room looked up on the current map, so rooms mapped later link up by themselves."""
    codes = room_codes(item.room)
    return {**item.model_dump(exclude={"user_id"}),
            "online": bool(codes) and all(re.fullmatch(r"VR\d+", code) for code in codes),
            "location_id": next((ROOMS[code] for code in codes if code in ROOMS), None)}


def classes_for(identity: dict, session: Session) -> list[WeeklyClass]:
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(403, "Registered account required")
    return list(session.exec(select(WeeklyClass).where(WeeklyClass.user_id == user.id)
                             .order_by(WeeklyClass.weekday, WeeklyClass.starts, WeeklyClass.id)).all())


def upcoming_class(identity: dict, session: Session, now: datetime | None = None) -> tuple[WeeklyClass, datetime] | None:
    now = as_utc(now or datetime.now(TZ)).astimezone(TZ)
    coming = []
    for item in classes_for(identity, session):
        hour, minute = map(int, item.starts.split(":"))
        start = (now + timedelta(days=(item.weekday - now.weekday()) % 7)).replace(hour=hour, minute=minute, second=0, microsecond=0)
        coming.append((start if start >= now else start + timedelta(days=7), item))
    if not coming:
        return None
    start, item = min(coming, key=lambda pair: (pair[0], pair[1].id))
    return item, start


# Read by the assistant's get_app_guide tool. Keep in step with the web app's labels.
APP_GUIDE = {
    "map": "The Campus map page shows every floor. Switch floors with the floor buttons; tap a place to see its block, floor, hours and contact.",
    "search": "Type a room code (for example F202), a place or a service (library, printing, canteen) into the search box on the map.",
    "routes": "Open a place and choose a route, then pick where you start from. Routes are schematic, show floor changes, and have no distances or walking times.",
    "avoid_stairs": "Open your account menu (your initials, top right) and turn on Avoid stairs. Routes then use corridors and lifts only; step-free access is not verified.",
    "saved_places": "Open a place on the map and press Save. You can keep up to 5; find them on the Saved places page.",
    "timetable": "Open the Timetable page. Upload schedule takes the PDF from the university portal (on the portal press Print and save as PDF), or use Add class to enter a class by hand. The assistant can then tell you your next class and route you there.",
    "reports": "Press Report a problem in the top-right corner of the map, or on a place, to tell administrators about wrong hours, a wrong position or a blocked path. Follow your reports on the Reports page.",
    "announcements": "The Announcements page lists campus news, events and service changes from administrators.",
    "offline": "Use Save map for offline use on the map to keep floor plans and public place details on your device for use without a connection.",
    "account": "Sign in with your SDU ID and password to use saved places, your timetable and reports. Guest mode can browse the map and ask questions.",
    "assistant": "This assistant answers campus questions: where rooms and services are, routes, opening hours, your timetable, saved places, reports and announcements. It has no access to university systems or live crowd data.",
}


@app.get("/assistant/status", tags=["Assistant"])
def assistant_status():
    config = ai_assistant.settings()
    return {"configured": bool(config.key), "engine": "openrouter" if config.key else "rules",
            "model": config.model if config.key else None}


# Chats stay for 30 days after their last message; the page shows at most this many messages of one.
CHAT_KEPT = timedelta(days=30)
CHAT_DISPLAY_LIMIT = 200


@app.post("/assistant/query", tags=["Assistant"])
def assistant(body: AssistantRequest, request: Request, session: DbSession) -> dict:
    identity = resolve_identity(request, session, required=False)
    actor = identity['sub'] if identity else "public"
    if not body.selection_id and (not body.question.strip() or len(body.question) > 500):
        raise HTTPException(422, "Ask a campus question of up to 500 characters")
    conversation = None
    if body.conversation_id:
        conversation = session.get(AssistantConversation, body.conversation_id)
        if not conversation or conversation.actor != actor:
            raise HTTPException(404, "Conversation not found. Start a new chat.")
        if as_utc(conversation.expires_at) <= datetime.now(timezone.utc):
            raise HTTPException(410, "This chat has expired. Start a new chat.")
    config = ai_assistant.settings()
    answer = (assistant_scope.response("out_of_scope")
              if body.selection_id is None and assistant_scope.clearly_unrelated(body.question) else None)
    if answer is not None:
        answer["engine"] = "rules"
    reason = None
    if answer is None and config.key and body.selection_id is None:
        try:
            ai_assistant.check_rate(actor, request.client.host if request.client else "local", config.requests_per_minute)
            answer = openrouter_answer(body.question, identity, session, conversation, config)
            answer.update(engine="openrouter", model=config.model)
        except ai_assistant.AIUnavailable as exc:
            reason = exc.reason
    if answer is None:
        answer = rule_assistant(body, identity, session)
        answer["engine"] = "rules"
        if reason:
            answer["fallback_reason"] = reason
    now = datetime.now(timezone.utc)
    if conversation is None:
        conversation = AssistantConversation(id=secrets.token_urlsafe(24), actor=actor, expires_at=now + CHAT_KEPT,
                                             title=(body.question or "").strip()[:80])
    history = json.loads(conversation.messages_json)
    question = body.question or "Selected " + str(body.selection_id)
    ids = [p.id for p in answer.get('choices', [])]
    if answer.get('location'):
        ids.append(answer['location'].id)
    # Keep place names next to their IDs so follow-ups ("when does it close?") resolve.
    places = list({p.id: p for p in [*answer.get('choices', []), *answer.get('locations', []),
                                     *([answer['location']] if answer.get('location') else [])]}.values())
    history.extend([{"role": "user", "content": question}, {"role": "assistant", "content": json.dumps(
        {"answer": answer['answer'], "location_ids": ids,
         "places": [{"id": p.id, "name": p.name, "block": p.block, "floor": p.floor} for p in places]},
        ensure_ascii=False)}])
    conversation.messages_json = json.dumps(history[-ai_assistant.HISTORY_MESSAGES:], ensure_ascii=False)
    # Serialize models before commit expires SQLModel fields.
    serialized = json.loads(json.dumps(answer, default=lambda obj: obj.model_dump(mode='json') if isinstance(obj, SQLModel) else str(obj)))
    # The chat as the person saw it: a picked choice shows as the place they picked.
    shown = body.question.strip() if body.question.strip() else (
        f"{answer['location'].name} · {answer['location'].floor}" if answer.get('location') else question)
    display = json.loads(conversation.display_json or "[]")
    display.extend([{"user": shown}, {"reply": serialized}])
    conversation.display_json = json.dumps(display[-CHAT_DISPLAY_LIMIT:], ensure_ascii=False)
    conversation.title = conversation.title or shown[:80]
    conversation.updated_at = now
    conversation.expires_at = now + CHAT_KEPT
    conversation_id = conversation.id
    session.add(conversation)
    session.commit()
    return {**serialized, "conversation_id": conversation_id}


def owned_chat(chat_id: str, actor: str, session: Session) -> AssistantConversation:
    chat = session.get(AssistantConversation, chat_id)
    if not chat or chat.actor != actor or actor == "public":
        raise HTTPException(404, "Chat not found.")
    if as_utc(chat.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(410, "This chat has expired.")
    return chat


@app.get("/assistant/chats", tags=["Assistant"])
def list_chats(request: Request, session: DbSession) -> list[dict]:
    """The signed-in account's (or guest session's) recent chats, newest first."""
    identity = resolve_identity(request, session, required=False)
    if not identity:
        return []
    now = datetime.now(timezone.utc)
    chats = session.exec(select(AssistantConversation).where(AssistantConversation.actor == identity['sub'])).all()
    live = []
    for chat in chats:
        if as_utc(chat.expires_at) <= now:
            session.delete(chat)
        elif chat.display_json not in ("", "[]"):
            live.append(chat)
    session.commit()
    live.sort(key=lambda chat: as_utc(chat.updated_at or chat.expires_at - CHAT_KEPT), reverse=True)
    return [{"id": chat.id, "title": chat.title or "Earlier chat", "updated_at": chat.updated_at,
             "questions": sum(1 for item in json.loads(chat.display_json) if "user" in item)} for chat in live[:50]]


@app.get("/assistant/chats/{chat_id}", tags=["Assistant"])
def read_chat(chat_id: str, request: Request, session: DbSession) -> dict:
    identity = resolve_identity(request, session, required=False)
    chat = owned_chat(chat_id, identity['sub'] if identity else "public", session)
    return {"id": chat.id, "title": chat.title or "Earlier chat", "updated_at": chat.updated_at,
            "messages": json.loads(chat.display_json or "[]")}


@app.delete("/assistant/chats/{chat_id}", status_code=204, tags=["Assistant"])
def delete_chat(chat_id: str, request: Request, session: DbSession) -> Response:
    identity = resolve_identity(request, session, required=False)
    chat = owned_chat(chat_id, identity['sub'] if identity else "public", session)
    session.delete(chat)
    session.commit()
    return Response(status_code=204)


def openrouter_answer(question: str, identity: dict | None, session: Session,
                      conversation: AssistantConversation | None, config: ai_assistant.Settings) -> dict:
    observed: dict[int, Location] = {}
    routes: list[dict] = []
    evidence = []
    tool_results = []
    searched_queries = []
    search_groups: list[set[int]] = []

    def record(item: Location) -> dict:
        observed[item.id] = item
        metadata = MAP_LOCATIONS.get(item.id, {})
        return {"id": item.id, "name": item.name, "category": item.category, "block": item.block,
                "floor": item.floor, "opening_hours": item.opening_hours, "contact": item.contact,
                "mapped": metadata.get('has_position', False), "notes": metadata.get('notes', ''),
                "accessibility": "Unverified"}

    def read_location(location_id: int) -> Location | None:
        if type(location_id) is not int or location_id in RETIRED_LOCATION_IDS:
            return None
        metadata = MAP_LOCATIONS.get(location_id, {})
        if metadata.get('access', 'public') != 'public':
            return None
        return session.get(Location, location_id)

    def execute(name: str, args: dict) -> dict:
        result = execute_tool(name, args)
        tool_results.append((name, result))
        return result

    def execute_tool(name: str, args: dict) -> dict:
        schema = next((tool['function']['parameters'] for tool in ai_assistant.TOOLS if tool['function']['name'] == name), None)
        if not schema or set(args) != set(schema['required']):
            raise ValueError('Unsupported tool or arguments')
        for key, value in args.items():
            expected = schema['properties'][key]['type']
            if expected == 'integer' and type(value) is not int or expected == 'string' and (not isinstance(value, str) or not value.strip() or len(value) > 200):
                raise ValueError('Invalid arguments')
        evidence.append(name)
        if name == 'search_campus':
            matches = ranked_locations(args['query'], session)
            searched_queries.append((args['query'].strip().lower(), len(matches)))
            if not PASSAGE_WORDS.search(args['query']) and any(p.category not in PASSAGE_CATEGORIES for p in matches):
                matches = [p for p in matches if p.category not in PASSAGE_CATEGORIES]
            exact = [item for item in matches if normalized(item.name) == normalized(args['query'])]
            if len(exact) == 1:
                # An exact name comes first, but places of the same kind stay: "canteen" also
                # shows Red Canteen and the third-floor canteen.
                matches = [exact[0], *[p for p in matches if p is not exact[0] and p.category == exact[0].category]]
            found = [p for p in matches[:8] if read_location(p.id)]
            search_groups.append({p.id for p in found})
            return {"locations": [record(p) for p in found], "exact_match": len(exact) == 1,
                    "ambiguous": len(found) > 1 and len(exact) != 1}
        if name == 'get_location':
            item = read_location(args['location_id'])
            return {"location": record(item)} if item else {"error": "Location unavailable or restricted"}
        if name in {'get_my_profile', 'get_my_saved_places', 'get_my_preferences', 'get_my_schedule', 'get_my_reports'}:
            user = user_for_identity(identity, session) if identity else None
            if not user:
                return {"status": "login_required", "message": "You are using guest mode. Sign in for your personal account information."}
            if name == 'get_my_profile':
                account = session.exec(select(AuthAccount).where(AuthAccount.user_id == user.id)).first()
                return {"full_name": user.full_name, "email": user.email, "sdu_id": account.sdu_id if account else None,
                        "faculty": user.faculty, "role": user.role, "source": "Stored app profile; no university-system integration"}
            if name == 'get_my_preferences':
                return {"avoid_stairs": saved_avoid_stairs(identity, session), "accessibility": "Routes remain unverified"}
            if name == 'get_my_saved_places':
                saved = session.exec(select(Favorite).where(Favorite.user_id == user.id)).all()
                return {"locations": [record(item) for favorite in saved if (item := read_location(favorite.location_id))]}
            if name == 'get_my_schedule':
                classes = [class_view(item) for item in classes_for(identity, session)]
                return {"timezone": "Asia/Almaty", "repeats": "weekly", "truncated": len(classes) > 40,
                        "lessons": [{"course": c["course"], "section": c["section"], "kind": c["kind"], "room": c["room"],
                                     "online": c["online"], "weekday": WEEKDAYS[c["weekday"]], "starts": c["starts"], "ends": c["ends"],
                                     "location": record(item) if c["location_id"] and (item := read_location(c["location_id"])) else None}
                                    for c in classes[:40]]}
            reports = session.exec(select(InaccuracyReport).where(InaccuracyReport.author == identity['sub'])
                                   .order_by(InaccuracyReport.created_at.desc()).limit(10)).all()
            return {"reports": [{"message": r.message, "status": r.status, "created_at": r.created_at.isoformat(),
                      "kind": r.kind, "resolution_note": r.resolution_note,
                      "location": record(item) if r.location_id and (item := read_location(r.location_id)) else None} for r in reports]}
        if name == 'get_next_class':
            if not identity or identity['role'] == 'guest':
                return {"status": "login_required", "message": "Log in to see your timetable"}
            coming = upcoming_class(identity, session)
            if not coming:
                return {"status": "empty", "timezone": "Asia/Almaty"}
            lesson, start = class_view(coming[0]), coming[1]
            item = read_location(lesson["location_id"]) if lesson["location_id"] else None
            return {"course": lesson["course"], "room": lesson["room"], "online": lesson["online"],
                    "starts_at": start.isoformat(), "timezone": "Asia/Almaty", "location": record(item) if item else None}
        if name == 'get_campus_updates':
            updates = showing_announcements(session)[:5]
            return {"updates": [{"title": n.title, "type": {"service": "service change"}.get(n.kind, n.kind), "body": n.body,
                     "published_at": n.published_at.isoformat(),
                     **{key: value.astimezone(TZ).strftime("%A %d %B, %H:%M") for key, value in
                        (("event_starts", n.event_starts), ("event_ends", n.event_ends)) if value},
                     "location": record(item) if (item := read_location(n.location_id)) else None}
                    for n in updates], "timezone": "Asia/Almaty"}
        if name == 'get_app_guide':
            return {"guide": APP_GUIDE, "signed_in": bool(identity and identity.get('role') != 'guest')}
        if name == 'plan_route':
            start, target = read_location(args['start_location_id']), read_location(args['destination_location_id'])
            if not start or not target:
                return {"status": "unmapped", "message": "Start or destination unavailable or restricted"}
            record(start); record(target)
            path = route_for_user(session, start.id, target.id, bool(identity and saved_avoid_stairs(identity, session)))
            routes.append(path)
            return {k: v for k, v in path.items() if k not in {'points', 'node_path', 'segments'}}
        raise ValueError('Unsupported tool')

    def present(args: dict) -> dict:
        intent = args.pop("_intent", None)
        if intent not in assistant_scope.INTENTS:
            raise ai_assistant.AIUnavailable('invalid_response')
        if set(args) != {'answer', 'location_ids', 'needs_clarification', 'route_requested'} or not evidence:
            raise ai_assistant.AIUnavailable('invalid_response')
        ids = args['location_ids']
        if (not isinstance(args['answer'], str) or not args['answer'].strip() or len(args['answer']) > 1800
            or not isinstance(ids, list) or len(ids) > 8 or any(type(i) is not int or i not in observed for i in ids)
            or type(args['needs_clarification']) is not bool or type(args['route_requested']) is not bool):
            raise ai_assistant.AIUnavailable('invalid_response')
        ids = list(dict.fromkeys(ids))
        selected = [observed[i] for i in ids]
        # Pick buttons are for alternatives to one need, so every choice must come from the same
        # search. A mix (a classroom next to coffee spots) is shown as place cards instead.
        clarification = (args['needs_clarification'] and len(selected) > 1
                         and any(set(ids) <= group for group in search_groups))
        # Show the model's own wording when it passes the server's checks; the IDs it cites are
        # already limited to records tools returned in this request. Otherwise use fixed wording.
        text = assistant_answers.model_answer(args['answer'])
        if text is None:
            text = assistant_answers.render(intent, [record(item) for item in selected], clarification, routes, tool_results)
        elif routes and routes[-1].get('segments') and not clarification and 'map' not in text.lower():
            text += "\n\nChoose Open route on map to see the route and floor changes."
        response = {"answer": text, "location": selected[0] if selected and not clarification else None,
                    "locations": selected if not clarification else [], "choices": selected if clarification else [],
                    "needs_clarification": clarification}
        if clarification:
            context = AssistantContext(id=secrets.token_urlsafe(24), actor=identity['sub'] if identity else 'public',
                choices_json=json.dumps(ids), route_intent=args['route_requested'],
                expires_at=datetime.now(timezone.utc)+timedelta(minutes=30))
            session.add(context)
            session.flush()
            response['context_id'] = context.id
        if routes and not clarification:
            response['route'] = routes[-1]
            target = observed.get(routes[-1]['destination_location_id'])
            response['location'] = target
        return response

    history = json.loads(conversation.messages_json) if conversation else []
    try:
        return ai_assistant.run(question, history, execute, present, config)
    finally:
        # Do not hold a database writer while waiting on a remote model response.
        for query, found in searched_queries:
            session.add(SearchLog(actor='assistant', query=query, source='assistant', results=found))


def rule_assistant(body: AssistantRequest, identity: dict | None, session: Session) -> dict:
    actor = identity['sub'] if identity else 'public'
    q = body.question.lower().strip()
    if body.selection_id is None and assistant_scope.clearly_unrelated(body.question):
        return assistant_scope.response("out_of_scope")
    def result(answer, item=None, **extra):
        return {"answer": answer, "location": item, "needs_clarification": False, "choices": [], **extra}
    if body.selection_id is not None:
        context = session.get(AssistantContext, body.context_id or "")
        if not context or context.actor != actor or as_utc(context.expires_at) < datetime.now(timezone.utc) or body.selection_id not in json.loads(context.choices_json):
            raise HTTPException(422, "This choice has expired. Please ask again.")
        item = session.get(Location, body.selection_id)
        return result(f"Selected {item.name}. Open it on the map or plan a route from your chosen start.", item, action="route" if context.route_intent else "map")
    if not q or len(q) > 500:
        raise HTTPException(422, "Ask a campus question of up to 500 characters")
    if not assistant_scope.fallback_allowed(q):
        # Bare room codes, names, and aliases remain valid searches.
        matches = ranked_locations(q, session)
        if not matches:
            return assistant_scope.response("clarify")
        exact = [item for item in matches if normalized(q) in {
            normalized(item.name), normalized(item.category),
            *[normalized(alias) for alias in item.aliases.split(",") if not alias.startswith("[")],
        }]
        if not exact:
            return assistant_scope.response("clarify")
    if any(term in q for term in ["my name", "who am i", "my profile", "my account", "about me"]):
        user = user_for_identity(identity, session) if identity else None
        if not user:
            return result("You are using guest mode. Sign in so I can access your stored profile and personal campus information.")
        return result(f"Your name is {user.full_name}. Your account role is {user.role}, and your faculty is {user.faculty}.")
    if any(term in q for term in ["next class", "next lesson", "my class", "my lesson", "next lecture", "where do i go next"]):
        if not identity or identity['role'] == 'guest':
            return result("Log in to see your timetable.")
        coming = upcoming_class(identity, session)
        if not coming:
            return result("Your timetable is empty. Upload it on the Timetable page.")
        lesson, start = class_view(coming[0]), coming[1]
        item = session.get(Location, lesson["location_id"]) if lesson["location_id"] else None
        where = f"{lesson['room']} (online)" if lesson["online"] else lesson["room"] or "no room given"
        return result(f"Your next class: {lesson['course']}, {start.strftime('%a %d %b, %H:%M')}, {where}."
                      + ("" if item or lesson["online"] or not lesson["room"] else " This room is not on the map yet."), item)
    if 'park' in q:
        return result("Parking locations are not confirmed in the campus catalogue.")
    needs = [(('sick', 'ill', 'medical', 'doctor', 'first aid', 'unwell', 'hurt'), 'Medical Point', 'For health support, the catalogue lists'),
             (('print', 'photocopy', 'stationery'), 'Print & Stationery', 'For printing and stationery, the catalogue lists'),
             (('study', 'books', 'library', 'libary', 'read'), 'Library', 'For books and study space, the catalogue lists'),
             (('hungry', 'eat', 'food', 'lunch', 'coffee', 'canteen'), 'food', 'For food, the catalogue lists')]
    explanation = 'I found'
    query = q
    for terms, service, reason in needs:
        if any(re.search(r'\b' + re.escape(term) + r'\w*\b', q) for term in terms):
            query, explanation = service, reason
            break
    if query == q:
        query = re.sub(r"\b(where|is|are|the|please|find|show|me|how|do|i|get|to|take|route|directions|room|can|you|a|in|on|campus)\b", " ", q).strip()
    room_match = re.search(r"\b([d-i])\s*(\d{3})\b|\b(h)\s*([0-2][1-3])\b|\b([a-d])([12])\b", q)
    if room_match:
        query = ''.join(part for part in room_match.groups() if part)
    matches = ranked_locations(query, session)
    if not matches:
        return result("I could not find confirmed catalogue data for that request. Try a room code, library, printing or medical point.")
    # Exact names/codes resolve immediately; broad categories and competing names need selectable choices.
    exact = [item for item in matches if normalized(query) in {normalized(part) for part in [item.name, *item.name.split('/')]}]
    if len(exact) == 1:
        matches = exact
    if len(matches) > 1:
        choices = matches[:8]
        context = AssistantContext(id=secrets.token_urlsafe(24), actor=actor, choices_json=json.dumps([item.id for item in choices]), route_intent=any(t in q for t in ['route', 'directions', 'get to']), expires_at=datetime.now(timezone.utc)+timedelta(minutes=30))
        session.add(context)
        session.commit()
        for choice in choices:
            session.refresh(choice)
        return result("I found several matches. Choose the place you mean.", needs_clarification=True, choices=choices, context_id=context.id)
    item = matches[0]
    answer = f"{explanation} {item.name}, {item.block}, {item.floor}."
    if any(t in q for t in ['hours', 'open', 'close']):
        answer += f" Hours: {item.opening_hours}."
    if any(t in q for t in ['contact', 'phone', 'call']):
        answer += f" Contact: {item.contact}."
    return result(answer, item)


class ClassRequest(BaseModel):
    weekday: int
    starts: str
    ends: str
    course: str
    section: str = ""
    kind: str = ""
    room: str = ""


class TimetableRequest(BaseModel):
    term: str = ""
    classes: list[ClassRequest]


def class_values(body: ClassRequest) -> dict:
    values = {key: " ".join(value.split()) if isinstance(value, str) else value for key, value in body.model_dump().items()}
    if not values["course"]:
        raise HTTPException(422, "Each class needs a course")
    if any(len(values[key]) > limit for key, limit in (("course", 120), ("section", 20), ("room", 60))):
        raise HTTPException(422, "A course, group or room is too long")
    if not 0 <= values["weekday"] <= 6:
        raise HTTPException(422, "Choose a day of the week")
    if not all(re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", values[key]) for key in ("starts", "ends")) or values["starts"] >= values["ends"]:
        raise HTTPException(422, "Enter a start time and a later end time")
    if values["kind"] not in CLASS_KINDS:
        raise HTTPException(422, "Choose lecture or practice")
    return values


def timetable_owner(identity: dict, session: Session) -> User:
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(403, "Registered account required")
    return user


def own_class(class_id: int, identity: dict, session: Session) -> WeeklyClass:
    item = session.get(WeeklyClass, class_id)
    if not item or item.user_id != timetable_owner(identity, session).id:
        raise HTTPException(404, "Class not found")
    return item


@app.get("/students/me/timetable", tags=["Schedules"])
def student_timetable(identity: Identity, session: DbSession) -> list[dict]:
    return [class_view(item) for item in classes_for(identity, session)]


@app.put("/students/me/timetable", tags=["Schedules"])
def replace_timetable(body: TimetableRequest, identity: Identity, session: DbSession) -> list[dict]:
    """Save an uploaded timetable in place of the current one."""
    user = timetable_owner(identity, session)
    if not 1 <= len(body.classes) <= WEEK_LIMIT:
        raise HTTPException(422, f"A timetable has between 1 and {WEEK_LIMIT} classes")
    if len(body.term) > 60:
        raise HTTPException(422, "The term name is too long")
    rows = [WeeklyClass(**class_values(item), user_id=user.id, term=body.term.strip()) for item in body.classes]
    for old in classes_for(identity, session):
        session.delete(old)
    session.add_all(rows)
    session.commit()
    return [class_view(item) for item in classes_for(identity, session)]


@app.post("/students/me/timetable", status_code=201, tags=["Schedules"])
def add_class(body: ClassRequest, identity: Identity, session: DbSession) -> dict:
    user = timetable_owner(identity, session)
    existing = classes_for(identity, session)
    if len(existing) >= WEEK_LIMIT:
        raise HTTPException(422, f"A timetable can hold {WEEK_LIMIT} classes")
    item = WeeklyClass(**class_values(body), user_id=user.id, term=existing[0].term if existing else "")
    session.add(item)
    session.commit()
    session.refresh(item)
    return class_view(item)


@app.put("/students/me/timetable/{class_id}", tags=["Schedules"])
def edit_class(class_id: int, body: ClassRequest, identity: Identity, session: DbSession) -> dict:
    item = own_class(class_id, identity, session)
    for key, value in class_values(body).items():
        setattr(item, key, value)
    session.add(item)
    session.commit()
    session.refresh(item)
    return class_view(item)


@app.delete("/students/me/timetable", tags=["Schedules"])
def clear_timetable(identity: Identity, session: DbSession) -> dict:
    """Remove every class, to start the timetable over."""
    timetable_owner(identity, session)
    removed = classes_for(identity, session)
    for item in removed:
        session.delete(item)
    session.commit()
    return {"deleted": len(removed)}


@app.delete("/students/me/timetable/{class_id}", tags=["Schedules"])
def delete_class(class_id: int, identity: Identity, session: DbSession) -> dict:
    session.delete(own_class(class_id, identity, session))
    session.commit()
    return {"deleted": True}


@app.get("/students/me/next-class", tags=["Schedules"])
def next_class(identity: Identity, session: DbSession) -> dict | None:
    coming = upcoming_class(identity, session)
    return {**class_view(coming[0]), "starts_at": coming[1].isoformat()} if coming else None


@app.get("/teachers/me/schedule", tags=["Schedules"])
def teacher_schedule(identity: Identity, session: DbSession) -> list[dict]:
    if identity['role'] not in {'teacher', 'admin'}:
        raise HTTPException(403, "Teacher role required")
    return student_timetable(identity, session)


@app.get("/users/me/favorites", response_model=list[Location], tags=["Users"])
def favorites(identity: Identity, session: DbSession) -> list[Location]:
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(403, "Registered account required")
    ids = [fav.location_id for fav in session.exec(select(Favorite).where(Favorite.user_id == user.id)).all()]
    return list(session.exec(select(Location).where(Location.id.in_(ids))).all()) if ids else []


@app.post("/users/me/favorites/{location_id}", status_code=201, tags=["Users"])
def add_favorite(location_id: int, identity: Identity, session: DbSession) -> dict:
    # SQLite has no SELECT FOR UPDATE. Reserve its writer before reading the count;
    # PostgreSQL uses the per-user row lock below instead.
    if session.bind.dialect.name == "sqlite":
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(status_code=403, detail="Registered account required")
    if not session.get(Location, location_id):
        raise HTTPException(status_code=404, detail="Location not found")
    # Serialize saves per account in PostgreSQL so concurrent requests cannot exceed 5.
    session.exec(select(User).where(User.id == user.id).with_for_update()).one()
    existing = session.exec(select(Favorite).where(Favorite.user_id == user.id, Favorite.location_id == location_id)).first()
    if not existing:
        saved = session.exec(select(Favorite).where(Favorite.user_id == user.id)).all()
        if len({item.location_id for item in saved}) >= 5:
            raise HTTPException(status_code=409, detail="You can save up to 5 places. Remove one before saving another.")
        session.add(Favorite(user_id=user.id, location_id=location_id))
        session.commit()
    return {"saved": True, "location_id": location_id}


@app.delete("/users/me/favorites/{location_id}", tags=["Users"])
def remove_favorite(location_id: int, identity: Identity, session: DbSession) -> dict:
    user = user_for_identity(identity, session)
    if not user:
        raise HTTPException(403, "Registered account required")
    existing = session.exec(select(Favorite).where(Favorite.user_id == user.id, Favorite.location_id == location_id)).all()
    for item in existing:
        session.delete(item)
    session.commit()
    return {"saved": False, "location_id": location_id}


REPORT_STATUSES = {"new", "reviewing", "resolved", "rejected"}
GRAPH_EDGES = {edge_key(e['a'], e['b']) for e in CAMPUS_MAP['routing']['edges']}


def same_problem(report: InaccuracyReport, other: InaccuracyReport) -> bool:
    if report.kind != other.kind:
        return False
    if report.kind == "path":
        return bool(report.edge_a and other.edge_a) and edge_key(report.edge_a, report.edge_b) == edge_key(other.edge_a, other.edge_b)
    return report.location_id is not None and report.location_id == other.location_id


def report_view(report: InaccuracyReport, session: Session, open_reports: list[InaccuracyReport] | None = None) -> dict:
    location = session.get(Location, report.location_id) if report.location_id else None
    closure = None
    if report.edge_a and report.edge_b:
        key = edge_key(report.edge_a, report.edge_b)
        current = [row for row in current_path_rows(session) if edge_key(row.edge_a, row.edge_b) == key]
        closure = {"id": current[-1].id, "state": current[-1].state,
                   "reopens_at": current[-1].reopens_at.isoformat() if current[-1].reopens_at else None} if current else None
    route = [session.get(Location, i) for i in (report.route_start_id, report.route_destination_id) if i]
    if open_reports is None:
        open_reports = session.exec(select(InaccuracyReport).where(InaccuracyReport.status.in_(OPEN_REPORT_STATUSES))).all()
    similar = [other.id for other in open_reports if other.id != report.id and same_problem(report, other)]
    return {**report.model_dump(), "location_name": location.name if location else None,
            "connection_label": connection_label(CAMPUS_MAP, report.edge_a, report.edge_b) if report.edge_a and report.edge_b else None,
            "route": " → ".join(item.name for item in route if item) or None, "path_status": closure,
            "similar_open": similar}


def tell_reporter(report: InaccuracyReport, status: str, note: str) -> None:
    report.status = status
    report.resolution_note = note
    report.updated_at = datetime.now(timezone.utc)
    report.reporter_unread = True


@app.post("/reports", status_code=201, tags=["Reports"])
def create_report(body: ReportRequest, identity: Identity, session: DbSession) -> dict:
    if not body.message.strip() or len(body.message) > 2000:
        raise HTTPException(422, "Describe the problem in 1–2000 characters")
    if body.kind not in {"location", "path"}:
        raise HTTPException(422, "Choose location information or a blocked path")
    if body.location_id is not None and not session.get(Location, body.location_id):
        raise HTTPException(404, "Location not found")
    if body.kind == "path" and (not body.edge_a or not body.edge_b or edge_key(body.edge_a, body.edge_b) not in GRAPH_EDGES):
        raise HTTPException(422, "Choose the part of the route that is blocked")
    if body.kind == "path" and active_path_status(session).get(edge_key(body.edge_a, body.edge_b)) == "closed":
        raise HTTPException(409, "This path is already closed, and routes go around it")
    if body.kind == "location" and body.location_id is None:
        raise HTTPException(422, "Choose the location to correct")
    report = InaccuracyReport(author=identity["sub"], location_id=body.location_id, message=body.message.strip(), kind=body.kind,
                              edge_a=body.edge_a if body.kind == "path" else None, edge_b=body.edge_b if body.kind == "path" else None,
                              route_start_id=body.route_start_id, route_destination_id=body.route_destination_id)
    session.add(report)
    session.commit()
    session.refresh(report)
    return report_view(report, session)


@app.get("/reports/me", tags=["Reports"])
def my_reports(identity: Identity, session: DbSession) -> list[dict]:
    rows = session.exec(select(InaccuracyReport).where(InaccuracyReport.author == identity["sub"])
                        .order_by(InaccuracyReport.created_at.desc())).all()
    return [report_view(report, session, []) for report in rows]


@app.post("/reports/me/seen", tags=["Reports"])
def mark_reports_seen(identity: Identity, session: DbSession) -> dict:
    rows = session.exec(select(InaccuracyReport).where(InaccuracyReport.author == identity["sub"],
                                                       InaccuracyReport.reporter_unread == True)).all()  # noqa: E712
    for report in rows:
        report.reporter_unread = False
    session.commit()
    return {"seen": len(rows)}


@app.post("/reports/{report_id}/withdraw", tags=["Reports"])
def withdraw_report(report_id: int, identity: Identity, session: DbSession) -> dict:
    report = session.get(InaccuracyReport, report_id)
    if not report or report.author != identity["sub"]:
        raise HTTPException(404, "Report not found")
    if report.status not in OPEN_REPORT_STATUSES:
        raise HTTPException(409, "Only reports that are still open can be withdrawn")
    report.status = "withdrawn"
    report.updated_at = datetime.now(timezone.utc)
    session.commit()
    session.refresh(report)
    return report_view(report, session, [])


@app.get("/admin/users", response_model=list[User], tags=["Administration"])
def admin_users(_: AdminIdentity, session: DbSession) -> list[User]:
    return list(session.exec(select(User)).all())


@app.put("/admin/users/{user_id}/roles", response_model=User, tags=["Administration"])
def set_role(user_id: int, body: RoleRequest, _: AdminIdentity, session: DbSession) -> User:
    if body.role not in {"student", "teacher", "admin"}:
        raise HTTPException(status_code=422, detail="Unsupported role")
    user = session.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    user.role = body.role
    override = session.exec(select(RoleOverride).where(RoleOverride.email == user.email)).first()
    if override:
        override.role = body.role
        session.add(override)
    else:
        session.add(RoleOverride(email=user.email, role=body.role, reason="Assigned by administrator"))
    session.commit()
    session.refresh(user)
    return user


@app.put("/admin/locations/{location_id}", response_model=Location, tags=["Administration"])
def edit_location(location_id: int, body: LocationDetailsRequest, _: AdminIdentity, session: DbSession) -> Location:
    item = session.get(Location, location_id)
    if not item:
        raise HTTPException(status_code=404, detail="Location not found")
    if body.step_free_access not in STEP_FREE_STATES:
        raise HTTPException(422, "Choose a valid step-free access status")
    if not body.name.strip():
        raise HTTPException(422, "Enter a name")
    for key, label, limit in (("name", "name", 120), ("block", "block", 60), ("floor", "floor label", 40),
                              ("opening_hours", "opening hours", 200), ("contact", "contact", 200), ("aliases", "search aliases", 1000)):
        value = getattr(body, key).strip()
        if len(value) > limit:
            raise HTTPException(422, f"Keep the {label} to {limit} characters")
        if not value and key != "aliases":
            raise HTTPException(422, f"Enter the {label}")
    aliases = [a.strip() for a in body.aliases.split(",") if a.strip() and a.strip() != MAP_IMPORT_MARKER]
    # Keep the import marker so later startups do not overwrite these edits with the map file.
    if MAP_IMPORT_MARKER in item.aliases:
        aliases.append(MAP_IMPORT_MARKER)
    report = session.get(InaccuracyReport, body.report_id) if body.report_id else None
    if body.report_id and (not report or report.kind != "location" or report.location_id != location_id):
        raise HTTPException(404, "Report about this location not found")
    if body.resolution_note is not None and len(body.resolution_note) > 1000:
        raise HTTPException(422, "Keep the message to 1000 characters")
    for key, value in body.model_dump(exclude={"report_id", "resolution_note"}).items():
        setattr(item, key, value.strip() if isinstance(value, str) else value)
    item.aliases = ",".join(aliases)
    if report:
        note = (body.resolution_note or "").strip() or f"We updated the details for {item.name}. Thanks for reporting it!"
        # Everyone who reported this place gets the answer, as with closed paths.
        for other in session.exec(select(InaccuracyReport).where(InaccuracyReport.kind == "location",
                                                                 InaccuracyReport.location_id == location_id,
                                                                 InaccuracyReport.status.in_(OPEN_REPORT_STATUSES))).all():
            tell_reporter(other, "resolved", note)
    session.commit()
    session.refresh(item)
    return item


@app.get("/admin/reports", tags=["Administration"])
def admin_reports(_: AdminIdentity, session: DbSession) -> list[dict]:
    rows = session.exec(select(InaccuracyReport).order_by(InaccuracyReport.created_at.desc())).all()
    open_reports = [report for report in rows if report.status in OPEN_REPORT_STATUSES]
    return [report_view(report, session, open_reports) for report in rows]


@app.put("/admin/reports/{report_id}", tags=["Administration"])
def update_report(report_id: int, body: ReportUpdateRequest, _: AdminIdentity, session: DbSession) -> dict:
    report = session.get(InaccuracyReport, report_id)
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    if body.status not in REPORT_STATUSES:
        raise HTTPException(422, "Choose a valid report status")
    if body.resolution_note is not None and len(body.resolution_note) > 1000:
        raise HTTPException(422, "Keep the update to 1000 characters")
    note = report.resolution_note if body.resolution_note is None else body.resolution_note.strip()
    if body.status != report.status or note != report.resolution_note:
        tell_reporter(report, body.status, note)
    session.commit()
    session.refresh(report)
    return report_view(report, session)


@app.get("/admin/path-status", tags=["Administration"])
def list_path_status(_: AdminIdentity, session: DbSession) -> list[dict]:
    rows = sorted(current_path_rows(session), key=lambda row: row.created_at, reverse=True)
    return [{**row.model_dump(), "label": connection_label(CAMPUS_MAP, row.edge_a, row.edge_b)} for row in rows]


@app.post("/admin/path-status", status_code=201, tags=["Administration"])
def set_path_status(body: PathStatusRequest, _: AdminIdentity, session: DbSession) -> dict:
    key = edge_key(body.edge_a, body.edge_b)
    if key not in GRAPH_EDGES:
        raise HTTPException(404, "Connection not found")
    if body.state not in {"closed", "not_step_free"}:
        raise HTTPException(422, "Choose closed or not step-free")
    if body.report_id and not session.get(InaccuracyReport, body.report_id):
        raise HTTPException(404, "Report not found")
    if body.reopens_at and (body.reopens_at.tzinfo is None or body.reopens_at <= datetime.now(timezone.utc)):
        raise HTTPException(422, "Choose a future reopening time with a timezone")
    if body.message is not None and len(body.message) > 1000:
        raise HTTPException(422, "Keep the message to 1000 characters")
    for row in session.exec(select(PathStatus).where(PathStatus.active == True)).all():  # noqa: E712
        if edge_key(row.edge_a, row.edge_b) == key:
            row.active = False
    row = PathStatus(edge_a=key[0], edge_b=key[1], state=body.state, note=body.note.strip()[:1000],
                     report_id=body.report_id, reopens_at=body.reopens_at)
    session.add(row)
    until = f" until {as_utc(body.reopens_at).astimezone(TZ).strftime('%d %b, %H:%M')}" if body.reopens_at else ""
    note = (f"This path is now closed{until}, and routes go around it. Thanks for reporting it!" if body.state == "closed"
            else f"This path is now marked as not step-free{until}; step-free routes avoid it. Thanks for reporting it!")
    # Everyone who reported this same path gets the answer, not just the report the admin clicked.
    for report in session.exec(select(InaccuracyReport).where(InaccuracyReport.kind == "path",
                                                              InaccuracyReport.status.in_(OPEN_REPORT_STATUSES))).all():
        if report.edge_a and edge_key(report.edge_a, report.edge_b) == key:
            tell_reporter(report, "resolved", (body.message or "").strip() or note)
    session.commit()
    session.refresh(row)
    return {**row.model_dump(), "label": connection_label(CAMPUS_MAP, row.edge_a, row.edge_b)}


@app.delete("/admin/path-status/{status_id}", tags=["Administration"])
def reopen_path(status_id: int, _: AdminIdentity, session: DbSession) -> dict:
    row = session.get(PathStatus, status_id)
    if not row or not row.active:
        raise HTTPException(404, "Path status not found")
    row.active = False
    session.commit()
    return {"reopened": True, "id": status_id}


def analytics_for(session: Session, days: int | None) -> dict:
    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days) if days else None
    searches = session.exec(select(SearchLog).where(SearchLog.created_at >= since) if since else select(SearchLog)).all()
    for s in searches:
        s.created_at = as_utc(s.created_at)
    previous = 0
    if since:
        previous = session.exec(select(func.count(SearchLog.id)).where(
            SearchLog.created_at >= since - timedelta(days=days), SearchLog.created_at < since,
            SearchLog.source != "assistant")).one()
    route_rows = session.exec(select(RouteLog).where(RouteLog.created_at >= since) if since else select(RouteLog)).all()
    places = {item.id: item.name for item in locations(session)}
    dismissed = set(session.exec(select(DismissedQuery.query)).all())
    status, open_reports = active_path_status(session), session.exec(select(InaccuracyReport).where(
        InaccuracyReport.kind == "path", InaccuracyReport.status.in_(OPEN_REPORT_STATUSES))).all()
    reported = Counter(edge_key(r.edge_a, r.edge_b) for r in open_reports if r.edge_a and r.edge_b)

    def route_issues(start: int, destination: int) -> list[str]:
        path = draft_route(live_campus(session), start, destination, False, status).get("node_path") or []
        edges = {edge_key(a, b) for a, b in zip(path, path[1:])}
        issues = []
        if reports := sum(n for key, n in reported.items() if key in edges):
            issues.append(f"{reports} open report{'s' if reports != 1 else ''} say{'' if reports != 1 else 's'} part of it is blocked")
        if any(status.get(key) == "not_step_free" for key in edges):
            issues.append("part of it is marked not step-free")
        return issues

    return insights.build(searches, previous, route_rows, places, TZ, days, dismissed, route_issues)


@app.get("/admin/analytics", tags=["Administration"])
def analytics(_: AdminIdentity, session: DbSession, days: int | None = Query(None, ge=1, le=366)) -> dict:
    return analytics_for(session, days)


@app.post("/admin/analytics/ai-summary", tags=["Administration"])
def analytics_ai_summary(_: AdminIdentity, session: DbSession, days: int | None = Query(None, ge=1, le=366)) -> dict:
    """The same facts as the summary, worded by the AI. Optional; the rule-written summary never needs it."""
    config = ai_assistant.settings()
    if not config.key:
        raise HTTPException(503, "AI wording is not set up on this server")
    data = analytics_for(session, days)
    facts = {key: data[key] for key in ("title", "total", "previous_total", "summary", "top_places", "not_found", "top_routes", "busiest")}
    try:
        return {"text": ai_assistant.rewrite_summary(config, facts)}
    except ai_assistant.AIUnavailable:
        raise HTTPException(503, "The AI couldn't write a summary right now. The summary above is still accurate.")


class AliasRequest(BaseModel):
    alias: str


@app.post("/admin/locations/{location_id}/aliases", tags=["Administration"])
def add_alias(location_id: int, body: AliasRequest, _: AdminIdentity, session: DbSession) -> dict:
    """Teach search a word students use for a place."""
    item = session.get(Location, location_id)
    if not item:
        raise HTTPException(404, "Location not found")
    alias = " ".join(body.alias.split()).lower()
    if not 2 <= len(alias) <= 60 or "," in alias:
        raise HTTPException(422, "Use a search word of 2–60 characters without commas")
    words = [a for a in item.aliases.split(",") if a]
    if alias not in words:
        marker = [a for a in words if a.startswith("[")]
        item.aliases = ",".join([a for a in words if not a.startswith("[")] + [alias] + marker)
        session.add(item)
    session.add(DismissedQuery(query=alias)) if not session.get(DismissedQuery, alias) else None
    session.commit()
    return {"id": item.id, "name": item.name, "alias": alias}


class DismissRequest(BaseModel):
    query: str


@app.post("/admin/analytics/dismiss", status_code=204, tags=["Administration"])
def dismiss_query(body: DismissRequest, _: AdminIdentity, session: DbSession) -> Response:
    query = " ".join(body.query.lower().split())[:100]
    if query and not session.get(DismissedQuery, query):
        session.add(DismissedQuery(query=query))
        session.commit()
    return Response(status_code=204)


ANNOUNCEMENT_KINDS = {"news", "event", "service"}


class AnnouncementRequest(BaseModel):
    title: str
    body: str
    kind: str = "news"
    location_id: int | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    event_starts: datetime | None = None
    event_ends: datetime | None = None
    pinned: bool = False
    image_id: str | None = None
    image_alt: str = ""


def announcement_values(body: AnnouncementRequest, session: Session) -> dict:
    values = {**body.model_dump(), "title": " ".join(body.title.split()), "body": body.body.strip(),
              "image_alt": " ".join(body.image_alt.split()) if body.image_id else ""}
    if not values["title"] or not values["body"]:
        raise HTTPException(422, "Title and message are required")
    if len(values["title"]) > 120 or len(values["body"]) > 4000:
        raise HTTPException(422, "Keep the title to 120 characters and the message to 4000")
    if len(values["image_alt"]) > 200:
        raise HTTPException(422, "Keep the picture description to 200 characters")
    if body.image_id is not None and not session.exec(select(AnnouncementImage.id).where(AnnouncementImage.id == body.image_id)).first():
        raise HTTPException(422, "The picture is no longer available. Add it again.")
    if body.kind not in ANNOUNCEMENT_KINDS:
        raise HTTPException(422, "Choose news, event or service change")
    if body.location_id is not None and not session.get(Location, body.location_id):
        raise HTTPException(404, "Location not found")
    if any(value and value.tzinfo is None for value in (body.starts_at, body.ends_at, body.event_starts, body.event_ends)):
        raise HTTPException(422, "Include a timezone; announcements use Asia/Almaty")
    if body.starts_at and body.ends_at and body.ends_at <= body.starts_at:
        raise HTTPException(422, "Show until must be after show from")
    if body.kind != "event":
        values["event_starts"] = values["event_ends"] = None
    elif not body.event_starts:
        raise HTTPException(422, "Say when the event starts")
    elif body.event_ends and body.event_ends <= body.event_starts:
        raise HTTPException(422, "The event must end after it starts")
    for key in ("starts_at", "ends_at", "event_starts", "event_ends"):
        if values[key]:
            values[key] = as_utc(values[key])
    return values


def save_announcement(item: Announcement, session: Session) -> dict:
    session.add(item)
    session.commit()
    session.refresh(item)
    return announcement_view(item, datetime.now(timezone.utc))


def find_announcement(item_id: int, session: Session) -> Announcement:
    item = session.get(Announcement, item_id)
    if not item:
        raise HTTPException(404, "Announcement not found")
    return item


IMAGE_LIMIT = 2_000_000


def image_type(data: bytes) -> str | None:
    """The type by content; the name and the declared type are not trusted."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    return "image/webp" if data[:4] == b"RIFF" and data[8:12] == b"WEBP" else None


def drop_unused_image(image_id: str | None, session: Session) -> None:
    if image_id and not session.exec(select(Announcement.id).where(Announcement.image_id == image_id)).first():
        session.exec(delete(AnnouncementImage).where(AnnouncementImage.id == image_id))


async def image_upload(request: Request) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > IMAGE_LIMIT:
            raise HTTPException(413, "This picture is too large. Use one up to 2 MB.")
    return bytes(data)


@app.post("/admin/announcement-images", status_code=201, tags=["Administration"])
def upload_announcement_image(_: AdminIdentity, session: DbSession, data: Annotated[bytes, Depends(image_upload)]) -> dict:
    content_type, now = image_type(data), datetime.now(timezone.utc)
    if not content_type:
        raise HTTPException(422, "Use a JPEG, PNG or WebP picture")
    # Pictures that were uploaded but never published.
    session.exec(delete(AnnouncementImage).where(AnnouncementImage.created_at < now - timedelta(days=1),
                                                 AnnouncementImage.id.not_in(select(Announcement.image_id).where(Announcement.image_id.is_not(None)))))
    image = AnnouncementImage(id=secrets.token_urlsafe(16), content_type=content_type, data=data, created_at=now)
    session.add(image)
    session.commit()
    return {"image_id": image.id}


@app.get("/announcement-images/{image_id}", tags=["Campus"])
def announcement_image(image_id: str, session: DbSession) -> Response:
    image = session.get(AnnouncementImage, image_id)
    if not image:
        raise HTTPException(404, "Picture not found")
    # An image never changes; a new one gets a new address.
    return Response(image.data, media_type=image.content_type, headers={"Cache-Control": "public, max-age=31536000, immutable"})


@app.get("/admin/announcements", tags=["Administration"])
def admin_announcements(_: AdminIdentity, session: DbSession) -> list[dict]:
    now = datetime.now(timezone.utc)
    rows = sorted(session.exec(select(Announcement)).all(), key=lambda item: (shown_from(item), item.id), reverse=True)
    return [announcement_view(item, now) for item in rows]


@app.delete("/admin/announcements/{item_id}", tags=["Administration"])
def delete_announcement(item_id: int, _: AdminIdentity, session: DbSession) -> dict:
    item = find_announcement(item_id, session)
    session.delete(item)
    session.flush()
    drop_unused_image(item.image_id, session)
    session.commit()
    return {"deleted": True, "id": item_id}


@app.post("/admin/announcements", status_code=201, tags=["Administration"])
def create_announcement(body: AnnouncementRequest, identity: AdminIdentity, session: DbSession) -> dict:
    author = user_for_identity(identity, session)
    return save_announcement(Announcement(**announcement_values(body, session), author_id=author.id if author else None), session)


@app.put("/admin/announcements/{item_id}", tags=["Administration"])
def edit_announcement(item_id: int, body: AnnouncementRequest, _: AdminIdentity, session: DbSession) -> dict:
    item = find_announcement(item_id, session)
    previous = item.image_id
    for key, value in announcement_values(body, session).items():
        setattr(item, key, value)
    session.add(item)
    session.flush()
    if previous != item.image_id:
        drop_unused_image(previous, session)
    return save_announcement(item, session)


@app.post("/admin/announcements/{item_id}/end", tags=["Administration"])
def end_announcement(item_id: int, _: AdminIdentity, session: DbSession) -> dict:
    """Stop showing it now; it stays in the list and can be shown again."""
    item, now = find_announcement(item_id, session), datetime.now(timezone.utc)
    if announcement_state(item, now) != "showing":
        raise HTTPException(409, "This announcement is not showing")
    item.ends_at = now
    return save_announcement(item, session)


@app.post("/admin/announcements/{item_id}/show", tags=["Administration"])
def show_announcement(item_id: int, _: AdminIdentity, session: DbSession) -> dict:
    """Publish a scheduled announcement now, or show an ended one again without an end date."""
    item, now = find_announcement(item_id, session), datetime.now(timezone.utc)
    state = announcement_state(item, now)
    if state == "showing":
        raise HTTPException(409, "This announcement is already showing")
    if state == "scheduled":
        item.published_at = now
    else:
        item.ends_at = None
    item.starts_at = None
    if announcement_state(item, now) != "showing":
        raise HTTPException(422, "This event is over. Edit its date to show it again.")
    return save_announcement(item, session)
