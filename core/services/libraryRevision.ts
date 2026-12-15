import { getLibraryDataVersion, isDbOpen } from "@main/database";
import { publishCoreControlEvent } from "@main/services/coreControlEvents";

let revision = 0;

export const publishLibraryRevision = (): number => {
  revision++;
  const libraryVersion = isDbOpen() ? getLibraryDataVersion() : undefined;
  publishCoreControlEvent({
    type: "libraryChanged",
    data: { revision, ...(libraryVersion ? { libraryVersion } : {}) },
  });
  return revision;
};

export const getLibraryRevision = (): number => revision;
