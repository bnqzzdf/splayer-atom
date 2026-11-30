use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{mpsc, Arc};

use anyhow::{ensure, Context, Result};

use super::device::AlsaHwEndpoint;
use super::direct_preparer::{DirectInput, InputBlock, PackedBlock, PackedPreparer};
pub use super::direct_writer::AlsaDirectMonitor as AlsaDirectDsdMonitor;
use super::direct_writer::{
    DirectFormatKind, DirectOutput, DirectWriter, DirectWriterInput, WriterBlock, WriterBoundary,
    WriterPoll,
};
use super::dsd::{open_dsd_hw, pack_grouped_msb_dsd, AlsaDsdConfig, AlsaDsdFormat};
use super::writer::AlsaFrameWriter;
use crate::direct_dsd::{
    DirectDsdBitOrder, DirectDsdBoundary, DirectDsdConsumer, DirectDsdFormat, DirectDsdLease,
    DirectDsdPoll, DirectDsdReader, DirectDsdSource, DirectDsdStageHandle,
};

type DsdInput = DirectInput<DirectDsdConsumer, DirectDsdBoundary>;
type DsdWriteBlock = InputBlock<DirectDsdLease, DirectDsdBoundary>;

impl From<DirectDsdPoll> for WriterPoll<DirectDsdLease> {
    fn from(poll: DirectDsdPoll) -> Self {
        match poll {
            DirectDsdPoll::Block(block) => Self::Block(block),
            DirectDsdPoll::Pending => Self::Pending,
            DirectDsdPoll::Finished => Self::Finished,
            DirectDsdPoll::Failed => Self::Failed,
            DirectDsdPoll::Stopped => Self::Stopped,
        }
    }
}

struct DsdWriterInput {
    input: DsdInput,
    bits_per_frame: u8,
}

impl DirectWriterInput for DsdWriterInput {
    type Block = DsdWriteBlock;

    fn format(&self) -> DirectFormatKind {
        DirectFormatKind::Dsd
    }

    fn poll(&self) -> WriterPoll<Self::Block> {
        self.input.poll(|consumer| consumer.poll().into())
    }

    fn reset(&self) {
        self.input.reset();
    }

    fn describe_block<'a>(&self, block: &'a Self::Block) -> Result<WriterBlock<'a>> {
        let (bytes, frames, boundary) = match block {
            InputBlock::Direct(block) => (
                block.data(),
                frames_from_bits(block.bits_per_channel(), self.bits_per_frame)?,
                block.boundary(),
            ),
            InputBlock::Packed(block) => (block.data(), block.frames, block.boundary),
        };
        Ok(WriterBlock {
            bytes,
            frames,
            boundary: boundary.map(|boundary| WriterBoundary {
                duration_micros: boundary.duration_micros,
                generation: boundary.generation,
                exact_integer: None,
            }),
        })
    }
}

pub struct AlsaDirectDsdConnection {
    source: DirectDsdSource,
    source_format: DirectDsdFormat,
    config: AlsaDsdConfig,
    output: DirectOutput,
    duration_secs: f64,
}

impl AlsaDirectDsdConnection {
    pub fn open_local_at(
        endpoint: &AlsaHwEndpoint,
        path: &Path,
        duration_secs: f64,
        position_secs: f64,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let source_format = DirectDsdReader::open_local(path)?.format();
        let handle = open_dsd_hw(endpoint, source_format)?;
        let config = handle.config();
        let group_bytes = config.format.storage_bytes();
        let (mut source, actual_position) =
            DirectDsdSource::open_local_grouped(path, position_secs, group_bytes)?;
        let actual_position =
            source.set_wire_bit_order_while_paused(DirectDsdBitOrder::MsbFirst, actual_position)?;
        Self::open_source(
            source,
            source_format,
            handle,
            config,
            duration_secs,
            actual_position,
            auto_play,
        )
    }

    pub fn open_local_segment(
        endpoint: &AlsaHwEndpoint,
        path: &Path,
        duration_secs: f64,
        start_frame75: u64,
        end_frame75: Option<u64>,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let source_format = DirectDsdReader::open_local(path)?.format();
        let handle = open_dsd_hw(endpoint, source_format)?;
        let config = handle.config();
        let group_bytes = config.format.storage_bytes();
        let (mut source, _) = DirectDsdSource::open_local_segment_grouped(
            path,
            start_frame75,
            end_frame75,
            duration_secs,
            group_bytes,
        )?;
        let actual_position = source.set_wire_bit_order_segment_while_paused(
            DirectDsdBitOrder::MsbFirst,
            start_frame75,
            end_frame75,
            0.0,
        )?;
        Self::open_source(
            source,
            source_format,
            handle,
            config,
            duration_secs,
            actual_position,
            auto_play,
        )
    }

