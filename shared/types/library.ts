import type { IpcResponse, Track } from "./player";
import type { TrackTags, TagEditRequest, TagWriteOutcome } from "./tagEditor";

export type AlbumMaterialKind =
  | "booklet_pdf"
  | "scan_image"
  | "liner_text"
  | "rip_log"
  | "cue_sheet";

export type AlbumMaterialTier = "primary" | "secondary";

export interface AlbumMaterialItem {
  id: string;
  albumId: string;
  path: string;
  name: string;
  kind: AlbumMaterialKind;
  tier: AlbumMaterialTier;
  size: number;
  mtime: number;
}

export interface AlbumWorkGroup {
  id: string;
  workId: string;
  disc: number;
  composer?: string;
  title: string;
  catalogNumber?: string;
  trackIds: string[];
  durationMs: number;
  source: "tag" | "heuristic";
}

export interface AlbumDiscInfo {
  disc: number;
  subtitle?: string;
  trackCount: number;
  durationMs: number;
}

export interface AlbumClassicalDetail {
  albumId: string;
  discSubtitles: Record<number, string>;
  discs: AlbumDiscInfo[];
  works: AlbumWorkGroup[];
  hasClassicalGrouping: boolean;
  yearRange?: string;
  formats: string[];
  label?: string;
  catalogNumber?: string;
  materials: AlbumMaterialItem[];
  boxSetId?: string;
  boxSetTitle?: string;
  boxSetDiscOrder?: number;
}

export interface LocalMetadataStatus {
  currentVersion: number;
  totalTracks: number;
  staleTracks: number;
  needsRefresh: boolean;
  lastScanPermissionErrors?: number;
  lastScanIoErrors?: number;
  lastScanIoErrorSamples?: string[];
}

export interface LocalQuickSearchResult {
  composers: Array<{ name: string; trackCount: number; albumCount: number }>;
  works: Array<{
    id: string;
    title: string;
    composer?: string;
    catalogNumber?: string;
    albumId: string;
    albumName: string;
    trackCount: number;
    trackIds: string[];
  }>;
  albums: AlbumSummary[];
  tracks: Track[];
}

export interface TrackClassicalMeta {
  trackId: string;
  composers: string[];
  conductors: string[];
  ensembles: string[];
  performers: string[];
  genres: string[];
  workId?: string;
  workTitle?: string;
  grouping?: string;
  movementTitle?: string;
  movementNumber?: number;
  movementTotal?: number;
  discSubtitle?: string;
  trackTotal?: number;
  discTotal?: number;
  label?: string;
  catalogNumber?: string;
  recordingDate?: string;
  originalYear?: number;
  comment?: string;
  mbWorkId?: string;
  mbRecordingId?: string;
  mbReleaseId?: string;
  mbReleaseGroupId?: string;
  materials: AlbumMaterialItem[];
}

export type ClassicalPersonRole =
  | "composer"
  | "conductor"
  | "orchestra"
  | "ensemble"
  | "soloist"
  | "performer"
  | "album_artist";

export interface ComposerSummary {
  id: string;
  name: string;
  sortName: string;
  period?: string;
  birthYear?: number;
  deathYear?: number;
  workCount: number;
  recordingCount: number;
  albumCount: number;
  trackCount: number;
  cover?: string;
}

export interface PerformerSummary {
  id: string;
  name: string;
  sortName: string;
  roles: ClassicalPersonRole[];
  primaryRole: ClassicalPersonRole;
  workCount: number;
  albumCount: number;
  trackCount: number;
  cover?: string;
}

export interface WorkSummary {
  id: string;
  composerId?: string;
  composerName?: string;
  title: string;
  catalogType?: string;
  catalogNumber?: string;
  catalogSortKey?: string;
  formGenre?: string;
  period?: string;
  recordingCount: number;
  albumCount: number;
  trackCount: number;
  cover?: string;
  conductors: string[];
  ensembles: string[];
  formats: string[];
}

export interface WorkRecordingItem {
  id: string;
  workId: string;
  albumId: string;
  albumName: string;
  disc: number;
  discSubtitle?: string;
  year?: number;
  recordingDate?: string;
  label?: string;
  catalogNumber?: string;
  cover?: string;
  trackCount: number;
  durationMs: number;
  formatBadge?: string;
  formats: string[];
  isBoxSet?: boolean;
  conductors: string[];
  ensembles: string[];
  soloists: string[];
  tracks: Track[];
}

export interface WorkDetail {
  work: WorkSummary;
  recordings: WorkRecordingItem[];
}

