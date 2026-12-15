use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use audio_engine_core::dsd::reverse_byte;
use audio_engine_core::media_extract::extract_sacd_track_to_dsf;
use audio_engine_core::media_stream::{DsfByteStream, MediaStreamKind, PcmByteStream};
use audio_engine_core::sacd::SACD_SECTOR_SIZE;

static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "splayer-atom-media-stream-{}-{nonce}-{sequence}",
            std::process::id()
        ));
        fs::create_dir_all(&path).unwrap();
        Self { path }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn drain_pcm(stream: &mut PcmByteStream, chunk_size: usize) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let chunk = stream.read_chunk(chunk_size).unwrap();
        if chunk.is_empty() {
            break;
        }
        out.extend_from_slice(&chunk);
    }
    out
}

fn drain_dsf(stream: &mut DsfByteStream, chunk_size: usize) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let chunk = stream.read_chunk(chunk_size).unwrap();
        if chunk.is_empty() {
            break;
        }
        out.extend_from_slice(&chunk);
    }
    out
}

fn write_pcm_wav(path: &Path, sample_rate: u32, bits: u16, frames: usize) -> Vec<u8> {
    let bytes_per_sample = usize::from(bits / 8);
    let block_align = 2 * bytes_per_sample;
    let mut data = Vec::with_capacity(frames * block_align);
    for frame in 0..frames {
        let value = ((frame as i32 * 7919) & 0x7f_ffff) - 0x40_0000;
        let left = value;
        let right = -value;
        match bits {
            16 => {
                data.extend_from_slice(&(left as i16).to_le_bytes());
                data.extend_from_slice(&(right as i16).to_le_bytes());
            }
            24 => {
                data.extend_from_slice(&left.to_le_bytes()[..3]);
                data.extend_from_slice(&right.to_le_bytes()[..3]);
            }
            _ => panic!("unsupported bit depth"),
        }
    }
    let data_len = u32::try_from(data.len()).unwrap();
    let mut wav = Vec::with_capacity(44 + data.len());
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_len).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16_u32.to_le_bytes());
    wav.extend_from_slice(&1_u16.to_le_bytes());
    wav.extend_from_slice(&2_u16.to_le_bytes());
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&(sample_rate * u32::try_from(block_align).unwrap()).to_le_bytes());
    wav.extend_from_slice(&u16::try_from(block_align).unwrap().to_le_bytes());
    wav.extend_from_slice(&bits.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    wav.extend_from_slice(&data);
    fs::write(path, wav).unwrap();
    data
}

fn write_two_track_cue(path: &Path, audio_name: &str, second_index: &str) {
    fs::write(
        path,
        format!(
            "FILE \"{audio_name}\" WAVE\n  TRACK 01 AUDIO\n    INDEX 01 00:00:00\n  TRACK 02 AUDIO\n    INDEX 01 {second_index}\n"
        ),
    )
    .unwrap();
}

fn write_dsf(path: &Path, logical_left: &[u8], logical_right: &[u8], sample_rate: u32) {
    let block_size = 4096usize;
    let blocks = logical_left.len().div_ceil(block_size);
    let mut payload = Vec::with_capacity(blocks * block_size * 2);
    for block in 0..blocks {
        let start = block * block_size;
        let end = (start + block_size).min(logical_left.len());
        for channel in [logical_left, logical_right] {
            for byte in &channel[start..end] {
                payload.push(reverse_byte(*byte));
            }
            payload.extend(std::iter::repeat_n(
                reverse_byte(0x69),
                block_size - (end - start),
            ));
        }
    }
    let total_size = 28 + 52 + 12 + payload.len();
    let mut file = Vec::with_capacity(total_size);
    file.extend_from_slice(b"DSD ");
    file.extend_from_slice(&28_u64.to_le_bytes());
    file.extend_from_slice(&(total_size as u64).to_le_bytes());
    file.extend_from_slice(&0_u64.to_le_bytes());
    file.extend_from_slice(b"fmt ");
    file.extend_from_slice(&52_u64.to_le_bytes());
    file.extend_from_slice(&1_u32.to_le_bytes());
    file.extend_from_slice(&0_u32.to_le_bytes());
    file.extend_from_slice(&2_u32.to_le_bytes());
    file.extend_from_slice(&2_u32.to_le_bytes());
    file.extend_from_slice(&sample_rate.to_le_bytes());
    file.extend_from_slice(&1_u32.to_le_bytes());
    file.extend_from_slice(&((logical_left.len() as u64) * 8).to_le_bytes());
    file.extend_from_slice(&(block_size as u32).to_le_bytes());
    file.extend_from_slice(&0_u32.to_le_bytes());
    file.extend_from_slice(b"data");
    file.extend_from_slice(&((12 + payload.len()) as u64).to_le_bytes());
    file.extend_from_slice(&payload);
    fs::write(path, file).unwrap();
}

