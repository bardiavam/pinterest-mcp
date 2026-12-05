import fs from "node:fs";
import path from "node:path";
import type { Board, Pin } from "../types.js";
import { pinsToCsv, pinsToMarkdown } from "../utils/normalizers.js";
import { mapConcurrent } from "../utils/rate-limiter.js";
import type { PinterestTransport } from "./http-transport.js";

export interface DownloadedMediaItem {
  pinId: string;
  ok: boolean;
  filePath?: string;
  mediaUrl?: string;
  mediaType?: "image" | "video";
  bytes?: number;
  error?: string;
}

export interface BulkDownloadReport {
  outputDir: string;
  total: number;
  downloaded: number;
  failed: number;
  totalBytes: number;
  manifestPath: string;
  items: DownloadedMediaItem[];
}

export interface ExportResult {
  outputPath: string;
  format: "json" | "csv" | "markdown";
  pinCount: number;
  bytes: number;
}

function sanitizeFilename(input: string, maxLen = 64): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned.slice(0, maxLen) || "pin";
}

function inferExtension(url: string, contentType: string | null, isVideo: boolean): string {
  const cleanUrl = url.split("?")[0].toLowerCase();
  for (const ext of [".jpg", ".jpeg", ".png", ".webp", ".gif", ".mp4", ".mov", ".m3u8"]) {
    if (cleanUrl.endsWith(ext)) return ext;
  }
  if (contentType) {
    if (contentType.includes("png")) return ".png";
    if (contentType.includes("webp")) return ".webp";
    if (contentType.includes("gif")) return ".gif";
    if (contentType.includes("mp4")) return ".mp4";
    if (contentType.includes("jpeg") || contentType.includes("jpg")) return ".jpg";
  }
  return isVideo ? ".mp4" : ".jpg";
}

export class MediaService {
  constructor(private readonly transport: PinterestTransport) {}

  public async downloadPinMedia(
    pin: Pin,
    outputDir: string,
    options: { preferVideo?: boolean; filenamePrefix?: string } = {}
  ): Promise<DownloadedMediaItem> {
    const preferVideo = options.preferVideo ?? true;
    const useVideo = Boolean(preferVideo && pin.isVideo && pin.video?.url && !pin.video.url.endsWith(".m3u8"));
    const mediaUrl = useVideo ? pin.video!.url : pin.imageUrl;

    if (!mediaUrl) {
      return { pinId: pin.id, ok: false, error: "Pin has no downloadable image or direct video URL." };
    }

    fs.mkdirSync(outputDir, { recursive: true });

    try {
      const res = await this.transport.fetchFn(mediaUrl, {
        headers: {
          "User-Agent": this.transport.userAgent,
          Referer: "https://www.pinterest.com/",
        },
      });
      if (!res.ok) {
        return { pinId: pin.id, ok: false, mediaUrl, error: `HTTP ${res.status} downloading media` };
      }

      const buf = Buffer.from(await res.arrayBuffer());
      const ext = inferExtension(mediaUrl, res.headers.get("content-type"), useVideo);
      const slug = sanitizeFilename(pin.title || pin.altText || "");
      const idShort = sanitizeFilename(pin.id, 24);
      const prefix = options.filenamePrefix ? `${sanitizeFilename(options.filenamePrefix, 24)}_` : "";
      const filename = `${prefix}${idShort}${slug && slug !== "pin" ? `_${slug}` : ""}${ext}`;
      const filePath = path.join(outputDir, filename);

      fs.writeFileSync(filePath, buf);
      return {
        pinId: pin.id,
        ok: true,
        filePath,
        mediaUrl,
        mediaType: useVideo ? "video" : "image",
        bytes: buf.length,
      };
    } catch (err) {
      return {
        pinId: pin.id,
        ok: false,
        mediaUrl,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async bulkDownloadPins(
    pins: Pin[],
    outputDir: string,
    options: { concurrency?: number; preferVideo?: boolean } = {}
  ): Promise<BulkDownloadReport> {
    fs.mkdirSync(outputDir, { recursive: true });
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 5, 10));

    const items = await mapConcurrent(pins, concurrency, async (pin, index) => {
      const prefix = String(index + 1).padStart(3, "0");
      return this.downloadPinMedia(pin, outputDir, {
        preferVideo: options.preferVideo ?? true,
        filenamePrefix: prefix,
      });
    });

    const downloaded = items.filter((i) => i.ok).length;
    const failed = items.length - downloaded;
    const totalBytes = items.reduce((sum, i) => sum + (i.bytes ?? 0), 0);

    const manifestPath = path.join(outputDir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          total: pins.length,
          downloaded,
          failed,
          totalBytes,
          items: items.map((item, idx) => ({
            ...item,
            title: pins[idx]?.title,
            url: pins[idx]?.url,
            sourceLink: pins[idx]?.link,
            dominantColor: pins[idx]?.dominantColor,
          })),
        },
        null,
        2
      ),
      "utf8"
    );

    return {
      outputDir,
      total: pins.length,
      downloaded,
      failed,
      totalBytes,
      manifestPath,
      items,
    };
  }

  public exportPinsToFile(
    pins: Pin[],
    outputPath: string,
    format: "json" | "csv" | "markdown",
    title = "Pinterest Export",
    extraMetadata?: { board?: Board; queries?: string[] }
  ): ExportResult {
    const absPath = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });

    let content: string;
    if (format === "json") {
      content = JSON.stringify(
        {
          title,
          exportedAt: new Date().toISOString(),
          count: pins.length,
          ...(extraMetadata ?? {}),
          pins,
        },
        null,
        2
      );
    } else if (format === "csv") {
      content = pinsToCsv(pins);
    } else {
      content = pinsToMarkdown(title, pins);
    }

    fs.writeFileSync(absPath, content, "utf8");
    return {
      outputPath: absPath,
      format,
      pinCount: pins.length,
      bytes: Buffer.byteLength(content, "utf8"),
    };
  }
}
