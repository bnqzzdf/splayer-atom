/**
 * @id atom.example.track-facts
 * @name Track Facts
 * @version 1.0.0
 * @description An API level 4 track information example with a sourced release entry.
 * @type source
 * @apiLevel 4
 */
splayer.register({
  sources: {
    facts: {
      name: /^zh\b/i.test(splayer.locale) ? "曲目速览" : "Track Facts",
      actions: ["trackInfo"],
      trackInfoSections: ["overview", "editions"],
    },
  },
});

splayer.on("trackInfo", async ({ section, track }) => {
  const zh = /^zh\b/i.test(splayer.locale);
  if (section === "editions") {
    const album = /^abbey road\b/i.test(track.album ?? "");
    const artist = track.artists.some((name) => /^the beatles$/i.test(name));
    if (!album || !artist) return { status: "empty" };
    return {
      status: "ok",
      entries: [
        {
          id: "abbey-road-2019",
          title: "Abbey Road (Super Deluxe Edition)",
          facts: [{ label: zh ? "发行年份" : "Release year", value: "2019" }],
          links: [
            {
              label: "MusicBrainz",
              url: "https://musicbrainz.org/release/baf55e8b-5649-45de-a995-c9907775bf33",
            },
          ],
        },
      ],
    };
  }
  const artist = track.artists.join(" / ");
  const seconds = Math.round(track.durationMs / 1000);
  const facts = [];
  if (artist) facts.push({ label: zh ? "艺术家" : "Artist", value: artist });
  if (track.album) facts.push({ label: zh ? "专辑" : "Album", value: track.album });
  if (seconds > 0) {
    facts.push({
      label: zh ? "时长" : "Duration",
      value: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
    });
  }
  return { status: "ok", entries: [{ id: "track", title: track.title, facts }] };
});
