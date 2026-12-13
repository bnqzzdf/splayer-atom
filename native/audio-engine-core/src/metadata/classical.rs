use std::fs::File;
use std::io::{BufReader, Cursor};
use std::path::Path;

use lofty::ape::{ApeFile, ApeTag};
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::flac::FlacFile;
use lofty::id3::v2::{Frame, Id3v2Tag};
use lofty::iff::aiff::AiffFile;
use lofty::iff::wav::WavFile;
use lofty::mp4::{AtomData, AtomIdent, Ilst, Mp4File};
use lofty::mpeg::MpegFile;
use lofty::ogg::{OpusFile, VorbisComments, VorbisFile};
use lofty::picture::PictureType;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag};

use super::Tags;

fn push_unique(list: &mut Option<Vec<String>>, raw: &str) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return;
    }
    let vec = list.get_or_insert_with(Vec::new);
    if !vec.iter().any(|existing| existing == trimmed) {
        vec.push(trimmed.to_string());
    }
}

fn push_nul_separated(list: &mut Option<Vec<String>>, raw: &str) {
    for part in raw.split('\0') {
        push_unique(list, part);
    }
}

fn set_if_empty(slot: &mut Option<String>, raw: &str) {
    if slot.is_some() {
        return;
    }
    let trimmed = raw.trim();
    if !trimmed.is_empty() {
        *slot = Some(trimmed.to_string());
    }
}

fn set_longer_date(slot: &mut Option<String>, raw: &str) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return;
    }
    let replace = match slot.as_deref() {
        None => true,
        Some(existing) => trimmed.len() > existing.len(),
    };
    if replace {
        *slot = Some(trimmed.to_string());
    }
}

pub(crate) fn parse_year_4(raw: &str) -> Option<u32> {
    let trimmed = raw.trim();
    trimmed
        .get(..4)
        .or(Some(trimmed))
        .and_then(|value| value.parse::<u32>().ok())
        .filter(|year| *year > 0)
}

pub(crate) fn parse_number_pair_u16(raw: &str) -> (Option<u16>, Option<u16>) {
    let trimmed = raw.trim();
    let mut parts = trimmed.split(['/', '\\']);
    let current = parts
        .next()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|v| *v > 0);
    let total = parts
        .next()
        .and_then(|v| v.trim().parse::<u16>().ok())
        .filter(|v| *v > 0);
    (current, total)
}

pub(crate) fn parse_number_pair_u32(raw: &str) -> (Option<u32>, Option<u32>) {
    let trimmed = raw.trim();
    let mut parts = trimmed.split(['/', '\\']);
    let current = parts
        .next()
        .and_then(|v| v.trim().parse::<u32>().ok())
        .filter(|v| *v > 0);
    let total = parts
        .next()
        .and_then(|v| v.trim().parse::<u32>().ok())
        .filter(|v| *v > 0);
    (current, total)
}

fn finalize_artist_summaries(tags: &mut Tags) {
    if tags.artist.is_none() {
        if let Some(ref artists) = tags.artists_list {
            if !artists.is_empty() {
                tags.artist = Some(artists.join(" / "));
            }
        }
    }
    if tags.album_artist.is_none() {
        if let Some(ref album_artists) = tags.album_artists {
            if !album_artists.is_empty() {
                tags.album_artist = Some(album_artists.join(" / "));
            }
        }
    }
    if tags.artist.is_none() {
        tags.artist = tags.album_artist.clone();
    }
    if tags.year.is_none() {
        if let Some(ref date) = tags.recording_date {
            tags.year = parse_year_4(date);
        }
    }
}