fn read_dsf_logical_channels(bytes: &[u8]) -> (u64, Vec<u8>, Vec<u8>) {
    assert_eq!(&bytes[..4], b"DSD ");
    assert_eq!(&bytes[28..32], b"fmt ");
    assert_eq!(&bytes[80..84], b"data");
    let sample_count = u64::from_le_bytes(bytes[64..72].try_into().unwrap());
    let valid_bytes = usize::try_from(sample_count / 8).unwrap();
    let block_size =
        usize::try_from(u32::from_le_bytes(bytes[72..76].try_into().unwrap())).unwrap();
    let payload = &bytes[92..];
    let mut left = Vec::with_capacity(valid_bytes);
    let mut right = Vec::with_capacity(valid_bytes);
    for group in payload.chunks_exact(block_size * 2) {
        let remaining = valid_bytes.saturating_sub(left.len());
        if remaining == 0 {
            break;
        }
        let take = remaining.min(block_size);
        left.extend(group[..take].iter().map(|byte| reverse_byte(*byte)));
        right.extend(
            group[block_size..block_size + take]
                .iter()
                .map(|byte| reverse_byte(*byte)),
        );
    }
    (sample_count, left, right)
}

fn append_dff_chunk(target: &mut Vec<u8>, id: &[u8; 4], payload: &[u8]) {
    target.extend_from_slice(id);
    target.extend_from_slice(&(payload.len() as u64).to_be_bytes());
    target.extend_from_slice(payload);
    if !payload.len().is_multiple_of(2) {
        target.push(0);
    }
}

fn write_dff(path: &Path, payload: &[u8], sample_rate: u32, cmpr: &[u8; 4]) {
    let mut prop = Vec::new();
    prop.extend_from_slice(b"SND ");
    append_dff_chunk(&mut prop, b"FS  ", &sample_rate.to_be_bytes());
    let mut channels = Vec::new();
    channels.extend_from_slice(&2_u16.to_be_bytes());
    channels.extend_from_slice(b"SLFTSRGT");
    append_dff_chunk(&mut prop, b"CHNL", &channels);
    append_dff_chunk(&mut prop, b"CMPR", cmpr);
    let mut body = Vec::new();
    append_dff_chunk(&mut body, b"PROP", &prop);
    append_dff_chunk(&mut body, b"DSD ", payload);
    let mut file = Vec::new();
    file.extend_from_slice(b"FRM8");
    file.extend_from_slice(&(4_u64 + body.len() as u64).to_be_bytes());
    file.extend_from_slice(b"DSD ");
    file.extend_from_slice(&body);
    fs::write(path, file).unwrap();
}

fn dsd_fixture_channels(bytes_per_channel: usize) -> (Vec<u8>, Vec<u8>) {
    let left = (0..bytes_per_channel)
        .map(|index| ((index * 17 + 3) & 0xff) as u8)
        .collect();
    let right = (0..bytes_per_channel)
        .map(|index| ((index * 29 + 11) & 0xff) as u8)
        .collect();
    (left, right)
}

fn sacd_sectors(frames: &[Vec<u8>], start_time: u32) -> Vec<[u8; SACD_SECTOR_SIZE]> {
    let mut result = Vec::new();
    for (idx, payload) in frames.iter().enumerate() {
        let time = start_time + u32::try_from(idx).unwrap();
        let chunks: Vec<_> = payload.chunks(1800).collect();
        for (cidx, chunk) in chunks.iter().enumerate() {
            let mut sector = [0xa5; SACD_SECTOR_SIZE];
            let first = cidx == 0;
            sector[0] = (1 << 5) | (u8::from(first) << 2);
            sector[1] = (u8::from(first) << 7) | (2 << 3) | ((chunk.len() >> 8) as u8);
            sector[2] = chunk.len() as u8;
            let mut offset = 3;
            if first {
                sector[3] = (time / 4500) as u8;
                sector[4] = (time / 75 % 60) as u8;
                sector[5] = (time % 75) as u8;
                offset = 6;
            }
            sector[offset..offset + chunk.len()].copy_from_slice(chunk);
            result.push(sector);
        }
    }
    result
}

