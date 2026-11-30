
import type { RuntimePluginHostChild } from "@main/atom/runtime/pluginHost";
import { spawnRuntimePluginHost } from "@main/atom/runtime/pluginHost";
import type {
  HostCallMethod,
  PluginAction,
  PluginErrorPayload,
  PluginRegistration,
  PluginUpdateInfo,
  SandboxIn,
  SandboxOut,
  SourceCapability,
} from "@shared/types/plugin";
import {
  HEARTBEAT_INTERVAL,
  HEARTBEAT_MAX_MISSES,
  PLUGIN_LOAD_TIMEOUT,
  PluginErrorCodes,
} from "@shared/defaults/plugin-api";
import { coreLog } from "@main/utils/logger";

export interface PluginHostCallbacks {
  onReady: (sources: Record<string, SourceCapability>) => void;
  onResult: (requestId: string, ok: boolean, data?: unknown, error?: PluginErrorPayload) => void;
  onHostCall: (callId: string, method: HostCallMethod, args: unknown[]) => void;
  onLog: (level: "debug" | "info" | "warn" | "error", args: unknown[]) => void;
  onFatal: (error: PluginErrorPayload) => void;
  onUpdateAvailable: (info: PluginUpdateInfo) => void;
  onSourcesUpdate: (sources: Record<string, SourceCapability>) => void;
  onRegistered?: (reg: PluginRegistration) => void;
  onHostLost: () => void;
}

export type PluginLoadSpec = Omit<Extract<SandboxIn, { kind: "loadPlugin" }>, "kind">;

class PluginHost {
  private child: RuntimePluginHostChild | null = null;
  private generation = 0;
  private hostReady = false;
  private startPromise: Promise<void> | null = null;
  private resolveStart: (() => void) | null = null;
  private rejectStart: ((err: Error) => void) | null = null;
  private startTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private heartbeatMisses = 0;

  private readonly callbacks = new Map<string, PluginHostCallbacks>();
  private readonly readyPlugins = new Set<string>();
  private readonly pendingLoads = new Map<
    string,
    {
      resolve: (sources: Record<string, SourceCapability>) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }
  >();

  private onHostLostGlobal: (() => void) | null = null;
  setOnHostLost(cb: () => void): void {
    this.onHostLostGlobal = cb;
  }

  ensureStarted(): Promise<void> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = new Promise<void>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
      const generation = ++this.generation;
      const child = spawnRuntimePluginHost();
      this.child = child;
      this.hostReady = false;
      this.heartbeatMisses = 0;

      this.startTimer = setTimeout(() => {
        if (generation === this.generation && !this.hostReady) {
          coreLog.error("[plugin-host] host 启动超时");
          this.handleHostCrash("start-timeout");
        }
      }, PLUGIN_LOAD_TIMEOUT);

