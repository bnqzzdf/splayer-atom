
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::{Context, Result};
use lofty::ape::{ApeFile, ApeItem, ApeTag};
use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, FileType, TaggedFile, TaggedFileExt};
use lofty::flac::FlacFile;
use lofty::ogg::{OggPictureStorage, OpusFile, VorbisComments, VorbisFile};
use lofty::picture::{Picture, PictureInformation, PictureType};
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{ItemKey, ItemValue, Tag, TagType};

#[derive(Debug, Default, PartialEq)]
pub struct TrackTags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub lyrics: Option<String>,
    pub has_cover: bool,
}

#[derive(Debug, Default)]
pub struct TagWriteRequest {
    pub path: String,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<u32>,
    pub genre: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub lyrics: Option<String>,
    pub cover: Option<Vec<u8>>,
}

fn editing_tag_type(file_type: FileType) -> TagType {
    match file_type {
        FileType::Wav => TagType::Id3v2,
        other => other.primary_tag_type(),
    }
}

fn open_tagged(path: &Path) -> Result<TaggedFile> {
    Probe::open(path)
        .context("打开文件失败")?
        .guess_file_type()
        .context("识别文件格式失败")?
        .read()
        .context("解析音频文件失败")
}

pub fn read_tags(path: &str) -> Result<TrackTags> {
    let tagged = open_tagged(Path::new(path))?;
    let tag = tagged
        .tag(editing_tag_type(tagged.file_type()))
        .or_else(|| tagged.primary_tag())
        .or_else(|| tagged.first_tag());
    let Some(tag) = tag else {
        return Ok(TrackTags::default());
    };
    Ok(TrackTags {
        title: tag.title().map(|v| v.into_owned()),
        artist: tag.artist().map(|v| v.into_owned()),
        album: tag.album().map(|v| v.into_owned()),
        album_artist: tag.get_string(ItemKey::AlbumArtist).map(str::to_string),
        year: read_year(tag),
        genre: tag.genre().map(|v| v.into_owned()),
        track_number: tag.track(),
        disc_number: tag.disk(),
        lyrics: read_lyrics_from_tag(tag),
        has_cover: !tag.pictures().is_empty(),
    })
}

fn read_year(tag: &Tag) -> Option<u32> {
    tag.get_string(ItemKey::Year)
        .or_else(|| tag.get_string(ItemKey::RecordingDate))
        .and_then(|raw| raw.get(..4).or(Some(raw)))
        .and_then(|raw| raw.parse::<u32>().ok())
}

fn read_lyrics_from_tag(tag: &Tag) -> Option<String> {
    if let Some(lyrics) = tag
        .get_string(ItemKey::UnsyncLyrics)
        .or_else(|| tag.get_string(ItemKey::Lyrics))
    {
        return Some(lyrics.to_string());
    }

    tag.items()
        .filter_map(|item| {
            let key_str = format!("{:?}", item.key());
            let norm = super::tag_fields::normalize_tag_key(&key_str);
            if super::tag_fields::is_lyric_field_key(&norm) {
                if let Some(val) = item.value().text() {
                    if !val.is_empty() {
                        return Some((
                            val.to_string(),
                            super::tag_fields::get_lyric_priority(&norm),
                        ));
                    }
                }
            }
            None
        })
        .max_by_key(|(_, priority)| *priority)
        .map(|(val, _)| val)
}

fn apply_text(tag: &mut Tag, key: ItemKey, value: &Option<String>) {
    match value {
        None => {}
        Some(text) if text.is_empty() => {
            tag.remove_key(key);
        }
        Some(text) => {
            tag.insert_text(key, text.clone());
        }
    }
}

fn apply_vorbis_text(vc: &mut VorbisComments, key: &str, value: &Option<String>) {
    match value {
        None => {}
        Some(text) if text.is_empty() => {
            let _ = vc.remove(key);
        }
        Some(text) => {
            vc.insert(key.to_string(), text.clone());
        }
    }
}

