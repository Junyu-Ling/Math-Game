import { toCanvas } from "html-to-image";
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { TapeFrame } from "./lobby";
import { indexAtTime, tapePoints } from "./tape-clock";

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const BLEND_MS = 320;

let queuedId = "";
let running = false;

export function queueRecording(matchId: string) {
  queuedId = matchId;
}

export function cancelQueuedRecording() {
  queuedId = "";
}

export function consumeQueuedRecording(roomId: string) {
  if (!queuedId || running) return false;
  const bare = roomId.replace(/^replay:/, "");
  if (queuedId !== bare && queuedId !== roomId) return false;
  queuedId = "";
  return true;
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function paint() {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
}

function fileName(game: string) {
  const safeGame = (game || "game").toLowerCase().replace(/[^\w.-]+/g, "") || "game";
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${safeGame}-${stamp}.mp4`;
}

/** Puts a real MP4 (ftyp + video/mp4) into the user's downloads. */
function downloadMp4(bytes: Uint8Array, name: string) {
  const downloadName = name.toLowerCase().endsWith(".mp4") ? name : `${name}.mp4`;
  if (bytes.byteLength < 12 || new TextDecoder().decode(bytes.subarray(4, 8)) !== "ftyp") {
    throw new Error("Could not prepare the video");
  }
  const owned = new Uint8Array(bytes.byteLength);
  owned.set(bytes);
  const file = new File([owned], downloadName, { type: "video/mp4" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = downloadName;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 120_000);
}

async function gameNode() {
  for (let i = 0; i < 30; i++) {
    const node = document.querySelector<HTMLElement>(".page-wide");
    if (node && node.getBoundingClientRect().height > 40) return node;
    await delay(50);
  }
  throw new Error("Open the match before saving a video");
}

function splitNals(bytes: Uint8Array) {
  const nals: Uint8Array[] = [];
  const leadAt = (pos: number) => {
    if (pos + 3 < bytes.length && bytes[pos] === 0 && bytes[pos + 1] === 0 && bytes[pos + 2] === 1) return 3;
    if (pos + 4 < bytes.length && bytes[pos] === 0 && bytes[pos + 1] === 0 && bytes[pos + 2] === 0 && bytes[pos + 3] === 1) return 4;
    return 0;
  };
  let i = 0;
  while (i < bytes.length && !leadAt(i)) i += 1;
  while (i < bytes.length) {
    const lead = leadAt(i);
    if (!lead) break;
    const start = i + lead;
    let end = start;
    while (end < bytes.length && !leadAt(end)) end += 1;
    if (end > start) nals.push(bytes.subarray(start, end));
    i = end;
  }
  return nals;
}

function isAnnexB(bytes: Uint8Array) {
  return bytes.length > 4 && bytes[0] === 0 && bytes[1] === 0 && (bytes[2] === 1 || (bytes[2] === 0 && bytes[3] === 1));
}

function nalsToAvcc(nals: Uint8Array[]) {
  let size = 0;
  for (const nal of nals) size += 4 + nal.length;
  const out = new Uint8Array(size);
  let offset = 0;
  for (const nal of nals) {
    out[offset] = (nal.length >>> 24) & 255;
    out[offset + 1] = (nal.length >>> 16) & 255;
    out[offset + 2] = (nal.length >>> 8) & 255;
    out[offset + 3] = nal.length & 255;
    out.set(nal, offset + 4);
    offset += 4 + nal.length;
  }
  return out;
}

function avcDecoderConfig(sps: Uint8Array, pps: Uint8Array) {
  const desc = new Uint8Array(11 + sps.length + pps.length);
  desc[0] = 1;
  desc[1] = sps[1] || 0x42;
  desc[2] = sps[2] || 0;
  desc[3] = sps[3] || 0x1f;
  desc[4] = 0xff;
  desc[5] = 0xe1;
  desc[6] = (sps.length >> 8) & 255;
  desc[7] = sps.length & 255;
  desc.set(sps, 8);
  let offset = 8 + sps.length;
  desc[offset] = 1;
  desc[offset + 1] = (pps.length >> 8) & 255;
  desc[offset + 2] = pps.length & 255;
  desc.set(pps, offset + 3);
  return desc;
}

const VIDEO_COLOR = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false } as const;

function drawFit(ctx: CanvasRenderingContext2D, shot: HTMLCanvasElement) {
  if (!shot.width || !shot.height) return;
  const scale = Math.min(WIDTH / shot.width, HEIGHT / shot.height);
  const dw = Math.round(shot.width * scale);
  const dh = Math.round(shot.height * scale);
  ctx.drawImage(shot, Math.round((WIDTH - dw) / 2), Math.round((HEIGHT - dh) / 2), dw, dh);
}

function paintMix(ctx: CanvasRenderingContext2D, from: HTMLCanvasElement | null, to: HTMLCanvasElement | null, t: number) {
  const eased = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#f4f2ee";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (from && eased < 1) {
    ctx.globalAlpha = 1 - eased;
    drawFit(ctx, from);
  }
  if (to) {
    ctx.globalAlpha = eased <= 0 && from ? 0 : eased;
    if (ctx.globalAlpha > 0) drawFit(ctx, to);
  }
  ctx.globalAlpha = 1;
}

/** Play the whole tape in order and record the moving table, not one still per change. */
export async function recordVisibleMatch(opts: {
  game: string;
  matchId: string;
  total: number;
  times?: number[];
  seek: (index: number) => void;
  onProgress?: (done: number, total: number) => void;
}) {
  if (running) throw new Error("A video is already saving");
  if (typeof VideoEncoder === "undefined") throw new Error("This browser cannot save MP4");
  running = true;
  let encoder: VideoEncoder | null = null;
  try {
    const node = await gameNode();
    const count = Math.max(1, opts.total);
    const times = opts.times && opts.times.length >= count ? opts.times.slice(0, count) : Array.from({ length: count }, (_, i) => i * 400);
    const points = tapePoints(times);
    const total = (points[points.length - 1] ?? 0) + 700;
    const step = 1000 / FPS;
    const expected = Math.max(1, Math.round(total / step));
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext("2d", { alpha: false, colorSpace: "srgb" });
    if (!ctx) throw new Error("Could not prepare the video");

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: "avc", width: WIDTH, height: HEIGHT, frameRate: FPS },
      fastStart: "in-memory",
      firstTimestampBehavior: "offset",
    });
    let failed: Error | null = null;
    let sps: Uint8Array | null = null;
    let pps: Uint8Array | null = null;
    let description: Uint8Array | null = null;
    let configured = false;
    type Sample = { data: Uint8Array; type: "key" | "delta"; timestamp: number; duration: number };
    const waiting: Sample[] = [];
    const duration = Math.round(1_000_000 / FPS);
    const copySource = (source: AllowSharedBufferSource) => {
      const view =
        source instanceof ArrayBuffer || source instanceof SharedArrayBuffer
          ? new Uint8Array(source)
          : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
      const copy = new Uint8Array(view.byteLength);
      copy.set(view);
      return copy;
    };
    const configMeta = () => {
      const desc = description ?? (sps && pps ? avcDecoderConfig(sps, pps) : null);
      if (!desc) return undefined;
      return { decoderConfig: { codec: "avc1.42001f", description: desc, colorSpace: VIDEO_COLOR } };
    };
    const writeSample = (sample: Sample, withConfig: boolean) => {
      const meta = withConfig ? configMeta() : undefined;
      if (withConfig && !meta) throw new Error("Could not prepare the video");
      muxer.addVideoChunkRaw(sample.data, sample.type, sample.timestamp, sample.duration, meta);
    };
    const noteFailure = (err: unknown) => {
      failed = err instanceof Error ? err : new Error("Could not encode the video");
    };
    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          const browserDesc = meta?.decoderConfig?.description;
          if (browserDesc && !description) description = copySource(browserDesc);
          const raw = new Uint8Array(chunk.byteLength);
          chunk.copyTo(raw);
          let data = raw;
          if (isAnnexB(raw)) {
            const nals = splitNals(raw);
            for (const nal of nals) {
              const kind = (nal[0] ?? 0) & 31;
              if (kind === 7) sps = nal;
              if (kind === 8) pps = nal;
            }
            const picture = nals.filter((nal) => {
              const kind = (nal[0] ?? 0) & 31;
              return kind !== 6 && kind !== 7 && kind !== 8 && kind !== 9;
            });
            if (!picture.length) return;
            data = nalsToAvcc(picture);
          }
          if (!data.byteLength) return;
          const sample: Sample = {
            data,
            type: chunk.type,
            timestamp: chunk.timestamp,
            duration: chunk.duration && chunk.duration > 0 ? chunk.duration : duration,
          };
          if (!configMeta()) {
            waiting.push(sample);
            return;
          }
          if (!configured) {
            const queued = waiting.splice(0, waiting.length);
            const first = queued.shift() ?? sample;
            writeSample(first, true);
            configured = true;
            for (const extra of queued) writeSample(extra, false);
            if (first !== sample) writeSample(sample, false);
            return;
          }
          writeSample(sample, false);
        } catch (err) {
          noteFailure(err);
        }
      },
      error: (err) => noteFailure(err),
    });
    const baseConfig: VideoEncoderConfig = {
      codec: "avc1.42001f",
      width: WIDTH,
      height: HEIGHT,
      bitrate: 2_800_000,
      framerate: FPS,
      latencyMode: "quality",
    };
    let encodeConfig = { ...baseConfig, avc: { format: "avc" } } as VideoEncoderConfig;
    let support = await VideoEncoder.isConfigSupported(encodeConfig);
    if (!support.supported) {
      encodeConfig = baseConfig;
      support = await VideoEncoder.isConfigSupported(encodeConfig);
    }
    if (!support.supported) throw new Error("This browser cannot save MP4");
    encoder.configure(support.config ?? encodeConfig);
    const shots: (HTMLCanvasElement | null)[] = [];
    let lastShot: HTMLCanvasElement | null = null;
    const job = count + expected;
    for (let i = 0; i < count; i++) {
      opts.seek(i);
      await paint();
      await paint();
      await delay(40);
      let shot: HTMLCanvasElement | null = null;
      try {
        shot = await toCanvas(node, {
          pixelRatio: 1,
          backgroundColor: "#f4f2ee",
          skipFonts: true,
          cacheBust: false,
          filter: (dom) => !(dom instanceof HTMLElement && (dom.classList.contains("watch-bar") || dom.classList.contains("rule-dock"))),
        });
      } catch {
        shot = null;
      }
      if (shot) lastShot = shot;
      shots.push(lastShot);
      opts.onProgress?.(i + 1, job);
    }
    if (!lastShot) throw new Error("Could not capture the table");
    let written = 0;
    for (let n = 0; n < expected; n++) {
      const ms = Math.min(total, n * step);
      const index = indexAtTime(points, ms);
      const to = shots[index] ?? lastShot;
      const from = index > 0 ? shots[index - 1] ?? to : null;
      const started = points[index] ?? 0;
      const mix = index === 0 ? 1 : Math.min(1, Math.max(0, (ms - started) / BLEND_MS));
      paintMix(ctx, from, to, mix);
      while (encoder.encodeQueueSize > 8) await delay(12);
      const timestamp = Math.round((written * 1_000_000) / FPS);
      const bitmap = await createImageBitmap(canvas);
      const frame = new VideoFrame(bitmap, { timestamp, duration, alpha: "discard" });
      bitmap.close();
      encoder.encode(frame, { keyFrame: written % 15 === 0 });
      frame.close();
      written += 1;
      if (failed) throw failed;
      opts.onProgress?.(count + n + 1, job);
    }
    await encoder.flush();
    if (failed) throw failed;
    if (waiting.length && configMeta()) {
      if (!configured) {
        writeSample(waiting[0]!, true);
        configured = true;
        for (const sample of waiting.slice(1)) writeSample(sample, false);
      } else {
        for (const sample of waiting) writeSample(sample, false);
      }
      waiting.length = 0;
    }
    if (failed) throw failed;
    if (!configured) throw new Error("Could not prepare the video");
    muxer.finalize();
    if (!written) throw new Error("Could not capture the table");
    const packed = target.buffer;
    if (!packed) throw new Error("Could not prepare the video");
    downloadMp4(new Uint8Array(packed), fileName(opts.game));
  } finally {
    try {
      encoder?.close();
    } catch {
      /* already closed */
    }
    running = false;
  }
}

export type { TapeFrame };
