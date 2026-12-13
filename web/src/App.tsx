import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Map,
  Sparkles,
  Bookmark,
  CalendarDays,
  Megaphone,
  UserRound,
  ShieldCheck,
  Flag,
  ChevronUp,
  Search,
  MapPin,
  BarChart3,
  Users,
} from "lucide-react";
import { Auth } from "./Auth";
import { MapWorkspace, StateBox } from "./MapWorkspace";
import {
  AdminPage,
  AssistantPage,
  SavedPage,
  AnnouncementsPage,
  SchedulePage,
  MyReportsPage,
  initials,
  roleLabel,
} from "./Pages";
import { Button } from "./components/ui/button";
import { OfflineMapControl } from "./components/MapActions";
import { AccountMenu } from "./components/AccountMenu";
import { features } from "./features";
import { PlaceFinder, shortcutLabel, useFinderShortcut } from "./components/PlaceFinder";
import { useNews } from "./lib/news";
import { useToast } from "./components/Toaster";
import {
  prepareOfflineShell,
  readSavedMap,
  type SavedMap,
} from "./lib/offlineMap";
import { isAxiosError } from "axios";
import {
  api,
  get,
  setCsrf,
  errorMessage,
  type Person,
  type Place,
  type CampusMap,
  type PathResult,
  type Report,
} from "./lib/api";
import logo from "../../assets/images/sdu_30_logo.png";
const visitor: Person = { role: "guest" };

// Administrators get their own menu; this device setting lets one browse as a student instead.
const STUDENT_VIEW_KEY = "sdu-admin-student-view";
const ADMIN_HOME = "/admin/reports";
// Older links carried the admin tab in page state ({ tab: "Announcements" }).
const ADMIN_TABS: Record<string, string> = {
  Locations: "places",
  Announcements: "announcements",
  Reports: "reports",
  Insights: "insights",
  Roles: "people",
};

// The phone menu shows the short name; the full one stays for screen readers.
function NavText({ label, short }: { label: string; short?: string }) {
  return short ? (
    <>
      <span className="nav-full">{label}</span>
      <span className="nav-short" aria-hidden>
        {short}
      </span>
    </>
  ) : (
    <span>{label}</span>
  );
}

