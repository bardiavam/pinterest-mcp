export interface CookieEntry {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
}

export interface StoredSession {
  profile: string;
  cookies: CookieEntry[];
  appVersion?: string;
  username?: string;
  userId?: string;
  fullName?: string;
  updatedAt: string;
  source: "browser" | "cookie-import" | "guest";
  /** Optional official Pinterest API v5 bearer token */
  apiV5Token?: string;
}

export interface ProfileConfig {
  activeProfile: string;
}

export interface AuthStatus {
  authenticated: boolean;
  mode: "authenticated" | "guest";
  profile: string;
  source: StoredSession["source"];
  username?: string;
  userId?: string;
  fullName?: string;
  hasSessionCookie: boolean;
  hasCsrfToken: boolean;
  hasApiV5Token: boolean;
  appVersion?: string;
  updatedAt?: string;
  sessionPath: string;
}

export interface PinImageVariant {
  url: string;
  width: number;
  height: number;
}

export interface PinVideoInfo {
  url: string;
  thumbnail?: string;
  durationMs?: number;
  width?: number;
  height?: number;
}

export interface Pin {
  id: string;
  url: string;
  title: string;
  description: string;
  altText?: string;
  imageUrl?: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
  orientation?: "portrait" | "landscape" | "square";
  dominantColor?: string;
  images?: Record<string, PinImageVariant>;
  isVideo: boolean;
  video?: PinVideoInfo;
  isPromoted: boolean;
  link?: string;
  domain?: string;
  createdAt?: string;
  repinCount?: number;
  reactionCount?: number;
  commentCount?: number;
  pinner?: {
    id?: string;
    username?: string;
    fullName?: string;
    imageUrl?: string;
  };
  board?: {
    id?: string;
    name?: string;
    url?: string;
  };
  raw?: unknown;
}

export interface Board {
  id: string;
  name: string;
  url: string;
  description: string;
  privacy: "PUBLIC" | "SECRET" | "PROTECTED" | string;
  pinCount: number;
  followerCount?: number;
  sectionCount?: number;
  coverImageUrl?: string;
  owner?: {
    id?: string;
    username?: string;
    fullName?: string;
  };
  createdAt?: string;
  raw?: unknown;
}

export interface BoardSection {
  id: string;
  title: string;
  slug: string;
  pinCount: number;
  previewImages?: string[];
  raw?: unknown;
}

export interface UserProfile {
  id: string;
  username: string;
  fullName: string;
  url: string;
  bio: string;
  websiteUrl?: string;
  location?: string;
  avatarUrl?: string;
  followerCount: number;
  followingCount: number;
  pinCount: number;
  boardCount: number;
  monthlyViews?: number;
  isVerifiedMerchant?: boolean;
  isFollowing?: boolean;
  raw?: unknown;
}

export interface PinComment {
  id: string;
  text: string;
  createdAt?: string;
  author?: {
    id?: string;
    username?: string;
    fullName?: string;
  };
  likeCount?: number;
}

export interface SearchFilter {
  minWidth?: number;
  minHeight?: number;
  orientation?: "portrait" | "landscape" | "square" | "any";
  onlyVideos?: boolean;
  excludeVideos?: boolean;
  excludePromoted?: boolean;
  domain?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  bookmark?: string;
  hasMore: boolean;
  totalFetched: number;
}

export interface BulkSearchQueryResult {
  query: string;
  fetchedCount: number;
  matchedCount: number;
  uniqueAddedCount: number;
  bookmark?: string;
  error?: string;
  pins: Pin[];
}

export interface BulkSearchReport {
  queries: string[];
  totalQueries: number;
  succeededQueries: number;
  failedQueries: number;
  totalUniquePins: number;
  duplicatesRemoved: number;
  durationMs: number;
  perQuery: Array<{
    query: string;
    fetchedCount: number;
    matchedCount: number;
    uniqueAddedCount: number;
    bookmark?: string;
    error?: string;
  }>;
  pins: Pin[];
  exportPath?: string;
  downloadDir?: string;
}

export interface BulkOperationResult<T = unknown> {
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    id: string;
    ok: boolean;
    data?: T;
    error?: string;
  }>;
}

export interface TrendAnalysisReport {
  queries: string[];
  totalPinsAnalyzed: number;
  videoCount: number;
  videoRatio: number;
  orientations: Record<"portrait" | "landscape" | "square" | "unknown", number>;
  avgWidth: number;
  avgHeight: number;
  topDomains: Array<{ domain: string; count: number }>;
  topColors: Array<{ color: string; count: number }>;
  topCreators: Array<{ username: string; count: number }>;
  topKeywords: Array<{ word: string; count: number }>;
  samplePins: Pin[];
}