fn write_sacd_iso(path: &Path, frames: &[Vec<u8>], start_time: u32) {
    let audio = sacd_sectors(frames, start_time);
    let mut bytes = vec![0u8; (550 + audio.len()) * SACD_SECTOR_SIZE];
    let master = 510 * SACD_SECTOR_SIZE;
    bytes[master..master + 8].copy_from_slice(b"SACDMTOC");
    bytes[master + 64..master + 68].copy_from_slice(&520u32.to_be_bytes());
    bytes[master + 84..master + 86].copy_from_slice(&3u16.to_be_bytes());
    let area = 520 * SACD_SECTOR_SIZE;
    bytes[area..area + 8].copy_from_slice(b"TWOCHTOC");
    bytes[area + 21] = 2;
    bytes[area + 32] = 2;
    bytes[area + 69] = 1;
    let offsets = 521 * SACD_SECTOR_SIZE;
    bytes[offsets..offsets + 8].copy_from_slice(b"SACDTRL1");
    bytes[offsets + 8..offsets + 12].copy_from_slice(&550u32.to_be_bytes());
    bytes[offsets + 1028..offsets + 1032].copy_from_slice(&(audio.len() as u32).to_be_bytes());
    let times = 522 * SACD_SECTOR_SIZE;
    bytes[times..times + 8].copy_from_slice(b"SACDTRL2");
    for (offset, value) in [
        (times + 8, start_time),
        (times + 1028, u32::try_from(frames.len()).unwrap()),
    ] {
        bytes[offset] = (value / 4500) as u8;
        bytes[offset + 1] = (value / 75 % 60) as u8;
        bytes[offset + 2] = (value % 75) as u8;
    }
    for (index, sector) in audio.iter().enumerate() {
        bytes[(550 + index) * SACD_SECTOR_SIZE..(551 + index) * SACD_SECTOR_SIZE]
            .copy_from_slice(sector);
    }
    fs::write(path, bytes).unwrap();
}

#[test]
fn pcm_file_and_cue_streaming_preserve_exact_samples_and_seek() {
    let temp = TempDir::new();
    let source = temp.path.join("master24.wav");
    let cue = temp.path.join("album.cue");
    let raw_pcm = write_pcm_wav(&source, 44_100, 24, 88_200);
    write_two_track_cue(&cue, "master24.wav", "00:01:00");

    let mut full = PcmByteStream::open_file(&source, 0, false).unwrap();
    assert_eq!(full.meta().kind, MediaStreamKind::Pcm);
    assert_eq!(full.meta().valid_bits, 24);
    assert_eq!(full.meta().storage_bits, 24);
    assert_eq!(full.meta().start_offset_ms, 0);
    assert!(full.meta().lossless);
    assert_eq!(drain_pcm(&mut full, 4096), raw_pcm);

    let mut cue_t2 = PcmByteStream::open_cue(&cue, 2, 0, false).unwrap();
    assert_eq!(cue_t2.meta().duration_ms, 1000);
    assert_eq!(drain_pcm(&mut cue_t2, 3000), raw_pcm[44_100 * 6..]);

    let mut cue_t2_seek = PcmByteStream::open_cue(&cue, 2, 500, false).unwrap();
    assert_eq!(cue_t2_seek.meta().start_offset_ms, 500);
    assert_eq!(drain_pcm(&mut cue_t2_seek, 4096), raw_pcm[(44_100 + 22_050) * 6..]);
}

#[test]
fn pcm_stream_supports_lossy_with_flag_and_rejects_without_flag() {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/lossy-stereo-44100.mp3");
    assert!(PcmByteStream::open_file(&fixture, 0, false).is_err());

    let mut stream = PcmByteStream::open_file(&fixture, 0, true).unwrap();
    assert!(!stream.meta().lossless);
    assert_eq!(stream.meta().sample_rate, 44_100);
    assert_eq!(stream.meta().channels, 2);
    let data = drain_pcm(&mut stream, 8192);
    assert!(!data.is_empty());

    let seek_ms = (stream.meta().duration_ms / 2).max(20);
    let mut seeked = PcmByteStream::open_file(&fixture, seek_ms, true).unwrap();
    assert!(seeked.meta().start_offset_ms > 0);
    let tail = drain_pcm(&mut seeked, 8192);
    assert!(!tail.is_empty());
    assert!(tail.len() < data.len());
}

