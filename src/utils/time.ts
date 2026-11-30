export const formatTime = (ms: number): string => {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number): string => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};

export const formatTimeWithDeci = (ms: number): string => {
  const totalDeci = Math.floor(ms / 100);
  const min = Math.floor(totalDeci / 600);
  const sec = Math.floor(totalDeci / 10) % 60;
  const deci = totalDeci % 10;
  return `${min}:${sec.toString().padStart(2, "0")}.${deci}`;
};

export const formatDate = (time?: number): string => {
  if (!time) return "";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(time));
};

export const formatCountdown = (totalSec: number): string => {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number): string => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
};

export const formatSignedSec = (ms: number): string => {
  if (ms === 0) return "0";
  const sec = (ms / 1000).toFixed(1).replace(/\.?0+$/, "");
  return ms > 0 ? `+${sec}` : sec;
};
