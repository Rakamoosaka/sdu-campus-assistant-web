# Web replacement coverage · updated 22 October 2026

Status is based on real API/database behavior and browser execution. There is no public deployment. Optional OpenRouter AI is now supported; the app still works without a key.

## Completed

- [x] React/TypeScript/Vite, Tailwind v4, local shadcn-style Button/Dialog primitives, Router, TanStack Query/Axios, React Hook Form/Zod authentication.
- [x] Actual anniversary logo, navy/blue/gold identity, desktop map workspace, compact rail, narrow-screen sheet/bottom navigation and visible name/role/initials.
- [x] Empty login/registration inputs, nine ASCII-digit ID validation, password visibility, confirmation validation, guest entry and discreet demo access.
- [x] Persisted PBKDF2 hashes; existing demo roles no longer reset; new registration cannot self-assign Admin.
- [x] HttpOnly/SameSite browser sessions, optional Secure cookies, CSRF headers, configured cross-origin CORS plus same-origin Swagger access, database revocation/logout. Current roles/active status are checked server-side.
- [x] Public guest map/search/routes/announcements/assistant. Guests can save the avoid-stairs preference and submit/track reports for their guest session. API rejects guest saved places, schedules and admin operations.
- [x] Three floor backgrounds traced from the posted evacuation plans, 167 catalogue entries and the walking graph, with unchanged stable IDs for existing places. Current database detail fields overlay map metadata; positions are refreshed from the map file on start.
- [x] Dynamic rooms/markers rendered once; correct room/floor focus from search/saved/schedule/assistant actions; unpositioned records remain unpinned.
- [x] Buttons for zoom in/out/fit/floors alongside pan/pinch, route framing, floor-specific segments, approximate terminal styling, clear route, numbered directions and floor-transfer controls.
- [x] Existing Dijkstra, normal stairs/lift choices, avoid-stairs preference saved per account or guest session (account menu or route form) and applied by the server. `/campus-map` lists every connection with its kind (corridor/stairs/lift), step-free flag and closure; the map has a step-free layer. Admins record each place's step-free access (Not verified / Step-free / Not step-free); entrances and other endpoints marked not step-free are refused for step-free routes. Step-free routes list unverified endpoints and unmonitored lifts as warnings. When no suitable route exists, the panel explains why (stairs only, place not step-free, or closed path).
- [x] Map facts retained: S1 absent; S3/S4/S5/S6/S8 matched to their described locations; S6 skips 2; separate 2→3 canteen stairs; D/F/H lifts and every block end staircase serve floors 1–3; floor 3 mapped from its evacuation plan; floor 0 drawn for the Block H east wing only; no other basement.
- [x] Exact-code ranking, case/space normalization, editable aliases/service synonyms, typo tolerance (`libary`), no-results state and actual search logging.
- [x] Assistant recommendations from current catalogue data (medical/printing/study/food), room questions, hours/contact grounding, actual competing choices with expiring owned context and working map actions.
- [x] Weekly timetables: PDF and screenshot upload read on the device, a check step, replace/add/edit/delete, next class in Asia/Almaty, directions from the previous class, online (VR) and unmapped rooms. New users start empty.
- [x] Five distinct saved places enforced in API/UI; idempotent duplicate save; remove/replace; user isolation; historical saves over five remain visible rather than being truncated.
- [x] Reports are either incorrect location information (selected place) or a blocked path (a named corridor, staircase or lift chosen from the planned route or from the paths around the selected place, so no route is needed). The picker shows the nearby paths on a small floor map (tap a line to choose) and marks paths that are already closed (not selectable), already reported or not step-free. Reporters track status, dates and the administrator's message on the My reports page (the old /profile address redirects there); new answers show a sidebar badge and a New update tag, and open reports can be withdrawn. Guest reports move to the account when the user signs in on the same device. The account menu opened from the user's name holds identity, the Avoid stairs switch and Log out, or Sign in for guests. The admin Reports tab shows what is waiting, the paths closed right now, and one card per problem (reports about the same place or path are merged, with every reporter's message); each card explains its choices. Administrators filter by To do, Resolved, Declined, Withdrawn and All, mark a problem under review, reply or decline with a message to every reporter, fix a reported location and resolve the report in one save, and close a path or mark it not step-free, optionally until a set time; that resolves every open report about the path, routes avoid it immediately and say which closed path they go around, and it reopens by itself or on request. Real admin edits of location details (name, block, floor label, hours, contact, aliases, step-free access); categories, positions and route connections stay fixed to the map file, and the server ignores attempts to change them; announcements with create/edit/delete and an optional show-from/until window (only announcements showing now reach the public page, place details and assistant; the old /updates address redirects); repeated role updates and current-role enforcement.
- [x] Admin counts use actual records; popular searches use SQL GROUP BY/COUNT and return empty when no events exist.
- [x] Additive table setup, local database backups, recoverable Git checkpoint, unchanged Flutter/map source assets, `.env.example` files, launch/stop commands and lockfile.

## Verification

| Check | Result |
|---|---|
| `PYTHONPATH=backend .venv/bin/pytest backend/tests -q` | 86 tests passed on SQLite and on PostgreSQL 17, including AI grounding, step-free routing, path closures, report tracking and the column migration for existing databases |
| `npm --prefix web test` | 4 component tests passed |
| `npm --prefix web run test:e2e` | 28 Chromium browser tests passed, 1 skipped (the switched-off test, which runs only while announcements are off in `web/src/features.ts`) against disposable servers/database; external AI disabled |
| `npm --prefix web run build` | TypeScript check and production build passed |
| npm dependency audit | 0 reported vulnerabilities after updates |
| Manual browser check | Guest entry, D201 search/floor-2 switch and cross-floor route verified in the running narrow-screen app |
| Preservation comparison | Map assets, backend compiled map, importers and Flutter files unchanged from checkpoint `83ffd00`; no original database rows removed. Five legacy demo location rows updated by the existing map importer, with their originals retained in the backup |

Browser cases cover login identity/avatar/reload/logout; guest no-save; D201 floor/route; preference → lift; five saves/removal/replacement/reload; persisted admin edit visible in details; mobile controls/no horizontal overflow; assistant recommendation/clarification selection; timetable upload (PDF and screenshot), edits and directions; guest step-free preference, step-free layer and no-step-free explanation; blocked-path report → admin close/reopen → reporter sees the resolution; announcement publish → public page and place details → delete; guest blocked-path report from a place without a route. Component tests check empty/invalid forms, password confirmation/visibility, real error presentation and retry callbacks. Backend fixtures create a temporary database per test; no test requires records from earlier runs. Browser test databases are removed with their test server process.

## Partial / unverified

- PostgreSQL/Compose configuration and per-user row locking are retained. The Docker daemon was unavailable, so this batch executed SQLite only; PostgreSQL execution/concurrent-worker stress testing is not claimed.
- Legacy JWTs without session IDs remain bearer-only until expiry and lack retroactive revocation. New browser and mobile tokens have revocable session IDs. See the database documentation for the compatibility boundary.
- Keyboard controls and contrast/readability were improved, but a full assistive-technology/WCAG audit and cross-browser/device matrix have not been run. Touch-scale room geometry may require zooming.
- The build emits a large-chunk advisory (~640kB JavaScript before gzip, ~204kB gzip) and upstream Zod annotation warnings; they do not prevent a successful build. Python dependencies emit existing deprecation warnings.
- Existing `campusclass` and `samplelesson` records stay preserved but unused; timetables use the `weeklyclass` table. Expired session/context pruning is not scheduled.
- Adding/editing a location's catalogue details is supported. Creating new surveyed geometry, changing corridor topology or inventing route attachments through the admin UI is intentionally outside this migration; source/importer edits are required.

## Unavailable pending campus facts / outside scope

- Surveyed distances/walking times, live indoor GPS, certified step-free approaches and live lift availability.
- Basement plan, surveyed door/landing positions, unconfirmed parking, missing service hours/contacts and unknown library internal positions.
- University SSO, real university timetable synchronization and public deployment. Sample data is labelled and editable locally.

## Optional AI follow-up

DeepSeek V4 Flash 0731 through OpenRouter is implemented and live-verified. See [openrouter-integration.md](openrouter-integration.md) for the read-only tools, privacy boundary, fallbacks, limits and exact distinction between deterministic automated tests and live checks. Keys are local-only and never committed.
