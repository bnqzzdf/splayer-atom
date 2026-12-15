
use std::path::Path;

use chardetng::EncodingDetector;
use encoding_rs::{BIG5, EUC_KR, GBK, SHIFT_JIS, WINDOWS_1252};

use super::iso_reader::{IsoReader, SACD_SECTOR_SIZE};

pub const START_OF_MASTER_TOC: u32 = 510;
pub const MASTER_TOC_LEN: u32 = 10;
pub const SACD_SAMPLING_FREQUENCY: u32 = 2_822_400;
pub const SACD_FRAME_RATE: u32 = 75;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AreaType {
    Stereo,
    MultiChannel,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SacdTrack {
    pub track_num: u16,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub composer: Option<String>,
    pub songwriter: Option<String>,
    pub arranger: Option<String>,
    pub message: Option<String>,
    pub album: Option<String>,
    pub channels: u16,
    pub sample_rate: u32,
    pub bit_rate: u64,
    pub start_lsn: u32,
    pub length_lsn: u32,
    pub start_frame: u32,
    pub duration_frame: u32,
    pub start_time: f64,
    pub duration: f64,
    pub is_dst: bool,
    pub virtual_path: String,
}

#[derive(Debug, Clone)]
pub struct SacdArea {
    pub area_type: AreaType,
    pub channel_count: u8,
    pub frame_format: u8,
    pub is_dst: bool,
    pub track_count: u8,
    pub tracks: Vec<SacdTrack>,
}

#[derive(Debug, Clone)]
pub struct SacdDisc {
    pub album_title: Option<String>,
    pub album_artist: Option<String>,
    pub album_publisher: Option<String>,
    pub album_catalog_number: Option<String>,
    pub disc_title: Option<String>,
    pub disc_artist: Option<String>,
    pub disc_publisher: Option<String>,
    pub disc_catalog_number: Option<String>,
    pub disc_num: u16,
    pub disc_total: Option<u16>,
    pub year: Option<u32>,
    pub recording_date: Option<String>,
    pub genres: Vec<String>,
    pub areas: Vec<SacdArea>,
    pub stereo_area_idx: Option<usize>,
    pub multichannel_area_idx: Option<usize>,
}

const SACD_GENERAL_GENRES: &[&str] = &[
    "",
    "",
    "Adult Contemporary",
    "Alternative Rock",
    "Children's Music",
    "Classical",
    "Contemporary Christian",
    "Country",
    "Dance",
    "Easy Listening",
    "Erotic",
    "Folk",
    "Gospel",
    "Hip Hop",
    "Jazz",
    "Latin",
    "Musical",
    "New Age",
    "Opera",
    "Operetta",
    "Pop Music",
    "RAP",
    "Reggae",
    "Rock Music",
    "Rhythm & Blues",
    "Sound Effects",
    "Sound Track",
    "Spoken Word",
    "World Music",
    "Blues",
];

fn parse_sacd_ascii(bytes: &[u8]) -> Option<String> {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    let text = std::str::from_utf8(&bytes[..end]).ok()?.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn parse_sacd_genres(slice: &[u8], out: &mut Vec<String>) {
    for entry in slice.as_chunks::<4>().0 {
        let table = entry[0];
        let index = u16::from_be_bytes([entry[2], entry[3]]) as usize;
        if table == 1 {
            if let Some(&name) = SACD_GENERAL_GENRES.get(index) {
                if !name.is_empty() && !out.iter().any(|existing| existing == name) {
                    out.push(name.to_string());
                }
            }
        }
    }
}

fn parse_sacd_date(year: u16, month: u8, day: u8) -> (Option<u32>, Option<String>) {
    if !(1900..=2100).contains(&year) {
        return (None, None);
    }
    let formatted = match (month, day) {
        (1..=12, 1..=31) => format!("{year:04}-{month:02}-{day:02}"),
        (1..=12, _) => format!("{year:04}-{month:02}"),
        _ => format!("{year:04}"),
    };
    (Some(u32::from(year)), Some(formatted))
}

pub fn decode_scarletbook_charset(bytes: &[u8], charset_code: u8) -> String {
    let clean_bytes = if let Some(pos) = bytes.iter().position(|&b| b == 0) {
        &bytes[..pos]
    } else {
        bytes
    };

    if clean_bytes.is_empty() {
        return String::new();
    }

    if let Ok(utf8_str) = std::str::from_utf8(clean_bytes) {
        return utf8_str.to_string();
    }

    let encoding = match charset_code & 0x07 {
        1 | 2 | 7 => WINDOWS_1252,
        3 => SHIFT_JIS,
        4 => EUC_KR,
        5 => GBK,
        6 => BIG5,
        _ => {
            let mut detector = EncodingDetector::new();
            detector.feed(clean_bytes, true);
            detector.guess(None, true)
        }
    };

    let (decoded, _, _) = encoding.decode(clean_bytes);
    decoded.trim().to_string()
}

pub fn extract_disc_num_from_filename(path: &Path) -> u16 {
    let stem = match path.file_stem() {
        Some(s) => s.to_string_lossy().to_lowercase(),
        None => return 1,
    };

    if let Some(pos) = stem.rfind("disc") {
        let after = &stem[pos + 4..];
        let num_str: String = after.chars().filter(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = num_str.parse::<u16>() {
            if n > 0 {
                return n;
            }
        }
    }
    1
}

impl SacdDisc {
    pub fn parse(iso_reader: &mut IsoReader) -> anyhow::Result<Self> {
        let mut master_data = vec![0u8; MASTER_TOC_LEN as usize * SACD_SECTOR_SIZE];
        iso_reader.read_sectors(START_OF_MASTER_TOC, MASTER_TOC_LEN, &mut master_data)?;

        if &master_data[0..8] != b"SACDMTOC" {
            anyhow::bail!("Not a valid ScarletBook SACD ISO: Master TOC magic missing");
        }

        let album_set_size = u16::from_be_bytes(master_data[16..18].try_into()?);
        let album_sequence_number = u16::from_be_bytes(master_data[18..20].try_into()?);
        let disc_total = (album_set_size > 0).then_some(album_set_size);
        let disc_num = if album_sequence_number > 0 {
            album_sequence_number
        } else {
            extract_disc_num_from_filename(&iso_reader.path)
        };

        let album_catalog_number = parse_sacd_ascii(&master_data[24..40]);
        let disc_catalog_number = parse_sacd_ascii(&master_data[96..112]);
        let mut genres = Vec::new();
        parse_sacd_genres(&master_data[40..56], &mut genres);
        parse_sacd_genres(&master_data[112..128], &mut genres);

        let disc_year = u16::from_be_bytes(master_data[128..130].try_into()?);
        let disc_month = master_data[130];
        let disc_day = master_data[131];
        let (year, recording_date) = parse_sacd_date(disc_year, disc_month, disc_day);

        let area1_toc1_start = u32::from_be_bytes(master_data[64..68].try_into()?);
        let area1_toc_size = u16::from_be_bytes(master_data[84..86].try_into()?);

        let area2_toc1_start = u32::from_be_bytes(master_data[72..76].try_into()?);
        let area2_toc_size = u16::from_be_bytes(master_data[86..88].try_into()?);

        let mut album_title: Option<String> = None;
        let mut album_artist: Option<String> = None;
        let mut album_publisher: Option<String> = None;
        let mut disc_title: Option<String> = None;
        let mut disc_artist: Option<String> = None;
        let mut disc_publisher: Option<String> = None;

        for text_sec_idx in 0..8 {
            let offset = (1 + text_sec_idx) * SACD_SECTOR_SIZE;
            if offset + 2048 <= master_data.len() && &master_data[offset..offset + 8] == b"SACDText"
            {
                let channel_charset = master_data
                    .get(144 + text_sec_idx * 8 + 2)
                    .copied()
                    .filter(|&code| code != 0)
                    .unwrap_or(2);
                let text_chunk = &master_data[offset..offset + 2048];
                let title_pos = u16::from_be_bytes(text_chunk[16..18].try_into()?) as usize;
                let artist_pos = u16::from_be_bytes(text_chunk[18..20].try_into()?) as usize;
                let album_pub_pos = u16::from_be_bytes(text_chunk[20..22].try_into()?) as usize;
                let disc_title_pos = u16::from_be_bytes(text_chunk[24..26].try_into()?) as usize;
                let disc_artist_pos = u16::from_be_bytes(text_chunk[26..28].try_into()?) as usize;
                let disc_pub_pos = u16::from_be_bytes(text_chunk[28..30].try_into()?) as usize;

                if title_pos > 0 && title_pos < 2048 && album_title.is_none() {
                    let s = decode_scarletbook_charset(&text_chunk[title_pos..], channel_charset);
                    if !s.is_empty() {
                        album_title = Some(s);
                    }
                }
                if artist_pos > 0 && artist_pos < 2048 && album_artist.is_none() {
                    let s = decode_scarletbook_charset(&text_chunk[artist_pos..], channel_charset);
                    if !s.is_empty() {
                        album_artist = Some(s);
                    }
                }
                if album_pub_pos > 0 && album_pub_pos < 2048 && album_publisher.is_none() {
                    let s =
                        decode_scarletbook_charset(&text_chunk[album_pub_pos..], channel_charset);
                    if !s.is_empty() {
                        album_publisher = Some(s);
                    }
                }
                if disc_title_pos > 0 && disc_title_pos < 2048 && disc_title.is_none() {
                    let s =
                        decode_scarletbook_charset(&text_chunk[disc_title_pos..], channel_charset);
                    if !s.is_empty() {
                        disc_title = Some(s);
                    }
                }
                if disc_artist_pos > 0 && disc_artist_pos < 2048 && disc_artist.is_none() {
                    let s =
                        decode_scarletbook_charset(&text_chunk[disc_artist_pos..], channel_charset);
                    if !s.is_empty() {
                        disc_artist = Some(s);
                    }
                }
                if disc_pub_pos > 0 && disc_pub_pos < 2048 && disc_publisher.is_none() {
                    let s =
                        decode_scarletbook_charset(&text_chunk[disc_pub_pos..], channel_charset);
                    if !s.is_empty() {
                        disc_publisher = Some(s);
                    }
                }
            }
        }

        let mut areas: Vec<SacdArea> = Vec::new();
        let mut stereo_area_idx: Option<usize> = None;
        let mut multichannel_area_idx: Option<usize> = None;

        if area1_toc1_start > 0 && area1_toc_size > 0 {
            if let Ok(area) = Self::parse_area(
                iso_reader,
                area1_toc1_start,
                area1_toc_size as u32,
                AreaType::Stereo,
                album_title.as_deref(),
                album_artist.as_deref(),
                disc_num,
            ) {
                stereo_area_idx = Some(areas.len());
                areas.push(area);
            }
        }

        if area2_toc1_start > 0 && area2_toc_size > 0 {
            if let Ok(area) = Self::parse_area(
                iso_reader,
                area2_toc1_start,
                area2_toc_size as u32,
                AreaType::MultiChannel,
                album_title.as_deref(),
                album_artist.as_deref(),
                disc_num,
            ) {
                multichannel_area_idx = Some(areas.len());
                areas.push(area);
            }
        }

        if areas.is_empty() {
            anyhow::bail!("No valid audio area (Stereo or Multi-channel) found in SACD ISO");
        }

        Ok(Self {
            album_title,
            album_artist,
            album_publisher,
            album_catalog_number,
            disc_title,
            disc_artist,
            disc_publisher,
            disc_catalog_number,
            disc_num,
            disc_total,
            year,
            recording_date,
            genres,
            areas,
            stereo_area_idx,
            multichannel_area_idx,
        })
    }

    fn parse_area(
        iso_reader: &mut IsoReader,
        start_lsn: u32,
        size_lsn: u32,
        area_type: AreaType,
        album_title: Option<&str>,
        album_artist: Option<&str>,
        _disc_num: u16,
    ) -> anyhow::Result<SacdArea> {
        let total_bytes = size_lsn as usize * SACD_SECTOR_SIZE;
        let mut area_data = vec![0u8; total_bytes];
        iso_reader.read_sectors(start_lsn, size_lsn, &mut area_data)?;

        let magic = &area_data[0..8];
        let expected_magic = match area_type {
            AreaType::Stereo => b"TWOCHTOC",
            AreaType::MultiChannel => b"MULCHTOC",
        };
        if magic != expected_magic {
            anyhow::bail!("Invalid Area TOC magic");
        }

        let channel_count = area_data[32];
        let frame_format = area_data[21] & 0x0F;
        let is_dst = frame_format == 0;

        let track_count = area_data[69];

        let mut track_start_lsn: Vec<u32> = Vec::new();
        let mut track_len_lsn: Vec<u32> = Vec::new();
        let mut track_start_frames: Vec<u32> = Vec::new();
        let mut track_dur_frames: Vec<u32> = Vec::new();
        let mut track_titles: Vec<Option<String>> = vec![None; track_count as usize];
        let mut track_artists: Vec<Option<String>> = vec![None; track_count as usize];
        let mut track_songwriters: Vec<Option<String>> = vec![None; track_count as usize];
        let mut track_composers: Vec<Option<String>> = vec![None; track_count as usize];
        let mut track_arrangers: Vec<Option<String>> = vec![None; track_count as usize];
        let mut track_messages: Vec<Option<String>> = vec![None; track_count as usize];
        let track_text_charset = area_data
            .get(90)
            .copied()
            .filter(|&code| code != 0)
            .unwrap_or(2);
        let mut sacd_text_idx = 0usize;

        let mut offset = SACD_SECTOR_SIZE;
        while offset + SACD_SECTOR_SIZE <= area_data.len() {
            let sector_chunk = &area_data[offset..offset + SACD_SECTOR_SIZE];
            let sec_magic = &sector_chunk[0..8];

            if sec_magic == b"SACDTRL1" {
                for i in 0..track_count as usize {
                    let start = 8 + i * 4;
                    let length = 8 + 255 * 4 + i * 4;
                    track_start_lsn.push(u32::from_be_bytes(
                        sector_chunk[start..start + 4].try_into()?,
                    ));
                    track_len_lsn.push(u32::from_be_bytes(
                        sector_chunk[length..length + 4].try_into()?,
                    ));
                }
            } else if sec_magic == b"SACDTRL2" {
                let start_base = 8;
                let dur_base = 8 + 255 * 4;
                for i in 0..track_count as usize {
                    let s_off = start_base + i * 4;
                    let d_off = dur_base + i * 4;
                    if d_off + 3 <= sector_chunk.len() {
                        let s_min = sector_chunk[s_off] as u32;
                        let s_sec = sector_chunk[s_off + 1] as u32;
                        let s_fr = sector_chunk[s_off + 2] as u32;
                        let start_f = (s_min * 60 + s_sec) * SACD_FRAME_RATE + s_fr;

                        let d_min = sector_chunk[d_off] as u32;
                        let d_sec = sector_chunk[d_off + 1] as u32;
                        let d_fr = sector_chunk[d_off + 2] as u32;
                        let dur_f = (d_min * 60 + d_sec) * SACD_FRAME_RATE + d_fr;

                        track_start_frames.push(start_f);
                        track_dur_frames.push(dur_f);
                    }
                }
            } else if sec_magic == b"SACDTTxt" {
                if sacd_text_idx == 0 {
                    for i in 0..track_count as usize {
                        let pos_off = offset + 8 + i * 2;
                        if pos_off + 2 > area_data.len() {
                            break;
                        }
                        let text_pos =
                            u16::from_be_bytes(area_data[pos_off..pos_off + 2].try_into()?)
                                as usize;
                        let Some(text_start) = offset.checked_add(text_pos) else {
                            continue;
                        };
                        if text_pos == 0 || text_start + 4 > area_data.len() {
                            continue;
                        }

                        let text_ptr = &area_data[text_start..];
                        let track_amount = text_ptr[0];
                        let mut p = 4usize;
                        for _ in 0..track_amount {
                            if p + 2 > text_ptr.len() {
                                break;
                            }
                            let track_type = text_ptr[p];
                            p += 2;
                            let start_p = p;
                            while p < text_ptr.len() && text_ptr[p] != 0 {
                                p += 1;
                            }
                            if p >= text_ptr.len() {
                                break;
                            }
                            let item_str = decode_scarletbook_charset(
                                &text_ptr[start_p..p],
                                track_text_charset,
                            );
                            if !item_str.is_empty() {
                                match track_type {
                                    0x01 if track_titles[i].is_none() => {
                                        track_titles[i] = Some(item_str);
                                    }
                                    0x02 if track_artists[i].is_none() => {
                                        track_artists[i] = Some(item_str);
                                    }
                                    0x03 if track_songwriters[i].is_none() => {
                                        track_songwriters[i] = Some(item_str);
                                    }
                                    0x04 if track_composers[i].is_none() => {
                                        track_composers[i] = Some(item_str);
                                    }
                                    0x05 if track_arrangers[i].is_none() => {
                                        track_arrangers[i] = Some(item_str);
                                    }
                                    0x06 if track_messages[i].is_none() => {
                                        track_messages[i] = Some(item_str);
                                    }
                                    _ => {}
                                }
                            }
                            p += 1;
                        }
                    }
                }
                sacd_text_idx += 1;
            }
            offset += SACD_SECTOR_SIZE;
        }

        let mut tracks: Vec<SacdTrack> = Vec::with_capacity(track_count as usize);

        for i in 0..track_count as usize {
            let track_num = (i + 1) as u16;
            let start_lsn = track_start_lsn.get(i).copied().unwrap_or(0);
            let length_lsn = track_len_lsn.get(i).copied().unwrap_or(0);
            let start_frame = track_start_frames.get(i).copied().unwrap_or(0);
            let duration_frame = track_dur_frames.get(i).copied().unwrap_or(0);

            let duration = duration_frame as f64 / SACD_FRAME_RATE as f64;
            let start_time = start_frame as f64 / SACD_FRAME_RATE as f64;

            let title = track_titles[i]
                .clone()
                .unwrap_or_else(|| format!("Track {:02}", track_num));
            let artist = track_artists[i]
                .clone()
                .or_else(|| album_artist.map(|s| s.to_string()));

            let virtual_path = format!(
                "{}|Track{:02}|{:.3}|{}|{}",
                iso_reader.path.to_string_lossy(),
                track_num,
                duration,
                start_frame,
                duration_frame
            );

            tracks.push(SacdTrack {
                track_num,
                title: Some(title),
                artist,
                composer: track_composers[i].clone(),
                songwriter: track_songwriters[i].clone(),
                arranger: track_arrangers[i].clone(),
                message: track_messages[i].clone(),
                album: album_title.map(|s| s.to_string()),
                channels: channel_count as u16,
                sample_rate: SACD_SAMPLING_FREQUENCY,
                bit_rate: channel_count as u64 * SACD_SAMPLING_FREQUENCY as u64,
                start_lsn,
                length_lsn,
                start_frame,
                duration_frame,
                start_time,
                duration,
                is_dst,
                virtual_path,
            });
        }

        Ok(SacdArea {
            area_type,
            channel_count,
            frame_format,
            is_dst,
            track_count,
            tracks,
        })
    }
}
