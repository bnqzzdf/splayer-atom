import { createCachedProvider } from "../common/cachedProvider";
import { modules } from "./modules";
import { getSessionCookies, saveSessionCookies } from "@main/database/sessions";

const provider = createCachedProvider("kg", modules);

export const callKugou = provider.call;

export const getKugouSession = (): Record<string, string> => getSessionCookies("kugou");

export const mergeKugouSession = (values: Record<string, string>): void => {
  saveSessionCookies("kugou", { ...getKugouSession(), ...values });
  provider.clearCache();
};

export const clearKugouSession = (): void => {
  const session = getKugouSession();
  const device = {
    ...(session.guid ? { guid: session.guid } : {}),
    ...(session.dfid ? { dfid: session.dfid } : {}),
  };
  saveSessionCookies("kugou", device);
  provider.clearCache();
};
