use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{mpsc, Arc};

use anyhow::{ensure, Context, Result};
use tracing::warn;

use super::device::AlsaHwEndpoint;
use super::direct_preparer::{DirectInput, InputBlock, PackedBlock, PackedPreparer};
pub use super::direct_writer::AlsaDirectMonitor as AlsaDirectPcmMonitor;
use super::direct_writer::{
    DirectFormatKind, DirectOutput, DirectWriter, DirectWriterInput, WriterBlock, WriterBoundary,
    WriterPoll,
};
use super::format::{pack_direct_pcm, AlsaPcmFormat};
use super::output::{open_pcm_hw, AlsaPcmConfig};
use super::writer::AlsaFrameWriter;
use crate::direct_pcm::{
    DirectPcmBoundary, DirectPcmConsumer, DirectPcmFormat, DirectPcmLease, DirectPcmPoll,
    DirectPcmSampleFormat, DirectPcmSource, DirectPcmStageHandle,
};

type PcmInput = DirectInput<DirectPcmConsumer, DirectPcmBoundary>;
type PcmWriteBlock = InputBlock<DirectPcmLease, DirectPcmBoundary>;

impl From<DirectPcmPoll> for WriterPoll<DirectPcmLease> {
    fn from(poll: DirectPcmPoll) -> Self {
        match poll {
            DirectPcmPoll::Block(block) => Self::Block(block),
            DirectPcmPoll::Pending => Self::Pending,
            DirectPcmPoll::Finished => Self::Finished,
            DirectPcmPoll::Failed => Self::Failed,
            DirectPcmPoll::Stopped => Self::Stopped,
        }
    }
}

impl DirectWriterInput for PcmInput {
    type Block = PcmWriteBlock;

    fn format(&self) -> DirectFormatKind {
        DirectFormatKind::Pcm
    }

    fn poll(&self) -> WriterPoll<Self::Block> {
        DirectInput::poll(self, |consumer| consumer.poll().into())
    }

    fn reset(&self) {
        DirectInput::reset(self);
    }

    fn describe_block<'a>(&self, block: &'a Self::Block) -> Result<WriterBlock<'a>> {
        let (bytes, frames, boundary) = match block {
            InputBlock::Direct(block) => (block.data(), block.sample_frames(), block.boundary()),
            InputBlock::Packed(block) => (block.data(), block.frames, block.boundary),
        };
        Ok(WriterBlock {
            bytes,
            frames,
            boundary: boundary.map(|boundary| WriterBoundary {
                duration_micros: boundary.duration_micros,
                generation: boundary.generation,
                exact_integer: Some(boundary.exact_integer),
            }),
        })
    }
}

/// Strict PCM 的 ALSA transport。
///
/// 源 storage 与 ALSA slot 一致时保持零拷贝；需要 S24/S24_3/S32 无损整数适配时，
/// 由独立的有界 preparer 完成，writer 只负责提交已准备好的 frame。
pub struct AlsaDirectPcmConnection {
    source: DirectPcmSource,
    source_format: DirectPcmFormat,
    config: AlsaPcmConfig,
    output: DirectOutput,
    duration_secs: f64,
}

impl AlsaDirectPcmConnection {
    pub fn open_local_at(
        endpoint: &AlsaHwEndpoint,
        path: &Path,
        duration_secs: f64,
        position_secs: f64,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let (source, actual_position) = DirectPcmSource::open_local_at(path, position_secs)?;
        Self::open_source(endpoint, source, duration_secs, actual_position, auto_play)
    }

    pub fn open_local_segment(
        endpoint: &AlsaHwEndpoint,
        path: &Path,
        duration_secs: f64,
        start_frame75: u64,
        end_frame75: Option<u64>,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let (source, actual_position) =
            DirectPcmSource::open_local_segment(path, start_frame75, end_frame75)?;
        Self::open_source(endpoint, source, duration_secs, actual_position, auto_play)
    }

    fn open_source(
        endpoint: &AlsaHwEndpoint,
        source: DirectPcmSource,
        duration_secs: f64,
        actual_position: f64,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let source_format = source.format();
        source.set_duration(duration_secs);
        let handle = open_pcm_hw(endpoint, source_format)?;
        let config = handle.config();

        let cancel = Arc::new(AtomicBool::new(false));
        let consumer = source.consumer();
        let (input, preparer) = if zero_copy_transport(source_format, config.format) {
            (PcmInput::Direct(consumer), None)
        } else {
            let (preparer, receiver) = PackedPreparer::spawn(
                DirectFormatKind::Pcm,
                Arc::clone(&cancel),
                move || consumer.poll().into(),
                move |lease, recycle_tx, recycle_rx| {
                    prepare_packed_block(
                        lease,
                        source_format,
                        config.format,
                        recycle_tx,
                        recycle_rx,
                    )
                },
            )?;
            (PcmInput::Packed(receiver), Some(preparer))
        };
        let writer = DirectWriter::spawn(
            duration_secs,
            source.exact_integer_source(),
            cancel,
            input,
            move || AlsaFrameWriter::new(handle),
        )?;

        let mut connection = Self {
            source,
            source_format,
            config,
            output: DirectOutput { writer, preparer },
            duration_secs,
        };
        if auto_play {
            connection.play()?;
        }
        Ok((connection, actual_position))
    }

