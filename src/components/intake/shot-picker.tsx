"use client";

/**
 * Pick, drop or paste screenshots. Each image is shrunk in the browser
 * (1600px on the long side, JPEG) before upload, so even big phone
 * screenshots go up fast.
 */
import { useEffect, useRef, useState } from "react";
import { ImageUp, X } from "lucide-react";
import clsx from "clsx";

const MAX_SIDE = 1600;
const QUALITY = 0.85;

export type Shot = { file: File; url: string };

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close?: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const b = await createImageBitmap(file);
      return { source: b, width: b.width, height: b.height, close: () => b.close() };
    } catch {
      // fall back to <img>
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A JPEG File no bigger than 1600px on its long side. */
export async function shrink(file: File): Promise<File> {
  const img = await decode(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img.source, 0, 0, w, h);
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", QUALITY));
    const name = (file.name || "screenshot").replace(/\.[a-z0-9]+$/i, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg" });
  } finally {
    img.close?.();
  }
}

/** Images from a paste event (Cmd+V of a screenshot). */
function pastedImages(e: ClipboardEvent): File[] {
  return Array.from(e.clipboardData?.items ?? [])
    .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
    .map((i) => i.getAsFile())
    .filter((f): f is File => Boolean(f));
}

export function ShotPicker({
  shots,
  onChange,
  max = 4,
  label = "Drop screenshots here, paste one (⌘V), or click to choose",
  big = false,
  disabled = false,
}: {
  shots: Shot[];
  onChange: (next: Shot[]) => void;
  max?: number;
  label?: string;
  big?: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef(shots);
  useEffect(() => {
    latest.current = shots;
  }, [shots]);

  const add = async (files: File[]) => {
    setError("");
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (files.length && !images.length) {
      setError("Those aren't images. Use PNG or JPG screenshots.");
      return;
    }
    const room = Math.max(0, max - latest.current.length);
    if (images.length > room) setError(`Up to ${max} images at a time.`);
    const out: Shot[] = [];
    for (const f of images.slice(0, room)) {
      try {
        const small = await shrink(f);
        out.push({ file: small, url: URL.createObjectURL(small) });
      } catch {
        setError("Couldn't open one of the images. Try a PNG or JPG screenshot.");
      }
    }
    if (out.length) onChange([...latest.current, ...out]);
  };

  // Paste anywhere while the picker is on screen.
  useEffect(() => {
    if (disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = pastedImages(e);
      if (files.length) {
        e.preventDefault();
        void add(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled]);

  return (
    <div>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void add(Array.from(e.dataTransfer.files));
        }}
        className={clsx(
          "flex w-full flex-col items-center justify-center gap-1.5 rounded-[12px] border-2 border-dashed px-4 text-center text-[13.5px] text-ink-2 transition-colors disabled:opacity-60",
          big ? "py-8" : "py-5",
          drag ? "border-brand-ui bg-brand-soft/50" : "border-line bg-cream/40 hover:border-ink",
        )}
      >
        <ImageUp size={big ? 26 : 22} className="text-muted" aria-hidden />
        <span className="font-medium text-ink">{label}</span>
        <span className="text-[12.5px] text-muted">PNG or JPG{max > 1 ? `, up to ${max}` : ""}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple={max > 1}
        className="hidden"
        onChange={(e) => {
          void add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {error ? <p className="mt-2 text-[13px] text-bad">{error}</p> : null}
      {shots.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {shots.map((s, i) => (
            <div key={s.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.url} alt={`Screenshot ${i + 1}`} className="h-20 w-20 rounded-[10px] border border-line object-cover" />
              {!disabled ? (
                <button
                  type="button"
                  onClick={() => onChange(shots.filter((x) => x !== s))}
                  className="absolute -top-2 -right-2 rounded-full border border-line bg-paper p-0.5 text-muted hover:text-ink"
                  aria-label="Remove"
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