fn apply_vorbis_fields(vc: &mut VorbisComments, request: &TagWriteRequest) {
    apply_vorbis_text(vc, "TITLE", &request.title);
    apply_vorbis_text(vc, "ARTIST", &request.artist);
    apply_vorbis_text(vc, "ALBUM", &request.album);
    apply_vorbis_text(vc, "GENRE", &request.genre);
    match request.year {
        None => {}
        Some(0) => {
            let _ = vc.remove("YEAR");
            let _ = vc.remove("DATE");
        }
        Some(year) => {
            let year_str = year.to_string();
            let preserve_precise_date = vc.get("DATE").is_some_and(|existing| {
                let trimmed = existing.trim();
                trimmed.len() > 4 && trimmed.starts_with(&year_str)
            });
            let _ = vc.remove("YEAR");
            if !preserve_precise_date {
                vc.insert("DATE".to_string(), year_str);
            }
        }
    }
    match request.track_number {
        None => {}
        Some(0) => vc.remove_track(),
        Some(track) => vc.set_track(track),
    }
    match request.disc_number {
        None => {}
        Some(0) => vc.remove_disk(),
        Some(disk) => vc.set_disk(disk),
    }
    if request.album_artist.is_some() {
        let _ = vc.remove("ALBUM ARTIST");
    }
    apply_vorbis_text(vc, "ALBUMARTIST", &request.album_artist);
    if request.lyrics.as_deref() == Some("") {
        let _ = vc.remove("LYRICS");
    }
    apply_vorbis_text(vc, "UNSYNCEDLYRICS", &request.lyrics);
}

fn apply_ape_text(ape: &mut ApeTag, key: &str, value: &Option<String>) {
    match value {
        None => {}
        Some(text) if text.is_empty() => {
            ape.remove(key);
        }
        Some(text) => {
            if let Ok(item) = ApeItem::new(key.to_string(), ItemValue::Text(text.clone())) {
                ape.insert(item);
            }
        }
    }
}

fn apply_ape_fields(ape: &mut ApeTag, request: &TagWriteRequest) {
    apply_ape_text(ape, "Title", &request.title);
    apply_ape_text(ape, "Artist", &request.artist);
    apply_ape_text(ape, "Album", &request.album);
    apply_ape_text(ape, "Genre", &request.genre);
    match request.year {
        None => {}
        Some(0) => {
            ape.remove("Year");
        }
        Some(year) => {
            let year_str = year.to_string();
            let preserve_precise_date = ape
                .get("Year")
                .and_then(|item| item.value().text())
                .is_some_and(|existing| {
                    let trimmed = existing.trim();
                    trimmed.len() > 4 && trimmed.starts_with(&year_str)
                });
            if !preserve_precise_date {
                apply_ape_text(ape, "Year", &Some(year_str));
            }
        }
    }
    match request.track_number {
        None => {}
        Some(0) => ape.remove_track(),
        Some(track) => ape.set_track(track),
    }
    match request.disc_number {
        None => {}
        Some(0) => ape.remove_disk(),
        Some(disk) => ape.set_disk(disk),
    }
    apply_ape_text(ape, "Album Artist", &request.album_artist);
    if request.lyrics.as_deref() == Some("") {
        ape.remove("Lyrics");
    }
    apply_ape_text(ape, "UnsyncedLyrics", &request.lyrics);
    if let Some(ref data) = request.cover {
        if let Ok(mut picture) = Picture::from_reader(&mut data.as_slice()) {
            picture.set_pic_type(PictureType::CoverFront);
            if let Some(key) = picture.pic_type().as_ape_key() {
                if let Ok(item) =
                    ApeItem::new(key.to_string(), ItemValue::Binary(picture.as_ape_bytes()))
                {
                    ape.insert(item);
                }
            }
        }
    }
}

fn build_front_picture(mut data: &[u8]) -> Result<(Picture, PictureInformation)> {
    let mut picture = Picture::from_reader(&mut data).context("封面图片数据无效")?;
    picture.set_pic_type(PictureType::CoverFront);
    let info = PictureInformation::from_picture(&picture).unwrap_or_default();
    Ok((picture, info))
}

