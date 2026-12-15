
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use anyhow::{bail, Context, Result};
use tracing::info;

use super::DsdRate;

const MAX_DFF_ID3_BYTES: u64 = 32 * 1024 * 1024;
const MAX_DFF_TEXT_BYTES: u64 = 65_536;

#[derive(Debug, Clone)]
pub struct DffHeaderInfo {
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_seconds: f64,
    pub data_size: u64,
}

#[derive(Debug, Default, Clone)]
pub struct DffMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub id3v2_bytes: Option<Vec<u8>>,
}

pub fn probe_dff_header<P: AsRef<Path>>(path: P) -> Result<DffHeaderInfo> {
    let mut file = File::open(path.as_ref())
        .with_context(|| format!("Failed to open DFF file: {:?}", path.as_ref()))?;
    let file_len = file.metadata()?.len();

    let mut magic = [0u8; 16];
    file.read_exact(&mut magic)
        .context("Failed to read DFF magic")?;
    if &magic[0..4] != b"FRM8" || &magic[12..16] != b"DSD " {
        bail!("Invalid DFF header, expected 'FRM8<u64>DSD '");
    }

    let mut sample_rate = 2_822_400u32;
    let mut channels = 2u16;
    let mut data_size = 0u64;
    let mut found_data = false;

    let mut pos = 16u64;
    let mut chunk_head = [0u8; 12];
    while pos + 12 <= file_len {
        file.seek(SeekFrom::Start(pos))?;
        if file.read_exact(&mut chunk_head).is_err() {
            break;
        }
        let chunk_id = &chunk_head[0..4];
        let chunk_size = u64::from_be_bytes(chunk_head[4..12].try_into().unwrap());
        let data_start = pos + 12;
        if chunk_size > file_len.saturating_sub(data_start) {
            break;
        }

        if chunk_id == b"PROP" && chunk_size >= 4 {
            let mut prop_type = [0u8; 4];
            file.read_exact(&mut prop_type)?;
            if &prop_type == b"SND " {
                let prop_end = data_start + chunk_size;
                let mut sub_pos = data_start + 4;
                let mut sub_head = [0u8; 12];
                while sub_pos + 12 <= prop_end {
                    file.seek(SeekFrom::Start(sub_pos))?;
                    if file.read_exact(&mut sub_head).is_err() {
                        break;
                    }
                    let sub_id = &sub_head[0..4];
                    let sub_size = u64::from_be_bytes(sub_head[4..12].try_into().unwrap());
                    let sub_data = sub_pos + 12;
                    if sub_size > prop_end.saturating_sub(sub_data) {
                        break;
                    }
                    if sub_id == b"FS  " && sub_size >= 4 {
                        let mut fs_bytes = [0u8; 4];
                        file.read_exact(&mut fs_bytes)?;
                        sample_rate = u32::from_be_bytes(fs_bytes);
                    } else if sub_id == b"CHNL" && sub_size >= 2 {
                        let mut ch_bytes = [0u8; 2];
                        file.read_exact(&mut ch_bytes)?;
                        channels = u16::from_be_bytes(ch_bytes);
                    }
                    sub_pos = sub_data + sub_size + (sub_size & 1);
                }
            }
        } else if chunk_id == b"DSD " {
            data_size = chunk_size;
            found_data = true;
            break;
        }

        pos = data_start + chunk_size + (chunk_size & 1);
    }

    if !found_data {
        bail!("Failed to find DSD sound chunk in DFF file");
    }

    let bytes_per_sec = (sample_rate / 8) * u32::from(channels);
    let duration_seconds = if bytes_per_sec > 0 {
        data_size as f64 / bytes_per_sec as f64
    } else {
        0.0
    };

    Ok(DffHeaderInfo {
        sample_rate,
        channels,
        duration_seconds,
        data_size,
    })
}

fn decode_dff_text(bytes: &[u8]) -> Option<String> {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    let slice = &bytes[..end];
    if slice.is_empty() {
        return None;
    }
    let text = if let Ok(s) = std::str::from_utf8(slice) {
        s.trim().to_string()
    } else {
        let (decoded, _, _) = encoding_rs::WINDOWS_1252.decode(slice);
        decoded.trim().to_string()
    };
    (!text.is_empty()).then_some(text)
}

