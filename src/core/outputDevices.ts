import type { AudioDevice } from "@shared/types/player";
import { isDirectAlsaHardwareOutput } from "@shared/utils/outputDevice";

export type OutputKind = "alsa" | "diretta" | "upnp" | "squeezelite";

export const getOutputKind = (deviceId: string | null | undefined): OutputKind | null => {
  if (!deviceId) return null;
  if (deviceId.startsWith("diretta:")) return "diretta";
  if (deviceId.startsWith("upnp:")) return "upnp";
  if (deviceId.startsWith("squeezelite:")) return "squeezelite";
  if (deviceId.startsWith("alsa:")) return "alsa";
  return null;
};

export const getOutputDisplayName = (device: Pick<AudioDevice, "id" | "name">): string =>
  device.name
    .replace(/^HD-Audio Generic\s*[-,]\s*/i, "")
    .replace(/\s*[-–—]\s*USB Audio$/i, "")
    .replace(/\s*·\s*Diretta$/i, "")
    .trim();

export const getOutputInterfaceName = (
  device: Pick<AudioDevice, "id" | "name" | "interfaceName">,
  devices: readonly Pick<AudioDevice, "id" | "name" | "interfaceName">[],
): string | null => {
  if (getOutputKind(device.id) !== "diretta") return null;
  const sameName = devices.filter(
    (candidate) =>
      getOutputKind(candidate.id) === "diretta" &&
      getOutputDisplayName(candidate) === getOutputDisplayName(device),
  );
  if (sameName.length < 2) return null;
  return "interfaceName" in device ? (device.interfaceName ?? null) : null;
};

export const isDisplayAudioOutput = (device: Pick<AudioDevice, "name">): boolean =>
  /\b(?:HDMI|DisplayPort|Display Port)\b/i.test(device.name);

export const filterWebSystemOutputs = (
  devices: AudioDevice[],
  selectedOutputId: string | null = null,
): AudioDevice[] => {
  const seen = new Set<string>();
  return devices.filter((device) => {
    if (!isDirectAlsaHardwareOutput(device.id)) return false;
    if (isDisplayAudioOutput(device) && device.id !== selectedOutputId) return false;
    const key = device.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const projectOutputDevices = (
  devices: AudioDevice[],
  selectedOutputId: string | null = null,
): AudioDevice[] => {
  const projected = devices.map((device) => ({
    ...device,
    name: getOutputDisplayName(device),
  }));
  const diretta = projected.filter((device) => device.id.startsWith("diretta:"));
  const upnp = projected.filter((device) => device.id.startsWith("upnp:"));
  const squeezelite = projected.filter((device) => device.id.startsWith("squeezelite:"));
  return [...filterWebSystemOutputs(projected, selectedOutputId), ...diretta, ...upnp, ...squeezelite];
};
