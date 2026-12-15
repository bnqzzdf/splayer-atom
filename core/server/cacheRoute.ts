import { existsSync } from "node:fs";
import path from "node:path";
import type { MiddlewareHandler } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";

const setCacheControl = (res: Response, value: string): Response => {
  try {
    res.headers.set("Cache-Control", value);
    return res;
  } catch {
    const next = new Response(res.body, res);
    next.headers.set("Cache-Control", value);
    return next;
  }
};

export const createDynamicCacheRoute = (
  prefix: string,
  getRoot: () => string,
  repairMissing?: (relativePath: string) => Promise<boolean>,
): MiddlewareHandler => {
  let activeRoot: string | null = null;
  let activeRoute: MiddlewareHandler | null = null;

  return async (context, next) => {
    const root = getRoot();
    const relativePath = context.req.path.slice(prefix.length).replace(/^\/+/, "");
    if (repairMissing && relativePath) {
      const target = path.resolve(root, relativePath);
      const relative = path.relative(root, target);
      if (!relative.startsWith("..") && !path.isAbsolute(relative) && !existsSync(target)) {
        await repairMissing(relativePath);
      }
    }
    if (!existsSync(root)) {
      activeRoot = null;
      activeRoute = null;
      await next();
      context.res = setCacheControl(context.res, "no-store");
      return;
    }
    if (root !== activeRoot || !activeRoute) {
      activeRoot = root;
      activeRoute = serveStatic({
        root,
        rewriteRequestPath: (requestPath) => requestPath.slice(prefix.length) || "/",
      });
    }
    const result = await activeRoute(context, next);
    const res = result instanceof Response ? result : context.res;
    if (res.status === 200 && prefix === "/cache/covers") {
      context.res = setCacheControl(res, "public, max-age=31536000, immutable");
    } else if (res.status >= 400) {
      context.res = setCacheControl(res, "no-store");
    }
    return context.res;
  };
};
