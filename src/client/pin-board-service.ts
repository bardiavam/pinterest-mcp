import fs from "node:fs";
import path from "node:path";
import type {
  Board,
  BoardSection,
  BulkOperationResult,
  PaginatedResult,
  Pin,
  PinComment,
  UserProfile,
} from "../types.js";
import {
  normalizeBoard,
  normalizeBoardSection,
  normalizeComment,
  normalizePin,
  normalizeUser,
} from "../utils/normalizers.js";
import { mapConcurrent } from "../utils/rate-limiter.js";
import {
  PINTEREST_BASE_URL,
  PinterestApiError,
  type PinterestTransport,
} from "./http-transport.js";
import { extractPinId } from "./search-service.js";

export class PinBoardUserService {
  constructor(private readonly transport: PinterestTransport) {}

  // ---------------------------------------------------------------------------
  // Users & Profile
  // ---------------------------------------------------------------------------

  public async getMyProfile(includeRaw = false): Promise<UserProfile> {
    this.transport.requireAuth("read your profile");

    const settingsRes = await this.transport.getResource<Record<string, unknown>>(
      "UserSettingsResource",
      "/settings/",
      {},
      "www/settings.js"
    );
    const username =
      (typeof settingsRes.data?.username === "string" && settingsRes.data.username) ||
      this.transport.cachedUsername;

    if (!username) {
      const fallback = normalizeUser(settingsRes.data, includeRaw);
      if (fallback) {
        this.transport.setCachedIdentity({
          username: fallback.username,
          userId: fallback.id,
          fullName: fallback.fullName,
        });
        return fallback;
      }
      throw new PinterestApiError(
        "Could not resolve logged-in username. Your session cookies may have expired — re-login with auth_login_browser or auth_import_cookies.",
        { status: 401, resource: "UserSettingsResource" }
      );
    }

    const profile = await this.getUserProfile(username, includeRaw);
    this.transport.setCachedIdentity({
      username: profile.username,
      userId: profile.id,
      fullName: profile.fullName,
    });
    return profile;
  }

  public async getUserProfile(usernameInput: string, includeRaw = false): Promise<UserProfile> {
    const username = extractUsername(usernameInput);
    const fieldSetKey = this.transport.isAuthenticated ? "profile" : "unauth_profile";
    const res = await this.transport.getResource<Record<string, unknown>>(
      "UserResource",
      `/${username}/`,
      { username, field_set_key: fieldSetKey },
      "www/[username].js"
    );
    const user = normalizeUser(res.data, includeRaw);
    if (!user) {
      throw new PinterestApiError(`User '${username}' not found.`, {
        status: 404,
        resource: "UserResource",
      });
    }
    return user;
  }

