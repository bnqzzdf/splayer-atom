import { Hono } from "hono";
import { buildAtomCompatRoutes } from "@main/atom/compat/routes";
import { buildHeadlessRoutes } from "@main/atom/headless/routes";
import { buildFolderRoutes } from "@main/atom/folderRoutes";

export const buildCoreControlRoutes = (): Hono => {
  const api = new Hono();
  api.route("/", buildHeadlessRoutes());
  api.route("/", buildFolderRoutes());
  api.route("/", buildAtomCompatRoutes());
  return api;
};
