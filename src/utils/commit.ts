
export const SHORT_COMMIT_LENGTH = 8;

const isHex = (value: string): boolean => /^[0-9a-f]+$/.test(value);

export const shortCommit = (commit: string): string => {
  const value = commit.trim();
  const lower = value.toLowerCase();
  if (!isHex(lower)) return value;
  return lower.slice(0, SHORT_COMMIT_LENGTH);
};