    fn open_source(
        source: DirectDsdSource,
        source_format: DirectDsdFormat,
        handle: super::dsd::AlsaDsdHandle,
        config: AlsaDsdConfig,
        duration_secs: f64,
        actual_position: f64,
        auto_play: bool,
    ) -> Result<(Self, f64)> {
        let cancel = Arc::new(AtomicBool::new(false));
        let consumer = source.consumer();
        let (input, preparer) = if config.format.needs_word_byte_swap() {
            let (preparer, receiver) = PackedPreparer::spawn(
                DirectFormatKind::Dsd,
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
            (DsdInput::Packed(receiver), Some(preparer))
        } else {
            (DsdInput::Direct(consumer), None)
        };

        let writer = DirectWriter::spawn(
            duration_secs,
            false,
            cancel,
            DsdWriterInput {
                input,
                bits_per_frame: config.bits_per_channel_frame,
            },
            move || {
                let (pcm, config) = handle.into_parts();
                let frame_bytes = usize::from(config.channels)
                    .checked_mul(config.format.storage_bytes())
                    .context("ALSA Native DSD frame bytes 溢出")?;
                AlsaFrameWriter::from_pcm(pcm, frame_bytes, config.can_pause)
            },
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

    pub fn format(&self) -> DirectDsdFormat {
        self.source_format
    }

    pub fn config(&self) -> AlsaDsdConfig {
        self.config
    }

    pub fn monitor(&self) -> AlsaDirectDsdMonitor {
        self.output.writer.monitor(
            self.source_format.bit_rate,
            self.config.bits_per_channel_frame,
        )
    }

    pub fn stage_handle(&self) -> DirectDsdStageHandle {
        self.source.stage_handle()
    }

    pub fn play(&mut self) -> Result<()> {
        self.output.play()
    }

    pub fn pause(&mut self) -> Result<()> {
        self.output.pause()
    }

    pub fn seek_while_paused(&mut self, position_secs: f64) -> Result<f64> {
        ensure!(!self.monitor().playing(), "ALSA Native DSD seek 要求先暂停");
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
        ensure!(!self.monitor().playing(), "ALSA Native DSD seek 要求先暂停");
        self.duration_secs = duration_secs;
        self.output.reset(duration_secs)?;
        self.source
            .seek_segment_while_paused(start_frame75, end_frame75, position_secs)
    }
}

impl Drop for AlsaDirectDsdConnection {
    fn drop(&mut self) {
        self.output.stop();
    }
}

fn prepare_packed_block(
    lease: DirectDsdLease,
    source_format: DirectDsdFormat,
    target_format: AlsaDsdFormat,
    recycle_tx: &mpsc::SyncSender<Vec<u8>>,
    recycle_rx: &mpsc::Receiver<Vec<u8>>,
) -> Result<PackedBlock<DirectDsdBoundary>> {
    let frames = frames_from_bits(
        lease.bits_per_channel(),
        target_format.bits_per_channel_frame(),
    )?;
    let expected_bytes = frames
        .checked_mul(usize::from(source_format.channels))
        .and_then(|samples| samples.checked_mul(target_format.storage_bytes()))
        .context("ALSA Native DSD block 长度溢出")?;
    ensure!(
        lease.data().len() == expected_bytes,
        "Native DSD grouped payload 长度与 frame 数不一致"
    );
    let mut data = recycle_rx.try_recv().unwrap_or_default();
    data.resize(expected_bytes, 0);
    let written = pack_grouped_msb_dsd(
        lease.data(),
        source_format.channels,
        target_format,
        &mut data,
    )?;
    ensure!(written == expected_bytes, "ALSA Native DSD pack 长度不一致");
    let block = PackedBlock {
        data: Some(data),
        frames,
        boundary: lease.boundary(),
        recycle_tx: recycle_tx.clone(),
    };
    drop(lease);
    Ok(block)
}

fn frames_from_bits(bits_per_channel: u64, bits_per_frame: u8) -> Result<usize> {
    let width = u64::from(bits_per_frame);
    ensure!(
        width > 0 && bits_per_channel.is_multiple_of(width),
        "Native DSD block 无法完整表达为 ALSA frame"
    );
    usize::try_from(bits_per_channel / width).context("Native DSD frame 数越界")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_count_rejects_partial_dsd_words() {
        assert_eq!(frames_from_bits(64, 32).unwrap(), 2);
        assert!(frames_from_bits(40, 32).is_err());
        assert_eq!(frames_from_bits(40, 8).unwrap(), 5);
    }
}
