
use std::path::{Path, PathBuf};

const COVER_NAMES: &[&str] = &["cover", "folder", "album", "front", "封面", "封套"];

const COVER_SUBDIRS: &[&str] = &["artwork", "scans", "covers", "pictures", "booklet", "封面"];

const COVER_EXTS: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp"];

fn is_roman_numeral(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| matches!(b.to_ascii_lowercase(), b'i' | b'v' | b'x' | b'l' | b'c'))
}

pub(crate) fn is_disc_subdir_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    const PREFIXES: &[&str] = &[
        "cd", "disc", "disk", "sacd", "dvd", "volume", "vol.", "vol", "part", "book",
    ];
    for prefix in PREFIXES {
        let Some(rest) = lower.strip_prefix(prefix) else {
            continue;
        };
        let trimmed = rest.trim_start_matches([' ', '-', '_', '.']);
        let token = trimmed
            .split(|c: char| !c.is_ascii_alphanumeric())
            .next()
            .unwrap_or("");
        if token.is_empty() {
            continue;
        }
        if token.bytes().all(|b| b.is_ascii_digit()) {
            if token.parse::<u32>().is_ok_and(|n| n > 0) {
                return true;
            }
        } else if rest.starts_with([' ', '-', '_', '.']) && is_roman_numeral(token) {
            return true;
        }
    }
    false
}

fn find_cover_in_dir(dir: &Path, audio_stem: Option<&str>) -> Option<PathBuf> {
    let entries = list_dir_images(dir)?;

    if let Some(path) = find_named_cover(&entries) {
        return Some(path);
    }

    if let Some(stem) = audio_stem {
        for ext in COVER_EXTS {
            let target = format!("{stem}.{ext}");
            if let Some(path) = find_case_insensitive(&entries, &target) {
                return Some(path);
            }
        }
    }

    for subdir in list_cover_subdirs(dir) {
        let Some(subdir_entries) = list_dir_images(&subdir) else {
            continue;
        };
        if let Some(path) = find_named_cover(&subdir_entries) {
            return Some(path);
        }
        if subdir_entries.len() == 1 {
            return subdir_entries.into_iter().next();
        }
    }

    if entries.len() == 1 {
        return entries.into_iter().next();
    }

    None
}

pub fn find_folder_cover(audio_path: &str) -> Option<PathBuf> {
    let audio = Path::new(audio_path);
    let dir = audio.parent()?;
    let stem = audio.file_stem().and_then(|s| s.to_str());

    if let Some(found) = find_cover_in_dir(dir, stem) {
        return Some(found);
    }

    // 多碟套装中音频常放在 CD01/Disc 1/Vol. 1 等子目录，此时回退查找上级专辑根目录封面
    let dir_name = dir.file_name().and_then(|n| n.to_str())?;
    if is_disc_subdir_name(dir_name) {
        if let Some(parent) = dir.parent() {
            return find_cover_in_dir(parent, None);
        }
    }

    None
}

fn find_named_cover(entries: &[PathBuf]) -> Option<PathBuf> {
    for name in COVER_NAMES {
        for ext in COVER_EXTS {
            if let Some(path) = find_case_insensitive(entries, &format!("{name}.{ext}")) {
                return Some(path);
            }
        }
    }
    None
}

fn list_cover_subdirs(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut subdirs = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    COVER_SUBDIRS
                        .iter()
                        .any(|expected| name.eq_ignore_ascii_case(expected))
                })
                && path.is_dir()
        })
        .collect::<Vec<_>>();
    subdirs.sort_by_cached_key(|path| path.to_string_lossy().to_ascii_lowercase());
    subdirs
}

fn list_dir_images(dir: &Path) -> Option<Vec<PathBuf>> {
    let entries = std::fs::read_dir(dir).ok()?;
    let mut images = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if COVER_EXTS.contains(&ext.to_ascii_lowercase().as_str()) && path.is_file() {
            images.push(path);
        }
    }
    Some(images)
}

