
import { randomBytes } from "node:crypto";

const generate = (): string => randomBytes(26).toString("hex").toUpperCase();

let deviceId = generate();
let anonymousToken = "";

export const getDeviceId = (): string => deviceId;

export const setDeviceId = (id: string): void => {
  deviceId = id;
};

export const regenerateDeviceId = (): string => {
  deviceId = generate();
  return deviceId;
};

export const getAnonymousToken = (): string => anonymousToken;

export const setAnonymousToken = (token: string): void => {
  anonymousToken = token;
};
