import type { ReactNode } from "react";

/** The one empty state used on every page: icon, short title, one line, actions. */
export function EmptyState({
  icon,
  title,
  children,
  actions,
  status = false,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  status?: boolean;
}) {
  return (
    <div className="empty-state" role={status ? "status" : undefined}>
      <span className="empty-state-icon" aria-hidden>
        {icon}
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {actions && <div className="empty-state-actions">{actions}</div>}
    </div>
  );
}
