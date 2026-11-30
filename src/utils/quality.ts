import type { AudioQuality } from "@shared/types/player";

export type QualityLevel = "hi-res" | "lossless" | "hq" | "sq" | "lq";

export type DisplayQualityLevel = QualityLevel | "dsd" | "sacd" | "mqa" | "hdcd" | "dts" | "midi";

const LOSSLESS_CODECS = new Set([
  "flac",
  "alac",
  "ape",
  "wav",
  "aiff",
  "wavpack",
  "tta",
  "dsf",
  "dff",
  "dsd",
  "dsd_dsf",
  "dsd_dff",
  "sacd",
  "sacd_dsd",
  "sacd_dst",
  "mqa",
  "dts",
  "hdcd",
  "midi",
  "mid",
  "cue",
]);

export const isLosslessCodec = (codec: string): boolean => {
  const lowerCodec = codec.toLowerCase();
  return LOSSLESS_CODECS.has(lowerCodec) || lowerCodec === "pcm" || lowerCodec.startsWith("pcm_");
};

export const QUALITY_LABELS: Record<QualityLevel, string> = {
  "hi-res": "Hi-Res",
  lossless: "Lossless",
  hq: "HQ",
  sq: "SQ",
  lq: "LQ",
};

export const getDisplayQualityLevel = (quality: AudioQuality | undefined): DisplayQualityLevel => {
  if (!quality || !quality.codec || quality.codec === "unknown") return "lq";
  const lowerCodec = quality.codec.toLowerCase();

  if (
    lowerCodec === "dsf" ||
    lowerCodec === "dff" ||
    lowerCodec === "dsd" ||
    lowerCodec === "dsd_dsf" ||
    lowerCodec === "dsd_dff" ||
    quality.sampleRate >= 2_822_400
  ) {
    return "dsd";
  }
  if (lowerCodec.startsWith("sacd")) {
    return "sacd";
  }

  if (lowerCodec === "mqa") return "mqa";
  if (lowerCodec === "hdcd") return "hdcd";
  if (lowerCodec === "dts") return "dts";
  if (lowerCodec === "midi" || lowerCodec === "mid") return "midi";

  const isLossless = isLosslessCodec(lowerCodec);
  if (isLossless) {
    if (quality.bitsPerSample > 16 || quality.sampleRate > 48_000) {
      return "hi-res";
    }
    return "lossless";
  }

  const kbps = quality.bitRate / 1000;
  if (kbps >= 320) return "hq";
  if (kbps >= 192) return "sq";
  return "lq";
};

export const getQualityLevel = (quality: AudioQuality | undefined): QualityLevel => {
  const display = getDisplayQualityLevel(quality);
  if (display === "dsd" || display === "sacd" || display === "mqa" || display === "hdcd") {
    return "hi-res";
  }
  if (display === "dts" || display === "midi") {
    return "lossless";
  }
  return display;
};

export const getQualityLabel = (quality: AudioQuality | undefined): string => {
  if (!quality) return QUALITY_LABELS.lq;
  const display = getDisplayQualityLevel(quality);

  switch (display) {
    case "dsd":
      if (quality.sampleRate >= 22_579_200) return "DSD512";
      if (quality.sampleRate >= 11_289_600) return "DSD256";
      if (quality.sampleRate >= 5_644_800) return "DSD128";
      return "DSD64";
    case "sacd":
      return "SACD";
    case "mqa":
      return "MQA";
    case "hdcd":
      return "HDCD";
    case "dts":
      return "DTS";
    case "midi":
      return "MIDI";
    default:
      return QUALITY_LABELS[display];
  }
};

export const isLosslessQuality = (quality: AudioQuality | undefined): boolean => {
  const display = getDisplayQualityLevel(quality);
  return (
    display === "dsd" ||
    display === "sacd" ||
    display === "mqa" ||
    display === "hdcd" ||
    display === "dts" ||
    display === "hi-res" ||
    display === "lossless"
  );
};
