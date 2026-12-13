use audio_engine_core::sacd::{
    is_sacd_iso_path, parse_sacd_virtual_path, ArithmeticDecoder, IsoReader, SacdDisc,
    SACD_SECTOR_SIZE,
};
use std::fs::File;
use std::io::Write;

#[test]
fn test_sacd_virtual_path_parsing() {
    let path = "/music/album.iso|Track03|245.500|1500|18412";
    let info = parse_sacd_virtual_path(path).unwrap();
    assert_eq!(info.iso_path, "/music/album.iso");
    assert_eq!(info.track_num, 3);
    assert_eq!(info.duration, 245.5);
    assert_eq!(info.start_frame, 1500);
    assert_eq!(info.duration_frame, 18412);
    assert!(is_sacd_iso_path("/music/album.ISO"));
    assert!(!is_sacd_iso_path("/music/album.flac"));
}

#[test]
fn test_dst_arithmetic_decoder() {
    let test_data = vec![0x80, 0x00, 0x55, 0xAA];
    let mut ac = ArithmeticDecoder::new(&test_data);
    let bit1 = ac.decode_bit(128);
    let _bit2 = ac.decode_bit(128);
    assert!(bit1 <= 1);
}

#[test]
fn test_synthetic_sacd_iso_parsing() {
    let temp_dir = tempfile::tempdir().unwrap();
    let iso_path = temp_dir.path().join("The Beatles - Abbey Road.iso");

    let total_sectors = 600usize;
    let mut iso_bytes = vec![0u8; total_sectors * SACD_SECTOR_SIZE];

    let master_toc_off = 510 * SACD_SECTOR_SIZE;
    iso_bytes[master_toc_off..master_toc_off + 8].copy_from_slice(b"SACDMTOC");
    iso_bytes[master_toc_off + 64..master_toc_off + 68].copy_from_slice(&520u32.to_be_bytes());
    iso_bytes[master_toc_off + 84..master_toc_off + 86].copy_from_slice(&10u16.to_be_bytes());

    let master_text_off = 511 * SACD_SECTOR_SIZE;
    iso_bytes[master_text_off..master_text_off + 8].copy_from_slice(b"SACDText");
    iso_bytes[master_text_off + 16..master_text_off + 18].copy_from_slice(&40u16.to_be_bytes());
    iso_bytes[master_text_off + 18..master_text_off + 20].copy_from_slice(&60u16.to_be_bytes());
    let title_bytes = b"Abbey Road\0";
    let artist_bytes = b"The Beatles\0";
    iso_bytes[master_text_off + 40..master_text_off + 40 + title_bytes.len()]
        .copy_from_slice(title_bytes);
    iso_bytes[master_text_off + 60..master_text_off + 60 + artist_bytes.len()]
        .copy_from_slice(artist_bytes);

    let area_toc_off = 520 * SACD_SECTOR_SIZE;
    iso_bytes[area_toc_off..area_toc_off + 8].copy_from_slice(b"TWOCHTOC");
    iso_bytes[area_toc_off + 21] = 0x00;
    iso_bytes[area_toc_off + 32] = 2;
    iso_bytes[area_toc_off + 69] = 2;
    iso_bytes[area_toc_off + 80] = 1;
    iso_bytes[area_toc_off + 88..area_toc_off + 90].copy_from_slice(b"en");
    iso_bytes[area_toc_off + 90] = 1;

    let trl1_off = 521 * SACD_SECTOR_SIZE;
    iso_bytes[trl1_off..trl1_off + 8].copy_from_slice(b"SACDTRL1");
    iso_bytes[trl1_off + 8..trl1_off + 12].copy_from_slice(&550u32.to_be_bytes());
    iso_bytes[trl1_off + 1028..trl1_off + 1032].copy_from_slice(&20u32.to_be_bytes());
    iso_bytes[trl1_off + 12..trl1_off + 16].copy_from_slice(&570u32.to_be_bytes());
    iso_bytes[trl1_off + 1032..trl1_off + 1036].copy_from_slice(&25u32.to_be_bytes());

    let trl2_off = 522 * SACD_SECTOR_SIZE;
    iso_bytes[trl2_off..trl2_off + 8].copy_from_slice(b"SACDTRL2");
    iso_bytes[trl2_off + 8] = 0;
    iso_bytes[trl2_off + 9] = 0;
    iso_bytes[trl2_off + 10] = 0;
    iso_bytes[trl2_off + 12] = 4;
    iso_bytes[trl2_off + 13] = 20;
    iso_bytes[trl2_off + 14] = 0;

    let dur_base = trl2_off + 8 + 255 * 4;
    iso_bytes[dur_base] = 4;
    iso_bytes[dur_base + 1] = 20;
    iso_bytes[dur_base + 2] = 0;
    iso_bytes[dur_base + 4] = 3;
    iso_bytes[dur_base + 5] = 3;
    iso_bytes[dur_base + 6] = 0;

    let ttxt_off = 523 * SACD_SECTOR_SIZE;
    iso_bytes[ttxt_off..ttxt_off + 8].copy_from_slice(b"SACDTTxt");
    let t1_text_pos = 4096usize;
    let t2_text_pos = 4192usize;
    iso_bytes[ttxt_off + 8..ttxt_off + 10].copy_from_slice(&(t1_text_pos as u16).to_be_bytes());
    iso_bytes[ttxt_off + 10..ttxt_off + 12].copy_from_slice(&(t2_text_pos as u16).to_be_bytes());

    iso_bytes[ttxt_off + t1_text_pos] = 1;
    iso_bytes[ttxt_off + t1_text_pos + 4] = 0x01;
    let t1_name = b"Come Together\0";
    iso_bytes[ttxt_off + t1_text_pos + 6..ttxt_off + t1_text_pos + 6 + t1_name.len()]
        .copy_from_slice(t1_name);

    iso_bytes[ttxt_off + t2_text_pos] = 1;
    iso_bytes[ttxt_off + t2_text_pos + 4] = 0x01;
    let t2_name = b"Something\0";
    iso_bytes[ttxt_off + t2_text_pos + 6..ttxt_off + t2_text_pos + 6 + t2_name.len()]
        .copy_from_slice(t2_name);

    let mut file = File::create(&iso_path).unwrap();
    file.write_all(&iso_bytes).unwrap();
    file.flush().unwrap();

    let mut reader = IsoReader::open(&iso_path).unwrap();
    assert_eq!(reader.total_sectors, 600);

    let disc = SacdDisc::parse(&mut reader).unwrap();
    assert_eq!(disc.album_title.as_deref(), Some("Abbey Road"));
    assert_eq!(disc.album_artist.as_deref(), Some("The Beatles"));
    assert_eq!(disc.areas.len(), 1);

    let stereo_area = &disc.areas[0];
    assert_eq!(stereo_area.track_count, 2);
    assert_eq!(stereo_area.channel_count, 2);
    assert!(stereo_area.is_dst);

    let t1 = &stereo_area.tracks[0];
    assert_eq!(t1.track_num, 1);
    assert_eq!(t1.title.as_deref(), Some("Come Together"));
    assert_eq!(t1.artist.as_deref(), Some("The Beatles"));
    assert_eq!(t1.album.as_deref(), Some("Abbey Road"));
    assert_eq!(t1.start_time, 0.0);
    assert_eq!(t1.duration, 260.0);
    assert_eq!(t1.channels, 2);
    assert_eq!(t1.sample_rate, 2_822_400);

    let t2 = &stereo_area.tracks[1];
    assert_eq!(t2.track_num, 2);
    assert_eq!(t1.start_lsn, 550);
    assert_eq!(t1.length_lsn, 20);
    assert_eq!(t2.start_lsn, 570);
    assert_eq!(t2.length_lsn, 25);
    assert_eq!(t2.title.as_deref(), Some("Something"));
    assert_eq!(t2.artist.as_deref(), Some("The Beatles"));
    assert_eq!(t2.start_time, 260.0);
    assert_eq!(t2.duration, 183.0);
}

