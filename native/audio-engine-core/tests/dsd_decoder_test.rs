use audio_engine_core::dsd::{is_dsd_path, reverse_byte, DsdRate, DsfReader};
use std::io::Write;

#[test]
fn test_bit_reverse_lut() {
    for i in 0..=255u8 {
        let rev = reverse_byte(i);
        assert_eq!(reverse_byte(rev), i, "Bit reverse must be an involution");
    }

    assert_eq!(reverse_byte(0x80), 0x01);
    assert_eq!(reverse_byte(0x01), 0x80);
    assert_eq!(reverse_byte(0xAA), 0x55);
    assert_eq!(reverse_byte(0xF0), 0x0F);
    assert_eq!(reverse_byte(0x00), 0x00);
    assert_eq!(reverse_byte(0xFF), 0xFF);
}

#[test]
fn test_dsd_rate_conversion() {
    assert_eq!(DsdRate::from_sample_rate(2_822_400), DsdRate::Dsd64);
    assert_eq!(DsdRate::from_sample_rate(5_644_800), DsdRate::Dsd128);
    assert_eq!(DsdRate::from_sample_rate(11_289_600), DsdRate::Dsd256);
    assert_eq!(DsdRate::from_sample_rate(22_579_200), DsdRate::Dsd512);

    assert_eq!(DsdRate::Dsd64.to_hz(), 2_822_400);
    assert_eq!(DsdRate::Dsd128.to_hz(), 5_644_800);
    assert_eq!(DsdRate::Dsd256.to_hz(), 11_289_600);
    assert_eq!(DsdRate::Dsd512.to_hz(), 22_579_200);

    assert!(is_dsd_path("track.dsf"));
    assert!(is_dsd_path("ALBUM/SONG.DFF"));
    assert!(!is_dsd_path("song.flac"));
}

#[test]
fn test_dsf_reader_synthetic() {
    let temp_dir = tempfile::tempdir().unwrap();
    let dsf_path = temp_dir.path().join("test.dsf");

    let mut file = std::fs::File::create(&dsf_path).unwrap();

    file.write_all(b"DSD ").unwrap();
    file.write_all(&28u64.to_le_bytes()).unwrap();
    file.write_all(&0u64.to_le_bytes()).unwrap();
    file.write_all(&0u64.to_le_bytes()).unwrap();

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

    let payload_size = 8192u64;
    file.write_all(b"data").unwrap();
    file.write_all(&(payload_size + 12).to_le_bytes()).unwrap();

    let left_block = vec![0x80u8; 4096];
    let right_block = vec![0x01u8; 4096];
    file.write_all(&left_block).unwrap();
    file.write_all(&right_block).unwrap();
    file.flush().unwrap();

    let mut reader = DsfReader::open(&dsf_path).expect("Failed to open synthetic DSF");
    assert_eq!(reader.sample_rate, 2_822_400);
    assert_eq!(reader.channels, 2);
    assert_eq!(reader.dsd_rate, DsdRate::Dsd64);
    assert_eq!(reader.duration_seconds, 2.0);

    let mut out_buf = vec![0u8; 8192];
    let read_bytes = reader.read_interleaved_dsd(&mut out_buf).unwrap();
    assert_eq!(read_bytes, 8192);

    for chunk in out_buf.as_chunks::<8>().0 {
        assert_eq!(&chunk[0..4], &[0x01, 0x01, 0x01, 0x01]);
        assert_eq!(&chunk[4..8], &[0x80, 0x80, 0x80, 0x80]);
    }
}