export interface ComposerDetail {
  composer: ComposerSummary;
  works: WorkSummary[];
  albums: AlbumSummary[];
  topPerformers: PerformerSummary[];
}

export interface PerformerDetail {
  performer: PerformerSummary;
  works: WorkSummary[];
  albums: AlbumSummary[];
}

export type AudioFormatBucket = "dsd" | "hires" | "cd" | "lossy";

export type ContainerFilter = "single" | "multidisc" | "boxset" | "sacd" | "cue";

export interface LibraryFacetOption {
  value: string;
  label: string;
  count: number;
  role?: ClassicalPersonRole;
}

export interface LibraryFacets {
  composers: LibraryFacetOption[];
  performers: LibraryFacetOption[];
  periods: LibraryFacetOption[];
  labels: LibraryFacetOption[];
  formats: LibraryFacetOption[];
  containers: LibraryFacetOption[];
  decades: LibraryFacetOption[];
}

export interface LibraryFilterParams {
  composerId?: string;
  performerId?: string;
  performerRole?: ClassicalPersonRole;
  period?: string;
  label?: string;
  format?: AudioFormatBucket;
  container?: ContainerFilter;
  decade?: string;
  q?: string;
  sort?: string;
  order?: "asc" | "desc";
  collapseBoxSets?: boolean;
}

export type BoxSetSource = "auto-dir" | "auto-series" | "manual";

export interface BoxSetSummary {
  id: string;
  rootDir: string;
  title: string;
  sortTitle: string;
  cover?: string;
  label?: string;
  catalogNumber?: string;
  yearRange?: string;
  discCount: number;
  albumCount: number;
  trackCount: number;
  totalDurationMs: number;
  formats: string[];
  composerSummary?: string;
  source: BoxSetSource;
  hasBooklet?: boolean;
}

export interface BoxSetDiscItem {
  albumId: string;
  title: string;
  discOrder: number;
  discLabel?: string;
  dirName?: string;
  sectionTitle?: string;
  sectionOrder?: number;
  cover?: string;
  year?: number;
  trackCount: number;
  durationMs: number;
  composerSummary?: string;
  workCount: number;
  formats: string[];
}

export interface BoxSetWorkEntry {
  workId: string;
  title: string;
  composerId?: string;
  composerName?: string;
  catalogNumber?: string;
  albumId: string;
  albumTitle: string;
  discOrder: number;
  discLabel?: string;
  sectionTitle?: string;
  trackCount: number;
  durationMs: number;
  trackIds: string[];
  tracks?: Track[];
}

export interface BoxSetDetail {
  boxSet: BoxSetSummary;
  discs: BoxSetDiscItem[];
  works: BoxSetWorkEntry[];
  materials: AlbumMaterialItem[];
}

export interface BoxSetOverrideRequest {
  rootDir?: string;
  albumIds?: string[];
  action: "include" | "exclude" | "rename" | "reset";
  title?: string;
}

export interface AtomSidecarTrackEntry {
  match?: {
    fileName?: string;
    disc?: number;
    track?: number;
    title?: string;
  };
  patch: ClassicalMetadataPatch;
}

export interface AtomSidecarMetadata {
  version: 1;
  exportedAt?: string;
  album?: {
    title?: string;
    label?: string;
    catalogNumber?: string;
    recordingDate?: string;
    boxSetTitle?: string;
    discSubtitles?: Record<string, string>;
  };
  tracks: AtomSidecarTrackEntry[];
}

export interface SidecarImportResult {
  matchedTracks: number;
  unmatchedEntries: number;
  overrideSaved: number;
}

export interface ClassicalMetadataPatch {
  composer?: string | null;
  workTitle?: string | null;
  movementTitle?: string | null;
  movementNumber?: number | null;
  movementTotal?: number | null;
  conductor?: string | null;
  ensemble?: string | null;
  performers?: string[] | null;
  discSubtitle?: string | null;
  label?: string | null;
  catalogNumber?: string | null;
  recordingDate?: string | null;
  genre?: string | null;
  mbWorkId?: string | null;
  mbRecordingId?: string | null;
  mbReleaseId?: string | null;
}

export interface BatchMetadataEditRequest {
  trackIds: string[];
  patch: ClassicalMetadataPatch;
  writeBackToFiles?: boolean;
}

export interface BatchMetadataEditResult {
  updatedTracks: number;
  overrideSaved: number;
  writtenFiles: number;
  skippedReadOnly: number;
  errors: Array<{ trackId: string; message: string }>;
}

