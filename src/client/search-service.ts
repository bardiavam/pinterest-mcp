import type {
  Board,
  BulkSearchReport,
  PaginatedResult,
  Pin,
  SearchFilter,
  TrendAnalysisReport,
  UserProfile,
} from "../types.js";
import {
  matchesPinFilter,
  normalizeBoard,
  normalizePin,
  normalizeUser,
} from "../utils/normalizers.js";
import { mapConcurrent } from "../utils/rate-limiter.js";
import { PinterestApiError, type PinterestTransport } from "./http-transport.js";
import type { MediaService } from "./media-service.js";

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "your", "you", "are", "was",
  "have", "has", "not", "but", "all", "can", "out", "about", "more", "how", "what",
  "when", "where", "who", "why", "into", "over", "best", "top", "new", "pin", "pins",
  "ideas", "idea", "inspiration", "pinterest", "http", "https", "www", "com",
]);

export interface SearchPinsOptions {
  query: string;
  limit?: number;
  bookmark?: string;
  filter?: SearchFilter;
  includeRaw?: boolean;
}

export interface BulkSearchOptions {
  queries: string[];
  perQueryLimit?: number;
  maxTotalPins?: number;
  concurrency?: number;
  deduplicate?: boolean;
  filter?: SearchFilter;
  includeRaw?: boolean;
  exportPath?: string;
  exportFormat?: "json" | "csv" | "markdown";
  downloadDir?: string;
}

export class SearchService {
  constructor(
    private readonly transport: PinterestTransport,
    private readonly media: MediaService
  ) {}

