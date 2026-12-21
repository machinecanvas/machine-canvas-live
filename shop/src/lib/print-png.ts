// Stream the image in strips so a large wall print never needs a full-size canvas.
// PNG uses pixels per metre in its pHYs chunk to preserve physical print size.
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let n = 0; n < 8; n++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function u32(n: number) {
  return new Uint8Array([n >>> 24, n >>> 16, n >>> 8, n]);
}
function chunk(name: string, bytes: Uint8Array) {
  const b = new Uint8Array(bytes.length + 12);
  b.set(u32(bytes.length));
  b.set(new TextEncoder().encode(name), 4);
  b.set(bytes, 8);
  let crc = 0xffffffff;
  for (let n = 4; n < b.length - 4; n++) crc = (crc >>> 8) ^ table[(crc ^ b[n]) & 255];
  b.set(u32(crc ^ 0xffffffff), b.length - 4);
  return b;
}
export function targetPixels(cm: number, ppi: number) {
  return Math.round((cm * ppi) / 2.54);
}
/** Write a PNG of w × h px. For a panel of a wider print, fullW is the whole print's width and x0 the panel's left edge in px. */
export async function printPng(image: ImageBitmap, w: number, h: number, ppi: number, progress: (n: number) => void, x0 = 0, fullW = w) {
  if (w * h > 300e6 || Math.max(w, h) > 60000)
    throw Error("For this size, choose a lower resolution or prepare the original in your RIP.");
  const ppm = Math.round(ppi / 0.0254);
  const parts: BlobPart[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", new Uint8Array([...u32(w), ...u32(h), 8, 6, 0, 0, 0])),
    chunk("pHYs", new Uint8Array([...u32(ppm), ...u32(ppm), 1])),
  ];
  const c = document.createElement("canvas");
  const rows = 64;
  c.width = Math.min(w, 4096);
  c.height = rows;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const compressor = new CompressionStream("deflate");
  const writer = compressor.writable.getWriter();
  const output = compressor.readable.pipeTo(
    new WritableStream({
      write(data) {
        parts.push(chunk("IDAT", data));
      },
    }),
  );
  try {
    for (let y = 0; y < h; y += rows) {
      const lines = Math.min(rows, h - y),
        stride = w * 4 + 1;
      const band = new Uint8Array(stride * lines);
      for (let x = 0; x < w; x += c.width) {
        const cols = Math.min(c.width, w - x);
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(image, -(x + x0), -y, fullW, h);
        const data = ctx.getImageData(0, 0, cols, lines).data;
        for (let j = 0; j < lines; j++) band.set(data.subarray(j * cols * 4, (j + 1) * cols * 4), j * stride + 1 + 4 * x);
      }
      // PNG Sub filter, applied backwards to retain unfiltered neighbours.
      for (let j = 0; j < lines; j++) {
        const base = j * stride;
        band[base] = 1;
        for (let i = base + stride - 1; i > base + 4; i--) band[i] -= band[i - 4];
      }
      await writer.write(band);
      progress(Math.round(((y + lines) * 100) / h));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await writer.close();
    await output;
  } catch (e) {
    await writer.abort().catch(() => {});
    await output.catch(() => {});
    throw e;
  }
  parts.push(chunk("IEND", new Uint8Array()));
  return new Blob(parts, { type: "image/png" });
}
