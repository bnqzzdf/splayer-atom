import { inflateRawSync, inflateSync, unzipSync } from "zlib";
import { qrcDecrypt } from "./tripledes";

const QRC_KEY = new Uint8Array(Buffer.from("!@#)(*$%123ZXC!@!@#)(NHL", "utf8"));

export const decryptQrc = (encryptedQrc: string): string => {
  if (!encryptedQrc || encryptedQrc.trim() === "") {
    throw new Error("没有可解密的数据");
  }

  const encryptedBuffer = Buffer.from(encryptedQrc, "hex");
  const encryptedData = new Uint8Array(encryptedBuffer);

  const decrypted = qrcDecrypt(encryptedData, QRC_KEY);
  const decryptedBuffer = Buffer.from(decrypted);

  try {
    return inflateSync(decryptedBuffer).toString("utf8");
  } catch {
  }
  try {
    return inflateRawSync(decryptedBuffer).toString("utf8");
  } catch {
  }
  try {
    return unzipSync(decryptedBuffer).toString("utf8");
  } catch {
  }

  const str = decryptedBuffer.toString("utf8");
  if (str.includes("[") || str.includes("<")) return str;

  throw new Error("无法解压数据");
};