fn apply_kv(tags: &mut Tags, raw_key: &str, raw_value: &str) {
    let value = raw_value.trim();
    if value.is_empty() {
        return;
    }
    let key = raw_key
        .trim()
        .trim_start_matches("----:com.apple.iTunes:")
        .trim_start_matches("----:COM.APPLE.ITUNES:")
        .to_ascii_uppercase();

    match key.as_str() {
        "TITLE" => set_if_empty(&mut tags.title, value),
        "ARTIST" | "ARTISTS" => push_unique(&mut tags.artists_list, value),
        "ALBUMARTIST" | "ALBUM ARTIST" | "ALBUM_ARTIST" | "ALBUMARTISTS" | "ALBUM ARTISTS" => {
            push_unique(&mut tags.album_artists, value)
        }
        "COMPOSER" => push_unique(&mut tags.composers, value),
        "CONDUCTOR" => push_unique(&mut tags.conductors, value),
        "ENSEMBLE" | "ORCHESTRA" | "BAND" => push_unique(&mut tags.ensembles, value),
        "PERFORMER" | "SOLOIST" | "SOLOISTS" => push_unique(&mut tags.performers, value),
        "GENRE" => push_unique(&mut tags.genres, value),
        "ALBUM" => set_if_empty(&mut tags.album, value),
        "WORK" | "WORKTITLE" => set_if_empty(&mut tags.work, value),
        "GROUPING" | "CONTENTGROUP" => set_if_empty(&mut tags.grouping, value),
        "MOVEMENTNAME" => set_if_empty(&mut tags.movement_name, value),
        "MOVEMENTNUMBER" => {
            let (num, total) = parse_number_pair_u32(value);
            if tags.movement_number.is_none() {
                tags.movement_number = num;
            }
            if tags.movement_total.is_none() {
                tags.movement_total = total;
            }
        }
        "MOVEMENT" => {
            // Vorbis/APE 中 MOVEMENT 常见为序号（如 "1" 或 "1/4"），也可能直接存乐章名
            let (num, total) = parse_number_pair_u32(value);
            if num.is_some() {
                if tags.movement_number.is_none() {
                    tags.movement_number = num;
                }
                if tags.movement_total.is_none() {
                    tags.movement_total = total;
                }
            } else {
                set_if_empty(&mut tags.movement_name, value);
            }
        }
        "MOVEMENTTOTAL" => {
            if tags.movement_total.is_none() {
                tags.movement_total = parse_number_pair_u32(value).0;
            }
        }
        "DISCSUBTITLE" | "SETSUBTITLE" => set_if_empty(&mut tags.disc_subtitle, value),
        "TRACK" | "TRACKNUMBER" => {
            let (num, total) = parse_number_pair_u16(value);
            if tags.track.is_none() {
                tags.track = num;
            }
            if tags.track_total.is_none() {
                tags.track_total = total;
            }
        }
        "TRACKTOTAL" | "TOTALTRACKS" => {
            if tags.track_total.is_none() {
                tags.track_total = parse_number_pair_u16(value).0;
            }
        }
        "DISC" | "DISCNUMBER" | "DISK" => {
            let (num, total) = parse_number_pair_u16(value);
            if tags.disc.is_none() {
                tags.disc = num;
            }
            if tags.disc_total.is_none() {
                tags.disc_total = total;
            }
        }
        "DISCTOTAL" | "TOTALDISCS" => {
            if tags.disc_total.is_none() {
                tags.disc_total = parse_number_pair_u16(value).0;
            }
        }
        "LABEL" | "ORGANIZATION" => {
            tags.label = Some(value.to_string());
        }
        "PUBLISHER" => set_if_empty(&mut tags.label, value),
        "CATALOGNUMBER" | "CATALOG NUMBER" | "LABELNO" | "CATALOG" => {
            set_if_empty(&mut tags.catalog_number, value)
        }
        "RECORDINGDATE" | "RECORDING DATE" => {
            tags.recording_date = Some(value.to_string());
            if tags.year.is_none() {
                tags.year = parse_year_4(value);
            }
        }
        "DATE" | "YEAR" => {
            set_longer_date(&mut tags.recording_date, value);
            if tags.year.is_none() {
                tags.year = parse_year_4(value);
            }
        }
        "ORIGINALDATE" | "ORIGINALYEAR" | "ORIGINAL YEAR" | "ORIGINAL DATE" => {
            if tags.original_year.is_none() {
                tags.original_year = parse_year_4(value);
            }
        }
        "COMMENT" => {
            tags.comment = Some(value.to_string());
        }
        "DESCRIPTION" => set_if_empty(&mut tags.comment, value),
        "MUSICBRAINZ_WORKID" | "MUSICBRAINZ WORK ID" => set_if_empty(&mut tags.mb_work_id, value),
        "MUSICBRAINZ_TRACKID"
        | "MUSICBRAINZ TRACK ID"
        | "MUSICBRAINZ_RECORDINGID"
        | "MUSICBRAINZ RECORDING ID" => set_if_empty(&mut tags.mb_recording_id, value),
        "MUSICBRAINZ_ALBUMID"
        | "MUSICBRAINZ ALBUM ID"
        | "MUSICBRAINZ_RELEASEID"
        | "MUSICBRAINZ RELEASE ID" => set_if_empty(&mut tags.mb_release_id, value),
        "MUSICBRAINZ_RELEASEGROUPID" | "MUSICBRAINZ RELEASE GROUP ID" => {
            set_if_empty(&mut tags.mb_release_group_id, value)
        }
        _ => {}
    }
}

fn extract_from_vorbis(vc: &VorbisComments) -> Tags {
    let mut tags = Tags::default();
    for (key, value) in vc.items() {
        apply_kv(&mut tags, key, value);
    }
    finalize_artist_summaries(&mut tags);
    tags
}

fn extract_from_ape(ape: &ApeTag) -> Tags {
    let mut tags = Tags::default();
    for item in ape {
        if let Some(values) = item.text_values() {
            for val in values {
                apply_kv(&mut tags, item.key(), val);
            }
        }
    }
    finalize_artist_summaries(&mut tags);
    tags
}

fn format_timestamp(ts: &lofty::tag::items::Timestamp) -> String {
    match (ts.month, ts.day) {
        (Some(m), Some(d)) => format!("{:04}-{:02}-{:02}", ts.year, m, d),
        (Some(m), None) => format!("{:04}-{:02}", ts.year, m),
        _ => format!("{:04}", ts.year),
    }
}