fn apply_to_file(path: &Path, request: &TagWriteRequest) -> Result<()> {
    let file_type = Probe::open(path)
        .context("打开文件失败")?
        .guess_file_type()
        .context("识别文件格式失败")?
        .file_type();
    let read_opts = ParseOptions::new().read_properties(false);

    // Vorbis/APE 通过原生标签写回，避免 generic Tag 往返丢弃 ENSEMBLE/ORCHESTRA/LABELNO 等自定义古典字段
    match file_type {
        Some(FileType::Flac) => {
            let mut reader = BufReader::new(File::open(path).context("打开文件失败")?);
            let mut flac = FlacFile::read_from(&mut reader, read_opts).context("解析音频文件失败")?;
            let vc = flac.vorbis_comments_mut();
            let vc = if let Some(vc) = vc {
                vc
            } else {
                flac.set_vorbis_comments(VorbisComments::new());
                flac.vorbis_comments_mut().expect("vorbis comments 必然存在")
            };
            apply_vorbis_fields(vc, request);
            if let Some(ref data) = request.cover {
                let (picture, info) = build_front_picture(data)?;
                flac.remove_picture_type(PictureType::CoverFront);
                if let Some(vc) = flac.vorbis_comments_mut() {
                    vc.remove_picture_type(PictureType::CoverFront);
                }
                flac.insert_picture(picture, Some(info))
                    .context("写入封面失败")?;
            }
            flac.save_to_path(path, WriteOptions::default())
                .context("写入标签失败")?;
            return Ok(());
        }
        Some(FileType::Vorbis) => {
            let mut reader = BufReader::new(File::open(path).context("打开文件失败")?);
            let mut vorbis =
                VorbisFile::read_from(&mut reader, read_opts).context("解析音频文件失败")?;
            apply_vorbis_fields(vorbis.vorbis_comments_mut(), request);
            if let Some(ref data) = request.cover {
                let (picture, info) = build_front_picture(data)?;
                vorbis
                    .vorbis_comments_mut()
                    .remove_picture_type(PictureType::CoverFront);
                vorbis
                    .vorbis_comments_mut()
                    .insert_picture(picture, Some(info))
                    .context("写入封面失败")?;
            }
            vorbis
                .save_to_path(path, WriteOptions::default())
                .context("写入标签失败")?;
            return Ok(());
        }
        Some(FileType::Opus) => {
            let mut reader = BufReader::new(File::open(path).context("打开文件失败")?);
            let mut opus =
                OpusFile::read_from(&mut reader, read_opts).context("解析音频文件失败")?;
            apply_vorbis_fields(opus.vorbis_comments_mut(), request);
            if let Some(ref data) = request.cover {
                let (picture, info) = build_front_picture(data)?;
                opus.vorbis_comments_mut()
                    .remove_picture_type(PictureType::CoverFront);
                opus.vorbis_comments_mut()
                    .insert_picture(picture, Some(info))
                    .context("写入封面失败")?;
            }
            opus.save_to_path(path, WriteOptions::default())
                .context("写入标签失败")?;
            return Ok(());
        }
        Some(FileType::Ape) => {
            let mut reader = BufReader::new(File::open(path).context("打开文件失败")?);
            let mut ape_file =
                ApeFile::read_from(&mut reader, read_opts).context("解析音频文件失败")?;
            if ape_file.ape().is_none() {
                ape_file.set_ape(ApeTag::new());
            }
            let ape = ape_file.ape_mut().expect("ape tag 必然存在");
            apply_ape_fields(ape, request);
            ape_file
                .save_to_path(path, WriteOptions::default())
                .context("写入标签失败")?;
            return Ok(());
        }
        _ => {}
    }

    let mut tagged = open_tagged(path)?;
    let tag_type = editing_tag_type(tagged.file_type());
    if tagged.tag(tag_type).is_none() {
        tagged.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged.tag_mut(tag_type).expect("tag 必然存在");

    match request.title {
        None => {}
        Some(ref text) if text.is_empty() => tag.remove_title(),
        Some(ref text) => tag.set_title(text.clone()),
    }
    match request.artist {
        None => {}
        Some(ref text) if text.is_empty() => tag.remove_artist(),
        Some(ref text) => tag.set_artist(text.clone()),
    }
    match request.album {
        None => {}
        Some(ref text) if text.is_empty() => tag.remove_album(),
        Some(ref text) => tag.set_album(text.clone()),
    }
    match request.genre {
        None => {}
        Some(ref text) if text.is_empty() => tag.remove_genre(),
        Some(ref text) => tag.set_genre(text.clone()),
    }
    match request.year {
        None => {}
        Some(0) => {
            tag.remove_key(ItemKey::Year);
            tag.remove_key(ItemKey::RecordingDate);
        }
        Some(year) => {
            let year_str = year.to_string();
            // 保留已有更精确的 YYYY-MM-DD 录制日期，仅在年份变化或无精确日期时覆盖
            let preserve_precise_date = tag
                .get_string(ItemKey::RecordingDate)
                .is_some_and(|existing| {
                    let trimmed = existing.trim();
                    trimmed.len() > 4 && trimmed.starts_with(&year_str)
                });
            tag.remove_key(ItemKey::Year);
            if !preserve_precise_date {
                tag.insert_text(ItemKey::RecordingDate, year_str);
            }
        }
    }
    match request.track_number {
        None => {}
        Some(0) => tag.remove_track(),
        Some(track) => tag.set_track(track),
    }
    match request.disc_number {
        None => {}
        Some(0) => tag.remove_disk(),
        Some(disk) => tag.set_disk(disk),
    }
    apply_text(tag, ItemKey::AlbumArtist, &request.album_artist);
    if request.lyrics.as_deref() == Some("") {
        tag.remove_key(ItemKey::Lyrics);
    }
    apply_text(tag, ItemKey::UnsyncLyrics, &request.lyrics);

    if let Some(ref data) = request.cover {
        let mut picture = Picture::from_reader(&mut data.as_slice()).context("封面图片数据无效")?;
        picture.set_pic_type(PictureType::CoverFront);
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(picture);
    }

    tagged
        .save_to_path(path, WriteOptions::default())
        .context("写入标签失败")?;
    Ok(())
}

static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

fn temp_path(original: &Path) -> PathBuf {
    let mut name = original
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    let sequence = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    name.push(format!(".{}.{}.tagedit.tmp", std::process::id(), sequence));
    original.with_file_name(name)
}

pub fn write_tags(request: &TagWriteRequest) -> Result<()> {
    let original = Path::new(&request.path);
    anyhow::ensure!(original.is_file(), "文件不存在: {}", request.path);

    let temp = temp_path(original);
    fs::copy(original, &temp).context("创建临时副本失败")?;

    let applied = apply_to_file(&temp, request)
        .and_then(|()| fs::rename(&temp, original).context("覆盖原文件失败"));
    if applied.is_err() {
        let _ = fs::remove_file(&temp);
    }
    applied
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn make_wav(path: &Path) {
        let sample_rate: u32 = 48000;
        let frames: u32 = sample_rate / 10;
        let data_size = frames * 4;
        let mut buf = Vec::with_capacity(44 + data_size as usize);
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&(36 + data_size).to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&2u16.to_le_bytes());
        buf.extend_from_slice(&sample_rate.to_le_bytes());
        buf.extend_from_slice(&(sample_rate * 4).to_le_bytes());
        buf.extend_from_slice(&4u16.to_le_bytes());
        buf.extend_from_slice(&16u16.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_size.to_le_bytes());
        buf.resize(44 + data_size as usize, 0);
        std::fs::write(path, buf).unwrap();
    }

    fn temp_wav(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join("splayer-tag-editor-tests");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        make_wav(&path);
        path
    }

    #[test]
    fn temp_paths_are_unique_for_concurrent_edits() {
        let original = Path::new("album").join("track.flac");
        let handles: [_; 32] = std::array::from_fn(|_| {
            let original = original.clone();
            std::thread::spawn(move || temp_path(&original))
        });
        let paths: std::collections::HashSet<_> = handles
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect();

        assert_eq!(paths.len(), 32);
        assert!(paths.iter().all(|path| path.parent() == original.parent()));
        assert!(paths.iter().all(|path| {
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .ends_with(".tagedit.tmp")
        }));
    }

    #[test]
    fn read_lyrics_from_custom_unsynced_lyrics_key() {
        let path = temp_wav("custom_unsynced_lyrics.wav");
        let mut tagged = open_tagged(&path).unwrap();
        let tag_type = editing_tag_type(tagged.file_type());

        if tagged.tag(tag_type).is_none() {
            tagged.insert_tag(Tag::new(tag_type));
        }
        let tag = tagged.tag_mut(tag_type).unwrap();

        tag.insert_text(ItemKey::UnsyncLyrics, "[00:01.23]测试歌词内容".into());
        tagged.save_to_path(&path, WriteOptions::default()).unwrap();

        let tags = read_tags(&path.to_string_lossy()).unwrap();
        assert_eq!(tags.lyrics.as_deref(), Some("[00:01.23]测试歌词内容"));
    }

    #[test]
    fn roundtrip_all_fields() {
        let path = temp_wav("roundtrip.wav");
        let request = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("测试标题".into()),
            artist: Some("歌手A/歌手B".into()),
            album: Some("专辑名".into()),
            album_artist: Some("专辑歌手".into()),
            year: Some(2024),
            genre: Some("Pop".into()),
            track_number: Some(3),
            disc_number: Some(1),
            lyrics: Some("第一行歌词\n第二行歌词".into()),
            cover: None,
        };
        write_tags(&request).unwrap();

        let tags = read_tags(&request.path).unwrap();
        assert_eq!(tags.title.as_deref(), Some("测试标题"));
        assert_eq!(tags.artist.as_deref(), Some("歌手A/歌手B"));
        assert_eq!(tags.album.as_deref(), Some("专辑名"));
        assert_eq!(tags.album_artist.as_deref(), Some("专辑歌手"));
        assert_eq!(tags.year, Some(2024));
        assert_eq!(tags.genre.as_deref(), Some("Pop"));
        assert_eq!(tags.track_number, Some(3));
        assert_eq!(tags.disc_number, Some(1));
        assert_eq!(tags.lyrics.as_deref(), Some("第一行歌词\n第二行歌词"));
        assert!(!tags.has_cover);
    }

    #[test]
    fn none_fields_are_untouched() {
        let path = temp_wav("untouched.wav");
        let full = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("原标题".into()),
            artist: Some("原歌手".into()),
            album: Some("原专辑".into()),
            ..Default::default()
        };
        write_tags(&full).unwrap();

        let partial = TagWriteRequest {
            path: full.path.clone(),
            title: Some("新标题".into()),
            ..Default::default()
        };
        write_tags(&partial).unwrap();

        let tags = read_tags(&full.path).unwrap();
        assert_eq!(tags.title.as_deref(), Some("新标题"));
        assert_eq!(tags.artist.as_deref(), Some("原歌手"));
        assert_eq!(tags.album.as_deref(), Some("原专辑"));
    }

    #[test]
    fn empty_string_clears_field() {
        let path = temp_wav("clear.wav");
        let full = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            genre: Some("Rock".into()),
            lyrics: Some("有歌词".into()),
            year: Some(1999),
            ..Default::default()
        };
        write_tags(&full).unwrap();

        let clear = TagWriteRequest {
            path: full.path.clone(),
            genre: Some(String::new()),
            lyrics: Some(String::new()),
            year: Some(0),
            ..Default::default()
        };
        write_tags(&clear).unwrap();

        let tags = read_tags(&full.path).unwrap();
        assert_eq!(tags.genre, None);
        assert_eq!(tags.lyrics, None);
        assert_eq!(tags.year, None);
    }

    #[test]
    fn writing_year_replaces_legacy_year_key() {
        let path = temp_wav("legacy-year.wav");
        let init = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("x".into()),
            ..Default::default()
        };
        write_tags(&init).unwrap();

        let mut tagged = open_tagged(&path).unwrap();
        let tag_type = editing_tag_type(tagged.file_type());
        let tag = tagged.tag_mut(tag_type).unwrap();
        tag.insert_text(ItemKey::Year, "1990".into());
        tagged.save_to_path(&path, WriteOptions::default()).unwrap();

        let update = TagWriteRequest {
            path: init.path.clone(),
            year: Some(2025),
            ..Default::default()
        };
        write_tags(&update).unwrap();
        assert_eq!(read_tags(&init.path).unwrap().year, Some(2025));
    }

    #[test]
    fn cover_replace_sets_picture() {
        let path = temp_wav("cover.wav");
        let fake_jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x01, 0x02, 0x03, 0x04];
        let request = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            cover: Some(fake_jpeg),
            ..Default::default()
        };
        write_tags(&request).unwrap();

        let tags = read_tags(&request.path).unwrap();
        assert!(tags.has_cover);

        let fake_png = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0xAA];
        let replace = TagWriteRequest {
            path: request.path.clone(),
            cover: Some(fake_png),
            ..Default::default()
        };
        write_tags(&replace).unwrap();

        use lofty::file::TaggedFileExt;
        let tagged = lofty::read_from_path(&request.path).unwrap();
        let picture_count: usize = tagged.tags().iter().map(|t| t.pictures().len()).sum();
        assert_eq!(picture_count, 1);
    }

    #[test]
    fn invalid_file_leaves_original_intact() {
        let dir = std::env::temp_dir().join("splayer-tag-editor-tests");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("not-audio.wav");
        let content = b"this is not a wav file at all";
        std::fs::write(&path, content).unwrap();

        let request = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("x".into()),
            ..Default::default()
        };
        assert!(write_tags(&request).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), content);
        let leftovers = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains("not-audio.wav."))
            .count();
        assert_eq!(leftovers, 0);
    }

    fn make_minimal_flac(path: &Path) {
        let mut buf = Vec::new();
        buf.extend_from_slice(b"fLaC");
        // Last metadata block = STREAMINFO (0x80 | 0x00), length = 34
        buf.push(0x80);
        buf.extend_from_slice(&[0x00, 0x00, 0x22]);
        let mut streaminfo = [0u8; 34];
        streaminfo[0..2].copy_from_slice(&4096u16.to_be_bytes());
        streaminfo[2..4].copy_from_slice(&4096u16.to_be_bytes());
        // 44100 Hz (20 bits) | 2 ch - 1 (3 bits) | 16 bps - 1 (5 bits) | 0 total samples (36 bits)
        let packed: u64 = (44100u64 << 44) | (1u64 << 41) | (15u64 << 36);
        streaminfo[10..18].copy_from_slice(&packed.to_be_bytes());
        buf.extend_from_slice(&streaminfo);
        std::fs::write(path, buf).unwrap();
    }

    #[test]
    fn writing_same_year_preserves_full_recording_date() {
        let path = temp_wav("preserve-date.wav");
        let mut tagged = open_tagged(&path).unwrap();
        let tag_type = editing_tag_type(tagged.file_type());
        tagged.insert_tag(Tag::new(tag_type));
        let tag = tagged.tag_mut(tag_type).unwrap();
        tag.insert_text(ItemKey::RecordingDate, "1963-10-14".into());
        tagged.save_to_path(&path, WriteOptions::default()).unwrap();

        let same_year = TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("Symphony No. 9".into()),
            year: Some(1963),
            ..Default::default()
        };
        write_tags(&same_year).unwrap();

        let scanned = super::super::read_lofty_tags(&same_year.path).unwrap();
        assert_eq!(scanned.recording_date.as_deref(), Some("1963-10-14"));
        assert_eq!(scanned.year, Some(1963));

        let new_year = TagWriteRequest {
            path: same_year.path.clone(),
            year: Some(1977),
            ..Default::default()
        };
        write_tags(&new_year).unwrap();
        let scanned_new = super::super::read_lofty_tags(&same_year.path).unwrap();
        assert_eq!(scanned_new.recording_date.as_deref(), Some("1977"));
        assert_eq!(scanned_new.year, Some(1977));
    }

    #[test]
    fn cover_replace_preserves_back_cover_and_booklet_pictures() {
        let path = temp_wav("cover-preserve.wav");
        let fake_front = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x01, 0x02, 0x03, 0x04];
        let fake_back = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01];
        let fake_leaflet = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x02];

        let mut tagged = open_tagged(&path).unwrap();
        let tag_type = editing_tag_type(tagged.file_type());
        tagged.insert_tag(Tag::new(tag_type));
        let tag = tagged.tag_mut(tag_type).unwrap();
        let mut front_pic = Picture::from_reader(&mut fake_front.as_slice()).unwrap();
        front_pic.set_pic_type(PictureType::CoverFront);
        let mut back_pic = Picture::from_reader(&mut fake_back.as_slice()).unwrap();
        back_pic.set_pic_type(PictureType::CoverBack);
        let mut leaflet_pic = Picture::from_reader(&mut fake_leaflet.as_slice()).unwrap();
        leaflet_pic.set_pic_type(PictureType::Leaflet);
        tag.push_picture(front_pic);
        tag.push_picture(back_pic);
        tag.push_picture(leaflet_pic);
        tagged.save_to_path(&path, WriteOptions::default()).unwrap();

        let new_front = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x99];
        write_tags(&TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            cover: Some(new_front.clone()),
            ..Default::default()
        })
        .unwrap();

        let reread = lofty::read_from_path(&path).unwrap();
        let tag = reread.tag(TagType::Id3v2).unwrap();
        assert_eq!(tag.pictures().len(), 3);
        assert_eq!(
            tag.get_picture_type(PictureType::CoverFront)
                .unwrap()
                .data(),
            new_front.as_slice()
        );
        assert_eq!(
            tag.get_picture_type(PictureType::CoverBack).unwrap().data(),
            fake_back.as_slice()
        );
        assert_eq!(
            tag.get_picture_type(PictureType::Leaflet).unwrap().data(),
            fake_leaflet.as_slice()
        );
    }

    #[test]
    fn flac_tag_edit_preserves_untouched_classical_and_custom_vorbis_tags() {
        let dir = std::env::temp_dir().join("splayer-tag-editor-tests");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("classical-preserve.flac");
        make_minimal_flac(&path);

        let mut reader = BufReader::new(File::open(&path).unwrap());
        let mut flac =
            FlacFile::read_from(&mut reader, ParseOptions::new().read_properties(false)).unwrap();
        let mut vc = VorbisComments::new();
        vc.push("TITLE".into(), "I. Allegro con brio".into());
        vc.push("COMPOSER".into(), "Ludwig van Beethoven".into());
        vc.push("COMPOSER".into(), "Franz Liszt".into());
        vc.push("CONDUCTOR".into(), "Herbert von Karajan".into());
        vc.push("ENSEMBLE".into(), "Berliner Philharmoniker".into());
        vc.push("PERFORMER".into(), "Anne-Sophie Mutter (violin)".into());
        vc.push("WORK".into(), "Symphony No. 5 in C minor, Op. 67".into());
        vc.push("MOVEMENTNAME".into(), "Allegro con brio".into());
        vc.push("CATALOGNUMBER".into(), "479 0000".into());
        vc.push("DATE".into(), "1963-10-14".into());
        flac.set_vorbis_comments(vc);
        flac.save_to_path(&path, WriteOptions::default()).unwrap();

        write_tags(&TagWriteRequest {
            path: path.to_string_lossy().into_owned(),
            title: Some("I. Allegro con brio (Remastered)".into()),
            year: Some(1963),
            ..Default::default()
        })
        .unwrap();

        let tags = super::super::read_lofty_tags(&path.to_string_lossy()).unwrap();
        assert_eq!(
            tags.title.as_deref(),
            Some("I. Allegro con brio (Remastered)")
        );
        assert_eq!(
            tags.composers,
            Some(vec![
                "Ludwig van Beethoven".to_string(),
                "Franz Liszt".to_string()
            ])
        );
        assert_eq!(
            tags.conductors,
            Some(vec!["Herbert von Karajan".to_string()])
        );
        assert_eq!(
            tags.ensembles,
            Some(vec!["Berliner Philharmoniker".to_string()])
        );
        assert_eq!(
            tags.performers,
            Some(vec!["Anne-Sophie Mutter (violin)".to_string()])
        );
        assert_eq!(
            tags.work.as_deref(),
            Some("Symphony No. 5 in C minor, Op. 67")
        );
        assert_eq!(tags.movement_name.as_deref(), Some("Allegro con brio"));
        assert_eq!(tags.catalog_number.as_deref(), Some("479 0000"));
        assert_eq!(tags.recording_date.as_deref(), Some("1963-10-14"));
    }
}
