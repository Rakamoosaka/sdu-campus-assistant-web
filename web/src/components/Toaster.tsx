import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, Info, X } from "lucide-react";

export interface ToastOptions {
  message: string;
  kind?: "success" | "error" | "info";
  /** One button, such as Undo, View or Try again. */
  action?: { label: string; onClick: () => void };
}
interface Toast extends Required<Pick<ToastOptions, "message" | "kind">> {
  id: number;
  action?: ToastOptions["action"];
}

const ToastContext = createContext<(toast: ToastOptions | string) => void>(() => {});
/** Shows short feedback that an action worked (or didn't), wherever the user is. */
export const useToast = () => useContext(ToastContext);

let next = 1;

function ToastItem({ toast, onClose }: { toast: Toast; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const left = useRef(toast.kind === "error" ? Infinity : toast.action ? 6000 : 4000);
  useEffect(() => {
    if (paused || left.current === Infinity) return;
    const started = Date.now();
    const timer = setTimeout(onClose, left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, onClose]);
  const Icon = toast.kind === "error" ? AlertCircle : toast.kind === "info" ? Info : Check;
  return (
    <li
      className={"toast-item " + toast.kind}
      role={toast.kind === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon size={18} aria-hidden className="toast-icon" />
      <span className="toast-message">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          onClick={() => {
            onClose();
            toast.action!.onClick();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" className="toast-close" aria-label="Dismiss" onClick={onClose}>
        <X size={15} aria-hidden />
      </button>
    </li>
  );
}

export function Toaster({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((options: ToastOptions | string) => {
    const t = typeof options === "string" ? { message: options } : options;
    setToasts((list) => [
      { id: next++, kind: t.kind ?? "success", message: t.message, action: t.action },
      // The same message again replaces the old one; at most three at once.
      ...list.filter((old) => old.message !== t.message),
    ].slice(0, 3));
  }, []);
  const close = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <ol className="toaster" aria-label="Notifications">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onClose={() => close(t.id)} />
        ))}
      </ol>
    </ToastContext.Provider>
  );
}
