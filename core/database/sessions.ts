
import { getDb } from "./index";
import type { Platform } from "@shared/types/platform";

interface SessionRow {
  platform: string;
  cookies: string;
  updated_at: number;
}

export const getSessionCookies = (platform: Platform): Record<string, string> => {
  const row = getDb()
    .prepare("SELECT cookies FROM account_sessions WHERE platform = ?")
    .get(platform) as Pick<SessionRow, "cookies"> | undefined;
  if (!row) return {};
  try {
    const parsed = JSON.parse(row.cookies) as Record<string, string>;
    return parsed ?? {};
  } catch {
    return {};
  }
};

export const saveSessionCookies = (platform: Platform, cookies: Record<string, string>): void => {
  getDb()
    .prepare(
      `INSERT INTO account_sessions (platform, cookies, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(platform) DO UPDATE SET
         cookies = excluded.cookies,
         updated_at = excluded.updated_at`,
    )
    .run(platform, JSON.stringify(cookies), Date.now());
};

export const clearSessionCookies = (platform: Platform): void => {
  saveSessionCookies(platform, {});
};
