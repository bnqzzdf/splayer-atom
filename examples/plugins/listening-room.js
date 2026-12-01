/**
 * @id atom.example.listening-room
 * @name Listening Room
 * @version 1.0.0
 * @description An API level 4 example that adds two playback themes and a player action.
 * @type control
 * @apiLevel 4
 * @grant ui
 */
const zh = /^zh\b/i.test(splayer.locale);

splayer.register({
  playbackThemes: [
    {
      id: "tape-room",
      label: zh ? "暖色磁带室" : "Tape Room",
      background: ["#201310", "#594124"],
      foreground: "light",
      coverShape: "circle",
      motion: "drift",
    },
    {
      id: "paper-sleeve",
      label: zh ? "纸质唱片套" : "Paper Sleeve",
      background: ["#f8f0df", "#d6c3aa"],
      foreground: "dark",
      coverShape: "square",
    },
  ],
});

splayer.register({
  menus: [
    {
      id: "copy-credit",
      label: zh ? "复制曲目署名" : "Copy track credit",
      locations: ["nowPlaying"],
    },
  ],
});

splayer.on("menuClick", async ({ menuId, track }) => {
  if (menuId !== "copy-credit") return {};
  const artist = track.artists
    .map(({ name }) => name)
    .filter(Boolean)
    .join(" / ");
  return {
    copyText: [artist, track.title].filter(Boolean).join(" — "),
    toast: zh ? "已复制曲目署名" : "Track credit copied",
  };
});
