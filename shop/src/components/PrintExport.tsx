"use client";
import { useState } from "react";
import { printPng, targetPixels } from "@/lib/print-png";
import { CUSTOM_UPLOAD } from "@/config";

const PANEL_OPTIONS = [0, 100, 150, 200, 250, 300]; // cm; 0 = one file

/** Split a print of `width` cm into equal panels no wider than `max` cm. */
export function panelWidths(width: number, max: number): number[] {
  if (!max || width <= max) return [width];
  const n = Math.ceil(width / max);
  return Array.from({ length: n }, () => Math.round((width / n) * 10) / 10);
}

export function PrintExport({ url, width, height, reference }: { url: string; width: number; height: number; reference: string }) {
  const [ppi, setPpi] = useState<number>(CUSTOM_UPLOAD.PRINT_PPI),
    [panel, setPanel] = useState(width > 200 ? 200 : 0),
    [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [orig, setOrig] = useState<{ w: number; h: number } | null>(null);
  // Read the original's pixel size when the panel opens, for the upscale calculator.
  function measure(open: boolean) {
    if (!open || orig) return;
    const img = new Image();
    img.onload = () => setOrig({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = url;
  }
  const w = targetPixels(width, ppi),
    h = targetPixels(height, ppi);
  const panels = panelWidths(width, panel);
  // Pixel edges of each panel across the full print, so panels butt together exactly.
  const edges = [0];
  for (let i = 0, cm = 0; i < panels.length; i++) edges.push(i === panels.length - 1 ? w : Math.round(((cm += panels[i]) / width) * w));
  async function save() {
    setProgress("0%");
    setMessage("");
    let image: ImageBitmap | undefined;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw Error("Refresh the bookings page for a new download link.");
      image = await createImageBitmap(await response.blob());
      if (Math.abs(width * image.height - height * image.width) > 0.06 * (image.width + image.height))
        throw Error("Aspect ratios differ. Crop the original manually to avoid distortion.");
      for (let i = 0; i < panels.length; i++) {
        const x0 = edges[i], pw = edges[i + 1] - edges[i];
        const label = panels.length > 1 ? `panel ${i + 1} of ${panels.length} · ` : "";
        const file = await printPng(image, pw, h, ppi, (n) => setProgress(label + n + "%"), x0, w);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = panels.length > 1
          ? `MC-${reference}-panel-${i + 1}-of-${panels.length}-${panels[i]}x${height}cm-${ppi}ppi.png`
          : `MC-${reference}-${width}x${height}cm-${ppi}ppi.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        await new Promise((r) => setTimeout(r, 400));
      }
      setMessage(
        panels.length > 1
          ? `Exported ${panels.length} panels, printed left to right. Check each at 100% and proof your colours in the RIP.`
          : "Exported. Check at 100% and proof your colours in the RIP.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      image?.close();
      setProgress(null);
    }
  }
  return (
    <details className="mt-3 text-sm" onToggle={(e) => measure((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer font-semibold text-cyan">Prepare print file</summary>
      <p className="mt-2 text-zinc-300">
        Resample the original at the ordered dimensions. This will not restore missing detail. Check the result before printing.
      </p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <select aria-label="Output resolution" className="field" disabled={progress !== null} value={ppi} onChange={(e) => setPpi(+e.target.value)}>
          {[72, 100, 150, 200, 300].map((n) => (
            <option key={n} value={n}>
              {n} ppi
            </option>
          ))}
        </select>
        <select aria-label="Split into panels" className="field" disabled={progress !== null} value={panel} onChange={(e) => setPanel(+e.target.value)}>
          {PANEL_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n ? `Panels up to ${n} cm wide` : "One file (no split)"}
            </option>
          ))}
        </select>
      </div>
      <div className="my-2 rounded-[12px] border border-zinc-700 p-3">
        <p className="font-semibold text-cyan">Upscale calculator</p>
        {orig ? (
          <p>
            Original {orig.w.toLocaleString("en-GB")} × {orig.h.toLocaleString("en-GB")} px &rarr; print file {w.toLocaleString("en-GB")} ×{" "}
            {h.toLocaleString("en-GB")} px at {ppi} ppi. Upscale about <strong>×{(w / orig.w).toFixed(1)}</strong> in Upscayl
            {w / orig.w > 4 ? " (more than ×4: run it twice, e.g. ×4 then ×" + Math.ceil(w / orig.w / 4) + ")" : ""}.
          </p>
        ) : (
          <p>Measuring the original…</p>
        )}
      </div>
      <p className="my-2">
        {panels.length > 1
          ? `${panels.length} panels · ${panels[0]} × ${height} cm each · ${edges[1] - edges[0]} × ${h} px · RGB PNG`
          : `${w} × ${h} px · RGB PNG`}
      </p>
      <button className="btn btn-small" disabled={progress !== null} onClick={save}>
        {progress === null ? (panels.length > 1 ? `Export ${panels.length} panel PNGs` : "Export print PNG") : progress}
      </button>
      <p role="status">{message}</p>
    </details>
  );
}
