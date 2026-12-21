import { api } from "@/lib/paths";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { plane, type Quad } from "@/lib/perspective";
import { CUSTOM_UPLOAD } from "@/config";

export type Photo = { file: File; image: HTMLImageElement; pixels: ImageData };
export async function readPhoto(file: File): Promise<Photo> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > CUSTOM_UPLOAD.MAX_BYTES)
    throw Error("Choose a supported photo up to 50 MB.");
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
  } catch {
    throw Error("This image couldn’t be opened. Try a JPG or PNG.");
  } finally {
    URL.revokeObjectURL(url);
  }
  const c = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
  c.width = Math.max(1, Math.round(image.naturalWidth * scale));
  c.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = c.getContext("2d")!;
  ctx.drawImage(image, 0, 0, c.width, c.height);
  return { file, image, pixels: ctx.getImageData(0, 0, c.width, c.height) };
}

export async function uploadPrivate(file: File) {
  const res = await fetch(api("/uploads"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mime: file.type, bytes: file.size }),
  });
  const data = await res.json();
  if (!res.ok || !data.path || !data.token) throw Error(data.error || "Could not start upload.");
  const { error } = await supabaseBrowser()
    .storage.from("custom-uploads")
    .uploadToSignedUrl(data.path, data.token, file, { contentType: file.type });
  if (error) throw Error("Upload failed. Please try again.");
  return data.path as string;
}

export type Rect = { left: number; top: number; width: number; height: number };
// Paint a flattened proof without the editor guides. Original bytes never pass through the canvas.
export function paint(c: HTMLCanvasElement, room: Photo, corners: Quad, box: Rect, art?: Photo, max = 1100) {
  const scale = Math.min(1, max / Math.max(room.pixels.width, room.pixels.height));
  const w = (c.width = Math.max(1, Math.round(room.pixels.width * scale)));
  const h = (c.height = Math.max(1, Math.round(room.pixels.height * scale)));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(room.image, 0, 0, w, h);
  if (!art || !box.width || !box.height) return;
  const m = plane(corners);
  const pix = art.pixels,
    frame = ctx.getImageData(0, 0, w, h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const p = m.unproject((i + 0.5) / w, (j + 0.5) / h);
      const u = (p.x - box.left) / box.width,
        v = (p.y - box.top) / box.height;
      if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) continue;
      const a = 4 * (Math.floor(v * pix.height) * pix.width + Math.floor(u * pix.width)),
        b = 4 * (j * w + i);
      const opacity = pix.data[a + 3] / 255;
      for (let n = 0; n < 3; n++) frame.data[b + n] = frame.data[b + n] * (1 - opacity) + pix.data[a + n] * opacity;
      frame.data[b + 3] = 255;
    }
  ctx.putImageData(frame, 0, 0);
}
