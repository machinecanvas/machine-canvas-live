"use client";
import { useState } from "react";
import { printPng, targetPixels } from "@/lib/print-png";

export function PrintExport({ url, width, height, reference }: { url: string; width: number; height: number; reference: string }) {
  const [ppi, setPpi] = useState(100),
    [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const w = targetPixels(width, ppi),
    h = targetPixels(height, ppi);
  async function save() {
    setProgress(0);
    setMessage("");
    let image: ImageBitmap | undefined;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw Error("Refresh the bookings page for a new download link.");
      image = await createImageBitmap(await response.blob());
      if (Math.abs(width * image.height - height * image.width) > 0.06 * (image.width + image.height))
        throw Error("Aspect ratios differ. Crop the original manually to avoid distortion.");
      const file = await printPng(image, w, h, ppi, setProgress);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = `MC-${reference}-${width}x${height}cm-${ppi}ppi.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      setMessage("Exported. Check at 100% and proof your colours in the RIP.");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      image?.close();
      setProgress(null);
    }
  }
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer font-semibold text-cyan">Prepare print file</summary>
      <p className="mt-2 text-zinc-300">
        Resample the original at the ordered dimensions. This will not restore missing detail. Check the result before printing.
      </p>
      <select
        aria-label="Output resolution"
        className="field mt-2"
        disabled={progress !== null}
        value={ppi}
        onChange={(e) => setPpi(+e.target.value)}
      >
        {[72, 100, 150, 200, 300].map((n) => (
          <option key={n} value={n}>
            {n} ppi
          </option>
        ))}
      </select>
      <p className="my-2">
        {w} × {h} px · RGB PNG
      </p>
      <button className="btn btn-small" disabled={progress !== null} onClick={save}>
        {progress === null ? "Export print PNG" : progress + "%"}
      </button>
      <p role="status">{message}</p>
    </details>
  );
}
