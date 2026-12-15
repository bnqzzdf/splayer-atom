
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use audio_engine_core::scanner::{FileRecord, ScanEvent, ScannedTrack};

#[derive(Default)]
struct EventSink(Arc<Mutex<Vec<ScanEvent>>>);

impl EventSink {
    fn take_events(&self) -> Vec<ScanEvent> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

fn unique_temp_dir(name: &str) -> PathBuf {
    let dir =
        std::env::temp_dir().join(format!("audio-engine-core-{}-{}", name, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("failed to create temp dir");
    dir
}

fn write_test_wav(path: &std::path::Path) {
    let sample_rate = 44_100u32;
    let channels = 1u16;
    let bits_per_sample = 16u16;
    let samples = 256u32;
    let block_align = channels * (bits_per_sample / 8);
    let byte_rate = sample_rate * u32::from(block_align);
    let data_size = samples * u32::from(block_align);
    let riff_size = 36 + data_size;
    let mut bytes = Vec::with_capacity((44 + data_size) as usize);
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&riff_size.to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&channels.to_le_bytes());
    bytes.extend_from_slice(&sample_rate.to_le_bytes());
    bytes.extend_from_slice(&byte_rate.to_le_bytes());
    bytes.extend_from_slice(&block_align.to_le_bytes());
    bytes.extend_from_slice(&bits_per_sample.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_size.to_le_bytes());
    bytes.resize(44 + data_size as usize, 0);
    fs::write(path, bytes).expect("failed to write test wav");
}

#[test]
fn scan_empty_directory_produces_done_event() {
    let dir = unique_temp_dir("empty");
    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(false);

    audio_engine_core::scanner::scan_directories(
        &[dir.to_string_lossy().into_owned()],
        None,
        None,
        true,
        &cancel,
        &callback,
    );

    let _ = fs::remove_dir_all(&dir);

    let events = sink.take_events();
    assert_eq!(events.len(), 2);
    assert!(matches!(
        events[0],
        ScanEvent::Progress {
            scanned: 0,
            total: 0,
            ..
        }
    ));
    match &events[1] {
        ScanEvent::Done {
            scanned,
            total,
            removed_paths,
            cue_files,
            unavailable_dirs,
        } => {
            assert_eq!(*scanned, 0);
            assert_eq!(*total, 0);
            assert!(removed_paths.is_empty());
            assert!(cue_files.is_empty());
            assert!(unavailable_dirs.is_empty());
        }
        ScanEvent::Progress { .. } => panic!("unexpected Progress event"),
    }
}

#[test]
fn scan_nonexistent_directory_reports_unavailable() {
    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(false);

    audio_engine_core::scanner::scan_directories(
        &["/no/such/audio-engine-core-directory".to_string()],
        None,
        None,
        true,
        &cancel,
        &callback,
    );

    let events = sink.take_events();
    assert_eq!(events.len(), 2);
    match &events[1] {
        ScanEvent::Done {
            scanned,
            total,
            unavailable_dirs,
            ..
        } => {
            assert_eq!(*scanned, 0);
            assert_eq!(*total, 0);
            assert_eq!(unavailable_dirs.len(), 1);
            assert!(unavailable_dirs[0].contains("no/such/audio-engine-core-directory"));
        }
        ScanEvent::Progress { .. } => panic!("unexpected Progress event"),
    }
}

#[cfg(unix)]
#[test]
fn scan_skips_symlink_targets_outside_configured_root() {
    use std::os::unix::fs::symlink;

    let root = unique_temp_dir("symlink-root");
    let outside = unique_temp_dir("symlink-outside");
    write_test_wav(&outside.join("outside.wav"));
    symlink(&outside, root.join("external")).expect("failed to create symlink");

    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(false);

    audio_engine_core::scanner::scan_directories(
        &[root.to_string_lossy().into_owned()],
        None,
        None,
        true,
        &cancel,
        &callback,
    );

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&outside);

    let events = sink.take_events();
    let done = events
        .iter()
        .find_map(|event| match event {
            ScanEvent::Done { scanned, total, .. } => Some((*scanned, *total)),
            _ => None,
        })
        .expect("missing done event");
    assert_eq!(done, (0, 0));
}

#[cfg(unix)]
#[test]
fn scan_allows_configured_root_itself_to_be_a_symlink() {
    use std::os::unix::fs::symlink;

    let real_root = unique_temp_dir("symlink-configured-real");
    let alias_parent = unique_temp_dir("symlink-configured-alias");
    let alias = alias_parent.join("music");
    write_test_wav(&real_root.join("inside.wav"));
    symlink(&real_root, &alias).expect("failed to create configured root symlink");

    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(false);

    audio_engine_core::scanner::scan_directories(
        &[alias.to_string_lossy().into_owned()],
        None,
        None,
        true,
        &cancel,
        &callback,
    );

    let _ = fs::remove_dir_all(&alias_parent);
    let _ = fs::remove_dir_all(&real_root);

    let events = sink.take_events();
    let done = events
        .iter()
        .find_map(|event| match event {
            ScanEvent::Done { scanned, total, .. } => Some((*scanned, *total)),
            _ => None,
        })
        .expect("missing done event");
    assert_eq!(done, (1, 1));
}

#[cfg(unix)]
#[test]
fn broken_internal_symlink_does_not_trigger_removal() {
    use std::os::unix::fs::symlink;

    let root = unique_temp_dir("broken-symlink-root");
    let target = root.join("target");
    fs::create_dir_all(&target).expect("failed to create symlink target");
    let link = root.join("linked");
    symlink(&target, &link).expect("failed to create symlink");
    let previous_path = link.join("track.wav");
    fs::remove_dir_all(&target).expect("failed to remove symlink target");

    let records = vec![FileRecord {
        path: previous_path.to_string_lossy().into_owned(),
        mtime: 1,
        size: 1,
        cover_path: None,
        force_probe: false,
    }];
    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(false);

    audio_engine_core::scanner::scan_directories(
        &[root.to_string_lossy().into_owned()],
        None,
        Some(&records),
        true,
        &cancel,
        &callback,
    );

    let _ = fs::remove_dir_all(&root);
    let events = sink.take_events();
    let done = events
        .iter()
        .find_map(|event| match event {
            ScanEvent::Done {
                removed_paths,
                unavailable_dirs,
                ..
            } => Some((removed_paths, unavailable_dirs)),
            _ => None,
        })
        .expect("missing done event");
    assert!(done.0.is_empty());
    assert_eq!(done.1.len(), 1);
}

#[test]
fn scan_cancelled_during_walk_phase_stops_early() {
    let dir = unique_temp_dir("cancelled");
    let sink = EventSink::default();
    let callback = |event: ScanEvent| sink.0.lock().unwrap().push(event);
    let cancel = AtomicBool::new(true);

    audio_engine_core::scanner::scan_directories(
        &[dir.to_string_lossy().into_owned()],
        None,
        None,
        true,
        &cancel,
        &callback,
    );

    let _ = fs::remove_dir_all(&dir);

    assert!(sink.take_events().is_empty());
}

#[test]
fn file_record_round_trips_path_mtime_size() {
    let record = FileRecord {
        path: "tests/fixtures/track.mp3".to_string(),
        mtime: 1_000_000,
        size: 2_048,
        cover_path: None,
        force_probe: false,
    };

    assert_eq!(record.path, "tests/fixtures/track.mp3");
    assert_eq!(record.mtime, 1_000_000);
    assert_eq!(record.size, 2_048);
    assert_eq!(record.cover_path, None);
}

#[test]
fn force_rescan_processes_unchanged_existing_file() {
    let dir = unique_temp_dir("force-rescan");
    let wav = dir.join("track.wav");
    write_test_wav(&wav);
    let (mtime, _ctime, size) = audio_engine_core::scanner::file_stat(&wav).expect("test wav stat");
    let records = vec![FileRecord {
        path: wav.to_string_lossy().into_owned(),
        mtime,
        size,
        cover_path: None,
        force_probe: false,
    }];
    let cancel = AtomicBool::new(false);

    let incremental_sink = EventSink::default();
    let incremental_callback = |event: ScanEvent| incremental_sink.0.lock().unwrap().push(event);
    audio_engine_core::scanner::scan_directories(
        &[dir.to_string_lossy().into_owned()],
        None,
        Some(&records),
        true,
        &cancel,
        &incremental_callback,
    );
    let incremental = incremental_sink.take_events();
    assert_eq!(incremental.len(), 2);
    match &incremental[1] {
        ScanEvent::Done { scanned, total, .. } => {
            assert_eq!(*scanned, 0);
            assert_eq!(*total, 0);
        }
        ScanEvent::Progress { .. } => panic!("unchanged incremental file should be skipped"),
    }

    let force_sink = EventSink::default();
    let force_callback = |event: ScanEvent| force_sink.0.lock().unwrap().push(event);
    audio_engine_core::scanner::scan_directories(
        &[dir.to_string_lossy().into_owned()],
        None,
        Some(&records),
        false,
        &cancel,
        &force_callback,
    );
    let force_events = force_sink.take_events();
    assert!(
        force_events.iter().any(|event| matches!(
            event,
            ScanEvent::Progress {
                scanned: 1,
                total: 1,
                ..
            }
        )),
        "force rescan must probe an unchanged existing file",
    );
    assert!(force_events.iter().any(|event| matches!(
        event,
        ScanEvent::Done {
            scanned: 1,
            total: 1,
            ..
        }
    )));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn scanned_track_holds_all_expected_fields() {
    let track = ScannedTrack {
        path: "tests/fixtures/track.mp3".to_string(),
        title: Some("Title".to_string()),
        artist: Some("Artist".to_string()),
        album_artist: Some("Album Artist".to_string()),
        album: Some("Album".to_string()),
        year: Some(2001),
        track: Some(1),
        disc: Some(2),
        duration: 180.5,
        codec: "mp3".to_string(),
        sample_rate: 44_100,
        bit_rate: 128_000,
        channels: 2,
        bits_per_sample: 16,
        cover: Some("tests/cache/cover.jpg".to_string()),
        file_size: 4_096,
        mtime: 1_000_000,
        ctime: 500_000,
        ..Default::default()
    };

    assert_eq!(track.title, Some("Title".to_string()));
    assert_eq!(track.artist, Some("Artist".to_string()));
    assert_eq!(track.album_artist, Some("Album Artist".to_string()));
    assert_eq!(track.album, Some("Album".to_string()));
    assert_eq!(track.year, Some(2001));
    assert_eq!(track.track, Some(1));
    assert_eq!(track.disc, Some(2));
    assert!((track.duration - 180.5).abs() < f64::EPSILON);
    assert_eq!(track.codec, "mp3");
    assert_eq!(track.sample_rate, 44_100);
    assert_eq!(track.bit_rate, 128_000);
    assert_eq!(track.channels, 2);
    assert_eq!(track.bits_per_sample, 16);
    assert_eq!(track.cover, Some("tests/cache/cover.jpg".to_string()));
    assert_eq!(track.file_size, 4_096);
    assert_eq!(track.mtime, 1_000_000);
    assert_eq!(track.ctime, 500_000);
}

#[test]
fn incremental_scan_repairs_shared_cover_without_probing_unchanged_audio() {
    use audio_engine_core::metadata::{cover_thumb_path, extract_directory_cover_thumbnail};
    use audio_engine_core::scanner::{file_stat, scan_directories};

    let dir = unique_temp_dir("incremental-cover-repair");
    let music = dir.join("music");
    let cache = dir.join("cache");
    fs::create_dir(&music).unwrap();
    let cache_dir = cache.to_str().unwrap();
    let cover_source = music.join("cover.png");
    image::RgbImage::from_pixel(2, 2, image::Rgb([200, 0, 0]))
        .save(&cover_source)
        .unwrap();
    let shared_cover = extract_directory_cover_thumbnail(&cover_source, cache_dir).unwrap();
    let original = fs::read(&shared_cover).unwrap();
    let records: Vec<_> = (0..3)
        .map(|i| {
            let wav = music.join(format!("{i}.wav"));
            write_test_wav(&wav);
            let (mtime, _, size) = file_stat(&wav).unwrap();
            let path = wav.to_str().unwrap();
            let cover_path = if i == 2 {
                let embedded = cover_thumb_path(path, cache_dir);
                fs::copy(&shared_cover, &embedded).unwrap();
                embedded.to_str().unwrap().to_owned()
            } else {
                shared_cover.clone()
            };
            FileRecord {
                path: path.to_owned(),
                mtime,
                size,
                cover_path: Some(cover_path),
                force_probe: false,
            }
        })
        .collect();

    let scan = || {
        let sink = EventSink::default();
        scan_directories(
            &[music.to_str().unwrap().to_owned()],
            Some(cache_dir),
            Some(&records),
            true,
            &AtomicBool::new(false),
            &|event| sink.0.lock().unwrap().push(event),
        );
        let events = sink.take_events();
        assert!(matches!(
            events.as_slice(),
            [
                ScanEvent::Progress { total: 0, .. },
                ScanEvent::Done { total: 0, .. }
            ]
        ));
    };

    fs::File::options()
        .write(true)
        .open(&shared_cover)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH)
        .unwrap();
    image::RgbImage::from_pixel(2, 2, image::Rgb([0, 0, 200]))
        .save(&cover_source)
        .unwrap();
    scan();
    let refreshed = fs::read(&shared_cover).unwrap();
    assert_ne!(refreshed, original);

    fs::remove_file(&shared_cover).unwrap();
    scan();
    assert_eq!(fs::read(&shared_cover).unwrap(), refreshed);
    assert_eq!(fs::read(records[2].cover_path.as_ref().unwrap()).unwrap(), original);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn scan_reports_denied_files_but_not_invalid_audio_as_read_errors() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let denied = dir.path().join("denied.wav");
    write_test_wav(&denied);
    fs::set_permissions(&denied, fs::Permissions::from_mode(0o000)).unwrap();
    fs::write(dir.path().join("invalid.wav"), b"invalid").unwrap();
    let sink = EventSink::default();
    audio_engine_core::scanner::scan_directories(
        &[dir.path().to_string_lossy().into_owned()],
        None,
        None,
        false,
        &AtomicBool::new(false),
        &|event| sink.0.lock().unwrap().push(event),
    );
    let mut errors = Vec::new();
    for event in sink.take_events() {
        if let ScanEvent::Progress { read_errors, .. } = event {
            errors.extend(read_errors);
        }
    }
    if fs::File::open(&denied).is_err() {
        assert_eq!(errors, [(denied.to_string_lossy().into_owned(), "EACCES")]);
    } else {
        assert!(errors.is_empty());
    }
}
