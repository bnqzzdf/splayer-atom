import dgram from "node:dgram";
import net from "node:net";
import type { AudioDevice } from "@shared/types/player";
import { playerLog } from "@main/utils/logger";
import {
  buildDiscoveryResponse,
  encodeSetdNameQueryFrame,
  encodeStrmFrame,
  encodeUnityAudgFrame,
  encodeVersFrame,
  parseClientFrames,
  parseHeloPayload,
  parseSetdPayload,
  parseStatPayload,
  type ParsedStat,
} from "./protocol";

export const DEFAULT_SQUEEZELITE_PORT = 3483;
const HEARTBEAT_INTERVAL_MS = 5000;
const CLIENT_TIMEOUT_MS = 20_000;

export interface SqueezeliteClient {
  id: string;
  mac: string;
  name: string;
  modelName: string;
  firmware?: string;
  maxSampleRate: number;
  codecs: Set<string>;
  socket: net.Socket;
  connectedAt: number;
  lastSeenAt: number;
  sendFrame: (frame: Buffer) => void;
  close: () => void;
}

export type SqueezeliteClientEvent =
  | { type: "stat"; client: SqueezeliteClient; stat: ParsedStat }
  | { type: "disconnected"; clientId: string; socket: net.Socket };

export interface SqueezeliteServerSnapshot {
  enabled: boolean;
  port: number;
  actualPort: number;
  listening: boolean;
  lastError: string | null;
  clients: Array<{
    id: string;
    name: string;
    modelName: string;
    firmware?: string;
    maxSampleRate: number;
    codecs: string[];
  }>;
}

const clients = new Map<string, SqueezeliteClient>();
let tcpServer: net.Server | null = null;
let udpServer: dgram.Socket | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let configEnabled = false;
let configPort = DEFAULT_SQUEEZELITE_PORT;
let actualPort = 0;
let lastError: string | null = null;
let configChain: Promise<void> = Promise.resolve();
let clientEventListener: ((event: SqueezeliteClientEvent) => void) | null = null;

export const normalizeSqueezelitePort = (port: number): number => {
  const value = Math.trunc(Number(port));
  if (!Number.isFinite(value) || value < 1024 || value > 65535) {
    return DEFAULT_SQUEEZELITE_PORT;
  }
  return value;
};

const clearHeartbeat = (): void => {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
};

const startHeartbeat = (): void => {
  clearHeartbeat();
  heartbeatTimer = setInterval(() => {
    const now = Date.now();
    const keepalive = encodeStrmFrame({
      command: "t",
      replayGain: now >>> 0,
    });
    for (const [id, client] of [...clients.entries()]) {
      if (now - client.lastSeenAt > CLIENT_TIMEOUT_MS) {
        playerLog.warn(`[squeezelite] client heartbeat timeout: ${client.name} (${id})`);
        clients.delete(id);
        client.close();
        clientEventListener?.({ type: "disconnected", clientId: id, socket: client.socket });
        continue;
      }
      client.sendFrame(keepalive);
    }
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();
};

const closeListeners = async (): Promise<void> => {
  clearHeartbeat();
  const activeClients = [...clients.values()];
  clients.clear();
  for (const client of activeClients) {
    client.close();
    clientEventListener?.({ type: "disconnected", clientId: client.id, socket: client.socket });
  }
  const currentTcp = tcpServer;
  const currentUdp = udpServer;
  tcpServer = null;
  udpServer = null;
  actualPort = 0;

  await Promise.all([
    currentTcp
      ? new Promise<void>((resolve) => {
          currentTcp.close(() => resolve());
        })
      : Promise.resolve(),
    currentUdp
      ? new Promise<void>((resolve) => {
          try {
            currentUdp.close(() => resolve());
          } catch {
            resolve();
          }
        })
      : Promise.resolve(),
  ]);
};

const handleTcpConnection = (socket: net.Socket): void => {
  socket.setNoDelay(true);
  let buffer: Buffer = Buffer.alloc(0);
  let activeClient: SqueezeliteClient | null = null;
  let replaced = false;

  const sendFrame = (frame: Buffer): void => {
    if (!socket.destroyed && socket.writable) {
      socket.write(frame);
    }
  };

  const cleanup = (): void => {
    if (!activeClient || replaced) return;
    const current = clients.get(activeClient.id);
    if (current?.socket === socket) {
      clients.delete(activeClient.id);
      clientEventListener?.({
        type: "disconnected",
        clientId: activeClient.id,
        socket,
      });
    }
    activeClient = null;
  };

  socket.on("data", (chunk: Buffer) => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
    const parsed = parseClientFrames(buffer);
    buffer = parsed.rest;

    for (const frame of parsed.frames) {
      if (frame.opcode === "HELO") {
        const helo = parseHeloPayload(frame.payload);
        if (!helo) continue;
        const previous = clients.get(helo.id);
        if (previous && previous.socket !== socket) {
          previous.close();
        }
        const now = Date.now();
        const client: SqueezeliteClient = {
          id: helo.id,
          mac: helo.mac,
          name: previous?.name || helo.defaultName,
          modelName: helo.modelName,
          firmware: helo.firmware,
          maxSampleRate: helo.maxSampleRate,
          codecs: helo.codecs,
          socket,
          connectedAt: now,
          lastSeenAt: now,
          sendFrame,
          close: () => {
            replaced = true;
            if (!socket.destroyed) socket.destroy();
          },
        };
        activeClient = client;
        clients.set(client.id, client);
        sendFrame(encodeVersFrame());
        sendFrame(encodeSetdNameQueryFrame());
        sendFrame(encodeUnityAudgFrame());
        playerLog.info(
          `[squeezelite] connected ${client.name} (${client.id}, maxRate=${client.maxSampleRate}, codecs=${[...client.codecs].join(",")})`,
        );
        continue;
      }

      if (!activeClient) continue;
      activeClient.lastSeenAt = Date.now();

      if (frame.opcode === "SETD") {
        const setd = parseSetdPayload(frame.payload);
        if (setd && setd.id === 0) {
          const nextName = setd.value.toString("utf8").replace(/\0+$/, "").trim();
          if (nextName) activeClient.name = nextName;
        }
      } else if (frame.opcode === "STAT") {
        const stat = parseStatPayload(frame.payload);
        if (stat) {
          clientEventListener?.({ type: "stat", client: activeClient, stat });
        }
      } else if (frame.opcode === "BYE!") {
        if (!socket.destroyed) socket.end();
      }
    }
  });

  socket.on("error", (error) => {
    playerLog.debug(`[squeezelite] socket error: ${error.message}`);
    cleanup();
  });
  socket.on("close", cleanup);
};

const bindTcpListener = (port: number): Promise<net.Server> =>
  new Promise((resolve, reject) => {
    const server = net.createServer(handleTcpConnection);
    const onError = (error: Error): void => {
      server.close();
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, "0.0.0.0", () => {
      server.off("error", onError);
      resolve(server);
    });
  });

const bindUdpListener = (port: number): Promise<dgram.Socket> =>
  new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const onError = (error: Error): void => {
      try {
        socket.close();
      } catch {}
      reject(error);
    };
    socket.once("error", onError);
    socket.on("message", (message, rinfo) => {
      const reply = buildDiscoveryResponse(message);
      if (reply) {
        socket.send(reply, rinfo.port, rinfo.address);
      }
    });
    socket.bind(port, "0.0.0.0", () => {
      socket.off("error", onError);
      resolve(socket);
    });
  });

