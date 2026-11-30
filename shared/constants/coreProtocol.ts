import type { CoreInfo } from "@shared/types/core";

export const CORE_PROTOCOL_VERSION = 1;

export const CONTROL_CORE_PROTOCOL_RANGE = {
  min: 1,
  max: 1,
} as const;

export const isCoreProtocolCompatible = (info: Pick<CoreInfo, "protocol">): boolean => {
  const version = info.protocol.version;
  return (
    Number.isInteger(version) &&
    version >= CONTROL_CORE_PROTOCOL_RANGE.min &&
    version <= CONTROL_CORE_PROTOCOL_RANGE.max
  );
};

export const assertCoreProtocolCompatible = (info: Pick<CoreInfo, "protocol">): void => {
  if (isCoreProtocolCompatible(info)) return;
  throw new Error(
    `CORE_PROTOCOL_UNSUPPORTED:${info.protocol.version}:${CONTROL_CORE_PROTOCOL_RANGE.min}-${CONTROL_CORE_PROTOCOL_RANGE.max}`,
  );
};
