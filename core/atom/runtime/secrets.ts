export interface RuntimeSecretCodec {
  protectedAtRest: boolean;
  encode(plain: string): string;
  decode(stored: string): string;
}

export const runtimeSecretCodec: RuntimeSecretCodec = {
  protectedAtRest: false,
  encode: (plain) => `plain:${Buffer.from(plain, "utf8").toString("base64")}`,
  decode: (stored) => {
    if (!stored.startsWith("plain:")) return "";
    return Buffer.from(stored.slice("plain:".length), "base64").toString("utf8");
  },
};