fn read_dff_diin_string(file: &mut File, size: u64) -> Option<String> {
    if !(4..=MAX_DFF_TEXT_BYTES).contains(&size) {
        return None;
    }
    let mut len_buf = [0u8; 4];
    file.read_exact(&mut len_buf).ok()?;
    let count = u32::from_be_bytes(len_buf) as usize;
    let available = (size - 4) as usize;
    let take = count.min(available);
    if take == 0 {
        return None;
    }
    let mut text_buf = vec![0u8; take];
    file.read_exact(&mut text_buf).ok()?;
    decode_dff_text(&text_buf)
}

pub fn read_dff_metadata<P: AsRef<Path>>(path: P) -> Option<DffMetadata> {
    let mut file = File::open(path.as_ref()).ok()?;
    let file_len = file.metadata().ok()?.len();

    let mut magic = [0u8; 16];
    file.read_exact(&mut magic).ok()?;
    if &magic[0..4] != b"FRM8" || &magic[12..16] != b"DSD " {
        return None;
    }

    let mut meta = DffMetadata::default();
    let mut pos = 16u64;
    let mut chunk_head = [0u8; 12];
    while pos + 12 <= file_len {
        file.seek(SeekFrom::Start(pos)).ok()?;
        if file.read_exact(&mut chunk_head).is_err() {
            break;
        }
        let chunk_id = &chunk_head[0..4];
        let chunk_size = u64::from_be_bytes(chunk_head[4..12].try_into().ok()?);
        let data_start = pos + 12;
        if chunk_size > file_len.saturating_sub(data_start) {
            break;
        }

        if chunk_id == b"DIIN" {
            let diin_end = data_start + chunk_size;
            let mut sub_pos = data_start;
            let mut sub_head = [0u8; 12];
            while sub_pos + 12 <= diin_end {
                file.seek(SeekFrom::Start(sub_pos)).ok()?;
                if file.read_exact(&mut sub_head).is_err() {
                    break;
                }
                let sub_id = &sub_head[0..4];
                let sub_size = u64::from_be_bytes(sub_head[4..12].try_into().ok()?);
                let sub_data = sub_pos + 12;
                if sub_size > diin_end.saturating_sub(sub_data) {
                    break;
                }
                if sub_id == b"DIAR" && meta.artist.is_none() {
                    meta.artist = read_dff_diin_string(&mut file, sub_size);
                } else if sub_id == b"DITI" && meta.title.is_none() {
                    meta.title = read_dff_diin_string(&mut file, sub_size);
                }
                sub_pos = sub_data + sub_size + (sub_size & 1);
            }
        } else if chunk_id == b"ID3 " && meta.id3v2_bytes.is_none() && chunk_size <= MAX_DFF_ID3_BYTES
        {
            let mut id3_buf = vec![0u8; chunk_size as usize];
            if file.read_exact(&mut id3_buf).is_ok() && id3_buf.starts_with(b"ID3") {
                meta.id3v2_bytes = Some(id3_buf);
            }
        }

        // DSDIFF 块规范要求奇数长度补 1 字节对齐
        pos = data_start + chunk_size + (chunk_size & 1);
    }

    (meta.title.is_some() || meta.artist.is_some() || meta.id3v2_bytes.is_some()).then_some(meta)
}

pub struct DffReader {
    file: File,
    pub sample_rate: u32,
    pub channels: u16,
    pub sample_count: u64,
    pub duration_seconds: f64,
    pub dsd_rate: DsdRate,
    pub data_offset: u64,
    pub data_size: u64,

    current_data_pos: u64,
}

