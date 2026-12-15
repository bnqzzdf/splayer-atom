
use std::cell::Cell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, OnceLock};
use std::thread;
use std::time::{Instant, SystemTime};

use ffmpeg_audio::AudioReader;
use tracing::{debug, info, warn};
use walkdir::WalkDir;

use crate::metadata;

const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "aif", "aiff", "ogg", "aac", "m4a", "wma", "opus", "ape", "dsf", "dff",
    "dsdiff", "iso", "cue",
];

const BATCH_SIZE: usize = 100;
const SLOW_PROBE_THRESHOLD_MS: u128 = 50;
const MAX_PROBE_WORKERS: usize = 8;

pub struct FileRecord {
    pub path: String,
    pub mtime: u64,
    pub size: u64,
    pub cover_path: Option<String>,
    pub force_probe: bool,
}

#[derive(Default)]
pub struct ScannedTrack {
    pub path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub album: Option<String>,
    pub year: Option<u32>,
    pub track: Option<u16>,
    pub disc: Option<u16>,
    pub duration: f64,
    pub codec: String,
    pub sample_rate: u32,
    pub bit_rate: i64,
    pub channels: u32,
    pub bits_per_sample: u32,
    pub cover: Option<String>,
    pub file_size: u64,
    pub mtime: u64,
    pub ctime: u64,
    pub composers: Option<Vec<String>>,
    pub artists_list: Option<Vec<String>>,
    pub album_artists: Option<Vec<String>>,
    pub conductors: Option<Vec<String>>,
    pub ensembles: Option<Vec<String>>,
    pub performers: Option<Vec<String>>,
    pub genres: Option<Vec<String>>,
    pub work: Option<String>,
    pub grouping: Option<String>,
    pub movement_name: Option<String>,
    pub movement_number: Option<u32>,
    pub movement_total: Option<u32>,
    pub disc_subtitle: Option<String>,
    pub track_total: Option<u16>,
    pub disc_total: Option<u16>,
    pub label: Option<String>,
    pub catalog_number: Option<String>,
    pub recording_date: Option<String>,
    pub original_year: Option<u32>,
    pub comment: Option<String>,
    pub mb_work_id: Option<String>,
    pub mb_recording_id: Option<String>,
    pub mb_release_id: Option<String>,
    pub mb_release_group_id: Option<String>,
}