const applyServerConfig = async (
  enabled: boolean,
  requestedPort: number,
  allowEphemeralPort = false,
): Promise<void> => {
  const port =
    allowEphemeralPort && requestedPort === 0 ? 0 : normalizeSqueezelitePort(requestedPort);
  if (
    enabled === configEnabled &&
    port === configPort &&
    (!enabled || (tcpServer !== null && udpServer !== null))
  ) {
    return;
  }

  configEnabled = enabled;
  configPort = port;
  await closeListeners();
  lastError = null;

  if (!enabled) return;

  try {
    const nextTcp = await bindTcpListener(port);
    const address = nextTcp.address();
    const boundPort = typeof address === "object" && address ? address.port : port;
    let nextUdp: dgram.Socket;
    try {
      nextUdp = await bindUdpListener(boundPort);
    } catch (udpError) {
      await new Promise<void>((resolve) => nextTcp.close(() => resolve()));
      throw udpError;
    }
    tcpServer = nextTcp;
    udpServer = nextUdp;
    actualPort = boundPort;
    nextTcp.on("error", (error) => {
      lastError = error.message;
      playerLog.warn(`[squeezelite] TCP server error: ${error.message}`);
    });
    nextUdp.on("error", (error) => {
      lastError = error.message;
      playerLog.warn(`[squeezelite] UDP discovery error: ${error.message}`);
    });
    startHeartbeat();
    playerLog.info(`[squeezelite] SlimProto server listening on 0.0.0.0:${boundPort}`);
  } catch (error) {
    lastError = error instanceof Error ? error.message : String(error);
    playerLog.warn(`[squeezelite] SlimProto server failed to start on port ${port}: ${lastError}`);
  }
};

export const syncSqueezeliteServerConfig = (
  enabled: boolean,
  port = DEFAULT_SQUEEZELITE_PORT,
  options: { allowEphemeralPort?: boolean } = {},
): Promise<void> => {
  const run = configChain.then(() =>
    applyServerConfig(enabled, port, options.allowEphemeralPort === true),
  );
  configChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
};

export const shutdownSqueezeliteServer = (): Promise<void> => {
  const run = configChain.then(async () => {
    configEnabled = false;
    lastError = null;
    await closeListeners();
  });
  configChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
};

export const setSqueezeliteClientEventListener = (
  listener: ((event: SqueezeliteClientEvent) => void) | null,
): void => {
  clientEventListener = listener;
};

export const getSqueezeliteClient = (deviceId: string): SqueezeliteClient | null =>
  clients.get(deviceId) ?? null;

export const listSqueezeliteDevices = (): AudioDevice[] =>
  [...clients.values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((client) => ({
      id: client.id,
      name: client.name,
      isDefault: false,
    }));

export const getSqueezeliteServerSnapshot = (): SqueezeliteServerSnapshot => ({
  enabled: configEnabled,
  port: configPort,
  actualPort,
  listening: tcpServer !== null && udpServer !== null,
  lastError,
  clients: [...clients.values()].map((client) => ({
    id: client.id,
    name: client.name,
    modelName: client.modelName,
    ...(client.firmware ? { firmware: client.firmware } : {}),
    maxSampleRate: client.maxSampleRate,
    codecs: [...client.codecs],
  })),
});
