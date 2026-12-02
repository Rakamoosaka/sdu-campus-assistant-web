import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  ChevronDown,
  Construction,
  MapPin,
  MoreHorizontal,
} from "lucide-react";
import { Button } from "./ui/button";
import { ReportProgress } from "./ReportProgress";
import { localTime, reportStatusLabel, type Report } from "../lib/api";

const OPEN = ["new", "reviewing"];

/** Short, human title: the place, not the corridor's technical name. */
export function reportTitle(r: Report) {
  const place = r.location_name;
  return r.kind === "path"
    ? place
      ? `Blocked path near ${place}`
      : "Blocked path"
    : `Wrong details · ${place || "Campus"}`;
}

/** When it was sent or last answered; the badge already says the status. */
function statusLine(r: Report) {
  const day = (date: string) => localTime(date).split(",")[0];
  if (r.status === "resolved" && r.path_status)
    return r.path_status.state === "closed"
      ? `Routes now go around this path${r.path_status.reopens_at ? ` until ${localTime(r.path_status.reopens_at)}` : ""}`
      : "Step-free routes now avoid this path";
  return r.updated_at
    ? `Updated ${day(r.updated_at)}`
    : `Sent ${day(r.created_at)}`;
}

export function MyReportCard({
  report: r,
  fresh,
  withdrawing,
  onWithdraw,
}: {
  report: Report;
  fresh: boolean;
  withdrawing: boolean;
  onWithdraw: () => void;
}) {
  const open = OPEN.includes(r.status);
  const [leaving, setLeaving] = useState(false);
  const [expanded, setExpanded] = useState(false),
    [menu, setMenu] = useState(false),
    [confirming, setConfirming] = useState(false);
  const details = useId();
  const reply = r.resolution_note;
  return (
    <article
      className={
        "report-card compact-report" +
        (fresh ? " fresh" : "") +
        (open ? "" : " closed") +
        (expanded ? " expanded" : "") +
        (leaving ? " leaving" : "")
      }
    >
      <header>
        <span className={"report-card-icon " + r.kind} aria-hidden>
          {r.kind === "path" ? (
            <Construction size={17} />
          ) : (
            <MapPin size={17} />
          )}
        </span>
        <button
          type="button"
          className="report-toggle"
          aria-expanded={expanded}
          aria-controls={details}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="report-card-title">
            <span className="report-title-row">
              <h3>{reportTitle(r)}</h3>
              <ChevronDown size={17} aria-hidden className="report-chevron" />
            </span>
            <small>{statusLine(r)}</small>
          </span>
        </button>
        <span className="report-card-tags">
          {fresh && <span className="new-tag">New update</span>}
          <span className={"report-status " + r.status}>
            {reportStatusLabel(r.status)}
          </span>
        </span>
        {open && (
          <Popover.Root open={menu} onOpenChange={setMenu}>
            <Popover.Trigger asChild>
              <button
                type="button"
                className="icon-button report-more-button"
                aria-label="More actions"
              >
                <MoreHorizontal size={18} aria-hidden />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                className="menu-popover"
                align="end"
                sideOffset={4}
                role="menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  autoFocus
                  onClick={() => {
                    setMenu(false);
                    setConfirming(true);
                  }}
                >
                  Withdraw report
                </button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
      </header>
      {reply && (
        <p className="report-reply-line">
          <span>Campus team:</span> {reply}
        </p>
      )}
      <p className="report-said">
        <span>You wrote:</span> “{r.message}”
      </p>
      {confirming && (
        <div
          className="report-confirm"
          role="group"
          aria-label="Withdraw this report"
        >
          <span>Withdraw this report? The campus team won't look into it.</span>
          <Button
            size="sm"
            variant="destructive"
            autoFocus
            disabled={withdrawing}
            onClick={() => {
              // Fade the card out first, then let the list move.
              setLeaving(true);
              setTimeout(onWithdraw, 180);
            // If it couldn't be withdrawn, the card comes back.
            setTimeout(() => setLeaving(false), 3000);
            }}
          >
            Withdraw
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setConfirming(false)}
          >
            Keep it
          </Button>
        </div>
      )}
      {/* Kept in the page so it can unfold smoothly; inert while folded. */}
      <div id={details} className="report-details-wrap" inert={!expanded}>
        <div className="report-details">
          <ReportProgress status={r.status} />
          <dl>
            <div>
              <dt>{r.kind === "path" ? "Path" : "Place"}</dt>
              <dd>
                {(r.kind === "path" ? r.connection_label : r.location_name) ||
                  "Campus"}
              </dd>
            </div>
            <div>
              <dt>Sent</dt>
              <dd>{localTime(r.created_at)}</dd>
            </div>
            {r.updated_at && (
              <div>
                <dt>Last update</dt>
                <dd>{localTime(r.updated_at)}</dd>
              </div>
            )}
            <div>
              <dt>Report</dt>
              <dd>#{r.id}</dd>
            </div>
          </dl>
        </div>
      </div>
    </article>
  );
}
