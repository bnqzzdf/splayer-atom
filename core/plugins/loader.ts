
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import {
  PLUGIN_TYPES,
  PLUGIN_GRANTS,
  type PluginGrant,
  type PluginManifest,
  type PluginType,
} from "@shared/types/plugin";
import { HOST_API_LEVEL, PluginErrorCodes } from "@shared/defaults/plugin-api";

const GZ_PREFIX = "gz_";

const FIELD_LIMITS: Record<string, number> = {
  name: 64,
  description: 512,
  author: 64,
  homepage: 1024,
  version: 36,
  changelog: 1000,
};

const HEADER_RE = /^\s*\*?\s*@(\w+)\s+(.+)$/;

const BLOCK_COMMENT_RE = /^\s*\/\*[\s\S]*?\*\//;

export const decompressIfNeeded = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(GZ_PREFIX)) return raw;
  const payload = trimmed.slice(GZ_PREFIX.length);
  const buf = Buffer.from(payload, "base64");
  return zlib.inflateSync(buf).toString("utf-8");
};

interface HeaderFields {
  id?: string;
  grant?: string;
  name?: string;
  description?: string;
  version?: string;
  author?: string;
  homepage?: string;
  apiLevel?: number;
  type?: PluginType;
  updateUrl?: string;
  changelog?: string;
}

const parseHeader = (source: string): HeaderFields => {
  const out: HeaderFields = {};
  const m0 = BLOCK_COMMENT_RE.exec(source);
  const block = m0 ? m0[0].slice(2, -2) : source.slice(0, 3000);

  const applyField = (key: string, raw: string): void => {
    const limit = FIELD_LIMITS[key];
    const val = limit && raw.length > limit ? raw.slice(0, limit) + "..." : raw;
    switch (key) {
      case "id":
        out.id = val;
        break;
      case "grant":
        out.grant = raw;
        break;
      case "name":
      case "description":
      case "version":
      case "author":
      case "homepage":
        out[key] = val;
        break;
      case "updateUrl":
      case "updateURL":
        out.updateUrl = raw;
        break;
      case "changelog":
        out.changelog = val.replace(/\\n/g, "\n");
        break;
      case "apiLevel": {
        const n = parseInt(val, 10);
        if (!Number.isNaN(n)) out.apiLevel = n;
        break;
      }
      case "type":
        out.type = (PLUGIN_TYPES as readonly string[]).includes(val)
          ? (val as PluginType)
          : "source";
        break;
    }
  };

  for (const rawLine of block.split(/\r?\n/)) {
    const m = HEADER_RE.exec(rawLine);
    if (!m) continue;
    applyField(m[1], m[2].trim());
  }

  const fallbackKeys = ["name", "version", "author", "description", "homepage", "id"] as const;
  for (const key of fallbackKeys) {
    if (!out[key]) {
      const fb = new RegExp(`@${key}\\s+(.+)`).exec(block);
      if (fb?.[1]) applyField(key, fb[1].trim());
    }
  }

  return out;
};

const sha1 = (data: string): string => crypto.createHash("sha1").update(data).digest("hex");

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

const normalizeId = (raw: string): string =>
  raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 64);

const deriveId = (declared: string | undefined, name: string): string => {
  const normalized = declared ? normalizeId(declared) : "";
  if (normalized) return normalized;
  const slug = slugify(name);
  return slug || sha1(name).slice(0, 8);
};

const deriveGrants = (declared: string | undefined, type: PluginType): PluginGrant[] => {
  if (type !== "control") return ["network"];
  if (!declared) return [];
  const valid = (PLUGIN_GRANTS as readonly string[]).includes.bind(PLUGIN_GRANTS);
  const parsed = declared
    .split(/[,\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item): item is PluginGrant => valid(item));
  return [...new Set(parsed)];
};

export interface LoadedScript {
  source: string;
  manifest: PluginManifest;
  decompressed: boolean;
}

export const loadScript = (rawOrPath: string, isPath: boolean, fileName?: string): LoadedScript => {
  const raw = isPath ? fs.readFileSync(rawOrPath, "utf-8") : rawOrPath;
  const wasCompressed = raw.trim().startsWith(GZ_PREFIX);
  const source = decompressIfNeeded(raw);
  const header = parseHeader(source);
  const hash = sha1(source);

  const name = header.name || `user_api_${hash.slice(0, 6)}`;
  const version = header.version || "0.0.0";

  const apiLevel = header.apiLevel ?? 1;
  const rawType: PluginType = header.type ?? "source";

  if (rawType === "control" && apiLevel < 2) {
    throw Object.assign(
      new Error(`control plugin "${name}" requires apiLevel >= 2 (declared ${apiLevel})`),
      { code: PluginErrorCodes.API_LEVEL_MISMATCH },
    );
  }

  if (apiLevel > HOST_API_LEVEL) {
    throw Object.assign(
      new Error(`plugin requires apiLevel ${apiLevel} but host supports ${HOST_API_LEVEL}`),
      { code: PluginErrorCodes.API_LEVEL_MISMATCH },
    );
  }

  const id = deriveId(header.id, name);
  const grant = deriveGrants(header.grant, rawType);
  const finalFileName = fileName ?? (isPath ? path.basename(rawOrPath) : `${id}.js`);

  const manifest: PluginManifest = {
    id,
    name,
    version,
    description: header.description,
    author: header.author,
    homepage: header.homepage,
    grant,
    type: rawType,
    apiLevel,
    hash,
    updateUrl: header.updateUrl,
    changelog: header.changelog,
    installedAt: Date.now(),
    fileName: finalFileName,
  };

  return { source, manifest, decompressed: wasCompressed };
};
