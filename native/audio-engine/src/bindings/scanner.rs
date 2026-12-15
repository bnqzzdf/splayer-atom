use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi_derive::napi;
use parking_lot::Mutex;
use tracing::info;

use crate::scanner;

static SCAN_CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

#[napi(object)]
pub struct FileRecord {
    pub path: String,
    pub mtime: f64,
    pub size: f64,
    pub cover_path: Option<String>,
    pub force_probe: Option<bool>,
}

#[napi(object)]
pub struct JsScannedTrack {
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
    pub file_size: f64,
    pub mtime: f64,
    pub ctime: f64,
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

impl From<scanner::ScannedTrack> for JsScannedTrack {
    fn from(track: scanner::ScannedTrack) -> Self {
        Self {
            path: track.path,
            title: track.title,
            artist: track.artist,
            album_artist: track.album_artist,
            album: track.album,
            year: track.year,
            track: track.track,
            disc: track.disc,
            duration: track.duration,
            codec: track.codec,
            sample_rate: track.sample_rate,
            bit_rate: track.bit_rate,
            channels: track.channels,
            bits_per_sample: track.bits_per_sample,
            cover: track.cover,
            file_size: track.file_size as f64,
            mtime: track.mtime as f64,
            ctime: track.ctime as f64,
            composers: track.composers,
            artists_list: track.artists_list,
            album_artists: track.album_artists,
            conductors: track.conductors,
            ensembles: track.ensembles,
            performers: track.performers,
            genres: track.genres,
            work: track.work,
            grouping: track.grouping,
            movement_name: track.movement_name,
            movement_number: track.movement_number,
            movement_total: track.movement_total,
            disc_subtitle: track.disc_subtitle,
            track_total: track.track_total,
            disc_total: track.disc_total,
            label: track.label,
            catalog_number: track.catalog_number,
            recording_date: track.recording_date,
            original_year: track.original_year,
            comment: track.comment,
            mb_work_id: track.mb_work_id,
            mb_recording_id: track.mb_recording_id,
            mb_release_id: track.mb_release_id,
            mb_release_group_id: track.mb_release_group_id,
        }
    }
}

#[napi(object)]
pub struct JsScanReadError {
    pub path: String,
    pub code: String,
}

#[napi(object)]
#[derive(Default)]
pub struct JsScanEvent {
    pub event_type: String,
    pub scanned: u32,
    pub total: u32,
    pub current: Option<String>,
    pub tracks: Option<Vec<JsScannedTrack>>,
    pub read_errors: Option<Vec<JsScanReadError>>,
    pub removed_paths: Option<Vec<String>>,
    pub cue_files: Option<Vec<String>>,
    pub unavailable_dirs: Option<Vec<String>>,
}

#[napi(
    ts_args_type = "dirs: Array<string>, callback: (event: JsScanEvent) => void, coverCacheDir?: string | undefined | null, incrementalData?: Array<FileRecord> | undefined | null, skipUnchanged?: boolean | undefined | null"
)]
pub fn scan_dirs(
    dirs: Vec<String>,
    callback: Function<JsScanEvent, ()>,
    cover_cache_dir: Option<String>,
    incremental_data: Option<Vec<FileRecord>>,
    skip_unchanged: Option<bool>,
) -> Result<()> {
    let tsfn = callback.build_threadsafe_function().build()?;

    let records: Option<Vec<scanner::FileRecord>> = incremental_data.map(|data| {
        data.into_iter()
            .map(|r| scanner::FileRecord {
                path: r.path,
                mtime: r.mtime as u64,
                size: r.size as u64,
                cover_path: r.cover_path,
                force_probe: r.force_probe.unwrap_or(false),
            })
            .collect()
    });

    let cancel = Arc::new(AtomicBool::new(false));
    *SCAN_CANCEL.lock() = Some(Arc::clone(&cancel));

    thread::spawn(move || {
        let emit = |event: scanner::ScanEvent| {
            let js_event = match event {
                scanner::ScanEvent::Progress {
                    scanned,
                    total,
                    current,
                    tracks,
                    read_errors,
                } => JsScanEvent {
                    event_type: "progress".into(),
                    scanned,
                    total,
                    current,
                    read_errors: Some(
                        read_errors
                            .into_iter()
                            .map(|(path, code)| JsScanReadError {
                                path,
                                code: code.into(),
                            })
                            .collect(),
                    ),
                    tracks: Some(tracks.into_iter().map(JsScannedTrack::from).collect()),
                    ..Default::default()
                },
                scanner::ScanEvent::Done {
                    scanned,
                    total,
                    removed_paths,
                    cue_files,
                    unavailable_dirs,
                } => JsScanEvent {
                    event_type: "done".into(),
                    scanned,
                    total,
                    removed_paths: Some(removed_paths),
                    cue_files: Some(cue_files),
                    unavailable_dirs: Some(unavailable_dirs),
                    ..Default::default()
                },
            };
            tsfn.call(js_event, ThreadsafeFunctionCallMode::NonBlocking);
        };

        scanner::scan_directories(
            &dirs,
            cover_cache_dir.as_deref(),
            records.as_deref(),
            skip_unchanged.unwrap_or(true),
            &cancel,
            &emit,
        );

        let mut active = SCAN_CANCEL.lock();
        if active
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, &cancel))
        {
            *active = None;
        }
    });

    Ok(())
}

#[napi]
pub fn cancel_scan() {
    if let Some(cancel) = SCAN_CANCEL.lock().as_ref() {
        cancel.store(true, Ordering::Release);
        info!("已发送扫描取消信号");
    }
}
