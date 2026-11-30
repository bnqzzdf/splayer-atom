
pub mod matcher;
pub mod parser;

pub use matcher::{normalize_for_fuzzy_match, resolve_audio_path};
pub use parser::{
    decode_text_auto, frames_to_seconds, parse_timestamp_frames, seconds_to_frames, CueSheet,
    CueTrack,
};

#[derive(Debug, Clone, PartialEq)]
pub struct CueVirtualInfo {
    pub physical_path: String,
    pub start_time: f64,
    pub duration: f64,
    pub track_num: u16,
}

pub fn parse_cue_virtual_path(virtual_path: &str) -> Option<CueVirtualInfo> {
    let parts: Vec<&str> = virtual_path.split('|').collect();
    if parts.len() == 4 {
        let physical_path = parts[0].to_string();
        let start_time = parts[1].parse::<f64>().ok()?;
        let duration = parts[2].parse::<f64>().ok()?;
        let track_num = parts[3].parse::<u16>().ok()?;
        return Some(CueVirtualInfo {
            physical_path,
            start_time,
            duration,
            track_num,
        });
    }
    None
}

pub fn is_cue_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".cue")
}