fn apply_involved_pair(tags: &mut Tags, role: &str, person: &str, is_tmcl: bool) {
    let role_trim = role.trim();
    let person_trim = person.trim();
    if person_trim.is_empty() {
        return;
    }
    let role_lower = role_trim.to_ascii_lowercase();
    match role_lower.as_str() {
        "conductor" => push_unique(&mut tags.conductors, person_trim),
        "orchestra" | "ensemble" | "band" | "choir" | "chorus" => {
            push_unique(&mut tags.ensembles, person_trim)
        }
        "composer" => push_unique(&mut tags.composers, person_trim),
        _ if is_tmcl || !role_trim.is_empty() => {
            let entry = if role_trim.is_empty() {
                person_trim.to_string()
            } else {
                format!("{person_trim} ({role_trim})")
            };
            push_unique(&mut tags.performers, &entry);
        }
        _ => push_unique(&mut tags.performers, person_trim),
    }
}

fn extract_from_id3v2(id3v2: &Id3v2Tag) -> Tags {
    let mut tags = Tags::default();
    let mut tit1: Option<String> = None;
    let mut grp1: Option<String> = None;

    if let Some(genres) = id3v2.genres() {
        for genre in genres {
            push_unique(&mut tags.genres, genre);
        }
    }

    for frame in id3v2 {
        match frame {
            Frame::Text(text) => {
                let id = frame.id_str();
                let val = text.value.as_ref();
                match id {
                    "TIT2" => set_if_empty(&mut tags.title, val),
                    "TPE1" => push_nul_separated(&mut tags.artists_list, val),
                    "TPE2" => push_nul_separated(&mut tags.album_artists, val),
                    "TCOM" => push_nul_separated(&mut tags.composers, val),
                    "TPE3" => push_nul_separated(&mut tags.conductors, val),
                    "TALB" => set_if_empty(&mut tags.album, val),
                    "TIT1" => set_if_empty(&mut tit1, val),
                    "GRP1" => set_if_empty(&mut grp1, val),
                    "MVNM" => set_if_empty(&mut tags.movement_name, val),
                    "MVIN" => {
                        let (num, total) = parse_number_pair_u32(val);
                        if tags.movement_number.is_none() {
                            tags.movement_number = num;
                        }
                        if tags.movement_total.is_none() {
                            tags.movement_total = total;
                        }
                    }
                    "TSST" => set_if_empty(&mut tags.disc_subtitle, val),
                    "TRCK" => {
                        let (num, total) = parse_number_pair_u16(val);
                        if tags.track.is_none() {
                            tags.track = num;
                        }
                        if tags.track_total.is_none() {
                            tags.track_total = total;
                        }
                    }
                    "TPOS" => {
                        let (num, total) = parse_number_pair_u16(val);
                        if tags.disc.is_none() {
                            tags.disc = num;
                        }
                        if tags.disc_total.is_none() {
                            tags.disc_total = total;
                        }
                    }
                    "TPUB" => set_if_empty(&mut tags.label, val),
                    "TDRC" | "TYER" => {
                        set_longer_date(&mut tags.recording_date, val);
                        if tags.year.is_none() {
                            tags.year = parse_year_4(val);
                        }
                    }
                    "TDOR" | "TORY" => {
                        if tags.original_year.is_none() {
                            tags.original_year = parse_year_4(val);
                        }
                    }
                    _ => {}
                }
            }
            Frame::Timestamp(ts_frame) => {
                let id = frame.id_str();
                if ts_frame.timestamp.year > 0 {
                    let formatted = format_timestamp(&ts_frame.timestamp);
                    match id {
                        "TDRC" => {
                            set_longer_date(&mut tags.recording_date, &formatted);
                            if tags.year.is_none() {
                                tags.year = Some(u32::from(ts_frame.timestamp.year));
                            }
                        }
                        "TDOR" => {
                            if tags.original_year.is_none() {
                                tags.original_year = Some(u32::from(ts_frame.timestamp.year));
                            }
                        }
                        _ => {}
                    }
                }
            }
            Frame::Comment(comm) => {
                let desc = comm.description.trim();
                if desc.starts_with("iTun") {
                    continue;
                }
                if desc.is_empty() {
                    let content = comm.content.trim();
                    if !content.is_empty() {
                        tags.comment = Some(content.to_string());
                    }
                } else {
                    set_if_empty(&mut tags.comment, &comm.content);
                }
            }
            Frame::KeyValue(kv) => {
                let id = frame.id_str();
                let is_tmcl = id == "TMCL";
                if is_tmcl || id == "TIPL" {
                    for (role, person) in &kv.key_value_pairs {
                        apply_involved_pair(&mut tags, role, person, is_tmcl);
                    }
                }
            }
            Frame::UserText(ut) => {
                for part in ut.content.split('\0') {
                    apply_kv(&mut tags, &ut.description, part);
                }
            }
            Frame::UniqueFileIdentifier(ufid) => {
                if ufid.owner.eq_ignore_ascii_case("http://musicbrainz.org") {
                    if let Ok(mbid) = std::str::from_utf8(&ufid.identifier) {
                        set_if_empty(&mut tags.mb_recording_id, mbid);
                    }
                }
            }
            _ => {}
        }
    }

    // Apple ID3v2 约定：同时存在 GRP1 与 TIT1 时，GRP1 表示分组、TIT1 表示作品
    if let Some(g) = grp1 {
        if tags.grouping.is_none() {
            tags.grouping = Some(g);
        }
        if let Some(w) = tit1 {
            if tags.work.is_none() {
                tags.work = Some(w);
            }
        }
    } else if let Some(g) = tit1 {
        if tags.grouping.is_none() {
            tags.grouping = Some(g);
        }
    }

    finalize_artist_summaries(&mut tags);
    tags
}

