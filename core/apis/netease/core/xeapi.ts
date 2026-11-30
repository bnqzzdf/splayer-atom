
import { API_DOMAIN, UA_MAP } from "./config";
import { xeapiSign, xeapiDecryptPublicKey, type XeapiPublicKey } from "./crypto";
import { fetchWithProxy } from "@main/utils/proxy";

let publicKeyState: XeapiPublicKey | null = null;
let sessionId = "";
let sessionKey = "";
let publicKeyPromise: Promise<XeapiPublicKey> | null = null;
let publicKeyGeneration = 0;

const generateNonce = (): string => {
  let nonce = "";
  for (let i = 0; i < 16; i++) nonce += Math.floor(Math.random() * 10).toString();
  return nonce;
};

const fetchPublicKey = async (
  deviceId: string,
  currentKeyVersion: string,
): Promise<XeapiPublicKey> => {
  const nonce = generateNonce();
  const timestamp = String(Date.now());
  const data: Record<string, string> = {
    appVersion: "9.1.65",
    currentKeyVersion,
    deviceId,
    nonce,
    os: "android",
    requestType: "active",
    signature: xeapiSign(timestamp, nonce),
    t1: "",
    t2: "",
    timestamp,
    uid: "",
  };

  const res = await fetchWithProxy(`${API_DOMAIN}/api/gorilla/anti/crawler/security/key/get`, {
    method: "POST",
    headers: {
      "User-Agent": UA_MAP.api.android,
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: deviceId ? `deviceId=${encodeURIComponent(deviceId)}` : "",
    },
    body: new URLSearchParams(data).toString(),
    signal: AbortSignal.timeout(8000),
  });

  const json = (await res.json()) as {
    code?: number;
    data?: { encryptedData?: string; signature?: string; timestamp?: string };
  };
  const payload = json?.data;
  if (json?.code !== 200 || !payload?.encryptedData) {
    throw new Error("xeapi public key request failed");
  }
  if (!payload.signature || xeapiSign(payload.timestamp ?? "", nonce) !== payload.signature) {
    throw new Error("xeapi public key response signature mismatch");
  }
  const key = xeapiDecryptPublicKey(payload.encryptedData);
  if (!key.sk) throw new Error("xeapi public key response missing sk");
  return key;
};

export const ensureXeapiKey = async (deviceId: string): Promise<XeapiPublicKey> => {
  if (publicKeyState?.sk) return publicKeyState;
  if (!publicKeyPromise) {
    const generation = publicKeyGeneration;
    const promise = fetchPublicKey(deviceId, publicKeyState?.version ?? "")
      .then((key) => {
        if (!key.sk && publicKeyState?.sk) key.sk = publicKeyState.sk;
        if (generation === publicKeyGeneration) publicKeyState = key;
        return key;
      })
      .finally(() => {
        if (publicKeyPromise === promise) publicKeyPromise = null;
      });
    publicKeyPromise = promise;
  }
  return publicKeyPromise;
};

export const getXeapiSession = (): { sessionId: string; sessionKey: string } => ({
  sessionId,
  sessionKey,
});

export const updateXeapiSession = (id: string, key: string): void => {
  sessionId = id;
  sessionKey = key;
};

export const resetXeapiKey = (): void => {
  publicKeyGeneration += 1;
  publicKeyState = null;
  publicKeyPromise = null;
  sessionId = "";
  sessionKey = "";
};
