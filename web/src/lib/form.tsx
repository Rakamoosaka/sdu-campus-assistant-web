import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertCircle } from "lucide-react";

export type Errors = Record<string, string | false | undefined>;

/** Inline validation: shows every problem at once and takes the keyboard to the first one. */
export function useErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const focus = useRef(false);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  return {
    errors,
    form,
    /** True when there is nothing to fix. */
    check(found: Errors) {
      const real = Object.entries(found).filter(
        (e): e is [string, string] => !!e[1],
      );
      focus.current = real.length > 0;
      setErrors(Object.fromEntries(real));
      return !real.length;
    },
    clear(...names: string[]) {
      setErrors((old) =>
        names.some((n) => n in old)
          ? Object.fromEntries(
              Object.entries(old).filter(([n]) => !names.includes(n)),
            )
          : old,
      );
    },
    reset: () => setErrors({}),
  };
}

export interface ControlProps {
  id: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

/** A label, a control, and its hint or problem underneath. */
export function Field({
  label,
  error,
  hint,
  optional,
  count,
  className = "",
  children,
}: {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  count?: [number, number];
  className?: string;
  children: (props: ControlProps) => ReactNode;
}) {
  const id = useId();
  const near = !!count && count[0] > count[1] * 0.8;
  const notes = [
    error && `${id}-error`,
    hint && `${id}-hint`,
    count && `${id}-count`,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={"field " + className}>
      <label htmlFor={id} id={`${id}-label`}>
        {label}
        {optional && <span> (optional)</span>}
      </label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": notes || undefined,
      })}
      {(error || hint || count) && (
        <div className="field-notes">
          {error ? (
            <span className="field-error" id={`${id}-error`} role="alert">
              <AlertCircle size={14} aria-hidden /> {error}
            </span>
          ) : (
            hint && <small id={`${id}-hint`}>{hint}</small>
          )}
          {count && (
            <small
              className={"field-count" + (near ? " near" : "")}
              id={`${id}-count`}
            >
              {count[0]
                ? `${count[0]} / ${count[1]}`
                : `Up to ${count[1]} characters`}
            </small>
          )}
        </div>
      )}
    </div>
  );
}
