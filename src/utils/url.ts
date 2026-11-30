export const isExternalUrl = (url?: string | null): url is string =>
  !!url && /^https?:\/\//i.test(url);

export const openExternal = (url?: string | null): void => {
  if (!isExternalUrl(url)) return;
  window.open(url, "_blank", "noopener,noreferrer");
};