export default function App() {
  const qc = useQueryClient(),
    navigate = useNavigate(),
    location = useLocation();
  const shared =
    location.pathname === "/map"
      ? new URLSearchParams(location.search).get("place")
      : null;
  const sharedId = shared && /^[1-9]\d*$/.test(shared) ? Number(shared) : null;
  const [connected, setConnected] = useState(navigator.onLine);
  const [publicVisitor, setPublicVisitor] = useState(false);
  const [retainingSnapshot, setRetainingSnapshot] = useState(!navigator.onLine);
  const savedMap = useQuery({
    queryKey: ["offline-map"],
    queryFn: readSavedMap,
    networkMode: "always",
    retry: false,
    staleTime: Infinity,
  });
  const saved = savedMap.data || null;
  useEffect(() => {
    const onConnection = () => {
      setConnected(navigator.onLine);
      if (navigator.onLine) {
        void qc.invalidateQueries({ queryKey: ["identity"] });
      }
    };
    window.addEventListener("online", onConnection);
    window.addEventListener("offline", onConnection);
    const onEnded = () => void qc.invalidateQueries({ queryKey: ["identity"] });
    window.addEventListener("session-ended", onEnded);
    void prepareOfflineShell()?.catch(() => {
      /* Download can retry registration. */
    });
    return () => {
      window.removeEventListener("online", onConnection);
      window.removeEventListener("offline", onConnection);
      window.removeEventListener("session-ended", onEnded);
    };
  }, [qc]);
  const [selected, setSelected] = useState<number | null>(null),
    [authOverride, setAuthOverride] = useState(false),
    [accountOpen, setAccountOpen] = useState(false),
    [finding, setFinding] = useState(false),
    [studentView, setStudentViewState] = useState(
      () => localStorage.getItem(STUDENT_VIEW_KEY) === "1",
    );
  const setStudentView = useCallback((on: boolean) => {
    setStudentViewState(on);
    if (on) localStorage.setItem(STUDENT_VIEW_KEY, "1");
    else localStorage.removeItem(STUDENT_VIEW_KEY);
  }, []);
  const toast = useToast();
  const openFinder = useCallback(() => setFinding(true), []);
  useFinderShortcut(openFinder, true);
  const identity = useQuery({
    queryKey: ["identity"],
    queryFn: ({ signal }) =>
      api
        .get<Person>("/users/me", { signal, timeout: 5000 })
        .then((response) => {
          // The server may have started a new session; fetch its token again when needed.
          setCsrf();
          return response.data;
        }),
    enabled: connected,
    networkMode: "always",
    retry: false,
  });
  const networkUnavailable =
    !connected ||
    (isAxiosError(identity.error) &&
      (!identity.error.response ||
        [502, 503, 504].includes(identity.error.response.status)));
  const anonymous =
    isAxiosError(identity.error) && identity.error.response?.status === 401;
  const onlinePerson =
    identity.data ||
    (anonymous && (shared !== null || publicVisitor || retainingSnapshot)
      ? visitor
      : undefined);
  useEffect(() => {
    if (shared !== null && anonymous) setPublicVisitor(true);
  }, [shared, anonymous]);
  const places = useQuery({
    queryKey: ["places"],
    queryFn: () => get<Place[]>("/locations"),
    enabled: !networkUnavailable && !!onlinePerson,
  });
  const map = useQuery({
    queryKey: ["map"],
    queryFn: () => get<CampusMap>("/campus-map"),
    enabled: !networkUnavailable && !!onlinePerson,
  });
  const liveMapReady = !!onlinePerson && !!places.data && !!map.data;
  useEffect(() => {
    if (networkUnavailable && saved) {
      setRetainingSnapshot(true);
      setPublicVisitor(true);
    } else if (liveMapReady || !saved) {
      setRetainingSnapshot(false);
    }
  }, [networkUnavailable, saved, liveMapReady]);
  const offline =
    networkUnavailable || (retainingSnapshot && !!saved && !liveMapReady);
  const person = offline ? visitor : onlinePerson;
  function retryConnection() {
    setConnected(navigator.onLine);
    if (!navigator.onLine) return;
    void identity.refetch();
    if (onlinePerson && !networkUnavailable) {
      void places.refetch();
      void map.refetch();
    }
  }
  const favorites = useQuery({
    queryKey: ["favorites", person?.id],
    queryFn: () => get<Place[]>("/users/me/favorites"),
    enabled: !offline && !!person && person.role !== "guest",
  });
  const myReports = useQuery({
    queryKey: ["my-reports"],
    queryFn: () => get<Report[]>("/reports/me"),
    enabled: !offline && !!person,
    refetchInterval: 60000,
  });
  const unreadReports =
    myReports.data?.filter((r) => r.reporter_unread).length || 0;
  const isAdmin = !offline && person?.role === "admin";
  const adminMode = isAdmin && !studentView;
  // Going to an admin page leaves student view, so the admin menu comes back with it. This
  // runs only when the address changes: switching to student view from an admin page must not
  // be undone in the moment before the app has moved to the map.
  const onAdminPage = location.pathname.startsWith("/admin");
  const studentViewNow = useRef(studentView);
  studentViewNow.current = studentView;
  useEffect(() => {
    if (onAdminPage && studentViewNow.current) setStudentView(false);
  }, [location.pathname, onAdminPage, setStudentView]);
  const adminReports = useQuery({
    queryKey: ["reports"],
    queryFn: () => get<Report[]>("/admin/reports"),
    enabled: adminMode,
    refetchInterval: 60000,
  });
  const newReports =
    adminReports.data?.filter((r) => r.status === "new").length || 0;
  const news = useNews(features.announcements && !offline && !!person);
  const unreadNews = news.data?.filter((n) => n.unread).length || 0;
  const logout = useMutation({
    mutationFn: () => api.post("/auth/logout"),
    onSuccess: () => {
      setCsrf();
      qc.clear();
      setSelected(null);
      setPublicVisitor(false);
      navigate("/");
      setAuthOverride(false);
      toast({ message: "You've signed out.", kind: "info" });
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  const saving = useMutation({
    mutationFn: async (p: Place) => {
      const removing = !!favorites.data?.some((f) => f.id === p.id);
      await (removing
        ? api.delete(`/users/me/favorites/${p.id}`)
        : api.post(`/users/me/favorites/${p.id}`));
      return removing;
    },
    onSuccess: (removed, p) => {
      qc.invalidateQueries({ queryKey: ["favorites"] });
      toast(
        removed
          ? {
              message: `${p.name} removed from saved places.`,
              action: { label: "Undo", onClick: () => saving.mutate(p) },
            }
          : {
              message: `${p.name} saved.`,
              action: { label: "View saved", onClick: () => navigate("/saved") },
            },
      );
    },
    onError: (e) => toast({ message: errorMessage(e), kind: "error" }),
  });
  function openPlace(id: number, route?: PathResult) {
    setSelected(id);
    navigate("/map", { state: route ? { assistantRoute: route } : null });
  }
  function onLogin() {
    setAuthOverride(true);
  }
  if (offline && !saved && !savedMap.isPending) {
    return (
      <div className="app-loading">
        <img src={logo} alt="SDU University" />
        <h1>No offline map is saved on this device</h1>
        <p>Reconnect once to download the campus map.</p>
        <Button onClick={retryConnection}>Try connection again</Button>
      </div>
    );
  }
  if ((!offline && identity.isPending) || (offline && savedMap.isPending))
    return (
      <div className="app-loading">
        <img src={logo} alt="SDU University" />
        <StateBox empty="Opening your campus…" />
      </div>
    );
  if (!person || (authOverride && !offline))
    return (
      <Auth
        onSuccess={() => {
          qc.clear();
          setAuthOverride(false);
          // "/" sends each role to its own home page (the map, or Reports for administrators).
          if (shared === null) navigate("/");
        }}
      />
    );
  const currentPlaces = offline ? saved?.places : places.data;
  const currentMap = offline ? saved?.map : map.data;
  const linkedPlace =
    sharedId === null
      ? undefined
      : currentPlaces?.find((p) => p.id === sharedId);
  const props = { person, places: currentPlaces || [], openPlace, onLogin };
  const studentLinks = [
    { to: "/map", label: "Campus map", short: "Map", icon: Map },
    { to: "/assistant", label: "Assistant", icon: Sparkles },
    { to: "/saved", label: "Saved places", short: "Saved", icon: Bookmark },
    {
      to: "/schedule",
      label: person.role === "teacher" ? "Teaching" : "Timetable",
      icon: CalendarDays,
      on: features.timetable,
    },
    {
      to: "/announcements",
      label: "Announcements",
      short: "News",
      icon: Megaphone,
      on: features.announcements,
    },
    { to: "/reports", label: "My reports", short: "Reports", icon: Flag },
  ];
  const adminLinks = [
    { to: "/admin/reports", label: "Reports", icon: Flag },
    { to: "/admin/places", label: "Places", icon: MapPin },
    { to: "/map", label: "Campus map", short: "Map", icon: Map },
    {
      to: "/admin/announcements",
      label: "Announcements",
      short: "News",
      icon: Megaphone,
      on: features.announcements,
    },
    { to: "/admin/insights", label: "Insights", icon: BarChart3 },
    { to: "/admin/people", label: "People", icon: Users },
  ];
  const links = (adminMode ? adminLinks : studentLinks).filter(
    (link: { on?: boolean }) => link.on !== false,
  );
  return (
    <div className={offline ? "app-shell offline" : "app-shell"}>
      <aside className="sidebar">
        <NavLink
          to={adminMode ? ADMIN_HOME : "/map"}
          className="brand"
          aria-label="SDU Campus Assistant home"
        >
          <img src={logo} alt="SDU University 30th anniversary" />
          <span>
            CAMPUS
            <br />
            <strong>ASSISTANT</strong>
          </span>
        </NavLink>
        <button
          type="button"
          className="finder-trigger"
          aria-label="Find a place"
          aria-keyshortcuts={shortcutLabel.startsWith("⌘") ? "Meta+K" : "Control+K"}
          onClick={() => setFinding(true)}
        >
          <Search size={16} aria-hidden />
          <span>Find a place</span>
          <kbd aria-hidden>{shortcutLabel}</kbd>
        </button>
        <div className="nav-label">
          {adminMode ? "ADMINISTRATION" : "YOUR CAMPUS"}
        </div>
        <nav aria-label="Main navigation">
          {(offline ? links.slice(0, 2) : links).map(
            ({ to, label, short, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                onClick={(event) => {
                  if (offline && to === "/assistant") {
                    event.preventDefault();
                    toast({ message: "The assistant needs a connection.", kind: "info" });
                  }
                }}
              >
                <Icon size={20} />
                <NavText label={label} short={short} />
                {to === "/saved" && person.role !== "guest" && (
                  <small>{favorites.data?.length || 0}</small>
                )}
                {to === "/announcements" && unreadNews > 0 && (
                  <small
                    className="nav-badge-new"
                    aria-label={`${unreadNews} new`}
                  >
                    {unreadNews > 9 ? "9+" : unreadNews}
                  </small>
                )}
                {to === "/admin/reports" && newReports > 0 && (
                  <small
                    className="nav-badge-new"
                    aria-label={`${newReports} new reports`}
                  >
                    {newReports > 9 ? "9+" : newReports}
                  </small>
                )}
                {to === "/reports" && unreadReports > 0 && (
                  <small
                    className="nav-badge-new"
                    aria-label={`${unreadReports} new report updates`}
                  >
                    {unreadReports}
                  </small>
                )}
              </NavLink>
            ),
          )}
          {isAdmin && studentView && (
            <NavLink to={ADMIN_HOME} className="nav-admin">
              <ShieldCheck size={20} />
              <NavText label="Administration" short="Admin" />
            </NavLink>
          )}
        </nav>
        <div className="sidebar-bottom">
          {!offline && (
            <button
              className="identity-link"
              aria-haspopup="dialog"
              aria-expanded={accountOpen}
              aria-label="Your account"
              onClick={() => setAccountOpen(!accountOpen)}
            >
              <div className="avatar">
                {person.role === "guest" ? (
                  <UserRound size={20} />
                ) : (
                  initials(person)
                )}
              </div>
              <span>
                <strong>
                  {person.full_name || person.name || "Campus Visitor"}
                </strong>
                <small>{roleLabel(person.role)}</small>
              </span>
              <ChevronUp size={15} />
            </button>
          )}
          {!offline && person.role === "guest" && (
            <button className="guest-sign-in" onClick={onLogin}>
              Sign in to your account ↗
            </button>
          )}
        </div>
      </aside>
      <main className="app-main">
        {!offline && (
          <div className="compact-identity">
            <span>
              SDU <b>Campus Assistant</b>
            </span>
            <span>
              <button
                type="button"
                className="compact-search"
                aria-label="Find a place"
                onClick={() => setFinding(true)}
              >
                <Search size={19} aria-hidden />
              </button>
              <button
                type="button"
                className="compact-account"
                aria-haspopup="dialog"
                aria-expanded={accountOpen}
                aria-label="Your account"
                onClick={() => setAccountOpen(!accountOpen)}
              >
                <span>
                  <strong>
                    {person.full_name || person.name || "Campus Visitor"}
                  </strong>
                  <small>{roleLabel(person.role)}</small>
                </span>
                <i className="avatar">{initials(person)}</i>
              </button>
            </span>
          </div>
        )}
        <PlaceFinder
          open={finding}
          onOpenChange={setFinding}
          places={currentPlaces || []}
          favorites={offline ? [] : favorites.data || []}
          onPick={(id) => openPlace(id)}
        />
        {!offline && accountOpen && (
          <AccountMenu
            person={person}
            name={person.full_name || person.name || "Campus Visitor"}
            role={roleLabel(person.role)}
            initials={initials(person)}
            onClose={() => setAccountOpen(false)}
            studentView={isAdmin ? studentView : undefined}
            onStudentView={(on) => {
              setAccountOpen(false);
              setStudentView(on);
              navigate(on ? "/map" : ADMIN_HOME);
            }}
            onLogin={() => {
              setAccountOpen(false);
              onLogin();
            }}
            onLogout={() => {
              setAccountOpen(false);
              logout.mutate();
            }}
          />
        )}
        {(!currentPlaces || !currentMap) &&
        (places.isPending || map.isPending) ? (
          <StateBox />
        ) : !currentPlaces || !currentMap ? (
          <StateBox
            error={places.error || map.error}
            retry={() => {
              places.refetch();
              map.refetch();
            }}
          />
        ) : (
          <Routes>
            <Route
              path="/map"
              element={
                <MapWorkspace
                  person={person}
                  selected={
                    shared === null ? selected : (linkedPlace?.id ?? null)
                  }
                  onSelect={(id) => {
                    setSelected(id);
                    if (shared !== null) navigate("/map", { replace: true });
                  }}
                  sharedDestination={shared !== null}
                  offlineDate={offline ? saved?.savedAt : undefined}
                  onRetryConnection={
                    offline &&
                    connected &&
                    (identity.isError || places.isError || map.isError)
                      ? retryConnection
                      : undefined
                  }
                  offlineControl={
                    <OfflineMapControl
                      saved={saved}
                      offline={offline}
                      onChange={(snapshot) =>
                        qc.setQueryData<SavedMap | null>(
                          ["offline-map"],
                          snapshot,
                        )
                      }
                    />
                  }
                  all={currentPlaces}
                  map={currentMap}
                  favorites={offline ? [] : favorites.data || []}
                  onSave={(p) => saving.mutate(p)}
                  onLogin={onLogin}
                  savePending={saving.isPending}
                />
              }
            />
            {!offline && (
              <>
                <Route
                  path="/assistant"
                  element={<AssistantPage {...props} />}
                />
                <Route
                  path="/saved"
                  element={
                    favorites.isError ? (
                      <StateBox
                        error={favorites.error}
                        retry={() => favorites.refetch()}
                      />
                    ) : (
                      <SavedPage
                        {...props}
                        favorites={favorites.data || []}
                        onSave={(p) => saving.mutate(p)}
                        pending={saving.isPending}
                      />
                    )
                  }
                />
                <Route
                  path="/announcements"
                  element={
                    features.announcements ? (
                      <AnnouncementsPage {...props} />
                    ) : (
                      <Navigate to="/map" replace />
                    )
                  }
                />
                <Route
                  path="/updates"
                  element={<Navigate to="/announcements" replace />}
                />
                <Route
                  path="/schedule"
                  element={
                    features.timetable ? (
                      <SchedulePage {...props} />
                    ) : (
                      <Navigate to="/map" replace />
                    )
                  }
                />
                <Route path="/reports" element={<MyReportsPage {...props} />} />
                <Route
                  path="/profile"
                  element={<Navigate to="/reports" replace />}
                />
                <Route
                  path="/admin"
                  element={
                    <Navigate
                      to={
                        person.role !== "admin"
                          ? "/map"
                          : `/admin/${ADMIN_TABS[location.state?.tab] || "reports"}`
                      }
                      replace
                    />
                  }
                />
                <Route
                  path="/admin/:section"
                  element={
                    person.role === "admin" ? (
                      <AdminPage {...props} />
                    ) : (
                      <Navigate to="/map" replace />
                    )
                  }
                />
              </>
            )}
            <Route
              path="*"
              element={<Navigate to={adminMode ? ADMIN_HOME : "/map"} replace />}
            />
          </Routes>
        )}
      </main>
    </div>
  );
}