export type MetadataAuditIssue =
  | "all"
  | "missing_any"
  | "missing_composer"
  | "missing_work"
  | "missing_performer"
  | "heuristic_only";

export interface MetadataAuditSummary {
  totalTracks: number;
  missingAny: number;
  completeTracks: number;
  autoGroupedTracks: number;
  missingComposer: number;
  missingWork: number;
  missingPerformer: number;
  heuristicOnly: number;
  overriddenTracks: number;
}

export interface MetadataAuditAlbumItem {
  albumId: string;
  albumName: string;
  cover?: string;
  trackCount: number;
  affectedTrackCount: number;
  affectedTrackIds: string[];
  issues: Exclude<MetadataAuditIssue, "all" | "missing_any">[];
  sampleComposer?: string;
  isReadOnlySource?: boolean;
}

export interface MetadataAuditResult {
  summary: MetadataAuditSummary;
  albums: MetadataAuditAlbumItem[];
}

export interface MusicBrainzTrackDiff {
  trackId: string;
  trackTitle: string;
  disc: number;
  trackNumber: number;
  current: Partial<ClassicalMetadataPatch>;
  proposed: ClassicalMetadataPatch;
}

export interface MusicBrainzReleaseCandidate {
  mbReleaseId: string;
  title: string;
  artistCredit: string;
  date?: string;
  label?: string;
  catalogNumber?: string;
  country?: string;
  trackCount: number;
  score: number;
  trackDiffs: MusicBrainzTrackDiff[];
}

export interface MusicBrainzIdentifyResponse {
  albumId: string;
  albumName: string;
  candidates: MusicBrainzReleaseCandidate[];
}

export interface MusicBrainzApplyRequest {
  mbReleaseId: string;
  trackPatches: Array<{ trackId: string; patch: ClassicalMetadataPatch }>;
  writeBackToFiles?: boolean;
}

export type LibraryFavoriteEntityType =
  | "track"
  | "work"
  | "recording"
  | "composer"
  | "album"
  | "performer";

export interface LibraryFavoriteItem {
  entityType: LibraryFavoriteEntityType;
  entityId: string;
  likedAt: number;
}

export interface LocalFavoritesSnapshot {
  tracks: Track[];
  works: WorkSummary[];
  recordings: WorkRecordingItem[];
  composers: ComposerSummary[];
  albums: AlbumSummary[];
  performers: PerformerSummary[];
  items: LibraryFavoriteItem[];
}

export interface PlaylistWorkGroup {
  id: string;
  groupId?: string;
  workId?: string;
  composer?: string;
  title: string;
  startIndex: number;
  trackIds: string[];
  durationMs: number;
}

export interface AddPlaylistWorkRequest {
  trackIds: string[];
  groupId?: string;
  position?: "append" | "prepend";
}

export interface ReorderPlaylistRequest {
  fromIndex: number;
  toIndex: number;
  count?: number;
}

export interface AlbumSummary {
  id: string;
  name: string;
  cover?: string;
  artist: string;
  trackCount: number;
  year?: number;
  addedAt: number;
  discCount?: number;
  yearRange?: string;
  label?: string;
  hasBooklet?: boolean;
  composerSummary?: string;
  boxSetId?: string;
  boxSetTitle?: string;
  boxSetDiscOrder?: number;
}

export interface ArtistSummary {
  name: string;
  trackCount: number;
  cover?: string;
}

export interface ScanProgress {
  phase: "scanning" | "done" | "error";
  stage?: "discovering" | "probing" | "finalizing";
  total: number;
  scanned: number;
  current?: string;
  error?: string;
  scopeDirs?: string[];
  incremental?: boolean;
  changed?: boolean;
  permissionErrorCount?: number;
  ioErrorCount?: number;
  ioErrorSamples?: string[];
}