      child.onMessage((message) => {
        if (generation !== this.generation) return;
        this.onMessage(message as SandboxOut);
      });
      child.onExit((code) => {
        if (generation !== this.generation) return;
        coreLog.warn(`[plugin-host] host 进程退出 code=${code}`);
        this.handleHostCrash("exit");
      });
      child.stdout?.on("data", (chunk: Buffer) =>
        coreLog.info("[plugin-host]", chunk.toString().trimEnd()),
      );
      child.stderr?.on("data", (chunk: Buffer) =>
        coreLog.error("[plugin-host]", chunk.toString().trimEnd()),
      );
    });
    return this.startPromise;
  }

  async loadPlugin(
    spec: PluginLoadSpec,
    callbacks: PluginHostCallbacks,
  ): Promise<Record<string, SourceCapability>> {
    await this.ensureStarted();
    this.callbacks.set(spec.pluginId, callbacks);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLoads.delete(spec.pluginId);
        this.post({ kind: "unloadPlugin", pluginId: spec.pluginId });
        reject(
          Object.assign(new Error("plugin load timeout"), { code: PluginErrorCodes.LOAD_TIMEOUT }),
        );
      }, PLUGIN_LOAD_TIMEOUT);
      this.pendingLoads.set(spec.pluginId, { resolve, reject, timer });
      this.post({ kind: "loadPlugin", ...spec });
    });
  }

  unloadPlugin(pluginId: string): void {
    const pending = this.pendingLoads.get(pluginId);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingLoads.delete(pluginId);
      pending.reject(
        Object.assign(new Error("plugin unloaded"), { code: PluginErrorCodes.NOT_READY }),
      );
    }
    this.callbacks.delete(pluginId);
    this.readyPlugins.delete(pluginId);
    this.post({ kind: "unloadPlugin", pluginId });
  }

  isReady(pluginId: string): boolean {
    return this.hostReady && this.readyPlugins.has(pluginId);
  }

  sendCall(pluginId: string, requestId: string, action: PluginAction, params: unknown): void {
    if (!this.isReady(pluginId)) {
      this.callbacks.get(pluginId)?.onResult(requestId, false, undefined, {
        code: PluginErrorCodes.NOT_READY,
        message: "plugin is not ready",
      });
      return;
    }
    this.post({ kind: "call", pluginId, requestId, action, params });
  }

  sendCancel(pluginId: string, requestId: string): void {
    this.post({ kind: "cancel", pluginId, requestId });
  }

  sendHostResult(
    pluginId: string,
    callId: string,
    ok: boolean,
    data?: unknown,
    error?: PluginErrorPayload,
  ): void {
    this.post({ kind: "hostResult", pluginId, callId, ok, data, error });
  }

  sendSettingsUpdate(pluginId: string, settings: Record<string, unknown>): void {
    if (!this.isReady(pluginId)) return;
    this.post({ kind: "settingsUpdate", pluginId, settings });
  }

  shutdown(): void {
    this.generation++;
    this.stopHeartbeat();
    if (this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    const child = this.child;
    this.child = null;
    this.hostReady = false;
    this.startPromise = null;
    if (child) {
      try {
        child.kill();
      } catch {
      }
    }
  }

  private post(msg: SandboxIn): void {
    if (!this.child) return;
    try {
      this.child.postMessage(msg);
    } catch (err) {
      coreLog.error(`[plugin-host] postMessage failed kind=${msg.kind}: ${(err as Error).message}`);
    }
  }

  private onMessage(msg: SandboxOut): void {
    switch (msg.kind) {
      case "hostReady": {
        this.hostReady = true;
        if (this.startTimer) {
          clearTimeout(this.startTimer);
          this.startTimer = null;
        }
        this.startHeartbeat();
        this.resolveStart?.();
        return;
      }
      case "pong":
        this.heartbeatMisses = 0;
        return;
      case "ready": {
        const pending = this.pendingLoads.get(msg.pluginId);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pendingLoads.delete(msg.pluginId);
        this.readyPlugins.add(msg.pluginId);
        pending.resolve(msg.sources);
        this.callbacks.get(msg.pluginId)?.onReady(msg.sources);
        return;
      }
      case "result":
        this.callbacks.get(msg.pluginId)?.onResult(msg.requestId, msg.ok, msg.data, msg.error);
        return;
      case "hostCall":
        this.callbacks.get(msg.pluginId)?.onHostCall(msg.callId, msg.method, msg.args);
        return;
      case "updateAvailable":
        this.callbacks.get(msg.pluginId)?.onUpdateAvailable(msg.info);
        return;
      case "sourcesUpdate":
        this.callbacks.get(msg.pluginId)?.onSourcesUpdate(msg.sources);
        return;
      case "registered":
        this.callbacks.get(msg.pluginId)?.onRegistered?.(msg);
        return;
      case "log":
        if (msg.pluginId) this.callbacks.get(msg.pluginId)?.onLog(msg.level, msg.args);
        else coreLog[msg.level]("[plugin-host]", ...msg.args);
        return;
      case "fatal": {
        this.readyPlugins.delete(msg.pluginId);
        const pending = this.pendingLoads.get(msg.pluginId);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingLoads.delete(msg.pluginId);
          pending.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
        }
        this.callbacks.get(msg.pluginId)?.onFatal(msg.error);
        return;
      }
    }
  }

  private handleHostCrash(reason: string): void {
    this.generation++;
    this.stopHeartbeat();
    if (this.startTimer) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
    const child = this.child;
    this.child = null;
    this.hostReady = false;
    this.startPromise = null;
    if (child) {
      try {
        child.kill();
      } catch {
      }
    }
    this.rejectStart?.(
      Object.assign(new Error(`plugin host lost: ${reason}`), {
        code: PluginErrorCodes.WORKER_CRASHED,
      }),
    );
    this.resolveStart = null;
    this.rejectStart = null;
    for (const pending of this.pendingLoads.values()) {
      clearTimeout(pending.timer);
      pending.reject(
        Object.assign(new Error("plugin host lost"), { code: PluginErrorCodes.WORKER_CRASHED }),
      );
    }
    this.pendingLoads.clear();
    const lost = [...this.callbacks.values()];
    this.callbacks.clear();
    this.readyPlugins.clear();
    for (const cb of lost) {
      try {
        cb.onHostLost();
      } catch {
      }
    }
    this.onHostLostGlobal?.();
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatMisses = 0;
    this.heartbeatTimer = setInterval(() => {
      if (!this.child) return;
      this.heartbeatMisses++;
      if (this.heartbeatMisses > HEARTBEAT_MAX_MISSES) {
        coreLog.warn("[plugin-host] 心跳丢失，重启 host");
        this.handleHostCrash("heartbeat");
        return;
      }
      try {
        this.child.postMessage({ kind: "ping" } satisfies SandboxIn);
      } catch {
      }
    }, HEARTBEAT_INTERVAL);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}

export const pluginHost = new PluginHost();