pub enum ScanEvent {
    Progress {
        scanned: u32,
        total: u32,
        current: Option<String>,
        tracks: Vec<ScannedTrack>,
        read_errors: Vec<(String, &'static str)>,
    },
    Done {
        scanned: u32,
        total: u32,
        removed_paths: Vec<String>,
        cue_files: Vec<String>,
        unavailable_dirs: Vec<String>,
    },
}

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

fn is_cue_file(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cue"))
}

fn collect_removed_paths<T>(
    existing: &HashMap<&str, T>,
    scanned_paths: &[String],
    unavailable_dirs: &[String],
) -> Vec<String> {
    let scanned_set: HashSet<&str> = scanned_paths.iter().map(String::as_str).collect();
    existing
        .keys()
        .filter(|path| !scanned_set.contains(**path))
        .filter(|path| {
            !unavailable_dirs
                .iter()
                .any(|dir| Path::new(**path).starts_with(dir))
        })
        .map(|&path| path.to_string())
        .collect()
}

pub fn probe_fast(path: &str, cover_cache_dir: Option<&str>) -> Option<ScannedTrack> {
    let directory_cover = cover_cache_dir.and_then(|cache_dir| {
        let source = metadata::find_directory_cover(Path::new(path))?;
        Some(DirectoryCover::new(source, cache_dir))
    });
    probe_fast_with_directory_cover(path, cover_cache_dir, directory_cover.as_ref()).ok()
}

fn probe_fast_with_directory_cover(
    path: &str,
    cover_cache_dir: Option<&str>,
    directory_cover: Option<&DirectoryCover>,
) -> io::Result<ScannedTrack> {
    let directory_cover_thumbnail = || directory_cover?.thumbnail(cover_cache_dir?).cloned();
    if crate::sacd::is_sacd_iso_path(path) {
        if let Ok(mut reader) = crate::sacd::IsoReader::open(path) {
            if let Ok(disc) = crate::sacd::SacdDisc::parse(&mut reader) {
                let area = disc
                    .stereo_area_idx
                    .and_then(|idx| disc.areas.get(idx))
                    .or_else(|| {
                        disc.multichannel_area_idx
                            .and_then(|idx| disc.areas.get(idx))
                    })
                    .or_else(|| disc.areas.first());
                if let Some(area) = area {
                    if let Some(t) = area.tracks.first() {
                        let disc_subtitle = disc
                            .disc_title
                            .clone()
                            .filter(|title| disc.album_title.as_deref() != Some(title.as_str()));
                        let catalog_number = disc
                            .disc_catalog_number
                            .clone()
                            .or_else(|| disc.album_catalog_number.clone());
                        let label = disc
                            .disc_publisher
                            .clone()
                            .or_else(|| disc.album_publisher.clone());
                        let genres = (!disc.genres.is_empty()).then(|| disc.genres.clone());
                        return Ok(ScannedTrack {
                            path: path.to_string(),
                            title: disc.album_title.clone().or_else(|| t.title.clone()),
                            artist: disc.album_artist.clone().or_else(|| t.artist.clone()),
                            album_artist: disc.album_artist.clone(),
                            album: disc.album_title.clone(),
                            year: disc.year,
                            track: Some(1),
                            track_total: Some(u16::from(area.track_count)),
                            disc: Some(disc.disc_num),
                            disc_total: disc.disc_total,
                            disc_subtitle,
                            label,
                            catalog_number,
                            recording_date: disc.recording_date.clone(),
                            genres,
                            duration: area.tracks.iter().map(|tr| tr.duration).sum(),
                            codec: if t.is_dst {
                                "sacd_dst".to_string()
                            } else {
                                "sacd_dsd".to_string()
                            },
                            sample_rate: t.sample_rate,
                            bit_rate: t.bit_rate as i64,
                            channels: t.channels as u32,
                            bits_per_sample: 1,
                            cover: directory_cover_thumbnail(),
                            file_size: reader.total_sectors as u64 * 2048,
                            ..Default::default()
                        });
                    }
                }
            }
        }
    }

    if crate::cue::is_cue_path(path) {
        if let Ok(cue) = crate::cue::CueSheet::parse_file(path) {
            let total_dur: f64 = cue.tracks.iter().filter_map(|t| t.duration).sum();
            return Ok(ScannedTrack {
                path: path.to_string(),
                title: cue.global_title.clone(),
                artist: cue.global_performer.clone(),
                album_artist: cue.global_performer.clone(),
                album: cue.global_title,
                duration: total_dur,
                codec: "cue".to_string(),
                sample_rate: 44_100,
                bit_rate: 1_411_200,
                channels: 2,
                bits_per_sample: 16,
                cover: directory_cover_thumbnail(),
                ..Default::default()
            });
        }
    }

    if crate::dsd::is_dsd_path(path) {
        let dsd_reader = fs::File::open(path)
            .ok()
            .and_then(|file| AudioReader::new(file).ok());
        let ffmpeg_tags = dsd_reader.as_ref().map(|reader| {
            let raw_metadata = reader.metadata();
            metadata::extract_tags_for_path(&raw_metadata, path)
        });
        let extension = path.to_ascii_lowercase();
        let (format, native_tags, native_cover_bytes) = if extension.ends_with(".dsf") {
            match crate::dsd::dsf::probe_dsf_header(path) {
                Ok(info) => {
                    let parsed_id3 = crate::dsd::dsf::read_dsf_id3v2_bytes(path, info.metadata_offset)
                        .and_then(|bytes| metadata::extract_tags_from_id3v2_bytes(&bytes));
                    let (id3_tags, id3_cover) = match parsed_id3 {
                        Some((tags, cover)) => (Some(tags), cover),
                        None => (None, None),
                    };
                    (
                        Some((
                            "dsd_dsf",
                            info.duration_seconds,
                            info.sample_rate,
                            info.channels,
                            info.data_size,
                        )),
                        id3_tags,
                        id3_cover,
                    )
                }
                Err(_) => (None, None, None),
            }
        } else if extension.ends_with(".dff") || extension.ends_with(".dsdiff") {
            let format = crate::dsd::dff::probe_dff_header(path).ok().map(|info| {
                (
                    "dsd_dff",
                    info.duration_seconds,
                    info.sample_rate,
                    info.channels,
                    info.data_size,
                )
            });
            let (dff_tags, dff_cover) = match crate::dsd::dff::read_dff_metadata(path) {
                Some(meta) => {
                    let diin_tags = metadata::Tags {
                        title: meta.title,
                        artist: meta.artist.clone(),
                        artists_list: meta.artist.map(|a| vec![a]),
                        ..Default::default()
                    };
                    let parsed_id3 = meta
                        .id3v2_bytes
                        .as_deref()
                        .and_then(metadata::extract_tags_from_id3v2_bytes);
                    match parsed_id3 {
                        Some((id3_tags, cover)) => {
                            (Some(metadata::merge_tags(id3_tags, Some(diin_tags))), cover)
                        }
                        None => (Some(diin_tags), None),
                    }
                }
                None => (None, None),
            };
            (format, dff_tags, dff_cover)
        } else {
            (None, None, None)
        };

        let merged_tags = match (native_tags, ffmpeg_tags) {
            (Some(primary), fallback) => Some(metadata::merge_tags(primary, fallback)),
            (None, fallback) => fallback,
        };
        let dsd_cover = cover_cache_dir
            .and_then(|dir| {
                native_cover_bytes
                    .as_deref()
                    .and_then(|bytes| metadata::save_cover_bytes_thumbnail(bytes, path, dir))
                    .or_else(|| {
                        dsd_reader.as_ref().and_then(|reader| {
                            metadata::extract_cover_thumbnail_with_fallback(
                                reader,
                                path,
                                dir,
                                directory_cover_thumbnail,
                            )
                        })
                    })
            })
            .or_else(directory_cover_thumbnail);

        if let Some((codec, duration, sample_rate, channels, file_size)) = format {
            let tags = merged_tags.unwrap_or_default();
            return Ok(ScannedTrack {
                path: path.to_string(),
                title: tags.title.or_else(|| {
                    Path::new(path)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .map(String::from)
                }),
                artist: tags.artist,
                album_artist: tags.album_artist,
                album: tags.album,
                year: tags.year,
                track: tags.track,
                disc: tags.disc,
                duration,
                codec: codec.to_string(),
                sample_rate,
                bit_rate: i64::from(sample_rate) * i64::from(channels),
                channels: u32::from(channels),
                bits_per_sample: 1,
                cover: dsd_cover,
                file_size,
                mtime: 0,
                ctime: 0,
                composers: tags.composers,
                artists_list: tags.artists_list,
                album_artists: tags.album_artists,
                conductors: tags.conductors,
                ensembles: tags.ensembles,
                performers: tags.performers,
                genres: tags.genres,
                work: tags.work,
                grouping: tags.grouping,
                movement_name: tags.movement_name,
                movement_number: tags.movement_number,
                movement_total: tags.movement_total,
                disc_subtitle: tags.disc_subtitle,
                track_total: tags.track_total,
                disc_total: tags.disc_total,
                label: tags.label,
                catalog_number: tags.catalog_number,
                recording_date: tags.recording_date,
                original_year: tags.original_year,
                comment: tags.comment,
                mb_work_id: tags.mb_work_id,
                mb_recording_id: tags.mb_recording_id,
                mb_release_id: tags.mb_release_id,
                mb_release_group_id: tags.mb_release_group_id,
            });
        }
    }

    let file = fs::File::open(path)?;
    let reader = AudioReader::new(file).map_err(|_| io::ErrorKind::InvalidData)?;

    let duration = reader.duration().map(|d| d.as_secs_f64()).unwrap_or(0.0);

    let info = reader.source_info();
    let stream_info = metadata::extract_stream_info(info);
    let mut codec = info.codec_name.clone().unwrap_or_default();

    if codec.is_empty() {
        codec = Path::new(path)
            .extension()
            .and_then(|ext| ext.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
    }

    let raw_metadata = reader.metadata();
    let tags = metadata::read_tags_for_scan(&raw_metadata, path);

    let cover = cover_cache_dir.and_then(|dir| {
        metadata::extract_cover_thumbnail_with_fallback(
            &reader,
            path,
            dir,
            directory_cover_thumbnail,
        )
    });

    Ok(ScannedTrack {
        path: path.to_string(),
        title: tags.title,
        artist: tags.artist,
        album_artist: tags.album_artist,
        album: tags.album,
        year: tags.year,
        track: tags.track,
        disc: tags.disc,
        duration,
        codec,
        sample_rate: stream_info.sample_rate,
        bit_rate: stream_info.bit_rate,
        channels: stream_info.channels,
        bits_per_sample: stream_info.bits_per_sample,
        cover,
        file_size: 0,
        mtime: 0,
        ctime: 0,
        composers: tags.composers,
        artists_list: tags.artists_list,
        album_artists: tags.album_artists,
        conductors: tags.conductors,
        ensembles: tags.ensembles,
        performers: tags.performers,
        genres: tags.genres,
        work: tags.work,
        grouping: tags.grouping,
        movement_name: tags.movement_name,
        movement_number: tags.movement_number,
        movement_total: tags.movement_total,
        disc_subtitle: tags.disc_subtitle,
        track_total: tags.track_total,
        disc_total: tags.disc_total,
        label: tags.label,
        catalog_number: tags.catalog_number,
        recording_date: tags.recording_date,
        original_year: tags.original_year,
        comment: tags.comment,
        mb_work_id: tags.mb_work_id,
        mb_recording_id: tags.mb_recording_id,
        mb_release_id: tags.mb_release_id,
        mb_release_group_id: tags.mb_release_group_id,
    })
}

struct DirectoryCover {
    source: PathBuf,
    cache_path: PathBuf,
    thumbnail: OnceLock<Option<String>>,
}

impl DirectoryCover {
    fn new(source: PathBuf, cache_dir: &str) -> Self {
        Self {
            cache_path: metadata::directory_cover_thumb_path(&source, cache_dir),
            source,
            thumbnail: OnceLock::new(),
        }
    }

    fn thumbnail(&self, cache_dir: &str) -> Option<&String> {
        self.thumbnail
            .get_or_init(|| metadata::extract_directory_cover_thumbnail(&self.source, cache_dir))
            .as_ref()
    }
}

fn cached_directory_cover(
    cache: &mut HashMap<PathBuf, Option<Arc<DirectoryCover>>>,
    source: &Path,
    cache_dir: &str,
) -> Option<Arc<DirectoryCover>> {
    let parent = source.parent()?.to_path_buf();
    cache
        .entry(parent)
        .or_insert_with(|| {
            metadata::find_directory_cover(source)
                .map(|cover| Arc::new(DirectoryCover::new(cover, cache_dir)))
        })
        .clone()
}

fn cover_requires_probe(
    cached: Option<&str>,
    directory_cover: Option<&DirectoryCover>,
    cache_dir: &str,
) -> bool {
    let Some(cached) = cached.map(Path::new) else {
        return directory_cover.is_some();
    };
    if metadata::is_directory_cover_thumbnail(cached) {
        return directory_cover.is_none_or(|cover| {
            cached != cover.cache_path || cover.thumbnail(cache_dir).is_none()
        });
    }
    !cached.exists()
}

type ProbeFile = (String, u64, u64, u64, Option<Arc<DirectoryCover>>);

struct ProbeResult {
    path: String,
    mtime: u64,
    ctime: u64,
    size: u64,
    has_directory_cover: bool,
    track: io::Result<ScannedTrack>,
    elapsed_ms: u128,
}

fn probe_audio_files_parallel(
    files: &[ProbeFile],
    cover_cache_dir: Option<&str>,
    cancel: &AtomicBool,
    on_result: &mut impl FnMut(ProbeResult),
) {
    if files.is_empty() {
        return;
    }

    let worker_count = std::thread::available_parallelism()
        .map(|parallelism| parallelism.get())
        .unwrap_or(1)
        .min(MAX_PROBE_WORKERS)
        .min(files.len());
    let next_index = AtomicUsize::new(0);
    let (sender, receiver) = mpsc::channel();

    thread::scope(|scope| {
        for _ in 0..worker_count {
            let sender = sender.clone();
            let next_index = &next_index;
            let cancel = &cancel;
            scope.spawn(move || loop {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                let index = next_index.fetch_add(1, Ordering::Relaxed);
                let Some((path, mtime, ctime, size, directory_cover)) = files.get(index) else {
                    break;
                };
                let started = Instant::now();
                let track = probe_fast_with_directory_cover(
                    path,
                    cover_cache_dir,
                    directory_cover.as_deref(),
                );
                if sender
                    .send((
                        index,
                        ProbeResult {
                            path: path.clone(),
                            mtime: *mtime,
                            ctime: *ctime,
                            size: *size,
                            has_directory_cover: directory_cover.is_some(),
                            track,
                            elapsed_ms: started.elapsed().as_millis(),
                        },
                    ))
                    .is_err()
                {
                    break;
                }
            });
        }
        drop(sender);

        let mut pending = BTreeMap::new();
        let mut next_index = 0;
        for (index, result) in receiver {
            pending.insert(index, result);
            while let Some(result) = pending.remove(&next_index) {
                on_result(result);
                next_index += 1;
            }
        }
        for (_, result) in pending {
            on_result(result);
        }
    });
}

pub fn file_stat(path: &Path) -> Option<(u64, u64, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()?
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    let ctime = meta
        .created()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(mtime);
    Some((mtime, ctime, meta.len()))
}

fn record_read_error(errors: &mut Vec<(String, &'static str)>, path: &Path, error: &io::Error) {
    let code = match error.raw_os_error() {
        Some(libc::EACCES) => "EACCES",
        Some(libc::EPERM) => "EPERM",
        Some(libc::EIO) => "EIO",
        _ => return,
    };
    errors.push((path.to_string_lossy().into_owned(), code));
}

pub fn scan_directories(
    dirs: &[String],
    cover_cache_dir: Option<&str>,
    incremental_data: Option<&[FileRecord]>,
    skip_unchanged: bool,
    cancel: &AtomicBool,
    callback: &dyn Fn(ScanEvent),
) {
    let scan_start = Instant::now();
    info!("开始扫描，目录数: {}", dirs.len());

    let existing: HashMap<&str, (u64, u64, Option<&str>, bool)> = incremental_data
        .map(|records| {
            records
                .iter()
                .map(|r| {
                    (
                        r.path.as_str(),
                        (r.mtime, r.size, r.cover_path.as_deref(), r.force_probe),
                    )
                })
                .collect()
        })
        .unwrap_or_default();

    let walk_start = Instant::now();
    let mut audio_files: Vec<ProbeFile> = Vec::new();
    let mut scanned_paths: Vec<String> = Vec::new();
    let mut cue_files: Vec<String> = Vec::new();
    let mut directory_cover_cache = HashMap::new();
    let mut unavailable_dirs: Vec<String> = Vec::new();
    let mut read_errors = Vec::new();

    for dir in dirs {
        if cancel.load(Ordering::Relaxed) {
            info!("扫描已取消（文件收集阶段）");
            return;
        }
        let dir_path = Path::new(dir);
        let metadata = fs::metadata(dir_path);
        if let Err(error) = &metadata {
            record_read_error(&mut read_errors, dir_path, error);
        }
        if !metadata.is_ok_and(|meta| meta.is_dir()) {
            warn!("跳过无效目录: {dir}");
            unavailable_dirs.push(dir.clone());
            continue;
        }
        let real_root = match fs::canonicalize(dir_path) {
            Ok(path) => path,
            Err(error) => {
                record_read_error(&mut read_errors, dir_path, &error);
                warn!(directory = dir, error = %error, "无法解析扫描根目录真实路径");
                unavailable_dirs.push(dir.clone());
                continue;
            }
        };
        let had_traversal_error = Cell::new(false);
        let walker = WalkDir::new(dir)
            .follow_links(true)
            .into_iter()
            .filter_entry(|entry| {
                if !entry.path_is_symlink() {
                    return true;
                }
                match fs::canonicalize(entry.path()) {
                    Ok(target) if target.starts_with(&real_root) => true,
                    Ok(target) => {
                        debug!(
                            path = %entry.path().display(),
                            target = %target.display(),
                            "跳过指向扫描根目录外部的软链"
                        );
                        false
                    }
                    Err(error) => {
                        had_traversal_error.set(true);
                        debug!(
                            path = %entry.path().display(),
                            error = %error,
                            "跳过无法解析的软链"
                        );
                        false
                    }
                }
            });
        for entry in walker {
            if cancel.load(Ordering::Relaxed) {
                return;
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    had_traversal_error.set(true);
                    if let Some(cause) = error.io_error() {
                        record_read_error(
                            &mut read_errors,
                            error.path().unwrap_or(dir_path),
                            cause,
                        );
                    }
                    warn!(directory = dir, error = %error, "目录遍历不完整，本轮不计算该目录下的删除项");
                    continue;
                }
            };
            let path = entry.path();
            if !entry.file_type().is_file() {
                continue;
            }
            if is_cue_file(path) {
                cue_files.push(path.to_string_lossy().into_owned());
                continue;
            }
            if !is_audio_file(path) {
                continue;
            }
            let path_str = path.to_string_lossy().into_owned();
            let Some((mtime, ctime, size)) = file_stat(path) else {
                had_traversal_error.set(true);
                warn!(path = %path.display(), "无法读取文件状态，本轮不计算所属目录下的删除项");
                continue;
            };
            scanned_paths.push(path_str.clone());
            let unchanged_cover = existing
                .get(path_str.as_str())
                .filter(|(old_mtime, old_size, _, force_probe)| {
                    skip_unchanged && !force_probe && *old_mtime == mtime && *old_size == size
                })
                .map(|(_, _, cover, _)| *cover);
            if let Some(cover) = unchanged_cover {
                if cover_cache_dir.is_none_or(|dir| {
                    cover.is_some_and(|cover| {
                        let cover = Path::new(cover);
                        cover == metadata::cover_thumb_path(&path_str, dir) && cover.is_file()
                    })
                }) {
                    continue;
                }
            }
            let directory_cover = cover_cache_dir
                .and_then(|dir| cached_directory_cover(&mut directory_cover_cache, path, dir));
            if let (Some(cover), Some(dir)) = (unchanged_cover, cover_cache_dir) {
                if !cover_requires_probe(cover, directory_cover.as_deref(), dir) {
                    continue;
                }
            }
            audio_files.push((path_str, mtime, ctime, size, directory_cover));
        }
        if had_traversal_error.get() {
            unavailable_dirs.push(dir.clone());
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return;
    }
    let total = audio_files.len() as u32;
    let walk_elapsed = walk_start.elapsed();
    info!(
        "目录遍历完成: 发现 {} 个音频文件，其中 {} 个需要处理，耗时 {:.2?}",
        scanned_paths.len(),
        total,
        walk_elapsed,
    );

    let parse_start = Instant::now();
    callback(ScanEvent::Progress {
        scanned: 0,
        total,
        current: None,
        tracks: Vec::new(),
        read_errors: std::mem::take(&mut read_errors),
    });
    let mut scanned: u32 = 0;
    let mut batch: Vec<ScannedTrack> = Vec::with_capacity(BATCH_SIZE);
    let mut slow_probes = 0_u32;
    let mut cover_cache_misses = 0_u32;
    let mut cancelled = false;
    probe_audio_files_parallel(&audio_files, cover_cache_dir, cancel, &mut |result| {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            return;
        }
        let current_name = Path::new(&result.path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned());

        let has_cover_cache_miss = result.has_directory_cover
            && result
                .track
                .as_ref()
                .is_ok_and(|track| track.cover.is_none());
        if result.elapsed_ms >= SLOW_PROBE_THRESHOLD_MS {
            slow_probes += 1;
            warn!(
                path = %result.path,
                elapsed_ms = result.elapsed_ms,
                cover_cache_miss = has_cover_cache_miss,
                "曲库元数据探测较慢"
            );
        }
        if has_cover_cache_miss {
            cover_cache_misses += 1;
            debug!(path = %result.path, "曲库封面缓存未命中");
        }

        match result.track {
            Ok(mut track) => {
                track.file_size = result.size;
                track.mtime = result.mtime;
                track.ctime = result.ctime;
                batch.push(track);
            }
            Err(error) => {
                record_read_error(&mut read_errors, Path::new(&result.path), &error);
                debug!("跳过文件 {}: {}", result.path, error);
            }
        }

        scanned += 1;

        if batch.len() + read_errors.len() >= BATCH_SIZE || scanned == total {
            callback(ScanEvent::Progress {
                scanned,
                total,
                current: current_name,
                read_errors: std::mem::take(&mut read_errors),
                tracks: std::mem::replace(&mut batch, Vec::with_capacity(BATCH_SIZE)),
            });
        }
    });

    if cancelled || cancel.load(Ordering::Relaxed) {
        info!("扫描已取消（元数据提取阶段，已处理 {scanned}/{total}）");
        callback(ScanEvent::Done {
            scanned,
            total,
            removed_paths: Vec::new(),
            cue_files: std::mem::take(&mut cue_files),
            unavailable_dirs,
        });
        return;
    }

    let removed_paths = collect_removed_paths(&existing, &scanned_paths, &unavailable_dirs);

    if !removed_paths.is_empty() {
        info!("发现 {} 个已删除文件", removed_paths.len());
    }

    let parse_elapsed = parse_start.elapsed();
    let total_elapsed = scan_start.elapsed();
    let throughput = if parse_elapsed.as_secs_f64() > 0.0 {
        scanned as f64 / parse_elapsed.as_secs_f64()
    } else {
        0.0
    };
    info!(
        "扫描完成: 处理 {}/{} 个文件，目录遍历 {:.2?}，元数据解析 {:.2?}，总计 {:.2?}（{:.0} 文件/秒，慢探测 {}，封面缓存未命中 {}）",
        scanned,
        scanned_paths.len(),
        walk_elapsed,
        parse_elapsed,
        total_elapsed,
        throughput,
        slow_probes,
        cover_cache_misses,
    );

    callback(ScanEvent::Done {
        scanned,
        total,
        removed_paths,
        cue_files,
        unavailable_dirs,
    });
}

pub fn probe_sacd_tracks(iso_path: &str) -> Vec<ScannedTrack> {
    let (mtime, ctime, file_size) = file_stat(Path::new(iso_path)).unwrap_or((0, 0, 0));
    let Ok(mut reader) = crate::sacd::IsoReader::open(iso_path) else {
        return Vec::new();
    };
    let Ok(disc) = crate::sacd::SacdDisc::parse(&mut reader) else {
        return Vec::new();
    };

    let area = if let Some(idx) = disc.stereo_area_idx {
        disc.areas.get(idx)
    } else if let Some(idx) = disc.multichannel_area_idx {
        disc.areas.get(idx)
    } else {
        disc.areas.first()
    };

    let Some(area) = area else {
        return Vec::new();
    };

    let disc_subtitle = disc
        .disc_title
        .clone()
        .filter(|title| disc.album_title.as_deref() != Some(title.as_str()));
    let catalog_number = disc
        .disc_catalog_number
        .clone()
        .or_else(|| disc.album_catalog_number.clone());
    let label = disc
        .disc_publisher
        .clone()
        .or_else(|| disc.album_publisher.clone());
    let genres = (!disc.genres.is_empty()).then(|| disc.genres.clone());
    let album_artists = disc.album_artist.clone().map(|a| vec![a]);
    let track_total = Some(u16::from(area.track_count));

    let mut tracks = Vec::new();
    for t in &area.tracks {
        let artist = t.artist.clone().or_else(|| disc.album_artist.clone());
        let artists_list = artist.clone().map(|a| vec![a]);
        let mut composers_vec = Vec::new();
        if let Some(c) = t.composer.as_ref().filter(|s| !s.trim().is_empty()) {
            composers_vec.push(c.clone());
        } else if let Some(s) = t.songwriter.as_ref().filter(|s| !s.trim().is_empty()) {
            composers_vec.push(s.clone());
        }
        let composers = (!composers_vec.is_empty()).then_some(composers_vec);
        let performers = t
            .arranger
            .as_ref()
            .filter(|s| !s.trim().is_empty())
            .map(|a| vec![format!("{a} (arranger)")]);

        tracks.push(ScannedTrack {
            path: t.virtual_path.clone(),
            title: t.title.clone(),
            artist,
            album_artist: disc.album_artist.clone(),
            album: t.album.clone().or_else(|| disc.album_title.clone()),
            year: disc.year,
            track: Some(t.track_num),
            track_total,
            disc: Some(disc.disc_num),
            disc_total: disc.disc_total,
            disc_subtitle: disc_subtitle.clone(),
            duration: t.duration,
            codec: if t.is_dst {
                "sacd_dst".to_string()
            } else {
                "sacd_dsd".to_string()
            },
            sample_rate: t.sample_rate,
            bit_rate: t.bit_rate as i64,
            channels: t.channels as u32,
            bits_per_sample: 1,
            cover: None,
            file_size,
            mtime,
            ctime,
            composers,
            artists_list,
            album_artists: album_artists.clone(),
            performers,
            genres: genres.clone(),
            label: label.clone(),
            catalog_number: catalog_number.clone(),
            recording_date: disc.recording_date.clone(),
            comment: t.message.clone(),
            ..Default::default()
        });
    }
    tracks
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::io::Write;

    fn id3v23_frame(id: &[u8; 4], value: &str) -> Vec<u8> {
        let mut payload = vec![0];
        payload.extend_from_slice(value.as_bytes());
        let mut frame = Vec::with_capacity(10 + payload.len());
        frame.extend_from_slice(id);
        frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&payload);
        frame
    }

    fn id3v23_picture_frame() -> Vec<u8> {
        let mut picture = vec![
            0, b'i', b'm', b'a', b'g', b'e', b'/', b'p', b'n', b'g', 0, 3, 0,
        ];
        let mut image = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut image, image::ImageFormat::Png)
            .unwrap();
        picture.extend_from_slice(image.get_ref());

        let mut frame = Vec::with_capacity(10 + picture.len());
        frame.extend_from_slice(b"APIC");
        frame.extend_from_slice(&(picture.len() as u32).to_be_bytes());
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&picture);
        frame
    }

    fn synchsafe(value: usize) -> [u8; 4] {
        [
            ((value >> 21) & 0x7f) as u8,
            ((value >> 14) & 0x7f) as u8,
            ((value >> 7) & 0x7f) as u8,
            (value & 0x7f) as u8,
        ]
    }

    fn write_tagged_dsf(path: &Path) {
        let frames = [
            id3v23_frame(b"TIT2", "DSD Track"),
            id3v23_frame(b"TPE1", "DSD Artist"),
            id3v23_frame(b"TALB", "DSD Album"),
            id3v23_frame(b"TRCK", "2"),
            id3v23_picture_frame(),
        ]
        .concat();
        let mut id3 = Vec::with_capacity(10 + frames.len());
        id3.extend_from_slice(b"ID3");
        id3.extend_from_slice(&[3, 0, 0]);
        id3.extend_from_slice(&synchsafe(frames.len()));
        id3.extend_from_slice(&frames);

        let payload_size = 8192u64;
        let metadata_offset = 28 + 52 + 12 + payload_size;
        let file_size = metadata_offset + id3.len() as u64;
        let mut file = fs::File::create(path).unwrap();
        file.write_all(b"DSD ").unwrap();
        file.write_all(&28u64.to_le_bytes()).unwrap();
        file.write_all(&file_size.to_le_bytes()).unwrap();
        file.write_all(&metadata_offset.to_le_bytes()).unwrap();
        file.write_all(b"fmt ").unwrap();
        file.write_all(&52u64.to_le_bytes()).unwrap();
        file.write_all(&1u32.to_le_bytes()).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.write_all(&2u32.to_le_bytes()).unwrap();
        file.write_all(&2u32.to_le_bytes()).unwrap();
        file.write_all(&2_822_400u32.to_le_bytes()).unwrap();
        file.write_all(&1u32.to_le_bytes()).unwrap();
        file.write_all(&(2_822_400u64 * 2).to_le_bytes()).unwrap();
        file.write_all(&4096u32.to_le_bytes()).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&(payload_size + 12).to_le_bytes()).unwrap();
        file.write_all(&vec![0x69; payload_size as usize]).unwrap();
        file.write_all(&id3).unwrap();
    }

    #[test]
    fn native_dsd_and_aiff_extensions_are_part_of_the_local_library_surface() {
        assert!(is_audio_file(Path::new("album/track.dsf")));
        assert!(is_audio_file(Path::new("album/track.DFF")));
        assert!(is_audio_file(Path::new("album/track.dsdiff")));
        assert!(is_audio_file(Path::new("album/track.aif")));
        assert!(is_audio_file(Path::new("album/track.AIFF")));
    }

    #[test]
    fn dsf_scan_preserves_container_tags_while_using_native_dsd_format() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("tagged.dsf");
        write_tagged_dsf(&path);

        let track = probe_fast(path.to_str().unwrap(), None).unwrap();
        assert_eq!(track.title.as_deref(), Some("DSD Track"));
        assert_eq!(track.artist.as_deref(), Some("DSD Artist"));
        assert_eq!(track.album.as_deref(), Some("DSD Album"));
        assert_eq!(track.track, Some(2));
        assert_eq!(track.codec, "dsd_dsf");
        assert_eq!(track.sample_rate, 2_822_400);
        assert_eq!(track.bits_per_sample, 1);
    }

    #[test]
    fn dsf_scan_extracts_embedded_cover_after_native_probe() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("tagged.dsf");
        let cache = temp.path().join("cache");
        write_tagged_dsf(&path);

        let track = probe_fast(path.to_str().unwrap(), cache.to_str()).unwrap();
        let cover = track.cover.expect("DSF embedded cover should be cached");
        assert!(Path::new(&cover).exists());
    }

    fn id3v24_utf8_frame(id: &[u8; 4], value: &str) -> Vec<u8> {
        let mut payload = vec![3];
        payload.extend_from_slice(value.as_bytes());
        let mut frame = Vec::with_capacity(10 + payload.len());
        frame.extend_from_slice(id);
        frame.extend_from_slice(&synchsafe(payload.len()));
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&payload);
        frame
    }

    fn id3v24_txxx_frame(desc: &str, value: &str) -> Vec<u8> {
        let mut payload = vec![3];
        payload.extend_from_slice(desc.as_bytes());
        payload.push(0);
        payload.extend_from_slice(value.as_bytes());
        let mut frame = Vec::with_capacity(10 + payload.len());
        frame.extend_from_slice(b"TXXX");
        frame.extend_from_slice(&synchsafe(payload.len()));
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&payload);
        frame
    }

    fn id3v24_picture_frame() -> Vec<u8> {
        let mut picture = vec![
            0, b'i', b'm', b'a', b'g', b'e', b'/', b'p', b'n', b'g', 0, 3, 0,
        ];
        let mut image = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut image, image::ImageFormat::Png)
            .unwrap();
        picture.extend_from_slice(image.get_ref());

        let mut frame = Vec::with_capacity(10 + picture.len());
        frame.extend_from_slice(b"APIC");
        frame.extend_from_slice(&synchsafe(picture.len()));
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&picture);
        frame
    }

    fn write_classical_dsf(path: &Path, channels: u32) {
        let frames = [
            id3v24_utf8_frame(b"TIT2", "I. Allegro"),
            id3v24_utf8_frame(b"TPE1", "Wiener Philharmoniker"),
            id3v24_utf8_frame(b"TALB", "Mozart: Late Symphonies"),
            id3v24_utf8_frame(b"TCOM", "Wolfgang Amadeus Mozart"),
            id3v24_utf8_frame(b"TPE3", "Karl Böhm"),
            id3v24_utf8_frame(b"TPUB", "Deutsche Grammophon"),
            id3v24_utf8_frame(b"TRCK", "1/4"),
            id3v24_utf8_frame(b"TPOS", "2/3"),
            id3v24_txxx_frame("WORK", "Symphony No. 40 in G minor, K. 550"),
            id3v24_txxx_frame("CATALOGNUMBER", "447 416-2"),
            id3v24_picture_frame(),
        ]
        .concat();
        let mut id3 = Vec::with_capacity(10 + frames.len());
        id3.extend_from_slice(b"ID3");
        id3.extend_from_slice(&[4, 0, 0]);
        id3.extend_from_slice(&synchsafe(frames.len()));
        id3.extend_from_slice(&frames);

        let payload_size = 4096u64 * u64::from(channels);
        let metadata_offset = 28 + 52 + 12 + payload_size;
        let file_size = metadata_offset + id3.len() as u64;
        let mut file = fs::File::create(path).unwrap();
        file.write_all(b"DSD ").unwrap();
        file.write_all(&28u64.to_le_bytes()).unwrap();
        file.write_all(&file_size.to_le_bytes()).unwrap();
        file.write_all(&metadata_offset.to_le_bytes()).unwrap();
        file.write_all(b"fmt ").unwrap();
        file.write_all(&52u64.to_le_bytes()).unwrap();
        file.write_all(&1u32.to_le_bytes()).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.write_all(&channels.to_le_bytes()).unwrap();
        file.write_all(&channels.to_le_bytes()).unwrap();
        file.write_all(&2_822_400u32.to_le_bytes()).unwrap();
        file.write_all(&1u32.to_le_bytes()).unwrap();
        file.write_all(&(2_822_400u64 * 2).to_le_bytes()).unwrap();
        file.write_all(&4096u32.to_le_bytes()).unwrap();
        file.write_all(&0u32.to_le_bytes()).unwrap();
        file.write_all(b"data").unwrap();
        file.write_all(&(payload_size + 12).to_le_bytes()).unwrap();
        file.write_all(&vec![0x69; payload_size as usize]).unwrap();
        file.write_all(&id3).unwrap();
    }

    fn write_classical_dff(path: &Path) {
        let mut prop_body = Vec::new();
        prop_body.extend_from_slice(b"SND ");
        prop_body.extend_from_slice(b"FS  ");
        prop_body.extend_from_slice(&4u64.to_be_bytes());
        prop_body.extend_from_slice(&2_822_400u32.to_be_bytes());
        prop_body.extend_from_slice(b"CHNL");
        prop_body.extend_from_slice(&10u64.to_be_bytes());
        prop_body.extend_from_slice(&2u16.to_be_bytes());
        prop_body.extend_from_slice(b"SLFTSRGT");

        let dsd_data = vec![0x69u8; 4096];

        let mut diin_body = Vec::new();
        let diti_text = b"Cello Suite No. 1: Prelude";
        diin_body.extend_from_slice(b"DITI");
        diin_body.extend_from_slice(&((4 + diti_text.len()) as u64).to_be_bytes());
        diin_body.extend_from_slice(&(diti_text.len() as u32).to_be_bytes());
        diin_body.extend_from_slice(diti_text);
        if diti_text.len() % 2 == 1 {
            diin_body.push(0);
        }
        let diar_text = b"Mstislav Rostropovich";
        diin_body.extend_from_slice(b"DIAR");
        diin_body.extend_from_slice(&((4 + diar_text.len()) as u64).to_be_bytes());
        diin_body.extend_from_slice(&(diar_text.len() as u32).to_be_bytes());
        diin_body.extend_from_slice(diar_text);
        if diar_text.len() % 2 == 1 {
            diin_body.push(0);
        }

        let frames = [
            id3v24_utf8_frame(b"TCOM", "Johann Sebastian Bach"),
            id3v24_utf8_frame(b"TALB", "Bach: Cello Suites"),
            id3v24_txxx_frame("WORK", "Cello Suite No. 1 in G major, BWV 1007"),
            id3v24_picture_frame(),
        ]
        .concat();
        let mut id3 = Vec::with_capacity(10 + frames.len());
        id3.extend_from_slice(b"ID3");
        id3.extend_from_slice(&[4, 0, 0]);
        id3.extend_from_slice(&synchsafe(frames.len()));
        id3.extend_from_slice(&frames);

        let mut body = Vec::new();
        body.extend_from_slice(b"DSD ");
        body.extend_from_slice(b"PROP");
        body.extend_from_slice(&(prop_body.len() as u64).to_be_bytes());
        body.extend_from_slice(&prop_body);
        body.extend_from_slice(b"DSD ");
        body.extend_from_slice(&(dsd_data.len() as u64).to_be_bytes());
        body.extend_from_slice(&dsd_data);
        body.extend_from_slice(b"DIIN");
        body.extend_from_slice(&(diin_body.len() as u64).to_be_bytes());
        body.extend_from_slice(&diin_body);
        body.extend_from_slice(b"ID3 ");
        body.extend_from_slice(&(id3.len() as u64).to_be_bytes());
        body.extend_from_slice(&id3);

        let mut file = fs::File::create(path).unwrap();
        file.write_all(b"FRM8").unwrap();
        file.write_all(&(body.len() as u64).to_be_bytes()).unwrap();
        file.write_all(&body).unwrap();
    }

    #[test]
    fn dsf_classical_and_multichannel_metadata_scan_works() {
        let temp = tempfile::tempdir().unwrap();
        let stereo_path = temp.path().join("mozart-stereo.dsf");
        let mch_path = temp.path().join("mozart-51.dsf");
        write_classical_dsf(&stereo_path, 2);
        write_classical_dsf(&mch_path, 6);

        let stereo = probe_fast(stereo_path.to_str().unwrap(), None).unwrap();
        assert_eq!(
            stereo.composers,
            Some(vec!["Wolfgang Amadeus Mozart".to_string()])
        );
        assert_eq!(stereo.conductors, Some(vec!["Karl Böhm".to_string()]));
        assert_eq!(
            stereo.work.as_deref(),
            Some("Symphony No. 40 in G minor, K. 550")
        );
        assert_eq!(stereo.label.as_deref(), Some("Deutsche Grammophon"));
        assert_eq!(stereo.catalog_number.as_deref(), Some("447 416-2"));
        assert_eq!(stereo.track, Some(1));
        assert_eq!(stereo.track_total, Some(4));
        assert_eq!(stereo.disc, Some(2));
        assert_eq!(stereo.disc_total, Some(3));

        let mch = probe_fast(mch_path.to_str().unwrap(), None).unwrap();
        assert_eq!(mch.channels, 6);
        assert_eq!(mch.codec, "dsd_dsf");
        assert_eq!(
            mch.composers,
            Some(vec!["Wolfgang Amadeus Mozart".to_string()])
        );
        assert!(crate::dsd::DsfReader::open(&mch_path).is_err());
    }

    #[test]
    fn dff_diin_and_trailing_id3_metadata_and_cover_are_extracted() {
        let temp = tempfile::tempdir().unwrap();
        let dff_path = temp.path().join("bach.dff");
        let cache = temp.path().join("cache");
        write_classical_dff(&dff_path);

        let track = probe_fast(dff_path.to_str().unwrap(), cache.to_str()).unwrap();
        assert_eq!(track.codec, "dsd_dff");
        assert_eq!(track.title.as_deref(), Some("Cello Suite No. 1: Prelude"));
        assert_eq!(track.artist.as_deref(), Some("Mstislav Rostropovich"));
        assert_eq!(
            track.composers,
            Some(vec!["Johann Sebastian Bach".to_string()])
        );
        assert_eq!(track.album.as_deref(), Some("Bach: Cello Suites"));
        assert_eq!(
            track.work.as_deref(),
            Some("Cello Suite No. 1 in G major, BWV 1007")
        );
        let cover = track.cover.expect("DFF trailing ID3 cover should be cached");
        assert!(Path::new(&cover).exists());
    }

    #[test]
    fn incremental_scan_rebuilds_missing_embedded_cover() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("tagged.dsf");
        let cache = temp.path().join("cache");
        write_tagged_dsf(&path);

        let source = path.to_str().unwrap();
        let track = probe_fast(source, cache.to_str()).unwrap();
        let cover = track.cover.unwrap();
        let original = fs::read(&cover).unwrap();
        fs::remove_file(&cover).unwrap();
        let (mtime, _, size) = file_stat(&path).unwrap();
        let records = [FileRecord {
            path: source.to_owned(),
            mtime,
            size,
            cover_path: Some(cover.clone()),
            force_probe: false,
        }];

        scan_directories(
            &[temp.path().to_str().unwrap().to_owned()],
            cache.to_str(),
            Some(&records),
            true,
            &AtomicBool::new(false),
            &|_| {},
        );
        assert_eq!(fs::read(&cover).unwrap(), original);
    }

    #[test]
    fn traversal_error_suppresses_removals_for_the_whole_root() {
        let root = Path::new("music");
        let visible = root.join("visible.mp3").to_string_lossy().into_owned();
        let hidden = root.join("restricted").join("hidden.flac");
        let outside = Path::new("other").join("removed.ogg");
        let hidden = hidden.to_string_lossy().into_owned();
        let outside = outside.to_string_lossy().into_owned();
        let existing = HashMap::from([
            (visible.as_str(), (1, 1, None::<&str>)),
            (hidden.as_str(), (1, 1, None::<&str>)),
            (outside.as_str(), (1, 1, None::<&str>)),
        ]);

        let removed = collect_removed_paths(
            &existing,
            std::slice::from_ref(&visible),
            &[root.to_string_lossy().into_owned()],
        );

        assert_eq!(removed, vec![outside]);
    }

    #[test]
    fn complete_scan_reports_missing_paths() {
        let present = Path::new("music")
            .join("present.mp3")
            .to_string_lossy()
            .into_owned();
        let missing = Path::new("music")
            .join("missing.mp3")
            .to_string_lossy()
            .into_owned();
        let existing = HashMap::from([
            (present.as_str(), (1, 1, None::<&str>)),
            (missing.as_str(), (1, 1, None::<&str>)),
        ]);

        let removed = collect_removed_paths(&existing, std::slice::from_ref(&present), &[]);

        assert_eq!(removed, vec![missing]);
    }
}
