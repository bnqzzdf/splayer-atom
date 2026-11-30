
import { inflate } from "node:zlib";
import { promisify } from "node:util";
import { decodeName } from "./config";

const inflateAsync = promisify(inflate);

const KRC_KEY = Uint8Array.from([
  0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
]);

const decryptKrc = async (base64: string): Promise<string> => {
  if (!base64) throw new Error("empty krc content");
  const buf = Buffer.from(base64, "base64").subarray(4);
  for (let i = 0; i < buf.length; i++) buf[i] ^= KRC_KEY[i % 16];
  const out = await inflateAsync(buf);
  return out.toString("utf8");
};

const HEAD_ID_REG = /^.*\[id:\$\w+\]\n/;
const LANGUAGE_REG = /\[language:([\w=\\/+]+)\]/;
const LANGUAGE_LINE_REG = /\[language:[\w=\\/+]+\]\n/;
const LINE_TIME_REG = /\[((\d+),\d+)\].*/g;
const LINE_TIME_EACH_REG = /\[((\d+),\d+)\].*/;

const msToTimeTag = (ms: number): string => {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const x = Math.floor(ms % 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${x}`;
};

export interface KrcParsed {
  lrc: string;
  krc: string;
  trans: string;
  roma: string;
}

const parseKrc = (raw: string): KrcParsed => {
  let text = raw.replace(/\r/g, "");
  if (HEAD_ID_REG.test(text)) text = text.replace(HEAD_ID_REG, "");

  let transLines: string[] | undefined;
  let romaLines: string[] | undefined;
  const langMatch = text.match(LANGUAGE_REG);
  if (langMatch) {
    text = text.replace(LANGUAGE_LINE_REG, "");
    try {
      const json = JSON.parse(Buffer.from(langMatch[1], "base64").toString("utf8")) as {
        content?: Array<{ type: number; lyricContent: string[][] }>;
      };
      for (const item of json.content ?? []) {
        const lines = item.lyricContent.map((arr) => arr.join(""));
        if (item.type === 0) romaLines = lines;
        else if (item.type === 1) transLines = lines;
      }
    } catch {
    }
  }

  let idx = 0;
  let krcBody = text.replace(LINE_TIME_REG, (line) => {
    const match = line.match(LINE_TIME_EACH_REG);
    if (!match) return line;
    const startMs = parseInt(match[2], 10);
    const timeTag = msToTimeTag(startMs);
    if (romaLines && romaLines[idx] !== undefined) romaLines[idx] = `[${timeTag}]${romaLines[idx]}`;
    if (transLines && transLines[idx] !== undefined)
      transLines[idx] = `[${timeTag}]${transLines[idx]}`;
    idx++;
    return line.replace(match[1], timeTag);
  });

  krcBody = krcBody.replace(/<(\d+,\d+),\d+>/g, "<$1>");
  const krc = decodeName(krcBody);
  const lrc = krc.replace(/<\d+,\d+>/g, "");

  return {
    lrc,
    krc,
    trans: decodeName(transLines ? transLines.join("\n") : ""),
    roma: decodeName(romaLines ? romaLines.join("\n") : ""),
  };
};

export const decodeKrc = async (base64Content: string): Promise<KrcParsed> => {
  const text = await decryptKrc(base64Content);
  return parseKrc(text);
};
