export { getByPath, setByPath } from "@shared/utils/path";

export const createPlainObject = (): Record<string, unknown> =>
  Object.create(null) as Record<string, unknown>;

export const deepMerge = <T>(defaults: T, stored: unknown): T => {
  if (
    typeof defaults !== "object" ||
    defaults === null ||
    typeof stored !== "object" ||
    stored === null ||
    Array.isArray(defaults)
  ) {
    return (stored ?? defaults) as T;
  }
  const result = Object.assign(createPlainObject(), defaults) as Record<string, unknown>;
  const src = stored as Record<string, unknown>;
  for (const key of Object.keys(defaults as Record<string, unknown>)) {
    result[key] = deepMerge((defaults as Record<string, unknown>)[key], src[key]);
  }
  for (const key of Object.keys(src)) {
    if (!(key in result)) result[key] = src[key];
  }
  return result as T;
};
