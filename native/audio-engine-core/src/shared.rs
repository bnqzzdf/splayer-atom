use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;

use ffmpeg_audio::HttpCancelHandle;
use parking_lot::{Condvar, Mutex};

use crate::alsa::format::AlsaPcmFormat;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProcessedTrackBoundary {
    pub generation: u64,
    pub duration_micros: u64,
}

pub struct AudioChunk {
    pub player_samples: Vec<f32>,
    pub source_sample_count: u64,
    pub track_boundary: Option<ProcessedTrackBoundary>,
}

pub struct PreparedPcmChunk {
    pub bytes: Vec<u8>,
    pub frames: u64,
    pub source_sample_count: u64,
    pub track_boundary: Option<ProcessedTrackBoundary>,
}

pub enum PopResult {
    Chunk(PreparedPcmChunk),
    Pending,
    Finished,
}

pub struct Shared {
    decoded_buffer: Mutex<VecDeque<AudioChunk>>,
    decoded_condvar: Condvar,
    output_buffer: Mutex<VecDeque<PreparedPcmChunk>>,
    output_condvar: Condvar,
    player_buffer_pool: Mutex<Vec<Vec<f32>>>,
    packed_buffer_pool: Mutex<Vec<Vec<u8>>>,
    processed_format: Mutex<AlsaPcmFormat>,
    processed_volume: AtomicU32,
    clipping_protection: AtomicBool,
    decode_eof: AtomicBool,
    output_eof: AtomicBool,
    is_stopping: AtomicBool,
    samples_consumed: AtomicU64,
    track_base_samples: AtomicU64,
    track_duration_micros: AtomicU64,
    track_transition_count: AtomicU64,
    track_boundary_generation: AtomicU64,
    sample_rate: u32,
    channels: u16,
    all_consumed: AtomicBool,
    decode_failed: AtomicBool,
    normalization_gain: AtomicU32,
    normalization_enabled: AtomicBool,
    cancel_handle: Mutex<Option<HttpCancelHandle>>,
}

pub const FRAME_BUFFER_CAPACITY: usize = 192;

pub const MAX_PROCESSED_FRAMES_PER_CHUNK: usize = 4_096;

const OUTPUT_BUFFER_CAPACITY: usize = 4;

const BUFFER_POOL_CAPACITY: usize = 16;

impl Shared {
    pub fn new(sample_rate: u32, channels: u16) -> Arc<Self> {
        assert!(
            sample_rate > 0 && channels > 0,
            "sample_rate/channels 必须为正"
        );
        Arc::new(Self {
            decoded_buffer: Mutex::new(VecDeque::with_capacity(FRAME_BUFFER_CAPACITY)),
            decoded_condvar: Condvar::new(),
            output_buffer: Mutex::new(VecDeque::with_capacity(OUTPUT_BUFFER_CAPACITY)),
            output_condvar: Condvar::new(),
            player_buffer_pool: Mutex::new(Vec::with_capacity(BUFFER_POOL_CAPACITY)),
            packed_buffer_pool: Mutex::new(Vec::with_capacity(OUTPUT_BUFFER_CAPACITY + 2)),
            processed_format: Mutex::new(AlsaPcmFormat::F32Le),
            processed_volume: AtomicU32::new(1.0_f32.to_bits()),
            clipping_protection: AtomicBool::new(false),
            decode_eof: AtomicBool::new(false),
            output_eof: AtomicBool::new(false),
            is_stopping: AtomicBool::new(false),
            samples_consumed: AtomicU64::new(0),
            track_base_samples: AtomicU64::new(0),
            track_duration_micros: AtomicU64::new(0),
            track_transition_count: AtomicU64::new(0),
            track_boundary_generation: AtomicU64::new(0),
            sample_rate,
            channels,
            all_consumed: AtomicBool::new(false),
            decode_failed: AtomicBool::new(false),
            normalization_gain: AtomicU32::new(1.0_f32.to_bits()),
            normalization_enabled: AtomicBool::new(false),
            cancel_handle: Mutex::new(None),
        })
    }

    pub fn bind_cancel_handle(&self, cancel_handle: HttpCancelHandle) {
        *self.cancel_handle.lock() = Some(cancel_handle);
    }

