
use std::fs;
use std::path::{Path, PathBuf};

const KNOWN_AUDIO_EXTENSIONS: &[&str] = &[
    "ape", "flac", "wav", "mp3", "m4a", "ogg", "wma", "opus", "aac", "dsf", "dff", "iso",
];

pub fn normalize_for_fuzzy_match(s: &str) -> String {
    let mut result = String::with_capacity(s.len());
    for c in s.chars() {
        if !c.is_ascii() || c.is_alphanumeric() {
            for lc in c.to_lowercase() {
                result.push(lc);
            }
        }
    }
    result
}

pub fn resolve_audio_path<P: AsRef<Path>>(cue_dir: P, audio_filename: &str) -> PathBuf {
    let cue_dir = cue_dir.as_ref();

    let rel_path_str = audio_filename.replace('\\', "/");
    let target = cue_dir.join(&rel_path_str);

    if target.exists() {
        return target;
    }

    let file_name = match Path::new(&rel_path_str).file_name() {
        Some(name) => name.to_string_lossy(),
        None => return target,
    };
    let file_name_lower = file_name.to_lowercase();

    let read_dir = match fs::read_dir(cue_dir) {
        Ok(entries) => entries,
        Err(_) => return target,
    };

    let mut dir_files: Vec<PathBuf> = Vec::new();
    for entry in read_dir.flatten() {
        if let Ok(file_type) = entry.file_type() {
            if file_type.is_file() {
                dir_files.push(entry.path());
            }
        }
    }

    for path in &dir_files {
        if let Some(entry_name) = path.file_name() {
            if entry_name.to_string_lossy().to_lowercase() == file_name_lower {
                return path.clone();
            }
        }
    }

    let fuzzy_target = normalize_for_fuzzy_match(&file_name);
    if !fuzzy_target.is_empty() {
        for path in &dir_files {
            if let Some(entry_name) = path.file_name() {
                let entry_str = entry_name.to_string_lossy();
                if normalize_for_fuzzy_match(&entry_str) == fuzzy_target {
                    return path.clone();
                }
            }
        }
    }

    let candidate_audio_files: Vec<&PathBuf> = dir_files
        .iter()
        .filter(|p| {
            p.extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| {
                    KNOWN_AUDIO_EXTENSIONS
                        .iter()
                        .any(|&e| e.eq_ignore_ascii_case(ext))
                })
                .unwrap_or(false)
        })
        .collect();

    if candidate_audio_files.len() == 1 {
        return candidate_audio_files[0].clone();
    }

    target
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "splayer-cue-matcher-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn cue_sheet_is_not_used_as_the_only_audio_fallback() {
        let dir = temp_dir();
        fs::write(dir.join("album.cue"), b"").unwrap();

        let expected = dir.join("missing.flac");
        assert_eq!(resolve_audio_path(&dir, "missing.flac"), expected);

        fs::remove_dir_all(dir).unwrap();
    }
}
