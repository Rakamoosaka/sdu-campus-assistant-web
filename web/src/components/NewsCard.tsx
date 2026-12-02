import { Fragment, useId, useLayoutEffect, useRef, useState } from "react";
import { Clock, Expand, MapPin, Pin } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { imageUrl } from "../lib/image";
import { ago, localTime, type News } from "../lib/api";
import { eventSoon, eventTime, NEWS_KINDS } from "../lib/news";

// Turns plain web addresses into links; everything else stays text.
function Linked({ text }: { text: string }) {
  return (
    <>
      {text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])/).map((piece, i) =>
        i % 2 ? (
          <a key={i} href={piece} target="_blank" rel="noopener noreferrer nofollow">
            {piece}
          </a>
        ) : (
          <Fragment key={i}>{piece}</Fragment>
        ),
      )}
    </>
  );
}

function Body({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false),
    [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      if (el.classList.contains("clamped"))
        setLong(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <>
      <div ref={ref} id={id} className={"news-body" + (open ? "" : " clamped")}>
        <Linked text={text} />
      </div>
      {long && (
        <button
          type="button"
          className="link-button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </>
  );
}

export function EventTime({ item }: { item: Pick<News, "event_starts" | "event_ends"> }) {
  if (!item.event_starts) return null;
  const soon = eventSoon(item.event_starts, item.event_ends);
  return (
    <p className="news-when">
      <Clock size={15} aria-hidden />
      <span>{eventTime(item.event_starts, item.event_ends)}</span>
      {soon && <b>{soon}</b>}
    </p>
  );
}

function Picture({ src, alt, title }: { src: string; alt: string; title: string }) {
  const [open, setOpen] = useState(false),
    [failed, setFailed] = useState(false),
    [wide, setWide] = useState(false);
  if (failed) return null;
  return (
    <>
      <button
        type="button"
        className={"news-picture" + (wide ? " wide" : "")}
        aria-label={`Open picture: ${alt || title}`}
        onClick={() => setOpen(true)}
      >
        {/* Posters are shown whole; a blurred copy fills the space beside them. */}
        <img className="news-picture-fill" src={src} alt="" aria-hidden />
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          // Wide photos fill the width; tall posters are shown whole.
          onLoad={(e) => setWide(e.currentTarget.naturalWidth > e.currentTarget.naturalHeight * 1.2)}
        />
        <Expand size={15} aria-hidden />
      </button>
      <Dialog open={open} onOpenChange={setOpen} title={title} description={alt || "Picture"}>
        <img className="news-picture-full" src={src} alt={alt} />
      </Dialog>
    </>
  );
}

export function NewsCard({
  item,
  fresh = false,
  placeName,
  onShowPlace,
  compact = false,
  picture,
  heading: Heading = "h2",
}: {
  item: Omit<News, "id" | "unread" | "state">;
  fresh?: boolean;
  placeName?: string;
  onShowPlace?: () => void;
  compact?: boolean;
  /** A picture that is not uploaded yet (preview). */
  picture?: string | null;
  heading?: "h2" | "h4";
}) {
  const kind = NEWS_KINDS[item.kind];
  const src = picture ?? (item.image_id ? imageUrl(item.image_id) : null);
  return (
    <article
      className={`news-card ${item.kind}${fresh ? " fresh" : ""}${compact ? " compact" : ""}${src ? " has-picture" : ""}`}
    >
      {src && <Picture key={src} src={src} alt={item.image_alt} title={item.title} />}
      <header>
        <span className="news-icon" aria-hidden>
          <kind.icon size={compact ? 15 : 19} />
        </span>
        <div className="news-title">
          <Heading>{item.title}</Heading>
          <small>
            {kind.label} ·{" "}
            <time dateTime={item.shown_at} title={localTime(item.shown_at)}>
              {ago(item.shown_at)}
            </time>
          </small>
        </div>
        {(item.pinned || fresh) && !compact && (
          <span className="news-tags">
            {fresh && <span className="new-tag">New</span>}
            {item.pinned && (
              <span className="pin-tag">
                <Pin size={12} aria-hidden /> Pinned
              </span>
            )}
          </span>
        )}
      </header>
      <div className="news-content">
        <div className="news-text">
          <EventTime item={item} />
          <Body text={item.body} />
        </div>
      </div>
      {!compact && (placeName || item.ends_at) && (
        <footer>
          {placeName && (
            <Button type="button" variant="outline" size="sm" className="news-place" onClick={onShowPlace}>
              <MapPin size={15} aria-hidden /> <span>Show {placeName} on the map</span>
            </Button>
          )}
          {item.ends_at && <small>Until {localTime(item.ends_at)}</small>}
        </footer>
      )}
      {compact && item.ends_at && <small className="news-until">Until {localTime(item.ends_at)}</small>}
    </article>
  );
}