  public async searchPins(options: SearchPinsOptions): Promise<PaginatedResult<Pin>> {
    const query = options.query.trim();
    if (!query) throw new Error("Search query cannot be empty.");

    const limit = Math.max(1, Math.min(options.limit ?? 25, 250));
    const seen = new Set<string>();
    const collected: Pin[] = [];
    let currentBookmark = options.bookmark;
    let totalFetched = 0;
    const maxPages = Math.min(15, Math.ceil(limit / 15) + 4);

    for (let page = 0; page < maxPages && collected.length < limit; page++) {
      const pageSize = Math.min(50, Math.max(25, limit - collected.length));
      const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`;
      const reqOptions: Record<string, unknown> = {
        query,
        scope: "pins",
        page_size: pageSize,
        rs: "typed",
        redux_normalize_feed: true,
        ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
      };

      const res = await this.transport.getResource<{ results?: unknown[] }>(
        "BaseSearchResource",
        sourceUrl,
        reqOptions,
        "www/search/[scope].js"
      );

      const rawResults = Array.isArray(res.data?.results)
        ? res.data.results
        : Array.isArray(res.data)
          ? (res.data as unknown[])
          : [];

      let addedThisPage = 0;
      for (const item of rawResults) {
        const pin = normalizePin(item, options.includeRaw);
        if (!pin) continue;
        totalFetched++;
        if (seen.has(pin.id)) continue;
        seen.add(pin.id);
        if (!matchesPinFilter(pin, options.filter)) continue;
        collected.push(pin);
        addedThisPage++;
        if (collected.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || rawResults.length === 0 || (addedThisPage === 0 && page >= 3)) {
        break;
      }
    }

    return {
      items: collected,
      bookmark: currentBookmark,
      hasMore: Boolean(currentBookmark),
      totalFetched,
    };
  }

  public async bulkSearchPins(options: BulkSearchOptions): Promise<BulkSearchReport> {
    const startMs = Date.now();
    const cleanedQueries = Array.from(
      new Set(options.queries.map((q) => q.trim()).filter(Boolean))
    );
    if (cleanedQueries.length === 0) {
      throw new Error("Provide at least one non-empty query for bulk search.");
    }

    const perQueryLimit = Math.max(1, Math.min(options.perQueryLimit ?? 25, 150));
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 3, 6));
    const deduplicate = options.deduplicate ?? true;
    const maxTotal = options.maxTotalPins ?? perQueryLimit * cleanedQueries.length;

    const queryRuns = await mapConcurrent(cleanedQueries, concurrency, async (query) => {
      try {
        const res = await this.searchPins({
          query,
          limit: perQueryLimit,
          filter: options.filter,
          includeRaw: options.includeRaw,
        });
        return {
          query,
          fetchedCount: res.totalFetched,
          matchedCount: res.items.length,
          bookmark: res.bookmark,
          pins: res.items,
          error: undefined as string | undefined,
        };
      } catch (err) {
        return {
          query,
          fetchedCount: 0,
          matchedCount: 0,
          bookmark: undefined,
          pins: [] as Pin[],
          error: err instanceof Error ? err.message : String(err),
        };
      }
    });

    const globalSeen = new Set<string>();
    const allPins: Pin[] = [];
    let duplicatesRemoved = 0;

    const perQuerySummary = queryRuns.map((run) => {
      let uniqueAddedCount = 0;
      for (const pin of run.pins) {
        if (allPins.length >= maxTotal) break;
        const dedupKey = pin.imageUrl || pin.id;
        if (deduplicate && (globalSeen.has(pin.id) || globalSeen.has(dedupKey))) {
          duplicatesRemoved++;
          continue;
        }
        globalSeen.add(pin.id);
        globalSeen.add(dedupKey);
        allPins.push(pin);
        uniqueAddedCount++;
      }
      return {
        query: run.query,
        fetchedCount: run.fetchedCount,
        matchedCount: run.matchedCount,
        uniqueAddedCount,
        ...(run.bookmark ? { bookmark: run.bookmark } : {}),
        ...(run.error ? { error: run.error } : {}),
      };
    });

    let exportPath: string | undefined;
    if (options.exportPath) {
      const fmt = options.exportFormat ?? inferExportFormat(options.exportPath);
      const exp = this.media.exportPinsToFile(
        allPins,
        options.exportPath,
        fmt,
        `Bulk Search: ${cleanedQueries.join(", ")}`,
        { queries: cleanedQueries }
      );
      exportPath = exp.outputPath;
    }

    let downloadDir: string | undefined;
    if (options.downloadDir && allPins.length > 0) {
      const dl = await this.media.bulkDownloadPins(allPins, options.downloadDir);
      downloadDir = dl.outputDir;
    }

    const failedQueries = queryRuns.filter((r) => r.error).length;
    return {
      queries: cleanedQueries,
      totalQueries: cleanedQueries.length,
      succeededQueries: cleanedQueries.length - failedQueries,
      failedQueries,
      totalUniquePins: allPins.length,
      duplicatesRemoved,
      durationMs: Date.now() - startMs,
      perQuery: perQuerySummary,
      pins: allPins,
      ...(exportPath ? { exportPath } : {}),
      ...(downloadDir ? { downloadDir } : {}),
    };
  }

  public async searchBoards(options: {
    query: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Board>> {
    const query = options.query.trim();
    if (!query) throw new Error("Search query cannot be empty.");
    const limit = Math.max(1, Math.min(options.limit ?? 25, 150));

    const items: Board[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 8 && items.length < limit; page++) {
      const sourceUrl = `/search/boards/?q=${encodeURIComponent(query)}`;
      const res = await this.transport.getResource<{ results?: unknown[] }>(
        "BaseSearchResource",
        sourceUrl,
        {
          query,
          scope: "boards",
          page_size: Math.min(50, limit),
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/search/[scope].js"
      );

      const rawResults = Array.isArray(res.data?.results) ? res.data.results : [];
      for (const r of rawResults) {
        const board = normalizeBoard(r, options.includeRaw);
        if (!board || seen.has(board.id)) continue;
        seen.add(board.id);
        totalFetched++;
        items.push(board);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || rawResults.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async searchUsers(options: {
    query: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<UserProfile>> {
    const query = options.query.trim();
    if (!query) throw new Error("Search query cannot be empty.");
    const limit = Math.max(1, Math.min(options.limit ?? 25, 100));

    const items: UserProfile[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 5 && items.length < limit; page++) {
      const sourceUrl = `/search/users/?q=${encodeURIComponent(query)}`;
      const res = await this.transport.getResource<{ results?: unknown[] }>(
        "BaseSearchResource",
        sourceUrl,
        {
          query,
          scope: "users",
          page_size: Math.min(50, limit),
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/search/[scope].js"
      );

      const rawResults = Array.isArray(res.data?.results) ? res.data.results : [];
      for (const r of rawResults) {
        const user = normalizeUser(r, options.includeRaw);
        if (!user || seen.has(user.username || user.id)) continue;
        seen.add(user.username || user.id);
        totalFetched++;
        items.push(user);
        if (items.length >= limit) break;
      }

      currentBookmark = res.bookmark;
      if (!currentBookmark || rawResults.length === 0) break;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async getSearchSuggestions(term: string, count = 12): Promise<string[]> {
    const cleaned = term.trim();
    if (!cleaned) throw new Error("Term cannot be empty.");

    const res = await this.transport.getResource<{ items?: Array<Record<string, unknown>> }>(
      "AdvancedTypeaheadResource",
      "/",
      { term: cleaned, count: Math.max(1, Math.min(count, 25)), pin_scope: "pins" },
      "www/index.js"
    );

    const rawItems = Array.isArray(res.data?.items)
      ? res.data.items
      : Array.isArray(res.data)
        ? (res.data as Array<Record<string, unknown>>)
        : [];

    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of rawItems) {
      const label =
        (typeof item.label === "string" && item.label) ||
        (typeof item.query === "string" && item.query) ||
        "";
      const normalized = label.trim();
      if (normalized && !seen.has(normalized.toLowerCase())) {
        seen.add(normalized.toLowerCase());
        out.push(normalized);
      }
    }
    return out;
  }

  public async getHomeFeed(options: {
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  } = {}): Promise<PaginatedResult<Pin>> {
    this.transport.requireAuth("fetch your personalized home feed");
    const limit = Math.max(1, Math.min(options.limit ?? 25, 150));
    const items: Pin[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    for (let page = 0; page < 8 && items.length < limit; page++) {
      const res = await this.transport.getResource<unknown[]>(
        "UserHomefeedResource",
        "/",
        {
          page_size: Math.min(25, limit),
          field_set_key: "hf_grid_partner",
          in_nux: false,
          ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
        },
        "www/index.js"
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

  public async getRelatedPins(options: {
    pinId: string;
    limit?: number;
    bookmark?: string;
    includeRaw?: boolean;
  }): Promise<PaginatedResult<Pin>> {
    const pinId = extractPinId(options.pinId);
    const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
    const items: Pin[] = [];
    const seen = new Set<string>();
    let currentBookmark = options.bookmark;
    let totalFetched = 0;

    try {
      for (let page = 0; page < 5 && items.length < limit; page++) {
        const res = await this.transport.getResource<unknown[]>(
          "RelatedModulesResource",
          `/pin/${pinId}/`,
          {
            pin_id: pinId,
            context_pin_ids: [],
            page_size: Math.min(25, limit),
            search_query: "",
            source: "deep_linking",
            top_level_source: "deep_linking",
            top_level_source_filter: "client_rack",
            rs: "deep_linking",
            ...(currentBookmark ? { bookmarks: [currentBookmark] } : {}),
          },
          "www/pin/[id].js"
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
    } catch (err) {
      if (err instanceof PinterestApiError && err.status === 404 && pinId.startsWith("e1_")) {
        throw new PinterestApiError(
          `Pinterest hides related pins for guest opaque IDs (${pinId}). Log in with your own account (auth_login_browser or auth_import_cookies) so searches return numeric Pin IDs, or pass a numeric Pin ID from a pin URL.`,
          { status: 404, resource: "RelatedModulesResource", code: "OPAQUE_GUEST_ID" }
        );
      }
      throw err;
    }

    return { items, bookmark: currentBookmark, hasMore: Boolean(currentBookmark), totalFetched };
  }

  public async analyzeSearchTrends(options: {
    queries: string[];
    perQueryLimit?: number;
    filter?: SearchFilter;
  }): Promise<TrendAnalysisReport> {
    const bulk = await this.bulkSearchPins({
      queries: options.queries,
      perQueryLimit: options.perQueryLimit ?? 30,
      filter: options.filter,
      deduplicate: true,
    });

    const orientations: TrendAnalysisReport["orientations"] = {
      portrait: 0,
      landscape: 0,
      square: 0,
      unknown: 0,
    };
    const domainCounts = new Map<string, number>();
    const colorCounts = new Map<string, number>();
    const creatorCounts = new Map<string, number>();
    const wordCounts = new Map<string, number>();

    let videoCount = 0;
    let widthSum = 0;
    let heightSum = 0;
    let dimCount = 0;

    for (const pin of bulk.pins) {
      if (pin.isVideo) videoCount++;
      orientations[pin.orientation ?? "unknown"]++;

      if (pin.width && pin.height) {
        widthSum += pin.width;
        heightSum += pin.height;
        dimCount++;
      }

      if (pin.domain && pin.domain !== "Uploaded by user") {
        domainCounts.set(pin.domain, (domainCounts.get(pin.domain) ?? 0) + 1);
      }
      if (pin.dominantColor) {
        const hex = pin.dominantColor.toLowerCase();
        colorCounts.set(hex, (colorCounts.get(hex) ?? 0) + 1);
      }
      if (pin.pinner?.username) {
        creatorCounts.set(pin.pinner.username, (creatorCounts.get(pin.pinner.username) ?? 0) + 1);
      }

      const text = `${pin.title} ${pin.description} ${pin.altText ?? ""}`.toLowerCase();
      const tokens = text.match(/[a-z]{3,}/g) ?? [];
      for (const word of tokens) {
        if (STOP_WORDS.has(word)) continue;
        wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1);
      }
    }

    const total = bulk.pins.length;
    return {
      queries: bulk.queries,
      totalPinsAnalyzed: total,
      videoCount,
      videoRatio: total > 0 ? Number((videoCount / total).toFixed(3)) : 0,
      orientations,
      avgWidth: dimCount > 0 ? Math.round(widthSum / dimCount) : 0,
      avgHeight: dimCount > 0 ? Math.round(heightSum / dimCount) : 0,
      topDomains: topEntries(domainCounts, 12).map(([domain, count]) => ({ domain, count })),
      topColors: topEntries(colorCounts, 12).map(([color, count]) => ({ color, count })),
      topCreators: topEntries(creatorCounts, 12).map(([username, count]) => ({ username, count })),
      topKeywords: topEntries(wordCounts, 20).map(([word, count]) => ({ word, count })),
      samplePins: bulk.pins.slice(0, 8),
    };
  }
}

export function extractPinId(input: string): string {
  const trimmed = input.trim();
  const match = trimmed.match(/\/pin\/([^/?#]+)/i);
  return match ? match[1] : trimmed;
}

function inferExportFormat(filePath: string): "json" | "csv" | "markdown" {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  return "json";
}

function topEntries(map: Map<string, number>, limit: number): Array<[string, number]> {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
}
