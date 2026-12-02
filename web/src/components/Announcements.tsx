import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Megaphone, Settings2 } from "lucide-react";
import { Button } from "./ui/button";
import { NewsCard } from "./NewsCard";
import { EmptyState } from "./EmptyState";
import { PageIntro } from "../Pages";
import { matches, NoMatches, SearchField } from "./SearchField";
import { StateBox } from "../MapWorkspace";
import {
  api,
  asUtc,
  type News,
  type NewsKind,
  type Person,
  type Place,
} from "../lib/api";
import { KIND_ORDER, latestShown, NEWS_KINDS, useNews } from "../lib/news";

export function Announcements({
  person,
  places,
  openPlace,
}: {
  person: Person;
  places: Place[];
  openPlace: (id: number) => void;
}) {
  const qc = useQueryClient();
  const news = useNews();
  const [view, setView] = useState<"all" | NewsKind>("all"),
    [fresh, setFresh] = useState<Set<number>>(new Set());
  useEffect(() => {
    // Keep showing what was new on this visit, then clear the menu badge.
    const unread = news.data?.filter((n) => n.unread);
    if (!unread?.length) return;
    setFresh((ids) => new Set([...ids, ...unread.map((n) => n.id)]));
    qc.setQueryData<News[]>(["news"], (rows) =>
      rows?.map((n) => ({ ...n, unread: false })),
    );
    api
      .post("/announcements/seen", { up_to: latestShown(news.data!) })
      .catch(() => {
        /* They stay new until the next visit. */
      });
  }, [news.data, qc]);
  const [query, setQuery] = useState("");
  const all = news.data || [];
  const rows = all.filter(
    (n) =>
      !query.trim() ||
      matches(
        query,
        n.title,
        n.body,
        NEWS_KINDS[n.kind].label,
        places.find((p) => p.id === n.location_id)?.name,
      ),
  );
  const count = (kind: NewsKind) => rows.filter((n) => n.kind === kind).length;
  const shown = rows.filter((n) => view === "all" || n.kind === view);
  // In the events list, what happens next matters more than what was posted last.
  if (view === "event")
    shown.sort(
      (a, b) =>
        asUtc(a.event_starts!).getTime() - asUtc(b.event_starts!).getTime(),
    );
  return (
    <div className="content-page announcements">
      <PageIntro
        title="Announcements"
        action={
          person.role === "admin" && (
            <Button asChild variant="outline" size="sm">
              <Link to="/admin" state={{ tab: "Announcements" }}>
                <Settings2 size={15} aria-hidden /> Manage
              </Link>
            </Button>
          )
        }
      />
      {news.isPending ? (
        <div
          className="news-list"
          role="status"
          aria-label="Loading announcements"
        >
          {[0, 1, 2].map((i) => (
            <div className="news-card skeleton" key={i} aria-hidden>
              <i />
              <i />
              <i />
            </div>
          ))}
        </div>
      ) : !news.data && news.isError ? (
        <StateBox error={news.error} retry={() => news.refetch()} />
      ) : !all.length ? (
        <EmptyState
          icon={<Megaphone size={22} />}
          title="No announcements right now"
          actions={
            person.role === "admin" && (
              <Button asChild>
                <Link to="/admin" state={{ tab: "Announcements" }}>
                  Write one
                </Link>
              </Button>
            )
          }
        >
          Campus news, events and service changes will appear here.
        </EmptyState>
      ) : (
        <>
          <div className="list-tools news-tools">
            <div
              className="filter-chips"
              role="group"
              aria-label="Filter announcements"
            >
              <button
                aria-pressed={view === "all"}
                onClick={() => setView("all")}
              >
                All <span>{rows.length}</span>
              </button>
              {KIND_ORDER.map((kind) => (
                <button
                  key={kind}
                  aria-pressed={view === kind}
                  onClick={() => setView(kind)}
                >
                  {NEWS_KINDS[kind].plural} <span>{count(kind)}</span>
                </button>
              ))}
            </div>
            <SearchField
              value={query}
              onChange={setQuery}
              label="Search announcements"
              placeholder="Search announcements"
            />
          </div>
          <section className="news-list" aria-label="Announcements">
            {!shown.length && query.trim() && (
              <NoMatches query={query} onClear={() => setQuery("")} />
            )}
            {!shown.length && !query.trim() && view !== "all" && (
              <p className="news-none">
                No {NEWS_KINDS[view].plural.toLowerCase()} right now.
              </p>
            )}
            {shown.map((n) => (
              <NewsCard
                key={n.id}
                item={n}
                fresh={fresh.has(n.id)}
                placeName={places.find((p) => p.id === n.location_id)?.name}
                onShowPlace={() => openPlace(n.location_id!)}
              />
            ))}
          </section>
        </>
      )}
    </div>
  );
}
