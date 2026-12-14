import type { AudioDevice } from "../types/player";

const DIRECT_ALSA_HARDWARE_ID = /^alsa:hw:CARD=[A-Za-z_][^,]*,DEV=\d+$/;

export const isDirettaOutput = (deviceId: string | null | undefined): boolean =>
  deviceId?.startsWith("diretta:") === true;

export const isUpnpOutput = (deviceId: string | null | undefined): boolean =>
  deviceId?.startsWith("upnp:") === true;

export const isSqueezeliteOutput = (deviceId: string | null | undefined): boolean =>
  deviceId?.startsWith("squeezelite:") === true;

export const isDirectAlsaHardwareOutput = (deviceId: string): boolean =>
  DIRECT_ALSA_HARDWARE_ID.test(deviceId);

export const selectInitialHeadlessOutput = (
  devices: readonly Pick<AudioDevice, "id">[],
): string | null => {
  const candidates = new Set(devices.map((device) => device.id).filter(isDirectAlsaHardwareOutput));
  return candidates.size === 1 ? (candidates.values().next().value ?? null) : null;
};
