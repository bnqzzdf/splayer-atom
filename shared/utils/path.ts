export const getByPath = (obj: unknown, dotPath: string): unknown => {
  const keys = dotPath.split(".");
  let cur = obj as Record<string, unknown> | null | undefined;
  for (const key of keys) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[key] as Record<string, unknown> | null | undefined;
  }
  return cur;
};

export const setByPath = (obj: unknown, dotPath: string, value: unknown): void => {
  const keys = dotPath.split(".");
  if (keys.some((key) => key === "__proto__" || key === "constructor" || key === "prototype")) {
    return;
  }
  let cur = obj as Record<string, unknown>;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if (cur[key] == null || typeof cur[key] !== "object") cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
};