#[test]
fn test_sacd_classical_master_toc_and_track_composer_metadata() {
    let temp_dir = tempfile::tempdir().unwrap();
    let iso_path = temp_dir.path().join("mahler_box_no_disc_suffix.iso");

    let total_sectors = 600usize;
    let mut iso_bytes = vec![0u8; total_sectors * SACD_SECTOR_SIZE];

    let master_toc_off = 510 * SACD_SECTOR_SIZE;
    iso_bytes[master_toc_off..master_toc_off + 8].copy_from_slice(b"SACDMTOC");
    // album_set_size = 3, album_sequence_number = 2
    iso_bytes[master_toc_off + 16..master_toc_off + 18].copy_from_slice(&3u16.to_be_bytes());
    iso_bytes[master_toc_off + 18..master_toc_off + 20].copy_from_slice(&2u16.to_be_bytes());
    // album_catalog_number & disc_catalog_number
    iso_bytes[master_toc_off + 24..master_toc_off + 33].copy_from_slice(b"DG-479000");
    iso_bytes[master_toc_off + 96..master_toc_off + 107].copy_from_slice(b"DG-479000-2");
    // album_genre: table 1, index 5 ("Classical")
    iso_bytes[master_toc_off + 40] = 1;
    iso_bytes[master_toc_off + 42..master_toc_off + 44].copy_from_slice(&5u16.to_be_bytes());
    // disc_date: 1973-05-21
    iso_bytes[master_toc_off + 128..master_toc_off + 130].copy_from_slice(&1973u16.to_be_bytes());
    iso_bytes[master_toc_off + 130] = 5;
    iso_bytes[master_toc_off + 131] = 21;
    // text channel 0: lang="en", charset=1 (ISO-8859-1/Windows-1252)
    iso_bytes[master_toc_off + 144..master_toc_off + 146].copy_from_slice(b"en");
    iso_bytes[master_toc_off + 146] = 1;
    // area 1 TOC start/size
    iso_bytes[master_toc_off + 64..master_toc_off + 68].copy_from_slice(&520u32.to_be_bytes());
    iso_bytes[master_toc_off + 84..master_toc_off + 86].copy_from_slice(&10u16.to_be_bytes());

    let master_text_off = 511 * SACD_SECTOR_SIZE;
    iso_bytes[master_text_off..master_text_off + 8].copy_from_slice(b"SACDText");
    iso_bytes[master_text_off + 16..master_text_off + 18].copy_from_slice(&64u16.to_be_bytes());
    iso_bytes[master_text_off + 18..master_text_off + 20].copy_from_slice(&128u16.to_be_bytes());
    iso_bytes[master_text_off + 20..master_text_off + 22].copy_from_slice(&192u16.to_be_bytes());
    iso_bytes[master_text_off + 24..master_text_off + 26].copy_from_slice(&256u16.to_be_bytes());
    iso_bytes[master_text_off + 28..master_text_off + 30].copy_from_slice(&320u16.to_be_bytes());

    let write_cstr = |buf: &mut [u8], off: usize, s: &[u8]| {
        buf[off..off + s.len()].copy_from_slice(s);
        buf[off + s.len()] = 0;
    };
    write_cstr(&mut iso_bytes, master_text_off + 64, b"Mahler: Symphonies");
    write_cstr(&mut iso_bytes, master_text_off + 128, b"Leonard Bernstein");
    write_cstr(&mut iso_bytes, master_text_off + 192, b"Universal Music");
    write_cstr(&mut iso_bytes, master_text_off + 256, b"Symphony No. 5");
    write_cstr(&mut iso_bytes, master_text_off + 320, b"Deutsche Grammophon");

    let area_toc_off = 520 * SACD_SECTOR_SIZE;
    iso_bytes[area_toc_off..area_toc_off + 8].copy_from_slice(b"TWOCHTOC");
    iso_bytes[area_toc_off + 21] = 0x02; // raw DSD
    iso_bytes[area_toc_off + 32] = 2;
    iso_bytes[area_toc_off + 69] = 1;
    iso_bytes[area_toc_off + 88..area_toc_off + 90].copy_from_slice(b"en");
    iso_bytes[area_toc_off + 90] = 1;

    let trl1_off = 521 * SACD_SECTOR_SIZE;
    iso_bytes[trl1_off..trl1_off + 8].copy_from_slice(b"SACDTRL1");
    iso_bytes[trl1_off + 8..trl1_off + 12].copy_from_slice(&550u32.to_be_bytes());
    iso_bytes[trl1_off + 1028..trl1_off + 1032].copy_from_slice(&20u32.to_be_bytes());

    let trl2_off = 522 * SACD_SECTOR_SIZE;
    iso_bytes[trl2_off..trl2_off + 8].copy_from_slice(b"SACDTRL2");
    let dur_base = trl2_off + 8 + 255 * 4;
    iso_bytes[dur_base] = 10;
    iso_bytes[dur_base + 1] = 30;
    iso_bytes[dur_base + 2] = 0;

    let ttxt_off = 523 * SACD_SECTOR_SIZE;
    iso_bytes[ttxt_off..ttxt_off + 8].copy_from_slice(b"SACDTTxt");
    let pos = 128usize;
    iso_bytes[ttxt_off + 8..ttxt_off + 10].copy_from_slice(&(pos as u16).to_be_bytes());
    iso_bytes[ttxt_off + pos] = 4; // 4 text entries: Title, Performer, Composer, Message
    let mut cursor = ttxt_off + pos + 4;
    for (kind, value) in [
        (0x01u8, b"IV. Adagietto" as &[u8]),
        (0x02u8, b"Wiener Philharmoniker"),
        (0x04u8, b"Gustav Mahler"),
        (0x06u8, b"Musikverein, Vienna"),
    ] {
        iso_bytes[cursor] = kind;
        iso_bytes[cursor + 1] = 0;
        cursor += 2;
        iso_bytes[cursor..cursor + value.len()].copy_from_slice(value);
        cursor += value.len();
        iso_bytes[cursor] = 0;
        cursor += 1;
    }

    let mut file = File::create(&iso_path).unwrap();
    file.write_all(&iso_bytes).unwrap();
    file.flush().unwrap();

    let tracks = audio_engine_core::scanner::probe_sacd_tracks(iso_path.to_str().unwrap());
    assert_eq!(tracks.len(), 1);
    let t = &tracks[0];
    assert_eq!(t.title.as_deref(), Some("IV. Adagietto"));
    assert_eq!(t.artist.as_deref(), Some("Wiener Philharmoniker"));
    assert_eq!(t.album.as_deref(), Some("Mahler: Symphonies"));
    assert_eq!(t.disc, Some(2));
    assert_eq!(t.disc_total, Some(3));
    assert_eq!(t.disc_subtitle.as_deref(), Some("Symphony No. 5"));
    assert_eq!(t.track, Some(1));
    assert_eq!(t.track_total, Some(1));
    assert_eq!(t.year, Some(1973));
    assert_eq!(t.recording_date.as_deref(), Some("1973-05-21"));
    assert_eq!(t.label.as_deref(), Some("Deutsche Grammophon"));
    assert_eq!(t.catalog_number.as_deref(), Some("DG-479000-2"));
    assert_eq!(t.genres, Some(vec!["Classical".to_string()]));
    assert_eq!(t.composers, Some(vec!["Gustav Mahler".to_string()]));
    assert_eq!(t.comment.as_deref(), Some("Musikverein, Vienna"));
}
