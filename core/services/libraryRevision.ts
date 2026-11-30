import { publishCoreControlEvent } from "@main/services/coreControlEvents";

let revision = 0;

export const publishLibraryRevision = (): number => {
  revision++;
  publishCoreControlEvent({ type: "libraryChanged", data: { revision } });
  return revision;
};

export const getLibraryRevision = (): number => revision;
