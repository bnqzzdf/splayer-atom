import { isIP } from "node:net";
import type { MiddlewareHandler } from "hono";

const LAN_HOST_SUFFIXES = [".local", ".lan", ".home.arpa", ".internal", ".localdomain"];

const extraAllowedHosts = (): Set<string> =>
  new Set(
    (process.env.ATOM_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );

const hostnameOf = (host: string): string => {
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(1, value.indexOf("]"));
  const colon = value.lastIndexOf(":");
  return colon >= 0 ? value.slice(0, colon) : value;
};

export const isTrustedHostname = (hostname: string): boolean => {
  if (isIP(hostname) !== 0 || hostname === "localhost" || !hostname.includes(".")) return true;
  if (LAN_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) return true;
  return extraAllowedHosts().has(hostname);
};

export const createRequestGuard =
  (options: { devSameHostAnyPort?: boolean } = {}): MiddlewareHandler =>
  async (c, next) => {
    const host = c.req.header("host") ?? "";
    const hostname = hostnameOf(host);
    if (hostname && !isTrustedHostname(hostname)) return c.text("untrusted host", 403);

    const origin = c.req.header("origin");
    if (origin && origin !== "null") {
      let originUrl: URL;
      try {
        originUrl = new URL(origin);
      } catch {
        return c.text("invalid origin", 403);
      }
      const sameOrigin = originUrl.host.toLowerCase() === host.toLowerCase();
      const devAllowed =
        options.devSameHostAnyPort === true && hostnameOf(originUrl.host) === hostname;
      if (!sameOrigin && !devAllowed) return c.text("cross-origin request rejected", 403);
    } else if (origin === "null") {
      return c.text("opaque origin rejected", 403);
    }
    await next();
  };
