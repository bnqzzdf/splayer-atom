const COMPAT_RE = /[\u2E80-\u2EFF\u2F00-\u2FDF\uF900-\uFAFF]/g;

export const normalizeKangxi = (text: string): string =>
  text.replace(COMPAT_RE, (char) => char.normalize("NFKC"));
