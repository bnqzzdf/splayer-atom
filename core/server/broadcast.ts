
import { serverLog } from "@main/utils/logger";
import type { WSContext } from "hono/ws";

const wsClients = new Set<WSContext>();

const HIGH_FREQ_EVENTS = new Set(["position"]);

export const addWsClient = (ws: WSContext): void => {
  wsClients.add(ws);
  serverLog.info(`WS 客户端已连接，当前在线 ${wsClients.size}`);
};

export const removeWsClient = (ws: WSContext): void => {
  if (wsClients.delete(ws)) {
    serverLog.info(`WS 客户端已断开，当前在线 ${wsClients.size}`);
  }
};

export const getWsClientCount = (): number => wsClients.size;

export const wsBroadcast = (event: { type: string; data?: unknown }): void => {
  if (wsClients.size === 0) return;
  if (HIGH_FREQ_EVENTS.has(event.type)) return;
  const payload = JSON.stringify({ kind: "event", ...event });
  for (const ws of wsClients) {
    try {
      ws.send(payload);
    } catch (err) {
      serverLog.warn("WS 推送失败，移除失效客户端", err);
      removeWsClient(ws);
    }
  }
};
