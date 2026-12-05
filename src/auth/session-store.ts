import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProfileConfig, StoredSession } from "../types.js";

const DEFAULT_PROFILE = "default";

export function sanitizeProfileName(name: string): string {
  const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return cleaned || DEFAULT_PROFILE;
}

export class SessionStore {
  public readonly baseDir: string;
  private readonly profilesDir: string;
  private readonly configPath: string;

  constructor(baseDir?: string) {
    this.baseDir =
      baseDir ||
      process.env.PINTEREST_MCP_HOME ||
      path.join(os.homedir(), ".pinterest-mcp");
    this.profilesDir = path.join(this.baseDir, "profiles");
    this.configPath = path.join(this.baseDir, "config.json");
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.profilesDir, { recursive: true });
  }

  public getSessionPath(profile?: string): string {
    const safe = sanitizeProfileName(profile || this.getActiveProfile());
    return path.join(this.profilesDir, `${safe}.json`);
  }

  public getActiveProfile(): string {
    const envProfile = process.env.PINTEREST_MCP_PROFILE;
    if (envProfile) return sanitizeProfileName(envProfile);
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as ProfileConfig;
        if (parsed?.activeProfile) return sanitizeProfileName(parsed.activeProfile);
      }
    } catch {
      // Ignore corrupt config
    }
    return DEFAULT_PROFILE;
  }

  public setActiveProfile(profile: string): string {
    this.ensureDirs();
    const safe = sanitizeProfileName(profile);
    const config: ProfileConfig = { activeProfile: safe };
    fs.writeFileSync(this.configPath, JSON.stringify(config, null, 2), "utf8");
    return safe;
  }

  public listProfiles(): Array<{
    profile: string;
    active: boolean;
    username?: string;
    source?: StoredSession["source"];
    updatedAt?: string;
    cookieCount: number;
  }> {
    this.ensureDirs();
    const active = this.getActiveProfile();
    const files = fs.readdirSync(this.profilesDir).filter((f) => f.endsWith(".json"));
    const profiles = new Map<
      string,
      {
        profile: string;
        active: boolean;
        username?: string;
        source?: StoredSession["source"];
        updatedAt?: string;
        cookieCount: number;
      }
    >();

    for (const file of files) {
      const name = file.slice(0, -5);
      const session = this.load(name);
      profiles.set(name, {
        profile: name,
        active: name === active,
        username: session?.username,
        source: session?.source,
        updatedAt: session?.updatedAt,
        cookieCount: session?.cookies?.length ?? 0,
      });
    }

    if (!profiles.has(active)) {
      profiles.set(active, {
        profile: active,
        active: true,
        cookieCount: 0,
      });
    }

    return Array.from(profiles.values()).sort((a, b) => a.profile.localeCompare(b.profile));
  }

  public load(profile?: string): StoredSession | null {
    const filePath = this.getSessionPath(profile);
    try {
      if (!fs.existsSync(filePath)) return null;
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as StoredSession;
      if (!parsed || !Array.isArray(parsed.cookies)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  public save(session: StoredSession): string {
    this.ensureDirs();
    const safeProfile = sanitizeProfileName(session.profile);
    const filePath = this.getSessionPath(safeProfile);
    const payload: StoredSession = {
      ...session,
      profile: safeProfile,
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    return filePath;
  }

  public delete(profile?: string): boolean {
    const filePath = this.getSessionPath(profile);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
    return false;
  }
}
