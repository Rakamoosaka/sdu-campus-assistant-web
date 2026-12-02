import { Search, X } from "lucide-react";
import { EmptyState } from "./EmptyState";

/** Every word typed must appear somewhere in the fields; "#12" also finds number 12. */
export function matches(
  query: string,
  ...fields: (string | number | null | undefined)[]
) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = fields
    .filter((f) => f != null && f !== "")
    .join(" ")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

export function SearchField({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
}) {
  return (
    <div className="search-field-inline" role="search">
      <Search size={16} aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            onChange("");
          }
        }}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
        >
          <X size={15} aria-hidden />
        </button>
      )}
    </div>
  );
}

export function NoMatches({
  query,
  onClear,
}: {
  query: string;
  onClear: () => void;
}) {
  return (
    <EmptyState
      icon={<Search size={22} />}
      title={`Nothing matches “${query}”`}
      status
      actions={
        <button type="button" className="link-button" onClick={onClear}>
          Clear the search
        </button>
      }
    />
  );
}