impl DffReader {
    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self> {
        let mut file = File::open(path.as_ref())
            .with_context(|| format!("Failed to open DFF file: {:?}", path.as_ref()))?;

        let mut magic = [0u8; 12];
        file.read_exact(&mut magic)
            .context("Failed to read DFF magic")?;

        if &magic[0..4] != b"FRM8" || &magic[8..12] != b"DSD " {
            bail!("Invalid DFF header, expected 'FRM8...DSD '");
        }

        let mut sample_rate = 2_822_400;
        let mut channels = 2u16;
        let mut data_offset = 0u64;
        let mut data_size = 0u64;

        let mut chunk_head = [0u8; 12];
        while file.read_exact(&mut chunk_head).is_ok() {
            let chunk_id = &chunk_head[0..4];
            let chunk_size = u64::from_be_bytes(chunk_head[4..12].try_into().unwrap());
            let current_pos = file.stream_position()?;

            if chunk_id == b"PROP" {
                let mut prop_type = [0u8; 4];
                file.read_exact(&mut prop_type)?;
                if &prop_type == b"SND " {
                    let mut sub_head = [0u8; 12];
                    let prop_end = current_pos + chunk_size;
                    while file.stream_position()? + 12 <= prop_end
                        && file.read_exact(&mut sub_head).is_ok()
                    {
                        let sub_id = &sub_head[0..4];
                        let sub_size = u64::from_be_bytes(sub_head[4..12].try_into().unwrap());
                        let sub_pos = file.stream_position()?;

                        if sub_id == b"FS  " {
                            let mut fs_bytes = [0u8; 4];
                            file.read_exact(&mut fs_bytes)?;
                            sample_rate = u32::from_be_bytes(fs_bytes);
                        } else if sub_id == b"CHNL" {
                            let mut ch_bytes = [0u8; 2];
                            file.read_exact(&mut ch_bytes)?;
                            channels = u16::from_be_bytes(ch_bytes);
                        }

                        file.seek(SeekFrom::Start(sub_pos + sub_size))?;
                    }
                }
            } else if chunk_id == b"DSD " {
                data_offset = current_pos;
                data_size = chunk_size;
                break;
            }

            file.seek(SeekFrom::Start(current_pos + chunk_size))?;
        }

        if data_offset == 0 {
            bail!("Failed to find DSD sound chunk in DFF file");
        }

        let bytes_per_sec = (sample_rate / 8) * channels as u32;
        let duration_seconds = if bytes_per_sec > 0 {
            data_size as f64 / bytes_per_sec as f64
        } else {
            0.0
        };
        let sample_count = (duration_seconds * sample_rate as f64) as u64;
        let dsd_rate = DsdRate::from_sample_rate(sample_rate);

        info!(
            "Opened DFF: rate={} ({}), ch={}, size={}MB, duration={:.2}s",
            sample_rate,
            dsd_rate.display_name(),
            channels,
            data_size / 1024 / 1024,
            duration_seconds
        );

        file.seek(SeekFrom::Start(data_offset))?;

        Ok(Self {
            file,
            sample_rate,
            channels,
            sample_count,
            duration_seconds,
            dsd_rate,
            data_offset,
            data_size,
            current_data_pos: 0,
        })
    }

    pub fn seek_seconds(&mut self, seconds: f64) -> Result<()> {
        if self.duration_seconds <= 0.0 {
            self.file.seek(SeekFrom::Start(self.data_offset))?;
            self.current_data_pos = 0;
            return Ok(());
        }
        let ratio = (seconds / self.duration_seconds).clamp(0.0, 1.0);
        let target_bytes = ((ratio * self.data_size as f64) as u64 / 8) * 8;
        self.file
            .seek(SeekFrom::Start(self.data_offset + target_bytes))?;
        self.current_data_pos = target_bytes;
        Ok(())
    }

    pub fn read_interleaved_dsd(&mut self, out_buf: &mut [u8]) -> Result<usize> {
        let remaining = self.data_size.saturating_sub(self.current_data_pos) as usize;
        let to_read = out_buf.len().min(remaining);
        if to_read == 0 {
            return Ok(0);
        }

        let bytes_read = self.file.read(&mut out_buf[..to_read])?;
        self.current_data_pos += bytes_read as u64;
        Ok(bytes_read)
    }

    pub fn current_position_seconds(&self) -> f64 {
        if self.data_size == 0 {
            0.0
        } else {
            (self.current_data_pos as f64 / self.data_size as f64) * self.duration_seconds
        }
    }
}
