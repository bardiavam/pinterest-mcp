import type { BrowserLoginOptions } from "../auth/browser-login.js";
import type { AuthStatus, Board, Pin } from "../types.js";
import {
  PinterestApiError,
  PinterestTransport,
  type PinterestTransportOptions,
} from "./http-transport.js";
import { MediaService, type BulkDownloadReport, type DownloadedMediaItem, type ExportResult } from "./media-service.js";
import { PinBoardUserService } from "./pin-board-service.js";
import { SearchService, type BulkSearchOptions, type SearchPinsOptions } from "./search-service.js";

export { PinterestApiError } from "./http-transport.js";
export type { PinterestTransportOptions } from "./http-transport.js";
export type { BulkSearchOptions, SearchPinsOptions } from "./search-service.js";
export type { BulkDownloadReport, DownloadedMediaItem, ExportResult } from "./media-service.js";

/**
 * Unified, full-featured Pinterest Client powering both the MCP server and CLI.
 */
export class PinterestClient {
  public readonly transport: PinterestTransport;
  public readonly media: MediaService;
  public readonly search: SearchService;
  public readonly content: PinBoardUserService;

  constructor(options: PinterestTransportOptions = {}) {
    this.transport = new PinterestTransport(options);
    this.media = new MediaService(this.transport);
    this.search = new SearchService(this.transport, this.media);
    this.content = new PinBoardUserService(this.transport);
  }

  // --- Auth & Profiles ---
  public getAuthStatus(): AuthStatus {
    return this.transport.getAuthStatus();
  }

  public listProfiles() {
    return this.transport.listProfiles();
  }

  public switchProfile(profile: string): AuthStatus {
    return this.transport.switchProfile(profile);
  }

  public async loginBrowser(options: BrowserLoginOptions & { profile?: string } = {}): Promise<AuthStatus> {
    await this.transport.loginInteractive(options);
    try {
      await this.content.getMyProfile();
    } catch {
      // Session cookies were saved even if profile lookup failed transiently
    }
    return this.transport.getAuthStatus();
  }

  public async importCookies(cookieInput: string, profile?: string): Promise<AuthStatus> {
    this.transport.importCookies(cookieInput, profile);
    if (this.transport.isAuthenticated) {
      try {
        await this.content.getMyProfile();
      } catch {
        // Non-fatal: keep imported cookies so user can inspect status
      }
    }
    return this.transport.getAuthStatus();
  }

  public configureApiV5Token(token: string, profile?: string): AuthStatus {
    return this.transport.configureApiV5Token(token, profile);
  }

  public logout(profile?: string) {
    return this.transport.logout(profile);
  }

  // --- Search & Discovery ---
  public searchPins(options: SearchPinsOptions) {
    return this.search.searchPins(options);
  }

  public bulkSearchPins(options: BulkSearchOptions) {
    return this.search.bulkSearchPins(options);
  }

  public searchBoards(options: Parameters<SearchService["searchBoards"]>[0]) {
    return this.search.searchBoards(options);
  }

  public searchUsers(options: Parameters<SearchService["searchUsers"]>[0]) {
    return this.search.searchUsers(options);
  }

  public getSearchSuggestions(term: string, count?: number) {
    return this.search.getSearchSuggestions(term, count);
  }

  public getHomeFeed(options?: Parameters<SearchService["getHomeFeed"]>[0]) {
    return this.search.getHomeFeed(options);
  }

  public getRelatedPins(options: Parameters<SearchService["getRelatedPins"]>[0]) {
    return this.search.getRelatedPins(options);
  }

  public analyzeSearchTrends(options: Parameters<SearchService["analyzeSearchTrends"]>[0]) {
    return this.search.analyzeSearchTrends(options);
  }

  // --- Pins ---
  public getPin(pinIdOrUrl: string, includeRaw?: boolean) {
    return this.content.getPin(pinIdOrUrl, includeRaw);
  }

  public savePin(options: Parameters<PinBoardUserService["savePin"]>[0]) {
    return this.content.savePin(options);
  }

  public bulkSavePins(options: Parameters<PinBoardUserService["bulkSavePins"]>[0]) {
    return this.content.bulkSavePins(options);
  }

  public createPin(options: Parameters<PinBoardUserService["createPin"]>[0]) {
    return this.content.createPin(options);
  }

  public editPin(options: Parameters<PinBoardUserService["editPin"]>[0]) {
    return this.content.editPin(options);
  }

  public deletePin(pinIdOrUrl: string) {
    return this.content.deletePin(pinIdOrUrl);
  }

  public reactPin(options: Parameters<PinBoardUserService["reactPin"]>[0]) {
    return this.content.reactPin(options);
  }

  public getPinComments(options: Parameters<PinBoardUserService["getPinComments"]>[0]) {
    return this.content.getPinComments(options);
  }

  public addPinComment(pinIdOrUrl: string, text: string) {
    return this.content.addPinComment(pinIdOrUrl, text);
  }

  // --- Boards & Sections ---
  public getMyBoards(options?: Parameters<PinBoardUserService["getMyBoards"]>[0]) {
    return this.content.getMyBoards(options);
  }