fn find_case_insensitive(entries: &[PathBuf], target: &str) -> Option<PathBuf> {
    let target_lower = target.to_ascii_lowercase();
    entries
        .iter()
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.to_ascii_lowercase() == target_lower)
        })
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir()
            .join("splayer-folder-cover-tests")
            .join(format!("{}-{}", std::process::id(), unique_counter()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

    fn unique_counter() -> u64 {
        COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }

    fn touch(dir: &Path, name: &str) {
        fs::write(dir.join(name), b"fake image").unwrap();
    }

    fn cleanup(dir: &Path) {
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn finds_cover_jpg() {
        let dir = temp_dir();
        touch(&dir, "cover.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(
            result.map(|p| p.file_name().unwrap().to_str().unwrap().to_string()),
            Some("cover.jpg".to_string())
        );
        cleanup(&dir);
    }

    #[test]
    fn priority_cover_over_folder() {
        let dir = temp_dir();
        touch(&dir, "cover.png");
        touch(&dir, "folder.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(
            result.map(|p| p.file_name().unwrap().to_str().unwrap().to_string()),
            Some("cover.png".to_string())
        );
        cleanup(&dir);
    }

    #[test]
    fn same_name_as_audio() {
        let dir = temp_dir();
        touch(&dir, "track01.jpg");
        touch(&dir, "other.txt");
        touch(&dir, "track01.flac");

        let result = find_folder_cover(dir.join("track01.flac").to_str().unwrap());
        assert_eq!(
            result.map(|p| p.file_name().unwrap().to_str().unwrap().to_string()),
            Some("track01.jpg".to_string())
        );
        cleanup(&dir);
    }

    #[test]
    fn single_image_in_dir() {
        let dir = temp_dir();
        touch(&dir, "random_name.jpg");
        touch(&dir, "track.flac");

        let result = find_folder_cover(dir.join("track.flac").to_str().unwrap());
        assert!(result.is_some());
        cleanup(&dir);
    }

    #[test]
    fn multiple_random_images_returns_none() {
        let dir = temp_dir();
        touch(&dir, "a.jpg");
        touch(&dir, "b.png");
        touch(&dir, "track.flac");

        let result = find_folder_cover(dir.join("track.flac").to_str().unwrap());
        assert!(result.is_none());
        cleanup(&dir);
    }

    #[test]
    fn no_images_returns_none() {
        let dir = temp_dir();
        touch(&dir, "track.flac");

        let result = find_folder_cover(dir.join("track.flac").to_str().unwrap());
        assert!(result.is_none());
        cleanup(&dir);
    }

    #[test]
    fn case_insensitive_match() {
        let dir = temp_dir();
        touch(&dir, "Cover.JPG");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(
            result.map(|p| p.file_name().unwrap().to_str().unwrap().to_string()),
            Some("Cover.JPG".to_string())
        );
        cleanup(&dir);
    }

    #[test]
    fn files_without_extension_do_not_break_scan() {
        let dir = temp_dir();
        touch(&dir, "cover.jpg");
        touch(&dir, "README");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(
            result.map(|p| p.file_name().unwrap().to_str().unwrap().to_string()),
            Some("cover.jpg".to_string())
        );
        cleanup(&dir);
    }

    #[test]
    fn finds_chinese_named_cover() {
        let dir = temp_dir();
        touch(&dir, "封面.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(result, Some(dir.join("封面.jpg")));
        cleanup(&dir);
    }

    #[test]
    fn finds_unique_image_in_case_insensitive_artwork_subdir() {
        let dir = temp_dir();
        let artwork = dir.join("ARTWORK");
        fs::create_dir(&artwork).unwrap();
        touch(&artwork, "booklet-front.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(result, Some(artwork.join("booklet-front.jpg")));
        cleanup(&dir);
    }

    #[test]
    fn ambiguous_artwork_subdir_does_not_choose_an_arbitrary_image() {
        let dir = temp_dir();
        let artwork = dir.join("Artwork");
        fs::create_dir(&artwork).unwrap();
        touch(&artwork, "page-01.jpg");
        touch(&artwork, "page-02.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert!(result.is_none());
        cleanup(&dir);
    }

    #[test]
    fn dedicated_cover_subdir_beats_unrelated_single_root_image() {
        let dir = temp_dir();
        let artwork = dir.join("Artwork");
        fs::create_dir(&artwork).unwrap();
        touch(&artwork, "cover.jpg");
        touch(&dir, "disc-label.jpg");
        touch(&dir, "song.flac");

        let result = find_folder_cover(dir.join("song.flac").to_str().unwrap());
        assert_eq!(result, Some(artwork.join("cover.jpg")));
        cleanup(&dir);
    }

    #[test]
    fn disc_subdir_falls_back_to_parent_album_root_cover() {
        for subdir in [
            "CD01",
            "Disc 2 - Late Quartets",
            "Vol. 3",
            "Volume II",
            "Part 1",
            "Book 2",
            "SACD 1",
        ] {
            let root = temp_dir();
            let disc = root.join(subdir);
            fs::create_dir(&disc).unwrap();
            touch(&root, "cover.jpg");
            touch(&disc, "01.flac");

            let result = find_folder_cover(disc.join("01.flac").to_str().unwrap());
            assert_eq!(
                result,
                Some(root.join("cover.jpg")),
                "failed for disc dir {subdir}"
            );
            cleanup(&root);
        }
    }

    #[test]
    fn disc_subdir_falls_back_to_parent_booklet_or_artwork_subdir() {
        let root = temp_dir();
        let disc = root.join("CD 02");
        let booklet = root.join("Booklet");
        fs::create_dir(&disc).unwrap();
        fs::create_dir(&booklet).unwrap();
        touch(&booklet, "front.png");
        touch(&disc, "01.flac");

        let result = find_folder_cover(disc.join("01.flac").to_str().unwrap());
        assert_eq!(result, Some(booklet.join("front.png")));
        cleanup(&root);
    }

    #[test]
    fn disc_subdir_own_cover_takes_priority_over_parent_cover() {
        let root = temp_dir();
        let disc = root.join("CD01");
        fs::create_dir(&disc).unwrap();
        touch(&root, "cover.jpg");
        touch(&disc, "cover.png");
        touch(&disc, "01.flac");

        let result = find_folder_cover(disc.join("01.flac").to_str().unwrap());
        assert_eq!(result, Some(disc.join("cover.png")));
        cleanup(&root);
    }

    #[test]
    fn non_disc_subdir_does_not_inherit_parent_cover() {
        let root = temp_dir();
        let album = root.join("Beethoven Symphonies");
        fs::create_dir(&album).unwrap();
        touch(&root, "cover.jpg");
        touch(&album, "01.flac");

        let result = find_folder_cover(album.join("01.flac").to_str().unwrap());
        assert!(result.is_none());
        cleanup(&root);
    }
}
