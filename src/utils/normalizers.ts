import type {
  Board,
  BoardSection,
  Pin,
  PinComment,
  PinImageVariant,
  PinVideoInfo,
  SearchFilter,
  UserProfile,
} from "../types.js";

function asString(val: unknown): string {
  if (typeof val === "string") return val.trim();
  if (val && typeof val === "object" && "text" in val && typeof (val as { text: unknown }).text === "string") {
    return (val as { text: string }).text.trim();
  }
  return "";
}

function asNumber(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function extractVideoInfo(raw: Record<string, unknown>): PinVideoInfo | undefined {
  const videos = raw.videos as Record<string, unknown> | undefined;
  const storyPinData = raw.story_pin_data as Record<string, unknown> | undefined;

  const videoList =
    (videos?.video_list as Record<string, Record<string, unknown>> | undefined) ??
    ((storyPinData?.pages as Array<Record<string, unknown>> | undefined)?.[0]?.blocks as
      | Array<Record<string, unknown>>
      | undefined)?.[0]?.video;

  if (videoList && typeof videoList === "object") {
    const listObj =
      "video_list" in videoList
        ? (videoList.video_list as Record<string, Record<string, unknown>>)
        : (videoList as Record<string, Record<string, unknown>>);

    const preferredKeys = ["V_720P", "V_EXP7", "V_EXP6", "V_EXP5", "V_480P", "V_HLSV4", "V_HLSV3_WEB"];
    const entries = Object.entries(listObj);
    let chosen: Record<string, unknown> | undefined;
    for (const key of preferredKeys) {
      if (listObj[key] && typeof listObj[key]?.url === "string") {
        chosen = listObj[key];
        break;
      }
    }
    if (!chosen) {
      chosen = entries
        .map(([, v]) => v)
        .find((v) => v && typeof v === "object" && typeof v.url === "string");
    }
    if (chosen && typeof chosen.url === "string") {
      return {
        url: chosen.url,
        thumbnail: typeof chosen.thumbnail === "string" ? chosen.thumbnail : undefined,
        durationMs: asNumber(chosen.duration),
        width: asNumber(chosen.width),
        height: asNumber(chosen.height),
      };
    }
  }
  return undefined;
}

export function normalizePin(rawObj: unknown, includeRaw = false): Pin | null {
  if (!rawObj || typeof rawObj !== "object") return null;
  const raw = rawObj as Record<string, unknown>;

  // Filter out non-pin modules (e.g., "Explore featured boards" carousels)
  const type = typeof raw.type === "string" ? raw.type : "";
  if (type && type !== "pin" && !raw.images) return null;
  if (!raw.id && !raw.images) return null;

  const id = String(raw.id ?? "");
  const imagesRaw = raw.images as Record<string, Record<string, unknown>> | undefined;
  const images: Record<string, PinImageVariant> = {};

  if (imagesRaw && typeof imagesRaw === "object") {
    for (const [sizeKey, info] of Object.entries(imagesRaw)) {
      if (info && typeof info.url === "string") {
        images[sizeKey] = {
          url: info.url,
          width: asNumber(info.width) ?? 0,
          height: asNumber(info.height) ?? 0,
        };
      }
    }
  }

  const bestImage =
    images.orig ??
    images["736x"] ??
    images["564x"] ??
    images["474x"] ??
    images["236x"] ??
    Object.values(images)[0];

  const width = bestImage?.width || undefined;
  const height = bestImage?.height || undefined;
  let aspectRatio: number | undefined;
  let orientation: Pin["orientation"];
  if (width && height && height > 0) {
    aspectRatio = Number((width / height).toFixed(3));
    if (aspectRatio > 1.08) orientation = "landscape";
    else if (aspectRatio < 0.92) orientation = "portrait";
    else orientation = "square";
  }

  const video = extractVideoInfo(raw);
  const isVideo = Boolean(video || raw.is_video || raw.videos);

  const pinnerRaw = raw.pinner as Record<string, unknown> | undefined;
  const boardRaw = raw.board as Record<string, unknown> | undefined;
  const aggData = raw.aggregated_pin_data as Record<string, unknown> | undefined;
  const aggStats = aggData?.aggregated_stats as Record<string, unknown> | undefined;
  const reactionCounts = raw.reaction_counts as Record<string, number> | undefined;
  const totalReactions = reactionCounts
    ? Object.values(reactionCounts).reduce((sum, n) => sum + (Number(n) || 0), 0)
    : undefined;

  const title =
    asString(raw.title) ||
    asString(raw.grid_title) ||
    asString((raw.rich_summary as Record<string, unknown> | undefined)?.display_name) ||
    "";

  const description =
    asString(raw.description) ||
    asString((raw.rich_summary as Record<string, unknown> | undefined)?.display_description) ||
    "";

  const altText = asString(raw.auto_alt_text) || asString(raw.seo_alt_text) || undefined;

  const pin: Pin = {
    id,
    url: `https://www.pinterest.com/pin/${id}/`,
    title,
    description,
    ...(altText ? { altText } : {}),
    ...(bestImage?.url ? { imageUrl: bestImage.url } : {}),
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
    ...(aspectRatio ? { aspectRatio } : {}),
    ...(orientation ? { orientation } : {}),
    ...(typeof raw.dominant_color === "string" ? { dominantColor: raw.dominant_color } : {}),
    ...(Object.keys(images).length > 0 ? { images } : {}),
    isVideo,
    ...(video ? { video } : {}),
    isPromoted: Boolean(raw.is_promoted),
    ...(typeof raw.link === "string" && raw.link ? { link: raw.link } : {}),
    ...(typeof raw.domain === "string" && raw.domain ? { domain: raw.domain } : {}),
    ...(typeof raw.created_at === "string" ? { createdAt: raw.created_at } : {}),
    repinCount: asNumber(raw.repin_count) ?? asNumber(aggStats?.saves),
    ...(totalReactions !== undefined ? { reactionCount: totalReactions } : {}),
    ...(asNumber(raw.comment_count) !== undefined ? { commentCount: asNumber(raw.comment_count) } : {}),
    ...(pinnerRaw
      ? {
          pinner: {
            id: pinnerRaw.id ? String(pinnerRaw.id) : undefined,
            username: asString(pinnerRaw.username) || undefined,
            fullName: asString(pinnerRaw.full_name) || undefined,
            imageUrl: asString(pinnerRaw.image_medium_url || pinnerRaw.image_small_url) || undefined,
          },
        }
      : {}),
    ...(boardRaw
      ? {
          board: {
            id: boardRaw.id ? String(boardRaw.id) : undefined,
            name: asString(boardRaw.name) || undefined,
            url: typeof boardRaw.url === "string" ? `https://www.pinterest.com${boardRaw.url}` : undefined,
          },
        }
      : {}),
    ...(includeRaw ? { raw } : {}),
  };

  return pin;
}

export function normalizeBoard(rawObj: unknown, includeRaw = false): Board | null {
  if (!rawObj || typeof rawObj !== "object") return null;
  const raw = rawObj as Record<string, unknown>;
  if (!raw.id && !raw.name) return null;

  const ownerRaw = raw.owner as Record<string, unknown> | undefined;
  const rawUrl = typeof raw.url === "string" ? raw.url : "";
  const fullUrl = rawUrl.startsWith("http")
    ? rawUrl
    : rawUrl
      ? `https://www.pinterest.com${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`
      : "";

  const coverImages = raw.image_cover_hd_url || raw.image_cover_url || raw.image_thumbnail_url;
  const privacyRaw = typeof raw.privacy === "string" ? raw.privacy.toUpperCase() : "PUBLIC";

  return {
    id: String(raw.id ?? ""),
    name: asString(raw.name),
    url: fullUrl,
    description: asString(raw.description),
    privacy: privacyRaw,
    pinCount: asNumber(raw.pin_count) ?? 0,
    ...(asNumber(raw.follower_count) !== undefined ? { followerCount: asNumber(raw.follower_count) } : {}),
    ...(asNumber(raw.section_count) !== undefined ? { sectionCount: asNumber(raw.section_count) } : {}),
    ...(typeof coverImages === "string" ? { coverImageUrl: coverImages } : {}),
    ...(ownerRaw
      ? {
          owner: {
            id: ownerRaw.id ? String(ownerRaw.id) : undefined,
            username: asString(ownerRaw.username) || undefined,
            fullName: asString(ownerRaw.full_name) || undefined,
          },
        }
      : {}),
    ...(typeof raw.created_at === "string" ? { createdAt: raw.created_at } : {}),
    ...(includeRaw ? { raw } : {}),
  };
}

export function normalizeBoardSection(rawObj: unknown, includeRaw = false): BoardSection | null {
  if (!rawObj || typeof rawObj !== "object") return null;
  const raw = rawObj as Record<string, unknown>;
  if (!raw.id && !raw.title) return null;

  const previewPins = Array.isArray(raw.preview_pins) ? raw.preview_pins : [];
  const previewImages = previewPins
    .map((p) => {
      const imgs = (p as Record<string, unknown>)?.images as Record<string, { url?: string }> | undefined;
      return imgs?.["236x"]?.url ?? imgs?.orig?.url;
    })
    .filter((u): u is string => typeof u === "string");

  return {
    id: String(raw.id ?? ""),
    title: asString(raw.title),
    slug: asString(raw.slug),
    pinCount: asNumber(raw.pin_count) ?? 0,
    ...(previewImages.length > 0 ? { previewImages } : {}),
    ...(includeRaw ? { raw } : {}),
  };
}

export function normalizeUser(rawObj: unknown, includeRaw = false): UserProfile | null {
  if (!rawObj || typeof rawObj !== "object") return null;
  const raw = rawObj as Record<string, unknown>;
  const username = asString(raw.username);
  if (!username && !raw.id) return null;

  return {
    id: String(raw.id ?? ""),
    username,
    fullName: asString(raw.full_name) || username,
    url: username ? `https://www.pinterest.com/${username}/` : "",
    bio: asString(raw.about),
    ...(asString(raw.website_url) ? { websiteUrl: asString(raw.website_url) } : {}),
    ...(asString(raw.location) ? { location: asString(raw.location) } : {}),
    ...(asString(raw.image_xlarge_url || raw.image_large_url || raw.image_medium_url)
      ? { avatarUrl: asString(raw.image_xlarge_url || raw.image_large_url || raw.image_medium_url) }
      : {}),
    followerCount: asNumber(raw.follower_count) ?? 0,
    followingCount: asNumber(raw.following_count) ?? 0,
    pinCount: asNumber(raw.pin_count) ?? 0,
    boardCount: asNumber(raw.board_count) ?? 0,
    ...(asNumber(raw.monthly_views) !== undefined ? { monthlyViews: asNumber(raw.monthly_views) } : {}),
    ...(typeof raw.is_verified_merchant === "boolean" ? { isVerifiedMerchant: raw.is_verified_merchant } : {}),
    ...(typeof raw.explicitly_followed_by_me === "boolean"
      ? { isFollowing: raw.explicitly_followed_by_me }
      : {}),
    ...(includeRaw ? { raw } : {}),
  };
}

export function normalizeComment(rawObj: unknown): PinComment | null {
  if (!rawObj || typeof rawObj !== "object") return null;
  const raw = rawObj as Record<string, unknown>;
  const authorRaw = (raw.author ?? raw.commenter) as Record<string, unknown> | undefined;
  return {
    id: String(raw.id ?? ""),
    text: asString(raw.text),
    ...(typeof raw.created_at === "string" ? { createdAt: raw.created_at } : {}),
    ...(authorRaw
      ? {
          author: {
            id: authorRaw.id ? String(authorRaw.id) : undefined,
            username: asString(authorRaw.username) || undefined,
            fullName: asString(authorRaw.full_name) || undefined,
          },
        }
      : {}),
    ...(asNumber(raw.like_count) !== undefined ? { likeCount: asNumber(raw.like_count) } : {}),
  };
}

export function matchesPinFilter(pin: Pin, filter?: SearchFilter): boolean {
  if (!filter) return true;
  if (filter.excludePromoted && pin.isPromoted) return false;
  if (filter.onlyVideos && !pin.isVideo) return false;
  if (filter.excludeVideos && pin.isVideo) return false;
  if (filter.minWidth && (pin.width ?? 0) < filter.minWidth) return false;
  if (filter.minHeight && (pin.height ?? 0) < filter.minHeight) return false;
  if (filter.orientation && filter.orientation !== "any" && pin.orientation !== filter.orientation) {
    return false;
  }
  if (filter.domain) {
    const target = filter.domain.toLowerCase().replace(/^www\./, "");
    const actual = (pin.domain ?? "").toLowerCase().replace(/^www\./, "");
    if (!actual.includes(target)) return false;
  }
  return true;
}

export function pinsToCsv(pins: Pin[]): string {
  const headers = [
    "id",
    "title",
    "description",
    "url",
    "imageUrl",
    "width",
    "height",
    "orientation",
    "isVideo",
    "videoUrl",
    "dominantColor",
    "domain",
    "link",
    "pinner",
    "board",
    "repinCount",
  ];

  const escape = (v: unknown): string => {
    const s = v === undefined || v === null ? "" : String(v);
    if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows = [headers.join(",")];
  for (const p of pins) {
    rows.push(
      [
        p.id,
        p.title,
        p.description,
        p.url,
        p.imageUrl,
        p.width,
        p.height,
        p.orientation,
        p.isVideo,
        p.video?.url,
        p.dominantColor,
        p.domain,
        p.link,
        p.pinner?.username,
        p.board?.name,
        p.repinCount,
      ]
        .map(escape)
        .join(",")
    );
  }
  return rows.join("\n");
}

export function pinsToMarkdown(title: string, pins: Pin[]): string {
  const lines: string[] = [
    `# ${title}`,
    "",
    `_Exported ${pins.length} pins on ${new Date().toISOString()}_`,
    "",
  ];
  for (let i = 0; i < pins.length; i++) {
    const p = pins[i];
    const heading = p.title || p.altText || `Pin ${p.id}`;
    lines.push(`## ${i + 1}. ${heading}`);
    if (p.imageUrl) {
      lines.push(`![${heading.replace(/[\[\]]/g, "")}](${p.imageUrl})`);
    }
    const meta: string[] = [];
    meta.push(`[Open on Pinterest](${p.url})`);
    if (p.link) meta.push(`[Source](${p.link})`);
    if (p.width && p.height) meta.push(`${p.width}×${p.height}`);
    if (p.dominantColor) meta.push(`Color: \`${p.dominantColor}\``);
    if (p.pinner?.username) meta.push(`By @${p.pinner.username}`);
    if (p.isVideo) meta.push(`Video`);
    lines.push(meta.join(" · "));
    if (p.description) {
      lines.push("", `> ${p.description.replace(/\n+/g, " ")}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