  public getUserBoards(options: Parameters<PinBoardUserService["getUserBoards"]>[0]) {
    return this.content.getUserBoards(options);
  }

  public getBoard(boardRef: string, includeRaw?: boolean) {
    return this.content.getBoard(boardRef, includeRaw);
  }

  public getBoardPins(options: Parameters<PinBoardUserService["getBoardPins"]>[0]) {
    return this.content.getBoardPins(options);
  }

  public createBoard(options: Parameters<PinBoardUserService["createBoard"]>[0]) {
    return this.content.createBoard(options);
  }

  public editBoard(options: Parameters<PinBoardUserService["editBoard"]>[0]) {
    return this.content.editBoard(options);
  }

  public deleteBoard(boardId: string) {
    return this.content.deleteBoard(boardId);
  }

  public getBoardSections(boardRef: string, includeRaw?: boolean) {
    return this.content.getBoardSections(boardRef, includeRaw);
  }

  public createBoardSection(boardId: string, title: string) {
    return this.content.createBoardSection(boardId, title);
  }

  public getSectionPins(options: Parameters<PinBoardUserService["getSectionPins"]>[0]) {
    return this.content.getSectionPins(options);
  }

  public bulkMovePins(options: Parameters<PinBoardUserService["bulkMovePins"]>[0]) {
    return this.content.bulkMovePins(options);
  }

  // --- Users ---
  public getMyProfile(includeRaw?: boolean) {
    return this.content.getMyProfile(includeRaw);
  }

  public getUserProfile(username: string, includeRaw?: boolean) {
    return this.content.getUserProfile(username, includeRaw);
  }

  public getUserPins(options: Parameters<PinBoardUserService["getUserPins"]>[0]) {
    return this.content.getUserPins(options);
  }

  public followUser(usernameOrId: string, follow: boolean) {
    return this.content.followUser(usernameOrId, follow);
  }

  // --- Media & Export ---
  public async downloadPinMedia(options: {
    pinId?: string;
    imageUrl?: string;
    outputDir: string;
    preferVideo?: boolean;
  }): Promise<DownloadedMediaItem> {
    let pin: Pin;
    if (options.imageUrl) {
      pin = {
        id: options.pinId ?? `direct_${Date.now()}`,
        url: options.pinId ? `https://www.pinterest.com/pin/${options.pinId}/` : options.imageUrl,
        title: "",
        description: "",
        imageUrl: options.imageUrl,
        isVideo: false,
        isPromoted: false,
      };
    } else if (options.pinId) {
      pin = await this.getPin(options.pinId);
    } else {
      throw new Error("Provide either pinId or imageUrl to download media.");
    }
    return this.media.downloadPinMedia(pin, options.outputDir, {
      preferVideo: options.preferVideo,
    });
  }

  public async bulkDownloadPins(options: {
    pins?: Array<{ id: string; imageUrl?: string; title?: string }>;
    pinIds?: string[];
    boardRef?: string;
    limit?: number;
    outputDir: string;
    concurrency?: number;
    preferVideo?: boolean;
  }): Promise<BulkDownloadReport> {
    let resolvedPins: Pin[] = [];

    if (options.boardRef) {
      const feed = await this.getBoardPins({
        boardRef: options.boardRef,
        limit: options.limit ?? 100,
      });
      resolvedPins = feed.items;
    } else if (options.pins && options.pins.length > 0) {
      resolvedPins = options.pins.map((p) => ({
        id: p.id,
        url: `https://www.pinterest.com/pin/${p.id}/`,
        title: p.title ?? "",
        description: "",
        imageUrl: p.imageUrl,
        isVideo: false,
        isPromoted: false,
      }));
    } else if (options.pinIds && options.pinIds.length > 0) {
      for (const id of options.pinIds) {
        try {
          resolvedPins.push(await this.getPin(id));
        } catch {
          // Skip unresolvable pins; include placeholder so failure is reported in manifest
          resolvedPins.push({
            id,
            url: `https://www.pinterest.com/pin/${id}/`,
            title: "",
            description: "",
            isVideo: false,
            isPromoted: false,
          });
        }
      }
    } else {
      throw new Error("Provide boardRef, pins (with imageUrl), or pinIds for bulk download.");
    }

    return this.media.bulkDownloadPins(resolvedPins, options.outputDir, {
      concurrency: options.concurrency,
      preferVideo: options.preferVideo,
    });
  }

  public async exportBoard(options: {
    boardRef: string;
    outputPath: string;
    format?: "json" | "csv" | "markdown";
    limit?: number;
  }): Promise<ExportResult & { board: Board }> {
    const board = await this.getBoard(options.boardRef);
    const pinsRes = await this.getBoardPins({
      boardRef: board.id,
      limit: options.limit ?? 200,
    });
    const format =
      options.format ??
      (options.outputPath.toLowerCase().endsWith(".csv")
        ? "csv"
        : options.outputPath.toLowerCase().endsWith(".md")
          ? "markdown"
          : "json");

    const exp = this.media.exportPinsToFile(
      pinsRes.items,
      options.outputPath,
      format,
      board.name || `Board ${board.id}`,
      { board }
    );
    return { ...exp, board };
  }
}
