
import type { Server } from "node:http";
import os from "node:os";
import { join } from "node:path";
import { Hono, type MiddlewareHandler } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { serve, upgradeWebSocket } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { WebSocketServer } from "ws";
import { serverLog } from "@main/utils/logger";
import { getArtistCacheDir, getBackgroundsDir, getCoverCacheDir } from "@main/utils/config";
import { repairMissingCoverCache } from "@main/services/coverCacheRepair";
import { buildCoreControlRoutes } from "@main/atom/controlRoutes";
import { getCoreServerPort } from "@main/runtime";
import { wsHandlers } from "./ws";
import { createDynamicCacheRoute } from "./cacheRoute";
import { createRequestGuard } from "./requestGuard";

interface CoreServerStatus {
  listening: boolean;
  host: string | null;
  port: number | null;
  error: { code: string; message: string } | null;
}

let activeStatus: CoreServerStatus | null = null;

const getLanAddress = (): string | null => {
  const candidates: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === "IPv4" && !item.internal) candidates.push(item.address);
    }
  }
  return (
    candidates.find((address) => address.startsWith("192.168.")) ??
    candidates.find((address) => address.startsWith("10.")) ??
    candidates[0] ??
    null
  );
};

export const startServer = (): Promise<CoreServerStatus> =>
  new Promise((resolve) => {
    if (activeStatus) {
      resolve(activeStatus);
      return;
    }

    const port = getCoreServerPort();
    const hostname = "0.0.0.0";
    const app = new Hono();

    app.use("*", createRequestGuard({ devSameHostAnyPort: Boolean(process.env.ATOM_WEB_DEV_URL) }));
    if (process.env.ATOM_WEB_DEV_URL) app.use("/api/*", cors());
    const libraryCompress = compress();
    for (const pattern of [
      "/api/library/tracks",
      "/api/library/albums",
      "/api/library/composers",
      "/api/library/composers/*",
      "/api/library/works",
      "/api/library/works/*",
      "/api/library/performers",
      "/api/library/performers/*",
      "/api/library/facets",
      "/api/library/box-sets",
      "/api/library/box-sets/*",
      "/api/library/audit/*",
    ]) {
      app.use(pattern, libraryCompress);
    }
    app.route("/api", buildCoreControlRoutes());
    app.get(
      "/ws",
      upgradeWebSocket(() => wsHandlers),
    );

    const imageCaches = [
      ["/cache/covers", getCoverCacheDir, repairMissingCoverCache],
      ["/cache/artists", getArtistCacheDir, undefined],
      ["/cache/backgrounds", getBackgroundsDir, undefined],
    ] as const;
    for (const [prefix, getRoot, repairMissing] of imageCaches) {
      app.use(`${prefix}/*`, createDynamicCacheRoute(prefix, getRoot, repairMissing));
    }

    if (!process.env.ATOM_WEB_DEV_URL) {
      const rendererRoot = process.env.ATOM_RENDERER_DIR || join(__dirname, "../renderer");
      const rendererEntry = serveStatic({ root: rendererRoot, path: "index.html" });
      const disableRendererEntryCache: MiddlewareHandler = async (c, next) => {
        c.header("Cache-Control", "no-store");
        await next();
      };
      app.get("/", disableRendererEntryCache, rendererEntry);
      app.get("/debug", disableRendererEntryCache, rendererEntry);
      app.use("/*", serveStatic({ root: rendererRoot }));
    } else {
      app.get("/", (c) => c.text("SPlayer Atom Core API; Web Control is served by Vite"));
    }

    const wss = new WebSocketServer({ noServer: true });
    let settled = false;
    const server = serve({
      fetch: app.fetch,
      port,
      hostname,
      websocket: { server: wss },
    }) as Server;

    server.once("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      const error = { code: err.code ?? "UNKNOWN", message: err.message };
      serverLog.error(`Core HTTP/WS 监听 ${port} 失败 (${error.code}): ${error.message}`);
      wss.close();
      try {
        server.close();
      } catch {}
      resolve({ listening: false, host: null, port: null, error });
    });

    server.once("listening", () => {
      if (settled) return;
      settled = true;
      activeStatus = { listening: true, host: getLanAddress() ?? hostname, port, error: null };
      serverLog.info(`Core HTTP/WS 已启动: http://${hostname}:${port}`);
      resolve(activeStatus);
    });
  });