    pub fn format(&self) -> DirectPcmFormat {
        self.source_format
    }

    pub fn exact_pcm(&self) -> bool {
        self.output.writer.exact_integer()
    }

    pub fn config(&self) -> AlsaPcmConfig {
        self.config
    }

    pub fn monitor(&self) -> AlsaDirectPcmMonitor {
        self.output
            .writer
            .monitor(self.source_format.sample_rate, 1)
    }

    pub fn stage_handle(&self) -> DirectPcmStageHandle {
        self.source.stage_handle()
    }

    pub fn play(&mut self) -> Result<()> {
        self.output.play()
    }

    pub fn pause(&mut self) -> Result<()> {
        self.output.pause()
    }

    pub fn seek_while_paused(&mut self, position_secs: f64) -> Result<f64> {
        ensure!(!self.monitor().playing(), "ALSA direct PCM seek 要求先暂停");
        self.output.reset(self.duration_secs)?;
        self.source.seek_while_paused(position_secs)
    }

    pub fn seek_segment_while_paused(
        &mut self,
        start_frame75: u64,
        end_frame75: Option<u64>,
        position_secs: f64,
        duration_secs: f64,
    ) -> Result<f64> {
        ensure!(!self.monitor().playing(), "ALSA direct PCM seek 要求先暂停");
        self.duration_secs = duration_secs;
        self.output.reset(duration_secs)?;
        self.source
            .seek_segment_while_paused(start_frame75, end_frame75, position_secs)
    }
}

impl Drop for AlsaDirectPcmConnection {
    fn drop(&mut self) {
        self.output.stop();
    }
}

fn prepare_packed_block(
    lease: DirectPcmLease,
    source_format: DirectPcmFormat,
    target_format: AlsaPcmFormat,
    recycle_tx: &mpsc::SyncSender<Vec<u8>>,
    recycle_rx: &mpsc::Receiver<Vec<u8>>,
) -> Result<PackedBlock<DirectPcmBoundary>> {
    let expected_bytes = lease
        .sample_frames()
        .checked_mul(usize::from(source_format.channels))
        .and_then(|samples| samples.checked_mul(target_format.storage_bytes()))
        .context("ALSA packed PCM block 长度溢出")?;
    let mut data = recycle_rx.try_recv().unwrap_or_default();
    data.resize(expected_bytes, 0);
    let stats = pack_direct_pcm(source_format, lease.data(), target_format, &mut data)?;
    ensure!(
        stats.bytes == expected_bytes,
        "ALSA packed PCM 输出长度与 frame 数不一致"
    );
    if stats.quantized && stats.clipped {
        warn!("ALSA direct Float32→integer 表示适配发生 clipping/sanitize");
    }
    let block = PackedBlock {
        data: Some(data),
        frames: lease.sample_frames(),
        boundary: lease.boundary(),
        recycle_tx: recycle_tx.clone(),
    };
    drop(lease);
    Ok(block)
}

fn zero_copy_transport(source: DirectPcmFormat, target: AlsaPcmFormat) -> bool {
    matches!(
        (source.sample_format, target),
        (DirectPcmSampleFormat::Signed16, AlsaPcmFormat::S16Le)
            | (DirectPcmSampleFormat::Signed32, AlsaPcmFormat::S32Le)
            | (DirectPcmSampleFormat::Float32, AlsaPcmFormat::F32Le)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::direct_pcm::DirectPcmMemoryPath;

    fn source_format(sample_format: DirectPcmSampleFormat, valid_bits: u8) -> DirectPcmFormat {
        DirectPcmFormat {
            sample_rate: 48_000,
            channels: 2,
            valid_bits,
            storage_bits: match sample_format {
                DirectPcmSampleFormat::Signed16 => 16,
                DirectPcmSampleFormat::Signed32 => 32,
                DirectPcmSampleFormat::Float32 => 32,
            },
            sample_format,
            memory_path: DirectPcmMemoryPath::ZeroCopyPacked,
        }
    }

    #[test]
    fn zero_copy_path_only_accepts_identical_storage_slots() {
        assert!(zero_copy_transport(
            source_format(DirectPcmSampleFormat::Signed16, 16),
            AlsaPcmFormat::S16Le
        ));
        assert!(zero_copy_transport(
            source_format(DirectPcmSampleFormat::Signed32, 24),
            AlsaPcmFormat::S32Le
        ));
        assert!(!zero_copy_transport(
            source_format(DirectPcmSampleFormat::Signed32, 24),
            AlsaPcmFormat::S24_3Le
        ));
        assert!(zero_copy_transport(
            source_format(DirectPcmSampleFormat::Float32, 32),
            AlsaPcmFormat::F32Le
        ));
    }
}
