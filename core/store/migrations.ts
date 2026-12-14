import type { SystemConfig } from "@shared/types/settings";

export interface Migration {
  version: number;
  migrate: (data: SystemConfig) => void;
}

export const migrations: Migration[] = [
  {
    version: 2,
    migrate: (data) => {
      const scheme = data.download.folderScheme as string;
      if (scheme === "artist" || scheme === "artist-album") {
        data.download.folderScheme = "album";
      }
    },
  },
  {
    version: 3,
    migrate: (data) => {
      data.player.alsaPlaybackMode = "processed";
      const output = data.player.outputDevice;
      const canonicalOutput =
        output == null ||
        /^alsa:hw:CARD=[A-Za-z_][^,]*,DEV=\d+$/.test(output) ||
        output.startsWith("diretta:") ||
        output.startsWith("upnp:") ||
        output.startsWith("squeezelite:");
      if (!canonicalOutput) {
        data.player.outputDevice = null;
      }
    },
  },
];