#[test]
fn dsd_file_and_cue_streaming_match_logical_sequence_and_seek() {
    const RATE: u32 = 2_822_400;
    const BYTES_PER_CUE_FRAME: usize = 4_704;
    let temp = TempDir::new();
    let dsf_path = temp.path.join("master.dsf");
    let dff_path = temp.path.join("master.dff");
    let dst_dff_path = temp.path.join("dst.dff");
    let dsf_cue = temp.path.join("dsf.cue");
    let dff_cue = temp.path.join("dff.cue");

    let (left, right) = dsd_fixture_channels(BYTES_PER_CUE_FRAME * 75);
    write_dsf(&dsf_path, &left, &right, RATE);
    let mut interleaved = Vec::with_capacity(left.len() * 2);
    for i in 0..left.len() {
        interleaved.push(left[i]);
        interleaved.push(right[i]);
    }
    write_dff(&dff_path, &interleaved, RATE, b"DSD ");
    write_dff(&dst_dff_path, &interleaved, RATE, b"DST ");
    write_two_track_cue(&dsf_cue, "master.dsf", "00:00:15");
    write_two_track_cue(&dff_cue, "master.dff", "00:00:15");

    assert!(DsfByteStream::open_dsd_file(&dst_dff_path, 0).is_err());

    let mut dff_stream = DsfByteStream::open_dsd_file(&dff_path, 200).unwrap();
    let dff_bytes = drain_dsf(&mut dff_stream, 5000);
    let skip_bytes = 200 * (RATE as usize) / 1000 / 8;
    let (_, actual_l, actual_r) = read_dsf_logical_channels(&dff_bytes);
    assert_eq!(actual_l, left[skip_bytes..]);
    assert_eq!(actual_r, right[skip_bytes..]);

    let mut dsf_cue_stream = DsfByteStream::open_cue_dsd(&dsf_cue, 2, 0).unwrap();
    let dsf_cue_bytes = drain_dsf(&mut dsf_cue_stream, 3000);
    let (_, cue_l, cue_r) = read_dsf_logical_channels(&dsf_cue_bytes);
    assert_eq!(cue_l, left[BYTES_PER_CUE_FRAME * 15..]);
    assert_eq!(cue_r, right[BYTES_PER_CUE_FRAME * 15..]);

    let mut dff_cue_stream = DsfByteStream::open_cue_dsd(&dff_cue, 2, 200).unwrap();
    let dff_cue_bytes = drain_dsf(&mut dff_cue_stream, 4096);
    let (_, dff_l, dff_r) = read_dsf_logical_channels(&dff_cue_bytes);
    assert_eq!(dff_l, left[BYTES_PER_CUE_FRAME * 15 + skip_bytes..]);
    assert_eq!(dff_r, right[BYTES_PER_CUE_FRAME * 15 + skip_bytes..]);
}

#[test]
fn sacd_iso_streaming_matches_extracted_dsf_and_seeks_by_frame() {
    let temp = TempDir::new();
    let iso_path = temp.path.join("sacd.iso");
    let extracted_path = temp.path.join("extracted.dsf");
    let frame0: Vec<u8> = (0..4704 * 2).map(|i| ((i * 11 + 5) & 0xff) as u8).collect();
    let frame1: Vec<u8> = (0..4704 * 2).map(|i| ((i * 23 + 9) & 0xff) as u8).collect();
    let frame2: Vec<u8> = (0..4704 * 2).map(|i| ((i * 31 + 17) & 0xff) as u8).collect();
    let frame3: Vec<u8> = (0..4704 * 2).map(|i| ((i * 41 + 29) & 0xff) as u8).collect();
    let frames = vec![frame0, frame1, frame2.clone(), frame3.clone()];
    write_sacd_iso(&iso_path, &frames, 150);

    extract_sacd_track_to_dsf(&iso_path, 1, &extracted_path).unwrap();
    let expected = fs::read(&extracted_path).unwrap();

    let mut full = DsfByteStream::open_sacd(&iso_path, 1, 0).unwrap();
    assert_eq!(full.meta().kind, MediaStreamKind::Dsf);
    assert_eq!(drain_dsf(&mut full, 2048), expected);

    // 2 frames at 75fps = 27ms -> floor(27 * 75 / 1000) = 2 frames
    let mut seeked = DsfByteStream::open_sacd(&iso_path, 1, 27).unwrap();
    assert_eq!(seeked.meta().start_offset_ms, 27);
    let seek_bytes = drain_dsf(&mut seeked, 4096);
    let (_, actual_l, actual_r) = read_dsf_logical_channels(&seek_bytes);
    let mut expected_l = Vec::new();
    let mut expected_r = Vec::new();
    for frame in [&frame2, &frame3] {
        for pair in frame.as_chunks::<2>().0 {
            expected_l.push(pair[0]);
            expected_r.push(pair[1]);
        }
    }
    assert_eq!(actual_l, expected_l);
    assert_eq!(actual_r, expected_r);
}
