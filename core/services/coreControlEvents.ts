import type { CoreControlEvent } from "@shared/types/coreEvents";
import { wsBroadcast } from "@main/server/broadcast";

export const publishCoreControlEvent = (event: CoreControlEvent): void => {
  wsBroadcast(event);
};