export interface LibraryApi {
  scan: (incremental?: boolean) => Promise<IpcResponse>;
  cancelScan: () => Promise<IpcResponse>;
  getTracks: (params?: LibraryFilterParams) => Promise<IpcResponse<Track[]>>;
  getAlbums: (params?: LibraryFilterParams) => Promise<IpcResponse<AlbumSummary[]>>;
  getArtists: () => Promise<IpcResponse<ArtistSummary[]>>;
  getComposers?: (
    params?: Pick<LibraryFilterParams, "q" | "period" | "sort" | "order">,
  ) => Promise<IpcResponse<ComposerSummary[]>>;
  getComposerDetail?: (id: string) => Promise<IpcResponse<ComposerDetail>>;
  getWorks?: (params?: LibraryFilterParams) => Promise<IpcResponse<WorkSummary[]>>;
  getWorkDetail?: (id: string) => Promise<IpcResponse<WorkDetail>>;
  getPerformers?: (params?: {
    role?: ClassicalPersonRole;
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }) => Promise<IpcResponse<PerformerSummary[]>>;
  getPerformerDetail?: (id: string) => Promise<IpcResponse<PerformerDetail>>;
  getFacets?: (params?: LibraryFilterParams) => Promise<IpcResponse<LibraryFacets>>;
  getAlbumTracks: (albumId: string, albumName?: string) => Promise<IpcResponse<Track[]>>;
  getAlbumClassical?: (
    albumId: string,
    albumName?: string,
  ) => Promise<IpcResponse<AlbumClassicalDetail>>;
  getMetadataStatus?: () => Promise<IpcResponse<LocalMetadataStatus>>;
  quickSearch?: (query: string, limit?: number) => Promise<IpcResponse<LocalQuickSearchResult>>;
  getArtistTracks: (artistName: string) => Promise<IpcResponse<Track[]>>;
  getTracksByIds: (ids: string[]) => Promise<IpcResponse<Track[]>>;
  searchTracks: (query: string) => Promise<IpcResponse<Track[]>>;
  getTrackCount: () => Promise<IpcResponse<number>>;
  getRandomTrack: () => Promise<IpcResponse<Track | null>>;
  getRandomTracks: (limit: number) => Promise<IpcResponse<Track[]>>;
  getScanProgress: () => Promise<IpcResponse<ScanProgress>>;
  addScanDir: (dir: string) => Promise<IpcResponse<string>>;
  removeScanDir: (dir: string) => Promise<IpcResponse>;
  getScanDirs: () => Promise<IpcResponse<string[]>>;
  getLikedTrackIds: () => Promise<IpcResponse<string[]>>;
  setTrackLiked: (trackId: string, liked: boolean) => Promise<IpcResponse<string[]>>;
  importLikedTrackIds: (trackIds: string[]) => Promise<IpcResponse<string[]>>;
  readTags: (path: string) => Promise<IpcResponse<TrackTags>>;
  writeTags: (edits: TagEditRequest[]) => Promise<IpcResponse<TagWriteOutcome[]>>;
  batchEditMetadata?: (
    request: BatchMetadataEditRequest,
  ) => Promise<IpcResponse<BatchMetadataEditResult>>;
  resetMetadataOverride?: (trackId: string) => Promise<IpcResponse>;
  getMetadataAudit?: (issue?: MetadataAuditIssue) => Promise<IpcResponse<MetadataAuditResult>>;
  identifyAlbumMusicBrainz?: (
    albumId: string,
    albumName?: string,
  ) => Promise<IpcResponse<MusicBrainzIdentifyResponse>>;
  applyMusicBrainzIdentification?: (
    albumId: string,
    request: MusicBrainzApplyRequest,
  ) => Promise<IpcResponse<BatchMetadataEditResult>>;
  getFavorites?: () => Promise<IpcResponse<LocalFavoritesSnapshot>>;
  setEntityFavorite?: (
    entityType: LibraryFavoriteEntityType,
    entityId: string,
    liked: boolean,
  ) => Promise<IpcResponse<LibraryFavoriteItem[]>>;
  getBoxSets?: (params?: {
    q?: string;
    sort?: string;
    order?: "asc" | "desc";
  }) => Promise<IpcResponse<BoxSetSummary[]>>;
  getBoxSetDetail?: (id: string) => Promise<IpcResponse<BoxSetDetail>>;
  setBoxSetOverride?: (
    request: BoxSetOverrideRequest,
  ) => Promise<IpcResponse<BoxSetSummary[]>>;
  exportAlbumSidecar?: (
    albumId: string,
    albumName?: string,
  ) => Promise<IpcResponse<AtomSidecarMetadata>>;
  importAlbumSidecar?: (
    albumId: string,
    sidecar: AtomSidecarMetadata,
    albumName?: string,
  ) => Promise<IpcResponse<SidecarImportResult>>;
  fetchArtistAvatar: (artistName: string) => Promise<IpcResponse<string | null>>;
  prefetchArtistAvatars: (artistNames: string[]) => Promise<IpcResponse<Record<string, string>>>;
  getLibraryVersion?: (force?: boolean) => Promise<string | null>;
}
