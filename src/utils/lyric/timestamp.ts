
export const MAX_TIME = 60039999;

export const BRACKET_TIME_RE = /\[(\d+):(\d+)[.:](\d{1,3})\]/g;

export const ANGLE_TIME_RE = /<(\d+):(\d+)(?:[.:](\d{1,3}))?>([^<]*)/g;

export const parseTime = (
  min: string,
  sec: string,
  ms: string,
  padEndMs: boolean = true,
): number => {
  const m = parseInt(min, 10);
  const s = parseInt(sec, 10);
  let millis = parseInt(ms, 10) || 0;

  if (padEndMs) {
    if (ms.length === 1) millis *= 100;
    else if (ms.length === 2) millis *= 10;
  }

  return Math.min(m * 60_000 + s * 1000 + millis, MAX_TIME);
};

export const parseTTMLTime = (value: string): number => {
  const text = value.trim();
  if (!text) return 0;
  if (text.endsWith("s") && !text.includes(":")) {
    return Math.round(Number(text.slice(0, -1)) * 1000);
  }
  const parts = text.split(":");
  const last = parts[parts.length - 1] ?? "0";
  const [secStr, fracStr] = last.split(".");
  const sec = Number(secStr || "0");
  const ms = fracStr ? Number(fracStr.padEnd(3, "0").slice(0, 3)) : 0;
  let min = 0;
  let hr = 0;
  if (parts.length === 2) {
    min = Number(parts[0] || "0");
  } else if (parts.length >= 3) {
    hr = Number(parts[0] || "0");
    min = Number(parts[1] || "0");
  }
  return ((hr * 60 + min) * 60 + sec) * 1000 + ms;
};
