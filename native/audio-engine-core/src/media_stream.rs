use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use anyhow::{bail, ensure, Context, Result};

use crate::cue::CueSheet;
use crate::direct_pcm::{
    DirectPcmDecoder, DirectPcmFormat, DirectPcmFrame, DirectPcmSampleFormat,
};
use crate::dsd::{reverse_byte, DsfReader};
use crate::media_extract::{
    cue_dsd_range, cue_frame_to_sample, parse_dff_media_info, wav_storage_bits,
};
use crate::sacd::{SacdTrackReader, SACD_FRAME_RATE};

const DSF_BLOCK_SIZE: usize = 4096;
const DSF_HEADER_LEN: usize = 92;
const DSF_STORED_BLOCK: usize = DSF_BLOCK_SIZE * 2;
const DSD_SILENCE_LSB: u8 = 0x96;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaStreamKind {
    Pcm,
    Dsf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MediaStreamMeta {
    pub kind: MediaStreamKind,
    pub sample_rate: u32,
    pub channels: u16,
    pub valid_bits: u8,
    pub storage_bits: u8,
    pub start_offset_ms: u64,
    pub duration_ms: u64,
    pub lossless: bool,
}

pub struct PcmByteStream {
    decoder: DirectPcmDecoder,
    frame: DirectPcmFrame,
    format: DirectPcmFormat,
    output_storage_bits: u8,
    meta: MediaStreamMeta,
    start_sample: u64,
    end_sample: Option<u64>,
    decoded_samples: u64,
    has_pending_frame: bool,
    eof: bool,
    pending: VecDeque<u8>,
    scratch: Vec<u8>,
}

impl PcmByteStream {
    pub fn open_file(path: &Path, seek_ms: u64, allow_lossy: bool) -> Result<Self> {
        let mut decoder = if allow_lossy {
            DirectPcmDecoder::open_local_integer(path)?
        } else {
            DirectPcmDecoder::open_local(path)?
        };
        ensure!(
            allow_lossy || decoder.lossless_codec(),
            "PCM stream 仅支持无损编码"
        );
        let mut frame = DirectPcmFrame::new()?;
        let duration_ms = decoder.duration_ms();
        let start_offset_ms = if seek_ms > 0 {
            let actual_secs = decoder.seek_accurate(seek_ms as f64 / 1000.0, &mut frame)?;
            (actual_secs * 1000.0).round().max(0.0) as u64
        } else {
            ensure!(decoder.read_frame(&mut frame)?, "PCM 音源没有可解码音频");
            0
        };
        Self::from_initial_frame(decoder, frame, duration_ms, start_offset_ms, 0, None)
    }

    pub fn open_cue(cue_path: &Path, track_num: u16, seek_ms: u64, allow_lossy: bool) -> Result<Self> {
        let cue = CueSheet::parse_file(cue_path)
            .with_context(|| format!("解析 CUE 失败: {}", cue_path.display()))?;
        let track = cue
            .tracks
            .iter()
            .find(|entry| entry.track_num == track_num)
            .context("CUE 轨道不存在")?;
        let mut decoder = if allow_lossy {
            DirectPcmDecoder::open_local_integer(&track.physical_path)?
        } else {
            DirectPcmDecoder::open_local(&track.physical_path)?
        };
        ensure!(
            allow_lossy || decoder.lossless_codec(),
            "CUE PCM stream 仅支持无损编码"
        );
        let mut frame = DirectPcmFrame::new()?;
        let sample_rate = decoder.sample_rate()?;
        let track_start = cue_frame_to_sample(u64::from(track.cue_start_frames), sample_rate)?;
        let track_end = track
            .cue_duration_frames
            .map(|duration| {
                cue_frame_to_sample(
                    u64::from(track.cue_start_frames) + u64::from(duration),
                    sample_rate,
                )
            })
            .transpose()?;
        let seek_samples = seek_ms
            .saturating_mul(u64::from(sample_rate))
            .checked_div(1000)
            .unwrap_or(0);
        let start_sample = track_start
            .checked_add(seek_samples)
            .context("CUE seek sample 溢出")?;
        if let Some(end) = track_end {
            ensure!(start_sample < end, "CUE seek 超出轨道范围");
        }
        let decoded_samples = if start_sample > 0 {
            decoder.seek_sample_frame(start_sample, &mut frame)?
        } else {
            ensure!(decoder.read_frame(&mut frame)?, "CUE 母版没有可解码 PCM");
            0
        };
        let frame_format = frame.format()?;
        ensure!(
            frame_format.sample_rate == sample_rate,
            "CUE 母版 seek 后 sample rate 与 codec context 不一致"
        );
        let duration_ms = match track_end {
            Some(end) => (end - track_start)
                .saturating_mul(1000)
                .saturating_add(u64::from(sample_rate) / 2)
                / u64::from(sample_rate),
            None => decoder.duration_ms().saturating_sub(
                track_start
                    .saturating_mul(1000)
                    .saturating_add(u64::from(sample_rate) / 2)
                    / u64::from(sample_rate),
            ),
        };
        let start_offset_ms = (start_sample - track_start)
            .saturating_mul(1000)
            .saturating_add(u64::from(sample_rate) / 2)
            / u64::from(sample_rate);
        let mut stream = Self::from_initial_frame(
            decoder,
            frame,
            duration_ms,
            start_offset_ms,
            start_sample,
            track_end,
        )?;
        stream.decoded_samples = decoded_samples;
        Ok(stream)
    }

    fn from_initial_frame(
        decoder: DirectPcmDecoder,
        frame: DirectPcmFrame,
        duration_ms: u64,
        start_offset_ms: u64,
        start_sample: u64,
        end_sample: Option<u64>,
    ) -> Result<Self> {
        let format = frame.format()?;
        ensure!(format.channels == 2, "PCM stream 仅支持双声道");
        ensure!(format.sample_rate > 0, "PCM sample rate 无效");
        ensure!(
            matches!(
                format.sample_format,
                DirectPcmSampleFormat::Signed16 | DirectPcmSampleFormat::Signed32
            ),
            "PCM stream 仅支持整数样本"
        );
        let output_storage_bits = wav_storage_bits(format.valid_bits)?;
        ensure!(
            matches!(format.storage_bits, 16 | 32),
            "PCM input storage bits 不支持: {}",
            format.storage_bits
        );
        ensure!(
            output_storage_bits <= format.storage_bits,
            "PCM 输出容器位宽大于 decoder storage"
        );
        let meta = MediaStreamMeta {
            kind: MediaStreamKind::Pcm,
            sample_rate: format.sample_rate,
            channels: format.channels,
            valid_bits: format.valid_bits,
            storage_bits: output_storage_bits,
            start_offset_ms,
            duration_ms,
            lossless: decoder.lossless_codec(),
        };
        Ok(Self {
            decoder,
            frame,
            format,
            output_storage_bits,
            meta,
            start_sample,
            end_sample,
            decoded_samples: 0,
            has_pending_frame: true,
            eof: false,
            pending: VecDeque::with_capacity(64 * 1024),
            scratch: Vec::new(),
        })
    }

    pub fn meta(&self) -> MediaStreamMeta {
        self.meta
    }

    fn pack_current_frame(&mut self) -> Result<()> {
        let current_format = self.frame.format()?;
        ensure!(current_format == self.format, "播放中 PCM 格式发生变化");
        let frame_samples = u64::try_from(self.frame.samples_per_channel())?;
        let frame_start = self.decoded_samples;
        let frame_end = frame_start
            .checked_add(frame_samples)
            .context("PCM sample count 溢出")?;
        let overlap_start = frame_start.max(self.start_sample);
        let overlap_end = self.end_sample.map_or(frame_end, |end| frame_end.min(end));
        if overlap_end > overlap_start {
            let offset_frames = usize::try_from(overlap_start - frame_start)?;
            let count = usize::try_from(overlap_end - overlap_start)?;
            let payload = self.frame.payload_bytes()?;
            let channels = usize::from(self.format.channels);
            let input_bytes_per_sample = usize::from(self.format.storage_bits / 8);
            let input_frame_bytes = channels * input_bytes_per_sample;
            let start = offset_frames * input_frame_bytes;
            let end = start + count * input_frame_bytes;
            ensure!(end <= payload.len(), "PCM frame payload 越界");
            let source = &payload[start..end];
            self.scratch.clear();
            match (self.format.storage_bits, self.output_storage_bits) {
                (16, 16) | (32, 32) if cfg!(target_endian = "little") => {
                    self.pending.extend(source.iter().copied());
                }
                (16, 16) => {
                    self.scratch.reserve(source.len());
                    for chunk in source.as_chunks::<2>().0.iter() {
                        self.scratch
                            .extend_from_slice(&i16::from_ne_bytes(*chunk).to_le_bytes());
                    }
                    self.pending.extend(self.scratch.iter().copied());
                }
                (32, 32) => {
                    self.scratch.reserve(source.len());
                    for chunk in source.as_chunks::<4>().0.iter() {
                        self.scratch
                            .extend_from_slice(&i32::from_ne_bytes(*chunk).to_le_bytes());
                    }
                    self.pending.extend(self.scratch.iter().copied());
                }
                (32, 24) => {
                    self.scratch.reserve(count * channels * 3);
                    for chunk in source.as_chunks::<4>().0.iter() {
                        let value = i32::from_ne_bytes(*chunk);
                        ensure!(value & 0xff == 0, "24-bit PCM 转换发现非零低 8 bit");
                        let packed = (value >> 8).to_le_bytes();
                        self.scratch.extend_from_slice(&packed[..3]);
                    }
                    self.pending.extend(self.scratch.iter().copied());
                }
                (32, 16) => {
                    self.scratch.reserve(count * channels * 2);
                    for chunk in source.as_chunks::<4>().0.iter() {
                        let value = i32::from_ne_bytes(*chunk);
                        ensure!(value & 0xffff == 0, "16-bit PCM 转换发现非零低 16 bit");
                        self.scratch
                            .extend_from_slice(&(value >> 16).to_le_bytes()[..2]);
                    }
                    self.pending.extend(self.scratch.iter().copied());
                }
                pair => bail!("PCM 位宽转换不支持: {} -> {}", pair.0, pair.1),
            }
        }
        self.decoded_samples = frame_end;
        if self.end_sample.is_some_and(|end| self.decoded_samples >= end) {
            self.eof = true;
        }
        Ok(())
    }

    pub fn read_chunk(&mut self, max_bytes: usize) -> Result<Vec<u8>> {
        let frame_align =
            usize::from(self.format.channels) * usize::from(self.output_storage_bits / 8);
        let limit = (max_bytes.max(frame_align) / frame_align) * frame_align;
        while self.pending.len() < limit && !self.eof {
            if self.has_pending_frame {
                self.has_pending_frame = false;
                self.pack_current_frame()?;
                continue;
            }
            if !self.decoder.read_frame(&mut self.frame)? {
                self.eof = true;
                break;
            }
            self.pack_current_frame()?;
        }
        if self.pending.is_empty() {
            return Ok(Vec::new());
        }
        let take = self.pending.len().min(limit);
        let aligned_take = if self.eof && self.pending.len() <= limit {
            take
        } else {
            (take / frame_align) * frame_align
        };
        let count = if aligned_take > 0 { aligned_take } else { take };
        Ok(self.pending.drain(..count).collect())
    }
}

enum DsdStreamInput {
    Sacd {
        reader: SacdTrackReader,
        remaining_per_channel: u64,
        interleaved: Vec<u8>,
    },
    Dff {
        file: File,
        remaining_per_channel: u64,
        interleaved: Vec<u8>,
    },
    Dsf {
        file: File,
        block_size: usize,
        offset_in_block: usize,
        remaining_per_channel: u64,
        reverse: bool,
        stored: Vec<u8>,
        stored_valid: bool,
    },
}

pub struct DsfByteStream {
    input: DsdStreamInput,
    meta: MediaStreamMeta,
    header: [u8; DSF_HEADER_LEN],
    header_pos: usize,
    block_buf: Vec<u8>,
    block_pos: usize,
    block_len: usize,
}

impl DsfByteStream {
    pub fn open_sacd(iso_path: &Path, track_num: u16, seek_ms: u64) -> Result<Self> {
        let mut reader = SacdTrackReader::open_track(iso_path, track_num)?;
        ensure!(reader.channels == 2, "SACD stream 仅支持双声道");
        let sample_rate = reader.sample_rate;
        let frame_divisor = u64::from(SACD_FRAME_RATE) * 8;
        ensure!(
            u64::from(sample_rate).is_multiple_of(frame_divisor),
            "SACD sample rate 无法精确映射 75fps byte grid"
        );
        let bytes_per_frame_ch = u64::from(sample_rate) / frame_divisor;
        let total_frames = reader.total_frames;
        let start_frame = if seek_ms == 0 {
            0
        } else {
            let target = (seek_ms.saturating_mul(u64::from(SACD_FRAME_RATE))) / 1000;
            u32::try_from(target).unwrap_or(u32::MAX)
        };
        ensure!(start_frame < total_frames, "SACD seek 超出轨道范围");
        if start_frame > 0 {
            reader.seek_frame(start_frame)?;
        }
        let remaining_per_channel = u64::from(total_frames - start_frame) * bytes_per_frame_ch;
        let duration_ms = (u64::from(total_frames) * 1000 + 37) / 75;
        let start_offset_ms = (u64::from(start_frame) * 1000 + 37) / 75;
        Ok(Self::new(
            DsdStreamInput::Sacd {
                reader,
                remaining_per_channel,
                interleaved: Vec::with_capacity(DSF_STORED_BLOCK),
            },
            sample_rate,
            remaining_per_channel,
            start_offset_ms,
            duration_ms,
        ))
    }

    pub fn open_dsd_file(path: &Path, seek_ms: u64) -> Result<Self> {
        let ext = path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        match ext.as_str() {
            "dsf" => {
                let reader = DsfReader::open(path)?;
                let total_bits = reader.sample_count & !7;
                ensure!(total_bits > 0, "DSF 音频为空");
                Self::open_dsf_range(path, &reader, 0, total_bits, seek_ms)
            }
            "dff" | "dsdiff" => {
                let info = parse_dff_media_info(path)?;
                let total_bits = (info.data_size / 2)
                    .checked_mul(8)
                    .context("DFF logical bit count 溢出")?;
                ensure!(total_bits > 0, "DFF 音频为空");
                Self::open_dff_range(path, info, 0, total_bits, seek_ms)
            }
            _ => bail!("DSD stream 仅支持 DSF/DFF 文件"),
        }
    }

    pub fn open_cue_dsd(cue_path: &Path, track_num: u16, seek_ms: u64) -> Result<Self> {
        let cue = CueSheet::parse_file(cue_path)
            .with_context(|| format!("解析 DSD CUE 失败: {}", cue_path.display()))?;
        let track = cue
            .tracks
            .iter()
            .find(|entry| entry.track_num == track_num)
            .context("DSD CUE 轨道不存在")?;
        let ext = track
            .physical_path
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        match ext.as_str() {
            "dsf" => {
                let reader = DsfReader::open(&track.physical_path)?;
                let (track_start_bits, track_end_bits) = cue_dsd_range(
                    track.cue_start_frames,
                    track.cue_duration_frames,
                    reader.sample_rate,
                    reader.sample_count,
                )?;
                Self::open_dsf_range(
                    &track.physical_path,
                    &reader,
                    track_start_bits,
                    track_end_bits,
                    seek_ms,
                )
            }
            "dff" | "dsdiff" => {
                let info = parse_dff_media_info(&track.physical_path)?;
                let total_bits = (info.data_size / 2)
                    .checked_mul(8)
                    .context("DFF logical bit count 溢出")?;
                let (track_start_bits, track_end_bits) = cue_dsd_range(
                    track.cue_start_frames,
                    track.cue_duration_frames,
                    info.sample_rate,
                    total_bits,
                )?;
                Self::open_dff_range(
                    &track.physical_path,
                    info,
                    track_start_bits,
                    track_end_bits,
                    seek_ms,
                )
            }
            _ => bail!("DSD CUE 母版必须是 DSF/DFF"),
        }
    }

    fn open_dsf_range(
        path: &Path,
        reader: &DsfReader,
        track_start_bits: u64,
        track_end_bits: u64,
        seek_ms: u64,
    ) -> Result<Self> {
        ensure!(reader.channels == 2, "DSF stream 仅支持双声道");
        ensure!(
            matches!(reader.bits_per_sample, 1 | 8),
            "DSF bits_per_sample 不支持: {}",
            reader.bits_per_sample
        );
        let sample_rate = reader.sample_rate;
        let seek_bits = (seek_ms.saturating_mul(u64::from(sample_rate)) / 1000 / 8) * 8;
        let start_bits = track_start_bits
            .checked_add(seek_bits)
            .context("DSF seek bit 溢出")?;
        ensure!(start_bits < track_end_bits, "DSF seek 超出轨道范围");
        let remaining_per_channel = (track_end_bits - start_bits) / 8;
        let block_size = u64::from(reader.block_size);
        let start_per_channel = start_bits / 8;
        let block_index = start_per_channel / block_size;
        let offset_in_block = usize::try_from(start_per_channel % block_size)?;
        let stored_group = block_size.checked_mul(2).context("DSF stored group 溢出")?;
        let stored_offset = block_index
            .checked_mul(stored_group)
            .context("DSF stored offset 溢出")?;
        ensure!(stored_offset < reader.data_size, "DSF 起点超出 data chunk");
        let mut file =
            File::open(path).with_context(|| format!("打开 DSF 失败: {}", path.display()))?;
        file.seek(SeekFrom::Start(
            reader
                .data_offset
                .checked_add(stored_offset)
                .context("DSF file offset 溢出")?,
        ))?;
        let duration_bits = track_end_bits - track_start_bits;
        let offset_bits = start_bits - track_start_bits;
        let duration_ms = duration_bits
            .saturating_mul(1000)
            .saturating_add(u64::from(sample_rate) / 2)
            / u64::from(sample_rate);
        let start_offset_ms = offset_bits
            .saturating_mul(1000)
            .saturating_add(u64::from(sample_rate) / 2)
            / u64::from(sample_rate);
        let stored_group_usize = usize::try_from(stored_group)?;
        Ok(Self::new(
            DsdStreamInput::Dsf {
                file,
                block_size: usize::try_from(block_size)?,
                offset_in_block,
                remaining_per_channel,
                reverse: reader.bits_per_sample == 8,
                stored: vec![0_u8; stored_group_usize],
                stored_valid: false,
            },
            sample_rate,
            remaining_per_channel,
            start_offset_ms,
            duration_ms,
        ))
    }

    fn open_dff_range(
        path: &Path,
        info: crate::media_extract::DffMediaInfo,
        track_start_bits: u64,
        track_end_bits: u64,
        seek_ms: u64,
    ) -> Result<Self> {
        let sample_rate = info.sample_rate;
        let seek_bits = (seek_ms.saturating_mul(u64::from(sample_rate)) / 1000 / 8) * 8;
        let start_bits = track_start_bits
            .checked_add(seek_bits)
            .context("DFF seek bit 溢出")?;
        ensure!(start_bits < track_end_bits, "DFF seek 超出轨道范围");
        let remaining_per_channel = (track_end_bits - start_bits) / 8;
        let byte_offset = (start_bits / 8)
            .checked_mul(2)
            .context("DFF byte offset 溢出")?;
        let total_bytes = remaining_per_channel
            .checked_mul(2)
            .context("DFF byte length 溢出")?;
        ensure!(
            byte_offset
                .checked_add(total_bytes)
                .context("DFF range 溢出")?
                <= info.data_size,
            "DFF range 超出 DSD chunk"
        );
        let mut file =
            File::open(path).with_context(|| format!("打开 DFF 失败: {}", path.display()))?;
        file.seek(SeekFrom::Start(
            info.data_offset
                .checked_add(byte_offset)
                .context("DFF file offset 溢出")?,
        ))?;
        let duration_bits = track_end_bits - track_start_bits;
        let offset_bits = start_bits - track_start_bits;
        let duration_ms = duration_bits
            .saturating_mul(1000)
            .saturating_add(u64::from(sample_rate) / 2)
            / u64::from(sample_rate);
        let start_offset_ms = offset_bits
            .saturating_mul(1000)
            .saturating_add(u64::from(sample_rate) / 2)
            / u64::from(sample_rate);
        Ok(Self::new(
            DsdStreamInput::Dff {
                file,
                remaining_per_channel,
                interleaved: Vec::with_capacity(DSF_STORED_BLOCK),
            },
            sample_rate,
            remaining_per_channel,
            start_offset_ms,
            duration_ms,
        ))
    }

    fn new(
        input: DsdStreamInput,
        sample_rate: u32,
        logical_bytes_per_channel: u64,
        start_offset_ms: u64,
        duration_ms: u64,
    ) -> Self {
        let bits_per_channel = logical_bytes_per_channel.saturating_mul(8);
        let blocks = logical_bytes_per_channel.div_ceil(DSF_BLOCK_SIZE as u64);
        let stored_data_bytes = blocks.saturating_mul(DSF_STORED_BLOCK as u64);
        let file_len = (DSF_HEADER_LEN as u64).saturating_add(stored_data_bytes);
        let header = build_dsf_header(sample_rate, bits_per_channel, stored_data_bytes, file_len);
        Self {
            input,
            meta: MediaStreamMeta {
                kind: MediaStreamKind::Dsf,
                sample_rate,
                channels: 2,
                valid_bits: 1,
                storage_bits: 1,
                start_offset_ms,
                duration_ms,
                lossless: true,
            },
            header,
            header_pos: 0,
            block_buf: vec![DSD_SILENCE_LSB; DSF_STORED_BLOCK],
            block_pos: 0,
            block_len: 0,
        }
    }

    pub fn meta(&self) -> MediaStreamMeta {
        self.meta
    }

    fn fill_next_block(&mut self) -> Result<bool> {
        self.block_pos = 0;
        self.block_len = 0;
        match &mut self.input {
            DsdStreamInput::Sacd {
                reader,
                remaining_per_channel,
                interleaved,
            } => {
                if *remaining_per_channel == 0 {
                    return Ok(false);
                }
                let take_ch = usize::try_from((*remaining_per_channel).min(DSF_BLOCK_SIZE as u64))?;
                interleaved.resize(take_ch * 2, 0);
                let mut got_total = 0usize;
                while got_total < interleaved.len() {
                    let got = reader.read_interleaved_dsd(&mut interleaved[got_total..])?;
                    if got == 0 {
                        break;
                    }
                    got_total += got;
                }
                ensure!(got_total == interleaved.len(), "SACD 轨道在结束前提前 EOF");
                self.block_buf.fill(DSD_SILENCE_LSB);
                for index in 0..take_ch {
                    self.block_buf[index] = reverse_byte(interleaved[index * 2]);
                    self.block_buf[DSF_BLOCK_SIZE + index] =
                        reverse_byte(interleaved[index * 2 + 1]);
                }
                *remaining_per_channel -= take_ch as u64;
                self.block_len = DSF_STORED_BLOCK;
                Ok(true)
            }
            DsdStreamInput::Dff {
                file,
                remaining_per_channel,
                interleaved,
            } => {
                if *remaining_per_channel == 0 {
                    return Ok(false);
                }
                let take_ch = usize::try_from((*remaining_per_channel).min(DSF_BLOCK_SIZE as u64))?;
                interleaved.resize(take_ch * 2, 0);
                file.read_exact(interleaved)
                    .context("DFF 在结束前提前 EOF")?;
                self.block_buf.fill(DSD_SILENCE_LSB);
                for index in 0..take_ch {
                    self.block_buf[index] = reverse_byte(interleaved[index * 2]);
                    self.block_buf[DSF_BLOCK_SIZE + index] =
                        reverse_byte(interleaved[index * 2 + 1]);
                }
                *remaining_per_channel -= take_ch as u64;
                self.block_len = DSF_STORED_BLOCK;
                Ok(true)
            }
            DsdStreamInput::Dsf {
                file,
                block_size,
                offset_in_block,
                remaining_per_channel,
                reverse,
                stored,
                stored_valid,
            } => {
                if *remaining_per_channel == 0 {
                    return Ok(false);
                }
                self.block_buf.fill(DSD_SILENCE_LSB);
                let mut written_ch = 0usize;
                while written_ch < DSF_BLOCK_SIZE && *remaining_per_channel > 0 {
                    if !*stored_valid {
                        file.read_exact(stored)
                            .context("DSF 在结束前提前 EOF")?;
                        *stored_valid = true;
                    }
                    let available = *block_size - *offset_in_block;
                    let needed = DSF_BLOCK_SIZE - written_ch;
                    let take = usize::try_from((*remaining_per_channel).min(available.min(needed) as u64))?;
                    for index in 0..take {
                        let src_l = stored[*offset_in_block + index];
                        let src_r = stored[*block_size + *offset_in_block + index];
                        self.block_buf[written_ch + index] =
                            if *reverse { reverse_byte(src_l) } else { src_l };
                        self.block_buf[DSF_BLOCK_SIZE + written_ch + index] =
                            if *reverse { reverse_byte(src_r) } else { src_r };
                    }
                    written_ch += take;
                    *offset_in_block += take;
                    *remaining_per_channel -= take as u64;
                    if *offset_in_block >= *block_size {
                        *stored_valid = false;
                        *offset_in_block = 0;
                    }
                }
                self.block_len = DSF_STORED_BLOCK;
                Ok(true)
            }
        }
    }

    pub fn read_chunk(&mut self, max_bytes: usize) -> Result<Vec<u8>> {
        let limit = max_bytes.max(1);
        let mut out = Vec::with_capacity(limit.min(64 * 1024));
        while out.len() < limit {
            if self.header_pos < DSF_HEADER_LEN {
                let take = (DSF_HEADER_LEN - self.header_pos).min(limit - out.len());
                out.extend_from_slice(&self.header[self.header_pos..self.header_pos + take]);
                self.header_pos += take;
                continue;
            }
            if self.block_pos >= self.block_len && !self.fill_next_block()? {
                break;
            }
            let take = (self.block_len - self.block_pos).min(limit - out.len());
            out.extend_from_slice(&self.block_buf[self.block_pos..self.block_pos + take]);
            self.block_pos += take;
        }
        Ok(out)
    }
}

pub enum MediaByteStream {
    Pcm(PcmByteStream),
    Dsf(DsfByteStream),
}

impl MediaByteStream {
    pub fn meta(&self) -> MediaStreamMeta {
        match self {
            Self::Pcm(stream) => stream.meta(),
            Self::Dsf(stream) => stream.meta(),
        }
    }

    pub fn read_chunk(&mut self, max_bytes: usize) -> Result<Vec<u8>> {
        match self {
            Self::Pcm(stream) => stream.read_chunk(max_bytes),
            Self::Dsf(stream) => stream.read_chunk(max_bytes),
        }
    }
}

fn build_dsf_header(
    sample_rate: u32,
    bits_per_channel: u64,
    stored_data_bytes: u64,
    file_len: u64,
) -> [u8; DSF_HEADER_LEN] {
    let mut header = Vec::with_capacity(DSF_HEADER_LEN);
    header.extend_from_slice(b"DSD ");
    header.extend_from_slice(&28_u64.to_le_bytes());
    header.extend_from_slice(&file_len.to_le_bytes());
    header.extend_from_slice(&0_u64.to_le_bytes());
    header.extend_from_slice(b"fmt ");
    header.extend_from_slice(&52_u64.to_le_bytes());
    header.extend_from_slice(&1_u32.to_le_bytes());
    header.extend_from_slice(&0_u32.to_le_bytes());
    header.extend_from_slice(&2_u32.to_le_bytes());
    header.extend_from_slice(&2_u32.to_le_bytes());
    header.extend_from_slice(&sample_rate.to_le_bytes());
    header.extend_from_slice(&1_u32.to_le_bytes());
    header.extend_from_slice(&bits_per_channel.to_le_bytes());
    header.extend_from_slice(&(DSF_BLOCK_SIZE as u32).to_le_bytes());
    header.extend_from_slice(&0_u32.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&(stored_data_bytes + 12).to_le_bytes());
    header.try_into().expect("DSF header size is fixed")
}
