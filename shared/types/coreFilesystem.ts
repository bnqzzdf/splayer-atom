export interface CoreDirectoryEntry {
  name: string;
  path: string;
}

export interface CoreDirectoryListing {
  path: string;
  parent: string | null;
  directories: CoreDirectoryEntry[];
}