    pub fn set_normalization_gain(&self, gain: f32) {
        self.normalization_gain
            .store(gain.to_bits(), Ordering::Relaxed);
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    pub fn channels(&self) -> u16 {
        self.channels
    }

    pub fn set_normalization_enabled(&self, enabled: bool) {
        self.normalization_enabled.store(enabled, Ordering::Relaxed);
    }

    pub fn is_normalization_enabled(&self) -> bool {
        self.normalization_enabled.load(Ordering::Relaxed)
    }

    pub fn normalization_gain(&self) -> f32 {
        f32::from_bits(self.normalization_gain.load(Ordering::Relaxed))
    }

    pub fn take_player_buffer(&self) -> Vec<f32> {
        self.player_buffer_pool.lock().pop().unwrap_or_default()
    }

    pub fn recycle_player_buffer(&self, mut buffer: Vec<f32>) {
        let max_samples = MAX_PROCESSED_FRAMES_PER_CHUNK * usize::from(self.channels) * 2;
        if buffer.capacity() > max_samples {
            return;
        }
        buffer.clear();
        let mut pool = self.player_buffer_pool.lock();
        if pool.len() < BUFFER_POOL_CAPACITY {
            pool.push(buffer);
        }
    }

    pub fn configure_processed_output(
        &self,
        format: AlsaPcmFormat,
        volume: f32,
        clipping_protection: bool,
    ) {
        *self.processed_format.lock() = format;
        self.set_processed_volume(volume);
        self.set_clipping_protection(clipping_protection);
    }

    pub fn processed_format(&self) -> AlsaPcmFormat {
        *self.processed_format.lock()
    }

    pub fn set_processed_volume(&self, volume: f32) {
        self.processed_volume
            .store(volume.to_bits(), Ordering::Release);
    }

    pub fn processed_volume(&self) -> f32 {
        f32::from_bits(self.processed_volume.load(Ordering::Acquire))
    }

    pub fn set_clipping_protection(&self, enabled: bool) {
        self.clipping_protection.store(enabled, Ordering::Release);
    }

    pub fn clipping_protection(&self) -> bool {
        self.clipping_protection.load(Ordering::Acquire)
    }

    pub fn take_packed_buffer(&self) -> Vec<u8> {
        self.packed_buffer_pool.lock().pop().unwrap_or_default()
    }

    pub fn recycle_packed_buffer(&self, mut buffer: Vec<u8>) {
        let max_bytes = MAX_PROCESSED_FRAMES_PER_CHUNK * usize::from(self.channels) * 4;
        if buffer.capacity() > max_bytes {
            return;
        }
        buffer.clear();
        let mut pool = self.packed_buffer_pool.lock();
        if pool.len() < OUTPUT_BUFFER_CAPACITY + 2 {
            pool.push(buffer);
        }
    }

    pub fn advance_consumed(&self, count: u64) {
        self.samples_consumed.fetch_add(count, Ordering::Relaxed);
    }

    pub fn set_consumed_samples(&self, count: u64) {
        let mut current = self.samples_consumed.load(Ordering::Relaxed);
        while count > current {
            match self.samples_consumed.compare_exchange_weak(
                current,
                count,
                Ordering::Release,
                Ordering::Relaxed,
            ) {
                Ok(_) => break,
                Err(actual) => current = actual,
            }
        }
    }

    pub fn samples_consumed_count(&self) -> u64 {
        self.samples_consumed.load(Ordering::Relaxed)
    }

    pub fn set_track_duration(&self, duration_secs: f64) {
        let micros = (duration_secs.max(0.0) * 1_000_000.0)
            .round()
            .clamp(0.0, u64::MAX as f64) as u64;
        self.track_duration_micros.store(micros, Ordering::Release);
    }

    pub fn track_duration(&self) -> f64 {
        self.track_duration_micros.load(Ordering::Acquire) as f64 / 1_000_000.0
    }

    pub fn track_transition_count(&self) -> u64 {
        self.track_transition_count.load(Ordering::Acquire)
    }

    pub fn track_boundary_generation(&self) -> u64 {
        self.track_boundary_generation.load(Ordering::Acquire)
    }

    pub fn commit_track_boundary(&self, source_sample_base: u64, boundary: ProcessedTrackBoundary) {
        self.track_base_samples
            .store(source_sample_base, Ordering::Release);
        self.track_duration_micros
            .store(boundary.duration_micros, Ordering::Release);
        self.track_boundary_generation
            .store(boundary.generation, Ordering::Release);
        self.track_transition_count.fetch_add(1, Ordering::AcqRel);
    }

    pub fn is_buffer_empty(&self) -> bool {
        self.output_buffer.lock().is_empty()
    }

    pub fn mark_all_consumed(&self) {
        if self.is_stopping.load(Ordering::Acquire) {
            return;
        }
        self.all_consumed.store(true, Ordering::Release);
    }

    pub fn is_stopping(&self) -> bool {
        self.is_stopping.load(Ordering::Acquire)
    }

    pub fn is_all_consumed(&self) -> bool {
        self.all_consumed.load(Ordering::Acquire)
    }

    pub fn mark_decode_failed(&self) {
        self.decode_failed.store(true, Ordering::Release);
    }

    pub fn is_decode_failed(&self) -> bool {
        self.decode_failed.load(Ordering::Acquire)
    }

    pub fn consumed_position(&self) -> f64 {
        let samples = self.samples_consumed.load(Ordering::Relaxed);
        let base = self.track_base_samples.load(Ordering::Acquire);
        samples.saturating_sub(base) as f64 / self.sample_rate as f64 / self.channels as f64
    }

    pub fn wait_for_space(&self) -> bool {
        let mut buffer = self.decoded_buffer.lock();
        while buffer.len() >= FRAME_BUFFER_CAPACITY
            && !self.is_stopping.load(Ordering::Acquire)
            && !self.output_eof.load(Ordering::Acquire)
        {
            self.decoded_condvar.wait(&mut buffer);
        }
        !self.is_stopping.load(Ordering::Acquire) && !self.output_eof.load(Ordering::Acquire)
    }

    pub fn push(&self, chunk: AudioChunk) {
        let max_samples = MAX_PROCESSED_FRAMES_PER_CHUNK * usize::from(self.channels);
        if chunk.player_samples.len() <= max_samples {
            self.push_one(chunk);
            return;
        }

        let total_samples = chunk.player_samples.len();
        let mut credited = 0_u64;
        let mut boundary = chunk.track_boundary;
        for (index, part) in chunk.player_samples.chunks(max_samples).enumerate() {
            let end = ((index + 1) * max_samples).min(total_samples);
            let next = (u128::from(chunk.source_sample_count) * end as u128 / total_samples as u128)
                as u64;
            let mut player_samples = self.take_player_buffer();
            player_samples.extend_from_slice(part);
            if !self.push_one(AudioChunk {
                player_samples,
                source_sample_count: next - credited,
                track_boundary: boundary.take(),
            }) {
                break;
            }
            credited = next;
        }
        self.recycle_player_buffer(chunk.player_samples);
    }

    fn push_one(&self, chunk: AudioChunk) -> bool {
        let mut buffer = self.decoded_buffer.lock();
        while buffer.len() >= FRAME_BUFFER_CAPACITY
            && !self.is_stopping.load(Ordering::Acquire)
            && !self.output_eof.load(Ordering::Acquire)
        {
            self.decoded_condvar.wait(&mut buffer);
        }
        if self.is_stopping.load(Ordering::Acquire) || self.output_eof.load(Ordering::Acquire) {
            self.recycle_player_buffer(chunk.player_samples);
            return false;
        }
        buffer.push_back(chunk);
        self.decoded_condvar.notify_one();
        true
    }

    pub fn pop_decoded(&self) -> Option<AudioChunk> {
        let mut buffer = self.decoded_buffer.lock();
        while buffer.is_empty()
            && !self.decode_eof.load(Ordering::Acquire)
            && !self.is_stopping.load(Ordering::Acquire)
            && !self.output_eof.load(Ordering::Acquire)
        {
            self.decoded_condvar.wait(&mut buffer);
        }
        let chunk = buffer.pop_front();
        if chunk.is_some() {
            self.decoded_condvar.notify_one();
        }
        chunk
    }

    pub fn push_output(&self, chunk: PreparedPcmChunk) {
        let mut buffer = self.output_buffer.lock();
        while buffer.len() >= OUTPUT_BUFFER_CAPACITY && !self.is_stopping.load(Ordering::Acquire) {
            self.output_condvar.wait(&mut buffer);
        }
        if self.is_stopping.load(Ordering::Acquire) {
            return;
        }
        buffer.push_back(chunk);
        self.output_condvar.notify_one();
    }

    pub fn try_pop(&self) -> PopResult {
        let mut buffer = self.output_buffer.lock();
        if let Some(chunk) = buffer.pop_front() {
            self.output_condvar.notify_one();
            return PopResult::Chunk(chunk);
        }
        if self.output_eof.load(Ordering::Acquire) || self.is_stopping.load(Ordering::Acquire) {
            PopResult::Finished
        } else {
            PopResult::Pending
        }
    }

    pub fn mark_eof(&self) {
        self.decode_eof.store(true, Ordering::Release);
        self.decoded_condvar.notify_all();
    }

    pub fn mark_output_eof(&self) {
        self.output_eof.store(true, Ordering::Release);
        self.decoded_condvar.notify_all();
        self.output_condvar.notify_all();
    }

    pub fn stop(&self) {
        self.is_stopping.store(true, Ordering::Release);
        if let Some(handle) = self.cancel_handle.lock().as_ref() {
            handle.cancel();
        }
        self.decoded_condvar.notify_all();
        self.output_condvar.notify_all();
    }

    pub fn drain_buffer(&self) {
        let mut decoded = self.decoded_buffer.lock();
        let decoded_chunks = std::mem::take(&mut *decoded);
        decoded.shrink_to_fit();
        drop(decoded);
        let mut output = self.output_buffer.lock();
        let output_chunks = std::mem::take(&mut *output);
        output.shrink_to_fit();
        drop(output);
        for chunk in decoded_chunks {
            self.recycle_player_buffer(chunk.player_samples);
        }
        for chunk in output_chunks {
            self.recycle_packed_buffer(chunk.bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_buffer_pools_are_bounded() {
        let shared = Shared::new(48_000, 2);

        for _ in 0..(BUFFER_POOL_CAPACITY + 20) {
            shared.recycle_player_buffer(Vec::with_capacity(16));
        }

        assert_eq!(shared.player_buffer_pool.lock().len(), BUFFER_POOL_CAPACITY);

        shared.recycle_player_buffer(Vec::with_capacity(MAX_PROCESSED_FRAMES_PER_CHUNK * 4 + 1));
        assert_eq!(shared.player_buffer_pool.lock().len(), BUFFER_POOL_CAPACITY);
        shared.recycle_packed_buffer(Vec::with_capacity(
            MAX_PROCESSED_FRAMES_PER_CHUNK * 2 * 4 + 1,
        ));
        assert!(shared.packed_buffer_pool.lock().is_empty());
    }

    #[test]
    fn oversized_decoded_frame_keeps_bounded_chunks_and_exact_source_count() {
        let shared = Shared::new(48_000, 2);
        let samples = MAX_PROCESSED_FRAMES_PER_CHUNK * 2 * 2 + 200;
        shared.push(AudioChunk {
            player_samples: vec![0.25; samples],
            source_sample_count: samples as u64,
            track_boundary: Some(ProcessedTrackBoundary {
                generation: 3,
                duration_micros: 1_000_000,
            }),
        });
        shared.mark_eof();
        let mut count = 0_u64;
        let mut chunks = 0;
        while let Some(chunk) = shared.pop_decoded() {
            assert!(chunk.player_samples.len() <= MAX_PROCESSED_FRAMES_PER_CHUNK * 2);
            assert_eq!(chunk.track_boundary.is_some(), chunks == 0);
            count += chunk.source_sample_count;
            chunks += 1;
        }
        assert_eq!(chunks, 3);
        assert_eq!(count, samples as u64);
    }

    #[test]
    fn processed_track_boundary_resets_visible_position_without_rewinding_total_consumed() {
        let shared = Shared::new(48_000, 2);
        shared.set_track_duration(5.0);
        shared.set_consumed_samples(96_000);
        assert!((shared.consumed_position() - 1.0).abs() < f64::EPSILON);

        shared.commit_track_boundary(
            96_000,
            ProcessedTrackBoundary {
                generation: 7,
                duration_micros: 3_000_000,
            },
        );
        assert_eq!(shared.samples_consumed_count(), 96_000);
        assert_eq!(shared.consumed_position(), 0.0);
        assert_eq!(shared.track_transition_count(), 1);
        assert_eq!(shared.track_boundary_generation(), 7);
        assert_eq!(shared.track_duration(), 3.0);
    }
}
