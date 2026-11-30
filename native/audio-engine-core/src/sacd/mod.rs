
pub mod dsdiff;
pub mod dst;
pub mod iso_reader;
pub mod scarletbook;
pub mod stream;
pub mod virtual_dsf;

pub use dsdiff::DsdiffWriter;
pub use dst::{ArithmeticDecoder, DstDecoder};
pub use iso_reader::{IsoReader, SACD_SECTOR_SIZE};
pub use scarletbook::{
    decode_scarletbook_charset, AreaType, SacdArea, SacdDisc, SacdTrack, SACD_FRAME_RATE,
    SACD_SAMPLING_FREQUENCY, START_OF_MASTER_TOC,
};
pub use stream::SacdTrackReader;
pub use virtual_dsf::SacdDsfStream;

#[derive(Debug, Clone, PartialEq)]
pub struct SacdVirtualInfo {
    pub iso_path: String,
    pub track_num: u16,
    pub duration: f64,
    pub start_frame: u32,
    pub duration_frame: u32,
}

pub fn parse_sacd_virtual_path(virtual_path: &str) -> Option<SacdVirtualInfo> {
    let parts: Vec<&str> = virtual_path.split('|').collect();
    if parts.len() == 5 {
        let iso_path = parts[0].to_string();
        let track_str = parts[1].strip_prefix("Track")?;
        let track_num = track_str.parse::<u16>().ok()?;
        let duration = parts[2].parse::<f64>().ok()?;
        let start_frame = parts[3].parse::<u32>().ok()?;
        let duration_frame = parts[4].parse::<u32>().ok()?;

        return Some(SacdVirtualInfo {
            iso_path,
            track_num,
            duration,
            start_frame,
            duration_frame,
        });
    }
    None
}

pub fn is_sacd_iso_path(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".iso")
}