fn extract_id3v2_cover(id3v2: &Id3v2Tag) -> Option<Vec<u8>> {
    let mut fallback: Option<Vec<u8>> = None;
    for frame in id3v2 {
        if let Frame::Picture(apic) = frame {
            let data = apic.picture.data();
            if data.is_empty() {
                continue;
            }
            if apic.picture.pic_type() == PictureType::CoverFront {
                return Some(data.to_vec());
            }
            if fallback.is_none() {
                fallback = Some(data.to_vec());
            }
        }
    }
    fallback
}

pub fn extract_tags_from_id3v2_bytes(bytes: &[u8]) -> Option<(Tags, Option<Vec<u8>>)> {
    if bytes.len() < 10 || &bytes[..3] != b"ID3" {
        return None;
    }
    let mut cursor = Cursor::new(bytes);
    let mpeg = MpegFile::read_from(&mut cursor, ParseOptions::new().read_properties(false)).ok()?;
    let id3v2 = mpeg.id3v2()?;
    let tags = extract_from_id3v2(id3v2);
    let cover = extract_id3v2_cover(id3v2);
    Some((tags, cover))
}

fn extract_from_mp4(ilst: &Ilst) -> Tags {
    let mut tags = Tags::default();

    for atom in ilst {
        match atom.ident() {
            AtomIdent::Fourcc(fourcc) => {
                for data in atom.data() {
                    match (fourcc, data) {
                        (b"\xa9nam", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.title, s)
                        }
                        (b"\xa9ART", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            push_unique(&mut tags.artists_list, s)
                        }
                        (b"aART", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            push_unique(&mut tags.album_artists, s)
                        }
                        (b"\xa9alb", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.album, s)
                        }
                        (b"\xa9wrt", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            push_unique(&mut tags.composers, s)
                        }
                        (b"\xa9gen", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            push_unique(&mut tags.genres, s)
                        }
                        (b"\xa9day", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_longer_date(&mut tags.recording_date, s);
                            if tags.year.is_none() {
                                tags.year = parse_year_4(s);
                            }
                        }
                        (b"\xa9cmt", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.comment, s)
                        }
                        (b"\xa9grp", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.grouping, s)
                        }
                        (b"\xa9wrk", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.work, s)
                        }
                        (b"\xa9mvn", AtomData::UTF8(s) | AtomData::UTF16(s)) => {
                            set_if_empty(&mut tags.movement_name, s)
                        }
                        (b"\xa9mvi", AtomData::SignedInteger(n)) if *n > 0 => {
                            if tags.movement_number.is_none() {
                                tags.movement_number = Some(*n as u32);
                            }
                        }
                        (b"\xa9mvi", AtomData::UnsignedInteger(n)) if *n > 0 => {
                            if tags.movement_number.is_none() {
                                tags.movement_number = Some(*n);
                            }
                        }
                        (b"\xa9mvc", AtomData::SignedInteger(n)) if *n > 0 => {
                            if tags.movement_total.is_none() {
                                tags.movement_total = Some(*n as u32);
                            }
                        }
                        (b"\xa9mvc", AtomData::UnsignedInteger(n)) if *n > 0 => {
                            if tags.movement_total.is_none() {
                                tags.movement_total = Some(*n);
                            }
                        }
                        (b"trkn", AtomData::Unknown { data: bytes, .. }) if bytes.len() >= 4 => {
                            let num = u16::from_be_bytes([bytes[2], bytes[3]]);
                            if num > 0 && tags.track.is_none() {
                                tags.track = Some(num);
                            }
                            if bytes.len() >= 6 {
                                let total = u16::from_be_bytes([bytes[4], bytes[5]]);
                                if total > 0 && tags.track_total.is_none() {
                                    tags.track_total = Some(total);
                                }
                            }
                        }
                        (b"disk", AtomData::Unknown { data: bytes, .. }) if bytes.len() >= 4 => {
                            let num = u16::from_be_bytes([bytes[2], bytes[3]]);
                            if num > 0 && tags.disc.is_none() {
                                tags.disc = Some(num);
                            }
                            if bytes.len() >= 6 {
                                let total = u16::from_be_bytes([bytes[4], bytes[5]]);
                                if total > 0 && tags.disc_total.is_none() {
                                    tags.disc_total = Some(total);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            AtomIdent::Freeform { name, .. } => {
                for data in atom.data() {
                    if let AtomData::UTF8(s) | AtomData::UTF16(s) = data {
                        apply_kv(&mut tags, name, s);
                    }
                }
            }
        }
    }

    if tags.track.is_none() {
        tags.track = ilst.track().and_then(|v| u16::try_from(v).ok());
    }
    if tags.track_total.is_none() {
        tags.track_total = ilst.track_total().and_then(|v| u16::try_from(v).ok());
    }
    if tags.disc.is_none() {
        tags.disc = ilst.disk().and_then(|v| u16::try_from(v).ok());
    }
    if tags.disc_total.is_none() {
        tags.disc_total = ilst.disk_total().and_then(|v| u16::try_from(v).ok());
    }
    if tags.genres.is_none() {
        if let Some(g) = ilst.genre() {
            push_unique(&mut tags.genres, &g);
        }
    }

    finalize_artist_summaries(&mut tags);
    tags
}

fn extract_from_generic_tag(tag: &Tag) -> Tags {
    let mut tags = Tags {
        title: tag.title().map(|v| v.into_owned()),
        album: tag.album().map(|v| v.into_owned()),
        track: tag.track().and_then(|v| u16::try_from(v).ok()),
        track_total: tag.track_total().and_then(|v| u16::try_from(v).ok()),
        disc: tag.disk().and_then(|v| u16::try_from(v).ok()),
        disc_total: tag.disk_total().and_then(|v| u16::try_from(v).ok()),
        comment: tag.comment().map(|v| v.into_owned()),
        work: tag.get_string(ItemKey::Work).map(str::to_string),
        grouping: tag.get_string(ItemKey::ContentGroup).map(str::to_string),
        movement_name: tag.get_string(ItemKey::Movement).map(str::to_string),
        movement_number: tag
            .get_string(ItemKey::MovementNumber)
            .and_then(|v| parse_number_pair_u32(v).0),
        movement_total: tag
            .get_string(ItemKey::MovementTotal)
            .and_then(|v| parse_number_pair_u32(v).0),
        disc_subtitle: tag.get_string(ItemKey::SetSubtitle).map(str::to_string),
        label: tag
            .get_string(ItemKey::Label)
            .or_else(|| tag.get_string(ItemKey::Publisher))
            .map(str::to_string),
        catalog_number: tag.get_string(ItemKey::CatalogNumber).map(str::to_string),
        recording_date: tag
            .get_string(ItemKey::RecordingDate)
            .or_else(|| tag.get_string(ItemKey::Year))
            .map(str::to_string),
        original_year: tag
            .get_string(ItemKey::OriginalReleaseDate)
            .and_then(parse_year_4),
        mb_work_id: tag
            .get_string(ItemKey::MusicBrainzWorkId)
            .map(str::to_string),
        mb_recording_id: tag
            .get_string(ItemKey::MusicBrainzRecordingId)
            .map(str::to_string),
        mb_release_id: tag
            .get_string(ItemKey::MusicBrainzReleaseId)
            .map(str::to_string),
        mb_release_group_id: tag
            .get_string(ItemKey::MusicBrainzReleaseGroupId)
            .map(str::to_string),
        ..Default::default()
    };

    for s in tag.get_strings(ItemKey::TrackArtist) {
        push_unique(&mut tags.artists_list, s);
    }
    for s in tag.get_strings(ItemKey::TrackArtists) {
        push_unique(&mut tags.artists_list, s);
    }
    for s in tag.get_strings(ItemKey::AlbumArtist) {
        push_unique(&mut tags.album_artists, s);
    }
    for s in tag.get_strings(ItemKey::AlbumArtists) {
        push_unique(&mut tags.album_artists, s);
    }
    for s in tag.get_strings(ItemKey::Composer) {
        push_unique(&mut tags.composers, s);
    }
    for s in tag.get_strings(ItemKey::Conductor) {
        push_unique(&mut tags.conductors, s);
    }
    for s in tag.get_strings(ItemKey::Performer) {
        push_unique(&mut tags.performers, s);
    }
    for s in tag.get_strings(ItemKey::Genre) {
        push_unique(&mut tags.genres, s);
    }

    finalize_artist_summaries(&mut tags);
    tags
}

pub fn read_lofty_tags(path: &str) -> Option<Tags> {
    let path_ref = Path::new(path);
    let probe = Probe::open(path_ref).ok()?.guess_file_type().ok()?;
    let file_type = probe.file_type()?;
    let opts = ParseOptions::new().read_properties(false);

    match file_type {
        FileType::Flac => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = FlacFile::read_from(&mut reader, opts).ok()?;
            let vc = file.vorbis_comments().map(extract_from_vorbis);
            let id3 = file.id3v2().map(extract_from_id3v2);
            match (vc, id3) {
                (Some(primary), fallback) => Some(super::merge_tags(primary, fallback)),
                (None, Some(id3)) => Some(id3),
                (None, None) => None,
            }
        }
        FileType::Vorbis => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = VorbisFile::read_from(&mut reader, opts).ok()?;
            Some(extract_from_vorbis(file.vorbis_comments()))
        }
        FileType::Opus => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = OpusFile::read_from(&mut reader, opts).ok()?;
            Some(extract_from_vorbis(file.vorbis_comments()))
        }
        FileType::Mpeg => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = MpegFile::read_from(&mut reader, opts).ok()?;
            let id3 = file.id3v2().map(extract_from_id3v2);
            let ape = file.ape().map(extract_from_ape);
            match (id3, ape) {
                (Some(primary), fallback) => Some(super::merge_tags(primary, fallback)),
                (None, Some(ape)) => Some(ape),
                (None, None) => file
                    .id3v1()
                    .map(|v1| extract_from_generic_tag(&Tag::from(v1.clone()))),
            }
        }
        FileType::Wav => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = WavFile::read_from(&mut reader, opts).ok()?;
            let id3 = file.id3v2().map(extract_from_id3v2);
            let riff = file
                .riff_info()
                .map(|info| extract_from_generic_tag(&Tag::from(info.clone())));
            match (id3, riff) {
                (Some(primary), fallback) => Some(super::merge_tags(primary, fallback)),
                (None, Some(riff)) => Some(riff),
                (None, None) => None,
            }
        }
        FileType::Aiff => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = AiffFile::read_from(&mut reader, opts).ok()?;
            let id3 = file.id3v2().map(extract_from_id3v2);
            let text = file
                .text_chunks()
                .map(|chunks| extract_from_generic_tag(&Tag::from(chunks.clone())));
            match (id3, text) {
                (Some(primary), fallback) => Some(super::merge_tags(primary, fallback)),
                (None, Some(text)) => Some(text),
                (None, None) => None,
            }
        }
        FileType::Mp4 => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = Mp4File::read_from(&mut reader, opts).ok()?;
            file.ilst().map(extract_from_mp4)
        }
        FileType::Ape => {
            let mut reader = BufReader::new(File::open(path_ref).ok()?);
            let file = ApeFile::read_from(&mut reader, opts).ok()?;
            let ape = file.ape().map(extract_from_ape);
            let id3 = file.id3v2().map(extract_from_id3v2);
            match (ape, id3) {
                (Some(primary), fallback) => Some(super::merge_tags(primary, fallback)),
                (None, Some(id3)) => Some(id3),
                (None, None) => file
                    .id3v1()
                    .map(|v1| extract_from_generic_tag(&Tag::from(v1.clone()))),
            }
        }
        _ => {
            let tagged = probe.options(opts).read().ok()?;
            let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
            Some(extract_from_generic_tag(tag))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::borrow::Cow;
    use lofty::config::WriteOptions;
    use lofty::id3::v2::{
        CommentFrame, ExtendedTextFrame, FrameId, KeyValueFrame, TextInformationFrame,
        UniqueFileIdentifierFrame,
    };
    use lofty::TextEncoding;

    fn make_minimal_flac(path: &Path) {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"fLaC");
        buf.push(0x80);
        buf.extend_from_slice(&[0x00, 0x00, 0x22]);
        let mut streaminfo = [0u8; 34];
        streaminfo[0..2].copy_from_slice(&4096u16.to_be_bytes());
        streaminfo[2..4].copy_from_slice(&4096u16.to_be_bytes());
        let packed: u64 = (44100u64 << 44) | (1u64 << 41) | (15u64 << 36);
        streaminfo[10..18].copy_from_slice(&packed.to_be_bytes());
        buf.extend_from_slice(&streaminfo);
        std::fs::write(path, buf).unwrap();
    }

    fn make_minimal_wav(path: &Path) {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&40u32.to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&2u16.to_le_bytes());
        buf.extend_from_slice(&44100u32.to_le_bytes());
        buf.extend_from_slice(&(44100u32 * 4).to_le_bytes());
        buf.extend_from_slice(&4u16.to_le_bytes());
        buf.extend_from_slice(&16u16.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&4u32.to_le_bytes());
        buf.extend_from_slice(&[0u8; 4]);
        std::fs::write(path, buf).unwrap();
    }

    fn make_minimal_aiff(path: &Path) {
        let mut comm = Vec::new();
        comm.extend_from_slice(&2i16.to_be_bytes());
        comm.extend_from_slice(&1u32.to_be_bytes());
        comm.extend_from_slice(&16i16.to_be_bytes());
        // IEEE 754 80-bit extended 44100.0
        comm.extend_from_slice(&[0x40, 0x0E, 0xAC, 0x44, 0, 0, 0, 0, 0, 0]);
        let ssnd = vec![0u8; 12];
        let body_len = 4 + (8 + comm.len()) + (8 + ssnd.len());
        let mut buf = Vec::new();
        buf.extend_from_slice(b"FORM");
        buf.extend_from_slice(&(body_len as u32).to_be_bytes());
        buf.extend_from_slice(b"AIFF");
        buf.extend_from_slice(b"COMM");
        buf.extend_from_slice(&(comm.len() as u32).to_be_bytes());
        buf.extend_from_slice(&comm);
        buf.extend_from_slice(b"SSND");
        buf.extend_from_slice(&(ssnd.len() as u32).to_be_bytes());
        buf.extend_from_slice(&ssnd);
        std::fs::write(path, buf).unwrap();
    }

    #[test]
    fn flac_multivalue_classical_vorbis_tags_are_extracted_losslessly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("beethoven.flac");
        make_minimal_flac(&path);

        let mut reader = BufReader::new(File::open(&path).unwrap());
        let mut flac =
            FlacFile::read_from(&mut reader, ParseOptions::new().read_properties(false)).unwrap();
        let mut vc = VorbisComments::new();
        vc.push(
            "TITLE".into(),
            "Symphony No. 9 in D minor, Op. 125: IV. Presto".into(),
        );
        vc.push("ARTIST".into(), "Herbert von Karajan".into());
        vc.push("ARTIST".into(), "Berliner Philharmoniker".into());
        vc.push("ALBUMARTIST".into(), "Herbert von Karajan".into());
        vc.push("ALBUMARTIST".into(), "Ludwig van Beethoven".into());
        vc.push("ALBUM".into(), "Beethoven: 9 Symphonien (1963)".into());
        vc.push("COMPOSER".into(), "Ludwig van Beethoven".into());
        vc.push("COMPOSER".into(), "Friedrich Schiller".into());
        vc.push("CONDUCTOR".into(), "Herbert von Karajan".into());
        vc.push("ENSEMBLE".into(), "Berliner Philharmoniker".into());
        vc.push("ORCHESTRA".into(), "Wiener Singverein".into());
        vc.push("PERFORMER".into(), "Gundula Janowitz (soprano)".into());
        vc.push("PERFORMER".into(), "Walter Berry (bass)".into());
        vc.push("GENRE".into(), "Classical".into());
        vc.push("GENRE".into(), "Symphony".into());
        vc.push("WORK".into(), "Symphony No. 9 in D minor, Op. 125".into());
        vc.push("GROUPING".into(), "Complete Symphonies".into());
        vc.push("MOVEMENTNAME".into(), "Presto - Allegro assai".into());
        vc.push("MOVEMENT".into(), "4".into());
        vc.push("MOVEMENTTOTAL".into(), "4".into());
        vc.push("DISCSUBTITLE".into(), "CD 5: Symphony No. 9".into());
        vc.push("TRACKNUMBER".into(), "4/4".into());
        vc.push("DISCNUMBER".into(), "5/5".into());
        vc.push("LABEL".into(), "Deutsche Grammophon".into());
        vc.push("CATALOGNUMBER".into(), "479 0000".into());
        vc.push("DATE".into(), "1962-11-05".into());
        vc.push("ORIGINALYEAR".into(), "1963".into());
        vc.push("COMMENT".into(), "Jesus-Christus-Kirche, Berlin".into());
        vc.push("MUSICBRAINZ_WORKID".into(), "work-uuid-9".into());
        vc.push("MUSICBRAINZ_TRACKID".into(), "rec-uuid-9".into());
        vc.push("MUSICBRAINZ_ALBUMID".into(), "rel-uuid-9".into());
        vc.push("MUSICBRAINZ_RELEASEGROUPID".into(), "rg-uuid-9".into());
        flac.set_vorbis_comments(vc);
        flac.save_to_path(&path, WriteOptions::default()).unwrap();

        let tags = read_lofty_tags(path.to_str().unwrap()).unwrap();
        assert_eq!(
            tags.composers,
            Some(vec![
                "Ludwig van Beethoven".to_string(),
                "Friedrich Schiller".to_string()
            ])
        );
        assert_eq!(
            tags.artists_list,
            Some(vec![
                "Herbert von Karajan".to_string(),
                "Berliner Philharmoniker".to_string()
            ])
        );
        assert_eq!(
            tags.artist.as_deref(),
            Some("Herbert von Karajan / Berliner Philharmoniker")
        );
        assert_eq!(
            tags.album_artists,
            Some(vec![
                "Herbert von Karajan".to_string(),
                "Ludwig van Beethoven".to_string()
            ])
        );
        assert_eq!(
            tags.conductors,
            Some(vec!["Herbert von Karajan".to_string()])
        );
        assert_eq!(
            tags.ensembles,
            Some(vec![
                "Berliner Philharmoniker".to_string(),
                "Wiener Singverein".to_string()
            ])
        );
        assert_eq!(
            tags.performers,
            Some(vec![
                "Gundula Janowitz (soprano)".to_string(),
                "Walter Berry (bass)".to_string()
            ])
        );
        assert_eq!(
            tags.genres,
            Some(vec!["Classical".to_string(), "Symphony".to_string()])
        );
        assert_eq!(
            tags.work.as_deref(),
            Some("Symphony No. 9 in D minor, Op. 125")
        );
        assert_eq!(tags.grouping.as_deref(), Some("Complete Symphonies"));
        assert_eq!(
            tags.movement_name.as_deref(),
            Some("Presto - Allegro assai")
        );
        assert_eq!(tags.movement_number, Some(4));
        assert_eq!(tags.movement_total, Some(4));
        assert_eq!(tags.disc_subtitle.as_deref(), Some("CD 5: Symphony No. 9"));
        assert_eq!(tags.track, Some(4));
        assert_eq!(tags.track_total, Some(4));
        assert_eq!(tags.disc, Some(5));
        assert_eq!(tags.disc_total, Some(5));
        assert_eq!(tags.label.as_deref(), Some("Deutsche Grammophon"));
        assert_eq!(tags.catalog_number.as_deref(), Some("479 0000"));
        assert_eq!(tags.recording_date.as_deref(), Some("1962-11-05"));
        assert_eq!(tags.year, Some(1962));
        assert_eq!(tags.original_year, Some(1963));
        assert_eq!(tags.comment.as_deref(), Some("Jesus-Christus-Kirche, Berlin"));
        assert_eq!(tags.mb_work_id.as_deref(), Some("work-uuid-9"));
        assert_eq!(tags.mb_recording_id.as_deref(), Some("rec-uuid-9"));
        assert_eq!(tags.mb_release_id.as_deref(), Some("rel-uuid-9"));
        assert_eq!(tags.mb_release_group_id.as_deref(), Some("rg-uuid-9"));
    }

    #[test]
    fn wav_and_aiff_id3v2_classical_frames_including_tmcl_are_extracted() {
        let dir = tempfile::tempdir().unwrap();
        let wav_path = dir.path().join("chopin.wav");
        let aiff_path = dir.path().join("chopin.aiff");
        make_minimal_wav(&wav_path);
        make_minimal_aiff(&aiff_path);

        let build_id3 = || {
            let mut id3 = Id3v2Tag::new();
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TIT2")),
                TextEncoding::UTF8,
                "Piano Concerto No. 1: I. Allegro maestoso".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TCOM")),
                TextEncoding::UTF8,
                "Frédéric Chopin".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TPE1")),
                TextEncoding::UTF8,
                "Martha Argerich\0Claudio Abbado".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TPE3")),
                TextEncoding::UTF8,
                "Claudio Abbado".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TIT1")),
                TextEncoding::UTF8,
                "Piano Concerto No. 1 in E minor, Op. 11".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("GRP1")),
                TextEncoding::UTF8,
                "Romantic Concertos".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("MVNM")),
                TextEncoding::UTF8,
                "Allegro maestoso".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("MVIN")),
                TextEncoding::UTF8,
                "1/3".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TSST")),
                TextEncoding::UTF8,
                "Disc 1: Chopin & Liszt".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TPUB")),
                TextEncoding::UTF8,
                "Deutsche Grammophon".to_string(),
            )));
            id3.insert(Frame::Text(TextInformationFrame::new(
                FrameId::Valid(Cow::Borrowed("TDRC")),
                TextEncoding::UTF8,
                "1968-02-12".to_string(),
            )));
            id3.insert(Frame::KeyValue(KeyValueFrame::new(
                FrameId::Valid(Cow::Borrowed("TMCL")),
                TextEncoding::UTF8,
                vec![
                    (Cow::Borrowed("piano"), Cow::Borrowed("Martha Argerich")),
                    (
                        Cow::Borrowed("orchestra"),
                        Cow::Borrowed("London Symphony Orchestra"),
                    ),
                ],
            )));
            id3.insert(Frame::UserText(ExtendedTextFrame::new(
                TextEncoding::UTF8,
                "CATALOGNUMBER".to_string(),
                "449 719-2".to_string(),
            )));
            id3.insert(Frame::UniqueFileIdentifier(UniqueFileIdentifierFrame::new(
                "http://musicbrainz.org".to_string(),
                b"mb-rec-chopin-1".to_vec(),
            )));
            id3.insert(Frame::Comment(CommentFrame::new(
                TextEncoding::UTF8,
                *b"eng",
                String::new(),
                "Walthamstow Assembly Hall".to_string(),
            )));
            id3
        };

        let mut wav = WavFile::read_from(
            &mut BufReader::new(File::open(&wav_path).unwrap()),
            ParseOptions::new().read_properties(false),
        )
        .unwrap();
        wav.set_id3v2(build_id3());
        wav.save_to_path(&wav_path, WriteOptions::default()).unwrap();

        let mut aiff = AiffFile::read_from(
            &mut BufReader::new(File::open(&aiff_path).unwrap()),
            ParseOptions::new().read_properties(false),
        )
        .unwrap();
        aiff.set_id3v2(build_id3());
        aiff.save_to_path(&aiff_path, WriteOptions::default())
            .unwrap();

        for p in [&wav_path, &aiff_path] {
            let tags = read_lofty_tags(p.to_str().unwrap()).unwrap();
            assert_eq!(tags.composers, Some(vec!["Frédéric Chopin".to_string()]));
            assert_eq!(
                tags.artists_list,
                Some(vec![
                    "Martha Argerich".to_string(),
                    "Claudio Abbado".to_string()
                ])
            );
            assert_eq!(tags.conductors, Some(vec!["Claudio Abbado".to_string()]));
            assert_eq!(
                tags.ensembles,
                Some(vec!["London Symphony Orchestra".to_string()])
            );
            assert_eq!(
                tags.performers,
                Some(vec!["Martha Argerich (piano)".to_string()])
            );
            assert_eq!(
                tags.work.as_deref(),
                Some("Piano Concerto No. 1 in E minor, Op. 11")
            );
            assert_eq!(tags.grouping.as_deref(), Some("Romantic Concertos"));
            assert_eq!(tags.movement_name.as_deref(), Some("Allegro maestoso"));
            assert_eq!(tags.movement_number, Some(1));
            assert_eq!(tags.movement_total, Some(3));
            assert_eq!(
                tags.disc_subtitle.as_deref(),
                Some("Disc 1: Chopin & Liszt")
            );
            assert_eq!(tags.label.as_deref(), Some("Deutsche Grammophon"));
            assert_eq!(tags.catalog_number.as_deref(), Some("449 719-2"));
            assert_eq!(tags.recording_date.as_deref(), Some("1968-02-12"));
            assert_eq!(tags.year, Some(1968));
            assert_eq!(tags.mb_recording_id.as_deref(), Some("mb-rec-chopin-1"));
            assert_eq!(tags.comment.as_deref(), Some("Walthamstow Assembly Hall"));
        }
    }
}
