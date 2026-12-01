import { useId, useRef, useState } from "react";
import { AlertCircle, ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { ImageError, prepareImage } from "../lib/image";

/** Choose, replace or remove one picture. The prepared picture is uploaded when the form is saved. */
export function ImageField({
  src,
  onPick,
  onRemove,
}: {
  src: string | null;
  onPick: (blob: Blob) => void;
  onRemove: () => void;
}) {
  const [over, setOver] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  async function take(file?: File) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      onPick(await prepareImage(file));
    } catch (e) {
      setError(e instanceof ImageError ? e.message : "This picture couldn't be used. Try another one.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div className="field">
      <label htmlFor={id}>
        Picture <span>(optional)</span>
      </label>
      <div
        className={"image-field" + (over ? " over" : "") + (src ? " filled" : "")}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void take(e.dataTransfer.files[0]);
        }}
      >
        <input
          ref={input}
          id={id}
          type="file"
          className="image-input"
          accept="image/jpeg,image/png,image/webp"
          aria-describedby={`${id}-note`}
          disabled={busy}
          onChange={(e) => void take(e.target.files?.[0])}
        />
        {src ? (
          <>
            <img src={src} alt="" onError={() => setError("The picture can't be shown right now.")} />
            <div>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
                <RefreshCw size={14} aria-hidden /> Replace
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setError(""); onRemove(); }}>
                <Trash2 size={14} aria-hidden /> Remove
              </Button>
            </div>
          </>
        ) : (
          <>
            <ImagePlus size={20} aria-hidden />
            <span>
              <strong>{busy ? "Preparing the picture…" : "Choose a picture"}</strong>
              <small id={`${id}-note`}>or drop it here · JPEG, PNG or WebP</small>
            </span>
          </>
        )}
      </div>
      {error && (
        <div className="field-notes">
          <span className="field-error" role="alert">
            <AlertCircle size={14} aria-hidden /> {error}
          </span>
        </div>
      )}
    </div>
  );
}
