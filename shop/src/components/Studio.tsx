"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { BOOKING, CUSTOM_UPLOAD } from "@/config";
import { clamp, initialCorners, plane, validPlane, type Point, type Quad } from "@/lib/perspective";
import { effectiveDpi, formatGBP, formatM2, quote, validDimensions } from "@/lib/pricing";
import { targetPixels } from "@/lib/print-png";
import { type Placement } from "@/lib/placement";
import { paint, readPhoto, uploadPrivate, type Photo } from "./artwork";
import { CheckoutForm, type CheckoutItem } from "./CheckoutForm";
import { CustomPrint } from "./CustomPrint";

const round = (n: number) => Math.round(n * 10) / 10;
const position = (p: Point) => ({ left: p.x * 100 + "%", top: p.y * 100 + "%" });
function Measure({ label, value, change }: { label: string; value: number; change: (n: number) => void }) {
  return (
    <label className="min-w-0">
      <span className="mb-1 block text-sm text-zinc-300">{label}</span>
      <input
        className="field"
        type="number"
        inputMode="decimal"
        min="0"
        step="0.1"
        max="10000"
        value={value || ""}
        placeholder="cm"
        onChange={(e) => change(clamp(+e.target.value, 10000))}
      />
    </label>
  );
}

export function Studio(props: { firstMonth: string; lastMonth: string }) {
  const [simple, setSimple] = useState(false);
  const [floor, setFloor] = useState(false);
  const [room, setRoom] = useState<Photo>();
  const [art, setArt] = useState<Photo>();
  const [width, setWidth] = useState(0),
    [height, setHeight] = useState(0);
  const [aw, setAw] = useState(0),
    [ah, setAh] = useState(0);
  const [offset, setOffset] = useState({ x: 0.5, y: 0.5 });
  const [corners, setCorners] = useState<Quad>(initialCorners(false));
  const [editing, setEditing] = useState(true);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState<CheckoutItem | null>(null);
  const [accepted, setAccepted] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: number; index: number; start: Point; left: number; top: number } | null>(null);
  const saved = useRef<{ file: File; path: string } | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const category = floor ? "floor" : "wall",
    ratio = art ? art.image.naturalWidth / art.image.naturalHeight : 1;
  const fit = width > 0 && height > 0 && aw > 0 && ah > 0 && aw <= width && ah <= height;
  const left = round(offset.x * Math.max(0, width - aw)),
    top = round(offset.y * Math.max(0, height - ah));
  const box = { left: left / (width || 1), top: top / (height || 1), width: aw / (width || 1), height: ah / (height || 1) };
  const projection = plane(corners);
  const { project } = projection;
  const edge = box.left + box.width,
    bottom = box.top + box.height;
  const bounds = [project(box.left, box.top), project(edge, box.top), project(edge, bottom), project(box.left, bottom)];
  const price = quote(aw, ah);
  const dpi = art && fit ? effectiveDpi(art.image.naturalWidth, art.image.naturalHeight, aw, ah) : 0;
  const warn = dpi < CUSTOM_UPLOAD.WARN_DPI;
  const reason = !room
    ? "Add a room photo."
    : !art
      ? "Add your artwork."
      : !width || !height
        ? "Enter the full surface measurements."
        : !fit
          ? "Choose an image size that fits the surface."
          : !validDimensions(aw, ah)
            ? "Prints can be up to 4 m high (any width), and at least 20 cm each way."
            : price.overMaxArea
              ? "Over " + BOOKING.MAX_AREA_M2_PER_SLOT + " m²? Contact us for a site survey."
              : !validPlane(corners)
                ? "Check the four corners."
                : "";

  useEffect(() => {
    if (simple || !canvas.current || !room) return;
    const frame = requestAnimationFrame(() => {
      if (canvas.current) paint(canvas.current, room, corners, box, fit ? art : undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [room, art, corners, fit, left, top, width, height, aw, ah, simple, confirmed]);
  function resize(n: number, byHeight = false) {
    const w = round(byHeight ? n * ratio : n),
      h = round(byHeight ? n : n / ratio);
    setAw(w);
    setAh(h);
    setAccepted(false);
  }
  function centreFit() {
    resize(Math.min(width, height * ratio) * 0.65);
    setOffset({ x: 0.5, y: 0.5 });
    setEditing(false);
  }
  async function choose(file: File | undefined, isRoom: boolean) {
    if (!file) return;
    if (isRoom) setRoom(undefined);
    else setArt(undefined);
    setError("");
    setBusy(true);
    try {
      if (!isRoom && !["image/jpeg", "image/png"].includes(file.type)) throw Error("Use JPG or PNG artwork for the preview.");
      const photo = await readPhoto(file);
      if (isRoom) {
        setRoom(photo);
        setCorners(initialCorners(floor));
        setEditing(true);
      } else {
        setArt(photo);
        saved.current = null;
        setAccepted(false);
        const r = photo.image.naturalWidth / photo.image.naturalHeight;
        const w = Math.min((width || 160) * 0.65, (height || 160) * 0.65 * r);
        setAw(round(w));
        setAh(round(w / r));
        setOffset({ x: 0.5, y: 0.5 });
        setEditing(false);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function at(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX - rect.left) / rect.width), y: clamp((e.clientY - rect.top) / rect.height) };
  }
  function begin(e: PointerEvent<HTMLDivElement>) {
    if (busy || confirmed || !e.isPrimary) return;
    const p = at(e),
      local = projection.unproject(p.x, p.y);
    const index = Number((e.target as HTMLElement).dataset.handle ?? -1);
    if (
      editing
        ? index < 0
        : !fit || !art || (index === -1 && (local.x < box.left || local.x > edge || local.y < box.top || local.y > bottom))
    )
      return;
    drag.current = { id: e.pointerId, index, start: local, left, top };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const p = at(e),
      local = projection.unproject(p.x, p.y);
    if (editing) {
      const next = [...corners] as Quad;
      next[d.index] = p;
      if (validPlane(next)) setCorners(next);
    } else if (Number.isFinite(local.x + local.y)) {
      if (d.index === 4) {
        const n = Math.max(
          1,
          Math.min(width - d.left, (height - d.top) * ratio, Math.max(local.x * width - d.left, (local.y * height - d.top) * ratio)),
        );
        resize(n);
        setOffset({ x: clamp(d.left / (width - round(n) || 1)), y: clamp(d.top / (height - round(n / ratio) || 1)) });
      } else
        setOffset({
          x: clamp((d.left + (local.x - d.start.x) * width) / (width - aw || 1)),
          y: clamp((d.top + (local.y - d.start.y) * height) / (height - ah || 1)),
        });
    }
  }
  async function confirm() {
    if (!room || !art || reason || busy || (warn && !accepted)) return;
    setBusy(true);
    setError("");
    try {
      const proof = document.createElement("canvas");
      paint(proof, room, corners, box, art, 1600);
      const blob = await new Promise<Blob>((resolve, reject) =>
        proof.toBlob((b) => (b ? resolve(b) : reject(Error("Could not save preview."))), "image/jpeg", 0.92),
      );
      if (saved.current?.file !== art.file) saved.current = { file: art.file, path: await uploadPrivate(art.file) };
      const placement: Placement = {
        surfaceWidth: width,
        surfaceHeight: height,
        left,
        top,
        proof: await uploadPrivate(new File([blob], "layout.jpg", { type: "image/jpeg" })),
      };
      setConfirmed({
        kind: "custom",
        uploadPath: saved.current.path,
        category,
        widthCm: aw,
        heightCm: ah,
        acceptLowRes: accepted,
        placement,
      });
      requestAnimationFrame(() => document.getElementById("studio-price")?.scrollIntoView({ block: "start" }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const guides = editing ? corners : bounds;
  return (
    <>
      <div className="mb-6 flex flex-wrap gap-2">
        {["Preview in my room", "Artwork only / PDF"].map((label, i) => (
          <button
            key={label}
            disabled={busy}
            className={"btn btn-small " + (simple === !!i ? "btn-cyan" : "border-zinc-700")}
            onClick={() => setSimple(!!i)}
          >
            {label}
          </button>
        ))}
      </div>
      {simple ? (
        <CustomPrint {...props} />
      ) : (
        <div className="grid items-start gap-8 lg:grid-cols-[1.4fr_1fr]">
          <div ref={preview} className="min-w-0 lg:sticky lg:top-24">
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="mono-label text-cyan">{confirmed ? "Approved layout" : "Room preview"}</span>
              {room && !confirmed && (
                <button disabled={busy} className="text-sm underline" onClick={() => setCorners(initialCorners(floor))}>
                  Reset corners
                </button>
              )}
            </div>
            {room ? (
              <div
                className="mx-auto relative select-none"
                style={{ maxWidth: `${(65 * room.pixels.width) / room.pixels.height}vh`, touchAction: confirmed ? "auto" : "none" }}
                onPointerDown={begin}
                onPointerMove={move}
                onLostPointerCapture={() => (drag.current = null)}
              >
                <canvas
                  ref={canvas}
                  className="block w-full rounded-xl"
                  style={{ aspectRatio: room.pixels.width / room.pixels.height }}
                  aria-label="Your installation preview"
                />
                {!confirmed && (editing || (fit && art)) && (
                  <>
                    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1 1" preserveAspectRatio="none">
                      <polygon
                        points={guides.map((p) => p.x + "," + p.y).join(" ")}
                        fill={editing ? "#00e5ff13" : "none"}
                        stroke="#00e5ff"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    {(editing ? corners : [bounds[2]]).map((p, i) => (
                      <span
                        key={i}
                        data-handle={editing ? i : 4}
                        style={position(p)}
                        className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 cursor-grab items-center justify-center rounded-full border-2 border-black bg-cyan font-bold text-black shadow-lg"
                      >
                        {editing ? i + 1 : "↘"}
                      </span>
                    ))}
                  </>
                )}
              </div>
            ) : (
              <div
                className="relative isolate grid aspect-[4/3] place-content-center overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 text-center"
                style={{ backgroundImage: "url(/shop/studio-room.jpg)", backgroundSize: "cover" }}
              >
                <svg viewBox="0 0 400 300" className="absolute inset-0 -z-10 w-full h-full" aria-hidden="true">
                  <polygon
                    points={floor ? "35,244 365,244 392,291 8,291" : "9,10 391,10 391,244 9,244"}
                    fill="#00e5ff10"
                    stroke="#00e5ff"
                    strokeWidth="1.6"
                    strokeDasharray="6 4"
                  />
                  {(floor
                    ? [
                        [35, 244],
                        [365, 244],
                        [392, 291],
                        [8, 291],
                      ]
                    : [
                        [9, 10],
                        [391, 10],
                        [391, 244],
                        [9, 244],
                      ]
                  ).map(([x, y], i) => (
                    <circle key={i} cx={x} cy={y} r="5" stroke="black" fill="#00e5ff" />
                  ))}
                </svg>
                <div className="rounded-2xl bg-black/85 px-5 py-4 text-sm">
                  <p>Show all four corners of the {category}</p>
                  <label className="btn btn-cyan mx-auto mt-4">
                    Choose room photo
                    <input
                      className="sr-only"
                      disabled={busy}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => choose(e.target.files?.[0], true)}
                    />
                  </label>
                </div>
              </div>
            )}
            {room && !confirmed && (
              <div className="mt-4">
                <div className="flex flex-wrap gap-2">
                  {["Mark corners", "Move print"].map((s, i) => (
                    <button
                      key={s}
                      disabled={busy || (!!i && !art)}
                      onClick={() => setEditing(!i)}
                      className={"btn btn-small " + (editing === !i ? "btn-cyan" : "border-zinc-700")}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-sm text-zinc-300">
                  {editing
                    ? "Drag the numbered points to the four corners, clockwise from the top left."
                    : "Drag the print to move it. Pull the cyan corner to resize it."}
                </p>
              </div>
            )}
            {art && fit && (
              <p className="mt-3 text-sm text-zinc-300">
                {aw} × {ah} cm · {left} cm from left · {top} cm from {floor ? "far edge" : "top"}
              </p>
            )}
          </div>
          <div className="min-w-0">
            {confirmed ? (
              <div id="studio-price" className="scroll-mt-24">
                <div className="mb-6 rounded-2xl border border-zinc-700 p-5">
                  <p className="mono-label text-cyan">Print &amp; base setup · {formatM2(price.areaM2)}</p>
                  <p className="mt-2 text-3xl font-bold">From {formatGBP(price.standard.pricePence)}</p>
                  {price.newCustomer && <p className="text-cyan">First booking from {formatGBP(price.newCustomer.pricePence)}</p>}
                  <button className="mt-3 underline" onClick={() => setConfirmed(null)}>
                    Edit layout
                  </button>
                </div>
                <CheckoutForm {...props} item={confirmed} price={price} blockedReason={null} />
              </div>
            ) : (
              <fieldset disabled={busy} className="min-w-0 space-y-6">
                <section className="space-y-3">
                  <h2 className="text-xl font-bold">1. Photograph your space</h2>
                  <div className="flex gap-2">
                    {["Wall", "Floor"].map((s, i) => (
                      <button
                        key={s}
                        aria-pressed={floor === !!i}
                        className={"btn btn-small " + (floor === !!i ? "btn-cyan" : "border-zinc-700")}
                        onClick={() => {
                          setFloor(!!i);
                          setCorners(initialCorners(!!i));
                          setEditing(true);
                        }}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                  <p className="text-sm text-zinc-300">
                    Stand far enough back to fit the whole {category} in one photo, edge to edge.{" "}
                    {floor
                      ? "Point the camera down so both the near and far corners are visible."
                      : "Face the wall straight on and keep your phone level."}{" "}
                    Move furniture out of the way and avoid people or personal details.
                  </p>
                  <label className="block cursor-pointer rounded-xl border border-zinc-700 p-3 text-sm">
                    {room ? "Replace photo" : "Upload room photo"} · JPG, PNG or WebP
                    <input
                      type="file"
                      className="mt-2 block w-full text-cyan"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => choose(e.target.files?.[0], true)}
                    />
                  </label>
                </section>
                <section className="space-y-3">
                  <h2 className="text-xl font-bold">2. Measure the whole {category}</h2>
                  <p className="text-sm text-zinc-300">Measure between the marked edges in centimetres. 1 metre = 100 cm.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Measure label="Width (cm)" value={width} change={(v) => setWidth(round(v))} />
                    <Measure label={floor ? "Depth (cm)" : "Height (cm)"} value={height} change={(v) => setHeight(round(v))} />
                  </div>
                </section>
                <section className="space-y-3">
                  <h2 className="text-xl font-bold">3. Position your artwork</h2>
                  <label className="block rounded-xl border border-zinc-700 p-3 text-sm">
                    Original JPG or PNG · up to 50 MB
                    <input
                      type="file"
                      className="mt-2 block w-full text-cyan"
                      accept="image/jpeg,image/png"
                      onChange={(e) => choose(e.target.files?.[0], false)}
                    />
                  </label>
                  {art && (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <Measure label="Print width (cm)" value={aw} change={(n) => resize(n)} />
                        <Measure label="Print height (cm)" value={ah} change={(n) => resize(n, true)} />
                      </div>
                      <p className="text-sm text-zinc-400">The image keeps its original proportions.</p>
                      <button className="btn btn-small" disabled={!width || !height} onClick={centreFit}>
                        Fit &amp; centre
                      </button>
                      <button
                        className="ml-2 text-sm text-cyan underline lg:hidden"
                        onClick={() => preview.current?.scrollIntoView({ block: "center" })}
                      >
                        View preview
                      </button>
                      {fit && (
                        <>
                          {(["x", "y"] as const).map((axis) => (
                            <label className="block text-sm" key={axis}>
                              {axis === "x" ? "Left to right" : "Top to bottom"}
                              <input
                                className="w-full accent-cyan"
                                type="range"
                                min="0"
                                max="1"
                                step=".001"
                                value={offset[axis]}
                                onChange={(e) => setOffset({ ...offset, [axis]: +e.target.value })}
                              />
                            </label>
                          ))}
                          <div className="rounded-[14px] border border-zinc-700 p-3 text-sm">
                            <p className="mono-label text-cyan">Print size calculator</p>
                            <p className="mt-1">
                              Your image: <strong>{art.image.naturalWidth.toLocaleString("en-GB")} × {art.image.naturalHeight.toLocaleString("en-GB")} px</strong>{" "}
                              ({Math.floor(dpi)} pixels per inch at {aw} × {ah} cm).
                            </p>
                            <p className="mt-1">
                              Print file: <strong>{targetPixels(aw, CUSTOM_UPLOAD.PRINT_PPI).toLocaleString("en-GB")} × {targetPixels(ah, CUSTOM_UPLOAD.PRINT_PPI).toLocaleString("en-GB")} px</strong>{" "}
                              at {CUSTOM_UPLOAD.PRINT_PPI} ppi. We upscale your image about{" "}
                              <strong>×{(targetPixels(aw, CUSTOM_UPLOAD.PRINT_PPI) / art.image.naturalWidth).toFixed(1)}</strong> before printing.
                            </p>
                          </div>
                          {warn && (
                            <label className="flex items-start gap-2 text-sm text-yellowk">
                              <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />I understand
                              this image may look soft at this size. Enlarging it cannot restore missing detail.
                            </label>
                          )}
                        </>
                      )}
                    </>
                  )}
                </section>
                <p className="text-sm text-zinc-400">
                  This is a guide to scale and position. Confirming uploads your original artwork and a private copy of the room
                  preview. You can review the price before paying.
                </p>
                {error && (
                  <p role="alert" className="text-magenta">
                    {error}
                  </p>
                )}
                {reason && <p className="text-sm text-zinc-300">{reason}</p>}
                <button className="btn btn-cyan w-full" disabled={!!reason || busy || (warn && !accepted)} onClick={confirm}>
                  {busy ? "Preparing images…" : "Confirm layout & see price →"}
                </button>
              </fieldset>
            )}
          </div>
        </div>
      )}
    </>
  );
}
