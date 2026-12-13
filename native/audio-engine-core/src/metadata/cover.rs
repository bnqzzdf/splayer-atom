use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use ffmpeg_audio::AudioReader;

use super::folder_cover::find_folder_cover;

const THUMB_SIZE: u32 = 300;

const DIRECTORY_THUMB_PREFIX: &str = "directory_cover_";
static CACHE_TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn cover_thumb_path(source: &str, cache_dir: &str) -> std::path::PathBuf {
    let mut hasher = DefaultHasher::new();
    source.hash(&mut hasher);
    let hash = hasher.finish();
    Path::new(cache_dir).join(format!("cover_{hash:016x}_thumb.jpg"))
}

pub fn find_directory_cover(source: &Path) -> Option<PathBuf> {
    find_folder_cover(source.to_string_lossy().as_ref())
}

pub(crate) fn directory_cover_thumb_path(source: &Path, cache_dir: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    source.hash(&mut hasher);
    let hash = hasher.finish();
    Path::new(cache_dir).join(format!("{DIRECTORY_THUMB_PREFIX}{hash:016x}_thumb.jpg"))
}

fn source_is_newer(source: &Path, cached: &Path) -> bool {
    let Ok(source_modified) = source.metadata().and_then(|metadata| metadata.modified()) else {
        return false;
    };
    let Ok(cached_modified) = cached.metadata().and_then(|metadata| metadata.modified()) else {
        return true;
    };
    source_modified > cached_modified
}

pub fn extract_directory_cover_thumbnail(source: &Path, cache_dir: &str) -> Option<String> {
    let thumb_file = directory_cover_thumb_path(source, cache_dir);
    if thumb_file.is_file() && !source_is_newer(source, &thumb_file) {
        return Some(thumb_file.to_string_lossy().into_owned());
    }

    let cover = fs::read(source).ok()?;
    fs::create_dir_all(cache_dir).ok()?;
    generate_cover_thumbnail_atomic(&cover, &thumb_file).ok()?;
    Some(thumb_file.to_string_lossy().into_owned())
}

pub(crate) fn is_directory_cover_thumbnail(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with(DIRECTORY_THUMB_PREFIX))
}

pub(crate) fn save_cover_bytes_thumbnail(
    data: &[u8],
    source: &str,
    cache_dir: &str,
) -> Option<String> {
    let thumb_file = cover_thumb_path(source, cache_dir);
    if thumb_file.exists() {
        return Some(thumb_file.to_string_lossy().into_owned());
    }
    fs::create_dir_all(cache_dir).ok()?;
    generate_cover_thumbnail_atomic(data, &thumb_file).ok()?;
    Some(thumb_file.to_string_lossy().into_owned())
}

pub(crate) fn extract_cover_thumbnail_with_fallback(
    reader: &AudioReader,
    source: &str,
    cache_dir: &str,
    directory_cover: impl FnOnce() -> Option<String>,
) -> Option<String> {
    let thumb_file = cover_thumb_path(source, cache_dir);

    if thumb_file.exists() {
        return Some(thumb_file.to_string_lossy().into_owned());
    }

    if let Some(cover) = reader.cover() {
        fs::create_dir_all(cache_dir).ok()?;
        generate_cover_thumbnail_atomic(&cover.data, &thumb_file).ok()?;
        return Some(thumb_file.to_string_lossy().into_owned());
    }

    directory_cover()
}

pub fn extract_cover_thumbnail(
    reader: &AudioReader,
    source: &str,
    cache_dir: &str,
) -> Option<String> {
    let directory_cover = find_directory_cover(Path::new(source));
    extract_cover_thumbnail_with_fallback(reader, source, cache_dir, || {
        extract_directory_cover_thumbnail(directory_cover.as_deref()?, cache_dir)
    })
}

pub fn read_attached_pic(reader: &AudioReader) -> Option<Vec<u8>> {
    reader.cover().map(|cover| cover.data)
}

pub fn make_thumbnail_jpeg(data: &[u8], max_size: u32) -> anyhow::Result<Vec<u8>> {
    let image = image::load_from_memory(data)?;
    let thumbnail = image.thumbnail(max_size, max_size);
    let mut output = Vec::new();
    thumbnail.write_to(&mut Cursor::new(&mut output), image::ImageFormat::Jpeg)?;
    Ok(output)
}

fn generate_cover_thumbnail(
    data: &[u8],
    output_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let image = image::load_from_memory(data)?;
    let thumbnail = image.thumbnail(THUMB_SIZE, THUMB_SIZE);
    thumbnail.save_with_format(output_path, image::ImageFormat::Jpeg)?;
    Ok(())
}

fn generate_cover_thumbnail_atomic(
    data: &[u8],
    output_path: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let sequence = CACHE_TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temp_path =
        output_path.with_extension(format!("tmp-{}-{sequence}.jpg", std::process::id()));
    let result = (|| {
        generate_cover_thumbnail(data, &temp_path)?;
        match fs::rename(&temp_path, output_path) {
            Ok(()) => Ok(()),
            Err(_error) if output_path.exists() => {
                let _ = fs::remove_file(&temp_path);
                Ok(())
            }
            Err(error) => Err(error.into()),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn test_output_path(name: &str) -> std::path::PathBuf {
        let sequence = TEST_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "splayer-metadata-{}-{sequence}-{name}",
            std::process::id()
        ))
    }

    #[test]
    fn invalid_cover_does_not_create_fake_jpeg() {
        let output = test_output_path("invalid.jpg");
        let _ = std::fs::remove_file(&output);

        assert!(generate_cover_thumbnail(b"not an image", &output).is_err());
        assert!(!output.exists());
    }

    #[test]
    fn png_cover_is_encoded_as_jpeg() {
        let output = test_output_path("converted.jpg");
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();

        generate_cover_thumbnail(png.get_ref(), &output).unwrap();

        let cached = std::fs::read(&output).unwrap();
        assert!(cached.starts_with(&[0xff, 0xd8, 0xff]));
        let _ = std::fs::remove_file(output);
    }

    #[test]
    fn directory_cover_lookup_is_case_insensitive_and_uses_stable_priority() {
        let root = test_output_path("directory-cover-priority");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("Folder.JPG"), b"folder").unwrap();
        fs::write(root.join("cover.png"), b"cover").unwrap();

        assert_eq!(
            find_directory_cover(&root.join("track.flac")),
            Some(root.join("cover.png")),
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn directory_cover_cache_is_shared_and_repaired_when_missing() {
        let root = test_output_path("directory-cover-cache");
        let cache = root.join("cache");
        fs::create_dir_all(&root).unwrap();
        let cover = root.join("cover.png");
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        fs::write(&cover, png.get_ref()).unwrap();

        let cached = extract_directory_cover_thumbnail(&cover, cache.to_str().unwrap()).unwrap();
        assert!(Path::new(&cached).exists());
        assert_eq!(
            cached,
            extract_directory_cover_thumbnail(&cover, cache.to_str().unwrap()).unwrap(),
        );
        fs::remove_file(&cached).unwrap();
        assert_eq!(
            Some(cached.clone()),
            extract_directory_cover_thumbnail(&cover, cache.to_str().unwrap())
        );
        assert!(Path::new(&cached).exists());
        let _ = fs::remove_dir_all(root);
    }
}