  public async getUserPins(options: {
    username: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Pin>> {
    const username = extractUsername(options.username);
    const limit = Math.max(1, Math.min(options.limit ?? 25, 200));
    const items: Pin[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 10 && items.length < limit; page++) {
      const res = await this.transport.getResource<unknown[]>(
        "UserPinsResource",
        `/${username}/pins/`,
        {
          username,
          field_set_key: "grid_item",
          page_size: Math.min(25, limit),
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/[username]/pins.js"
      );

      const list = Array.isArray(res.data) ? res.data : [];
      for (const raw of list) {
        const pin = normalizePin(raw, options.includeRaw);
        if (!pin || seen.has(pin.id)) continue;
        seen.add(pin.id);
        totalFetched++;
        items.push(pin);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || list.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async followUser(
    usernameOrId: string,
    follow: boolean
  ): Promise<{ userId: string; followed: boolean }> {
    this.transport.requireAuth(follow ? "follow a user" : "unfollow a user");
    let userId = usernameOrId.trim();
    if (!/^\d+$/.test(userId)) {
      const profile = await this.getUserProfile(userId);
      userId = profile.id;
    }

    await this.transport.postResource(
      "UserFollowResource",
      follow ? "create" : "delete",
      "/",
      { user_id: userId },
      "www/[username].js"
    );
    return { userId, followed: follow };
  }

  // ---------------------------------------------------------------------------
  // Pins
  // ---------------------------------------------------------------------------

  public async getPin(pinIdOrUrl: string, includeRaw = false): Promise<Pin> {
    const pinId = extractPinId(pinIdOrUrl);
    const fieldSetKey = this.transport.isAuthenticated
      ? "auth_web_main_pin"
      : "unauth_react_main_pin";

    try {
      const res = await this.transport.getResource<Record<string, unknown>>(
        "PinResource",
        `/pin/${pinId}/`,
        { id: pinId, field_set_key: fieldSetKey },
        "www/pin/[id].js"
      );
      const pin = normalizePin(res.data, includeRaw);
      if (!pin) {
        throw new PinterestApiError(`Pin '${pinId}' not found.`, {
          status: 404,
          resource: "PinResource",
        });
      }
      return pin;
    } catch (err) {
      if (err instanceof PinterestApiError && err.status === 404 && pinId.startsWith("e1_")) {
        throw new PinterestApiError(
          `Pinterest does not resolve opaque guest IDs (${pinId}) via PinResource. Log in with your account (auth_login_browser or auth_import_cookies) to receive numeric Pin IDs, or pass a numeric Pin ID.`,
          { status: 404, resource: "PinResource", code: "OPAQUE_GUEST_ID" }
        );
      }
      throw err;
    }
  }

  public async savePin(options: {
    pinId: string;
    boardId: string;
    sectionId?: string;
    description?: string;
    title?: string;
    link?: string;
  }): Promise<Pin> {
    this.transport.requireAuth("save (repin) a pin to a board");
    const pinId = extractPinId(options.pinId);

    const payload: Record<string, unknown> = {
      pin_id: pinId,
      board_id: options.boardId,
      is_buyable_pin: false,
      ...(options.sectionId ? { section: options.sectionId } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(options.link !== undefined ? { link: options.link } : {}),
    };

    const res = await this.transport.postResource<Record<string, unknown>>(
      "RepinResource",
      "create",
      `/pin/${pinId}/`,
      payload,
      "www/pin/[id].js"
    );

    const saved = normalizePin(res.data);
    return (
      saved ?? {
        id: pinId,
        url: `https://www.pinterest.com/pin/${pinId}/`,
        title: options.title ?? "",
        description: options.description ?? "",
        isVideo: false,
        isPromoted: false,
      }
    );
  }

  public async bulkSavePins(options: {
    pinIds: string[];
    boardId: string;
    sectionId?: string;
    concurrency?: number;
  }): Promise<BulkOperationResult<Pin>> {
    this.transport.requireAuth("bulk save pins");
    const ids = Array.from(new Set(options.pinIds.map(extractPinId).filter(Boolean)));
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 5));

    const results = await mapConcurrent(ids, concurrency, async (id) => {
      try {
        const pin = await this.savePin({
          pinId: id,
          boardId: options.boardId,
          sectionId: options.sectionId,
        });
        return { id, ok: true, data: pin };
      } catch (err) {
        return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    const succeeded = results.filter((r) => r.ok).length;
    return {
      total: ids.length,
      succeeded,
      failed: ids.length - succeeded,
      results,
    };
  }

  public async uploadImageFile(filePath: string): Promise<string> {
    this.transport.requireAuth("upload an image to Pinterest");
    await this.transport.ensureBootstrapped();

    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Image file does not exist: ${absPath}`);
    }
    const buf = fs.readFileSync(absPath);
    const filename = path.basename(absPath);
    const ext = path.extname(filename).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".gif"
            ? "image/gif"
            : "image/jpeg";

    const form = new FormData();
    form.append("img", new Blob([buf], { type: mime }), filename);

    const headers = this.transport.buildResourceHeaders("/pin-builder/", "www/pin-builder.js");
    delete headers["Content-Type"];

    const res = await this.transport.fetchFn(`${PINTEREST_BASE_URL}/upload-image/`, {
      method: "POST",
      headers,
      body: form,
    });

    const json = (await res.json()) as { success?: boolean; image_url?: string; message?: string };
    if (!res.ok || !json.image_url) {
      throw new PinterestApiError(
        json.message ?? `Image upload failed (${res.status})`,
        { status: res.status, resource: "upload-image", details: json }
      );
    }
    return json.image_url;
  }

  public async createPin(options: {
    boardId: string;
    title: string;
    description?: string;
    link?: string;
    altText?: string;
    imageUrl?: string;
    imagePath?: string;
    sectionId?: string;
  }): Promise<Pin> {
    this.transport.requireAuth("create a pin");

    let resolvedImageUrl = options.imageUrl;
    if (!resolvedImageUrl && options.imagePath) {
      resolvedImageUrl = await this.uploadImageFile(options.imagePath);
    }
    if (!resolvedImageUrl) {
      throw new Error("Provide either imageUrl or imagePath to create a pin.");
    }

    const res = await this.transport.postResource<Record<string, unknown>>(
      "PinResource",
      "create",
      "/pin-builder/",
      {
        board_id: options.boardId,
        title: options.title,
        description: options.description ?? "",
        link: options.link ?? "",
        alt_text: options.altText ?? "",
        image_url: resolvedImageUrl,
        method: options.imagePath ? "uploaded" : "scraped",
        ...(options.sectionId ? { section: options.sectionId } : {}),
      },
      "www/pin-builder.js"
    );

    const pin = normalizePin(res.data);
    if (!pin) {
      throw new PinterestApiError("Pin was submitted but Pinterest returned an unexpected payload.", {
        status: 500,
        resource: "PinResource/create",
        details: res.data,
      });
    }
    return pin;
  }

  public async editPin(options: {
    pinId: string;
    boardId?: string;
    sectionId?: string;
    title?: string;
    description?: string;
    link?: string;
    altText?: string;
  }): Promise<Pin> {
    this.transport.requireAuth("edit a pin");
    const pinId = extractPinId(options.pinId);

    const payload: Record<string, unknown> = {
      id: pinId,
      ...(options.boardId !== undefined ? { board_id: options.boardId } : {}),
      ...(options.sectionId !== undefined ? { board_section_id: options.sectionId } : {}),
      ...(options.title !== undefined ? { title: options.title } : {}),
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.link !== undefined ? { link: options.link } : {}),
      ...(options.altText !== undefined ? { alt_text: options.altText } : {}),
    };

    const res = await this.transport.postResource<Record<string, unknown>>(
      "PinResource",
      "update",
      `/pin/${pinId}/`,
      payload,
      "www/pin/[id].js"
    );

    return (
      normalizePin(res.data) ?? {
        id: pinId,
        url: `https://www.pinterest.com/pin/${pinId}/`,
        title: options.title ?? "",
        description: options.description ?? "",
        isVideo: false,
        isPromoted: false,
      }
    );
  }

  public async deletePin(pinIdOrUrl: string): Promise<{ pinId: string; deleted: boolean }> {
    this.transport.requireAuth("delete a pin");
    const pinId = extractPinId(pinIdOrUrl);
    await this.transport.postResource(
      "PinResource",
      "delete",
      `/pin/${pinId}/`,
      { id: pinId },
      "www/pin/[id].js"
    );
    return { pinId, deleted: true };
  }

  public async reactPin(options: {
    pinId: string;
    reactionType?: number;
    remove?: boolean;
  }): Promise<{ pinId: string; reacted: boolean; reactionType: number }> {
    this.transport.requireAuth("react to a pin");
    const pinId = extractPinId(options.pinId);
    const reactionType = options.reactionType ?? 1; // 1 = Love/Heart
    await this.transport.postResource(
      "AggregatedPinReactionResource",
      options.remove ? "delete" : "create",
      `/pin/${pinId}/`,
      { pin_id: pinId, reaction_type: reactionType },
      "www/pin/[id].js"
    );
    return { pinId, reacted: !options.remove, reactionType };
  }

  public async getPinComments(options: {
    pinId: string;
    limit?: number;
    bookmark?: string;
  }): Promise<PaginatedResult<PinComment>> {
    const pinId = extractPinId(options.pinId);
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));

    const res = await this.transport.getResource<unknown[]>(
      "AggregatedCommentFeedResource",
      `/pin/${pinId}/`,
      {
        objectId: pinId,
        page_size: limit,
        ...(options.bookmark ? { bookmarks: [options.bookmark] } : {}),
      },
      "www/pin/[id].js"
    );

    const list = Array.isArray(res.data) ? res.data : [];
    const items = list
      .map(normalizeComment)
      .filter((c): c is PinComment => c !== null)
      .slice(0, limit);

    return {
      items,
      bookmark: res.bookmark,
      hasMore: Boolean(res.bookmark),
      totalFetched: items.length,
    };
  }

  public async addPinComment(pinIdOrUrl: string, text: string): Promise<PinComment> {
    this.transport.requireAuth("comment on a pin");
    const pinId = extractPinId(pinIdOrUrl);
    const trimmed = text.trim();
    if (!trimmed) throw new Error("Comment text cannot be empty.");

    const res = await this.transport.postResource<Record<string, unknown>>(
      "AggregatedCommentResource",
      "create",
      `/pin/${pinId}/`,
      { objectId: pinId, text: trimmed },
      "www/pin/[id].js"
    );

    return (
      normalizeComment(res.data) ?? {
        id: "",
        text: trimmed,
        createdAt: new Date().toISOString(),
      }
    );
  }

  // ---------------------------------------------------------------------------
  // Boards & Sections
  // ---------------------------------------------------------------------------

  public async getMyBoards(options: {
    limit?: number;
    includeRaw?: boolean;
  } = {}): Promise<PaginatedResult<Board>> {
    this.transport.requireAuth("list your boards");
    const username = this.transport.cachedUsername ?? (await this.getMyProfile()).username;
    return this.getUserBoards({
      username,
      limit: options.limit ?? 100,
      includeRaw: options.includeRaw,
    });
  }

  public async getUserBoards(options: {
    username: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Board>> {
    const username = extractUsername(options.username);
    const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
    const items: Board[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 10 && items.length < limit; page++) {
      const res = await this.transport.getResource<unknown[]>(
        "BoardsResource",
        `/${username}/`,
        {
          username,
          field_set_key: "profile_grid_item",
          page_size: Math.min(25, limit),
          filter: "all",
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/[username].js"
      );

      const list = Array.isArray(res.data) ? res.data : [];
      for (const raw of list) {
        const board = normalizeBoard(raw, options.includeRaw);
        if (!board || seen.has(board.id)) continue;
        seen.add(board.id);
        totalFetched++;
        items.push(board);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || list.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async getBoard(boardRef: string, includeRaw = false): Promise<Board> {
    const parsed = parseBoardRef(boardRef);
    const sourceUrl = parsed.slug ? `/${parsed.username}/${parsed.slug}/` : "/";
    const reqOptions: Record<string, unknown> = parsed.boardId
      ? { board_id: parsed.boardId, field_set_key: "detailed" }
      : { username: parsed.username, slug: parsed.slug, field_set_key: "detailed" };

    const res = await this.transport.getResource<Record<string, unknown>>(
      "BoardResource",
      sourceUrl,
      reqOptions,
      "www/[username]/[slug].js"
    );

    const board = normalizeBoard(res.data, includeRaw);
    if (!board) {
      throw new PinterestApiError(`Board '${boardRef}' not found.`, {
        status: 404,
        resource: "BoardResource",
      });
    }
    return board;
  }

  public async getBoardPins(options: {
    boardRef: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Pin>> {
    const parsed = parseBoardRef(options.boardRef);
    let boardId = parsed.boardId;
    let boardUrl = parsed.slug ? `/${parsed.username}/${parsed.slug}/` : "";

    if (!boardId) {
      const board = await this.getBoard(options.boardRef);
      boardId = board.id;
      boardUrl = board.url.replace(PINTEREST_BASE_URL, "") || "/";
    }

    const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
    const items: Pin[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 25 && items.length < limit; page++) {
      const res = await this.transport.getResource<unknown[]>(
        "BoardFeedResource",
        boardUrl || "/",
        {
          board_id: boardId,
          board_url: boardUrl || undefined,
          page_size: Math.min(25, limit),
          field_set_key: "react_grid_pin",
          layout: "default",
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/[username]/[slug].js"
      );

      const list = Array.isArray(res.data) ? res.data : [];
      for (const raw of list) {
        const pin = normalizePin(raw, options.includeRaw);
        if (!pin || seen.has(pin.id)) continue;
        seen.add(pin.id);
        totalFetched++;
        items.push(pin);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || list.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async createBoard(options: {
    name: string;
    description?: string;
    privacy?: "PUBLIC" | "SECRET";
    category?: string;
  }): Promise<Board> {
    this.transport.requireAuth("create a board");
    const privacy = (options.privacy ?? "PUBLIC").toLowerCase();

    const res = await this.transport.postResource<Record<string, unknown>>(
      "BoardResource",
      "create",
      "/",
      {
        name: options.name,
        description: options.description ?? "",
        privacy,
        category: options.category ?? "other",
        layout: "default",
      },
      "www/[username].js"
    );

    const board = normalizeBoard(res.data);
    if (!board) {
      throw new PinterestApiError("Board creation returned unexpected response.", {
        status: 500,
        resource: "BoardResource/create",
        details: res.data,
      });
    }
    return board;
  }

  public async editBoard(options: {
    boardId: string;
    name?: string;
    description?: string;
    privacy?: "PUBLIC" | "SECRET";
  }): Promise<Board> {
    this.transport.requireAuth("edit a board");
    const res = await this.transport.postResource<Record<string, unknown>>(
      "BoardResource",
      "update",
      "/",
      {
        board_id: options.boardId,
        ...(options.name !== undefined ? { name: options.name } : {}),
        ...(options.description !== undefined ? { description: options.description } : {}),
        ...(options.privacy !== undefined ? { privacy: options.privacy.toLowerCase() } : {}),
      },
      "www/[username]/[slug].js"
    );
    return (
      normalizeBoard(res.data) ?? {
        id: options.boardId,
        name: options.name ?? "",
        url: "",
        description: options.description ?? "",
        privacy: options.privacy ?? "PUBLIC",
        pinCount: 0,
      }
    );
  }

  public async deleteBoard(boardId: string): Promise<{ boardId: string; deleted: boolean }> {
    this.transport.requireAuth("delete a board");
    await this.transport.postResource(
      "BoardResource",
      "delete",
      "/",
      { board_id: boardId },
      "www/[username]/[slug].js"
    );
    return { boardId, deleted: true };
  }

  public async getBoardSections(boardRef: string, includeRaw = false): Promise<BoardSection[]> {
    const parsed = parseBoardRef(boardRef);
    const boardId = parsed.boardId ?? (await this.getBoard(boardRef)).id;

    const res = await this.transport.getResource<unknown[]>(
      "BoardSectionsResource",
      "/",
      { board_id: boardId },
      "www/[username]/[slug].js"
    );

    const list = Array.isArray(res.data) ? res.data : [];
    return list
      .map((s) => normalizeBoardSection(s, includeRaw))
      .filter((s): s is BoardSection => s !== null);
  }

  public async createBoardSection(boardId: string, title: string): Promise<BoardSection> {
    this.transport.requireAuth("create a board section");
    const res = await this.transport.postResource<Record<string, unknown>>(
      "BoardSectionResource",
      "create",
      "/",
      { board_id: boardId, initial_pins: [], name: title },
      "www/[username]/[slug].js"
    );
    return (
      normalizeBoardSection(res.data) ?? {
        id: "",
        title,
        slug: "",
        pinCount: 0,
      }
    );
  }

  public async getSectionPins(options: {
    sectionId: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Pin>> {
    const limit = Math.max(1, Math.min(options.limit ?? 50, 250));
    const items: Pin[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 12 && items.length < limit; page++) {
      const res = await this.transport.getResource<unknown[]>(
        "BoardSectionPinsResource",
        "/",
        {
          section_id: options.sectionId,
          page_size: Math.min(25, limit),
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/[username]/[slug]/[section_slug].js"
      );

      const list = Array.isArray(res.data) ? res.data : [];
      for (const raw of list) {
        const pin = normalizePin(raw, options.includeRaw);
        if (!pin || seen.has(pin.id)) continue;
        seen.add(pin.id);
        totalFetched++;
        items.push(pin);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || list.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async bulkMovePins(options: {
    pinIds: string[];
    targetBoardId: string;
    targetSectionId?: string;
    concurrency?: number;
  }): Promise<BulkOperationResult<Pin>> {
    this.transport.requireAuth("bulk move pins");
    const ids = Array.from(new Set(options.pinIds.map(extractPinId).filter(Boolean)));
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 5));

    const results = await mapConcurrent(ids, concurrency, async (id) => {
      try {
        const pin = await this.editPin({
          pinId: id,
          boardId: options.targetBoardId,
          sectionId: options.targetSectionId,
        });
        return { id, ok: true, data: pin };
      } catch (err) {
        return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    });

    const succeeded = results.filter((r) => r.ok).length;
    return { total: ids.length, succeeded, failed: ids.length - succeeded, results };
  }
}

export function extractUsername(input: string): string {
  const trimmed = input.trim().replace(/^@/, "");
  const urlMatch = trimmed.match(/pinterest\.[^/]+\/([^/?#]+)/i);
  return (urlMatch ? urlMatch[1] : trimmed).replace(/^\/+|\/+$/g, "");
}

export function parseBoardRef(input: string): {
  boardId?: string;
  username?: string;
  slug?: string;
} {
  const trimmed = input.trim();
  if (/^\d+$/.test(trimmed)) {
    return { boardId: trimmed };
  }
  const urlPath = trimmed
    .replace(/^https?:\/\/(?:www\.)?pinterest\.[^/]+/i, "")
    .replace(/^\/+|\/+$/g, "");
  const parts = urlPath.split("/").filter(Boolean);
  if (parts.length >= 2) {
    return { username: parts[0], slug: parts[1] };
  }
  return { boardId: trimmed };
}
