
export const cookieToJson = (cookie: string | undefined): Record<string, string> => {
  if (!cookie) return {};
  const obj: Record<string, string> = {};
  for (const item of cookie.split(";")) {
    const eq = item.indexOf("=");
    if (eq <= 0) continue;
    obj[item.slice(0, eq).trim()] = item.slice(eq + 1).trim();
  }
  return obj;
};

export const cookieObjToString = (cookie: Record<string, string | number | boolean>): string =>
  Object.keys(cookie)
    .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(cookie[key]))}`)
    .join("; ");
