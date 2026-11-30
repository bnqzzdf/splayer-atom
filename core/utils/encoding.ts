import { readFile } from "node:fs/promises";

const utf8Decoder = new TextDecoder("utf-8");
const utf16leDecoder = new TextDecoder("utf-16le");
const utf16beDecoder = new TextDecoder("utf-16be");
const gb18030Decoder = new TextDecoder("gb18030");
const utf8StrictDecoder = new TextDecoder("utf-8", { fatal: true });

export const decodeAuto = (buf: Buffer): string => {
  if (buf.length === 0) return "";

  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return utf8Decoder.decode(buf.subarray(3));
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return utf16leDecoder.decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return utf16beDecoder.decode(buf.subarray(2));
  }

  try {
    return utf8StrictDecoder.decode(buf);
  } catch {
    return gb18030Decoder.decode(buf);
  }
};

export const readFileAutoEncoding = async (filePath: string): Promise<string> => {
  const buf = await readFile(filePath);
  return decodeAuto(buf);
};
