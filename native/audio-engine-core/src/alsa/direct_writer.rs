use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use alsa::pcm::State;
use anyhow::{bail, ensure, Context, Result};
use tracing::warn;

use super::direct_preparer::PackedPreparer;
use super::writer::AlsaFrameWriter;

pub(super) const SOURCE_POLL_INTERVAL: Duration = Duration::from_millis(1);
const DRAIN_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Clone, Copy)]
pub(super) enum DirectFormatKind {
    Pcm,
    Dsd,
}

impl DirectFormatKind {
    fn thread_name(self) -> &'static str {
        match self {
            Self::Pcm => "alsa-direct-pcm",
            Self::Dsd => "alsa-direct-dsd",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Pcm => "ALSA direct PCM",
            Self::Dsd => "ALSA Native DSD",
        }
    }

    fn source_label(self) -> &'static str {
        match self {
            Self::Pcm => "Direct PCM",
            Self::Dsd => "Native DSD",
        }
    }

    fn alsa_label(self) -> &'static str {
        match self {
            Self::Pcm => "ALSA",
            Self::Dsd => "ALSA Native DSD",
        }
    }

    fn frame_count_error(self) -> &'static str {
        match self {
            Self::Pcm => "ALSA write frame 数与 Direct block 不一致",
            Self::Dsd => "ALSA Native DSD write frame 数与 source block 不一致",
        }
    }
}

pub(super) enum WriterPoll<T> {
    Block(T),
    Pending,
    Finished,
    Failed,
    Stopped,
}

impl<T> WriterPoll<T> {
    pub(super) fn map<U>(self, map: impl FnOnce(T) -> U) -> WriterPoll<U> {
        match self {
            Self::Block(block) => WriterPoll::Block(map(block)),
            Self::Pending => WriterPoll::Pending,
            Self::Finished => WriterPoll::Finished,
            Self::Failed => WriterPoll::Failed,
            Self::Stopped => WriterPoll::Stopped,
        }
    }
}

pub(super) struct WriterBoundary {
    pub(super) duration_micros: u64,
    pub(super) generation: u64,
    pub(super) exact_integer: Option<bool>,
}

struct PendingBoundary {
    frame: u64,
    boundary: WriterBoundary,
}

pub(super) struct WriterBlock<'a> {
    pub(super) bytes: &'a [u8],
    pub(super) frames: usize,
    pub(super) boundary: Option<WriterBoundary>,
}

pub(super) trait DirectWriterInput {
    type Block;

    fn format(&self) -> DirectFormatKind;
    fn poll(&self) -> WriterPoll<Self::Block>;
    fn reset(&self);
    fn describe_block<'a>(&self, block: &'a Self::Block) -> Result<WriterBlock<'a>>;
}

struct DirectWriterState {
    submitted_frames: AtomicU64,
    played_frames: AtomicU64,
    track_base_frame: AtomicU64,
    duration_micros: AtomicU64,
    transition_count: AtomicU64,
    boundary_generation: AtomicU64,
    exact_integer: AtomicBool,
    playing: AtomicBool,
    finished: AtomicBool,
    source_failed: AtomicBool,
    output_failed: AtomicBool,
}

impl DirectWriterState {
    fn new(duration_secs: f64) -> Self {
        Self {
            submitted_frames: AtomicU64::new(0),
            played_frames: AtomicU64::new(0),
            track_base_frame: AtomicU64::new(0),
            duration_micros: AtomicU64::new(duration_to_micros(duration_secs)),
            transition_count: AtomicU64::new(0),
            boundary_generation: AtomicU64::new(0),
            exact_integer: AtomicBool::new(false),
            playing: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            source_failed: AtomicBool::new(false),
            output_failed: AtomicBool::new(false),
        }
    }

    fn reset_timeline(&self, duration_secs: f64) {
        self.submitted_frames.store(0, Ordering::Release);
        self.played_frames.store(0, Ordering::Release);
        self.track_base_frame.store(0, Ordering::Release);
        self.duration_micros
            .store(duration_to_micros(duration_secs), Ordering::Release);
        self.transition_count.store(0, Ordering::Release);
        self.boundary_generation.store(0, Ordering::Release);
        self.finished.store(false, Ordering::Release);
        self.source_failed.store(false, Ordering::Release);
        self.output_failed.store(false, Ordering::Release);
    }

    fn commit_boundary(&self, frame: u64, boundary: WriterBoundary) {
        self.track_base_frame.store(frame, Ordering::Release);
        self.duration_micros
            .store(boundary.duration_micros, Ordering::Release);
        self.boundary_generation
            .store(boundary.generation, Ordering::Release);
        if let Some(exact_integer) = boundary.exact_integer {
            self.exact_integer.store(exact_integer, Ordering::Release);
        }
        self.transition_count.fetch_add(1, Ordering::AcqRel);
    }
}

#[derive(Clone)]
pub struct AlsaDirectMonitor {
    state: Arc<DirectWriterState>,
    units_per_second: u32,
    units_per_frame: u8,
}

impl AlsaDirectMonitor {
    pub fn position(&self) -> f64 {
        let played = self.state.played_frames.load(Ordering::Acquire);
        let base = self.state.track_base_frame.load(Ordering::Acquire);
        played.saturating_sub(base) as f64 * f64::from(self.units_per_frame)
            / f64::from(self.units_per_second)
    }

    pub fn duration(&self) -> f64 {
        self.state.duration_micros.load(Ordering::Acquire) as f64 / 1_000_000.0
    }

    pub fn transition_count(&self) -> u64 {
        self.state.transition_count.load(Ordering::Acquire)
    }

    pub fn boundary_generation(&self) -> u64 {
        self.state.boundary_generation.load(Ordering::Acquire)
    }

    pub fn playing(&self) -> bool {
        self.state.playing.load(Ordering::Acquire)
    }

    pub fn finished(&self) -> bool {
        self.state.finished.load(Ordering::Acquire)
    }

    pub fn source_failed(&self) -> bool {
        self.state.source_failed.load(Ordering::Acquire)
    }

    pub fn output_failed(&self) -> bool {
        self.state.output_failed.load(Ordering::Acquire)
    }

    pub fn failed(&self) -> bool {
        self.source_failed() || self.output_failed()
    }
}

enum WriterCommand {
    Play(mpsc::SyncSender<Result<()>>),
    Pause(mpsc::SyncSender<Result<()>>),
    Reset {
        duration_secs: f64,
        response: mpsc::SyncSender<Result<()>>,
    },
    Stop,
}

pub(super) struct DirectWriter {
    format: DirectFormatKind,
    state: Arc<DirectWriterState>,
    cancel: Arc<AtomicBool>,
    command_tx: mpsc::Sender<WriterCommand>,
    worker: Option<JoinHandle<()>>,
}

impl DirectWriter {
    pub(super) fn spawn(
        duration_secs: f64,
        exact_integer: bool,
        cancel: Arc<AtomicBool>,
        input: impl DirectWriterInput + Send + 'static,
        open_writer: impl FnOnce() -> Result<AlsaFrameWriter> + Send + 'static,
    ) -> Result<Self> {
        let format = input.format();
        let state = Arc::new(DirectWriterState::new(duration_secs));
        state.exact_integer.store(exact_integer, Ordering::Release);
        let worker_state = Arc::clone(&state);
        let worker_cancel = Arc::clone(&cancel);
        let (command_tx, command_rx) = mpsc::channel();
        let worker = thread::Builder::new()
            .name(format.thread_name().into())
            .spawn(move || {
                crate::priority::boost_current_audio_thread(format.thread_name());
                let result = open_writer().and_then(|writer| {
                    run_writer(writer, input, &worker_state, &worker_cancel, command_rx)
                });
                if let Err(error) = result {
                    if !worker_cancel.load(Ordering::Acquire) {
                        let codec = match format {
                            DirectFormatKind::Pcm => "PCM",
                            DirectFormatKind::Dsd => "DSD",
                        };
                        warn!("ALSA direct {codec} writer failed: {error:#}");
                        // 保留 producer 已提交的源故障，避免误当成设备故障。
                        if !worker_state.source_failed.load(Ordering::Acquire) {
                            worker_state.output_failed.store(true, Ordering::Release);
                        }
                    }
                    worker_state.playing.store(false, Ordering::Release);
                }
            })
            .with_context(|| format!("启动 {} writer 失败", format.name()))?;
        Ok(Self {
            format,
            state,
            cancel,
            command_tx,
            worker: Some(worker),
        })
    }

    pub(super) fn monitor(&self, units_per_second: u32, units_per_frame: u8) -> AlsaDirectMonitor {
        AlsaDirectMonitor {
            state: Arc::clone(&self.state),
            units_per_second,
            units_per_frame,
        }
    }

    pub(super) fn exact_integer(&self) -> bool {
        self.state.exact_integer.load(Ordering::Acquire)
    }

    fn play(&self) -> Result<()> {
        self.request(WriterCommand::Play, "控制命令")
    }

    fn pause(&self) -> Result<()> {
        self.request(WriterCommand::Pause, "控制命令")
    }

    fn reset(&self, duration_secs: f64) -> Result<()> {
        self.request(
            |response| WriterCommand::Reset {
                duration_secs,
                response,
            },
            "reset",
        )
    }

    fn request(
        &self,
        command: impl FnOnce(mpsc::SyncSender<Result<()>>) -> WriterCommand,
        label: &str,
    ) -> Result<()> {
        let name = self.format.name();
        let (response_tx, response_rx) = mpsc::sync_channel(0);
        self.command_tx
            .send(command(response_tx))
            .with_context(|| format!("提交 {name} {label} 失败"))?;
        response_rx
            .recv()
            .with_context(|| format!("等待 {name} {label} 失败"))?
    }

    fn cancel(&self) {
        self.cancel.store(true, Ordering::Release);
    }

    fn stop(&mut self) {
        let _ = self.command_tx.send(WriterCommand::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

pub(super) struct DirectOutput {
    pub(super) writer: DirectWriter,
    pub(super) preparer: Option<PackedPreparer>,
}

impl DirectOutput {
    pub(super) fn play(&self) -> Result<()> {
        if let Some(preparer) = &self.preparer {
            preparer.play()?;
        }
        if let Err(error) = self.writer.play() {
            if let Some(preparer) = &self.preparer {
                let _ = preparer.pause();
            }
            return Err(error);
        }
        Ok(())
    }

    pub(super) fn pause(&self) -> Result<()> {
        self.writer.pause()?;
        if let Some(preparer) = &self.preparer {
            preparer.pause()?;
        }
        Ok(())
    }

    pub(super) fn reset(&self, duration_secs: f64) -> Result<()> {
        if let Some(preparer) = &self.preparer {
            preparer.reset()?;
        }
        self.writer.reset(duration_secs)
    }

    pub(super) fn stop(&mut self) {
        // 先唤醒 preparer，再等 writer 退出；此后才能释放音源。
        self.writer.cancel();
        if let Some(preparer) = &mut self.preparer {
            preparer.stop();
        }
        self.writer.stop();
    }
}

fn run_writer(
    mut writer: AlsaFrameWriter,
    input: impl DirectWriterInput,
    state: &DirectWriterState,
    cancel: &AtomicBool,
    command_rx: mpsc::Receiver<WriterCommand>,
) -> Result<()> {
    let label = input.format().alsa_label();
    let mut playing = false;
    let mut hardware_paused = false;
    let mut pending_boundaries = VecDeque::new();

    loop {
        if cancel.load(Ordering::Acquire) {
            let _ = writer.drop_stream();
            state.playing.store(false, Ordering::Release);
            return Ok(());
        }

        if !playing {
            let command = command_rx
                .recv()
                .with_context(|| format!("{label} writer 控制通道已关闭"))?;
            if handle_command(
                command,
                &mut writer,
                state,
                &mut playing,
                &mut hardware_paused,
                &mut pending_boundaries,
                &input,
                cancel,
            )? {
                return Ok(());
            }
            continue;
        }

        while let Ok(command) = command_rx.try_recv() {
            if handle_command(
                command,
                &mut writer,
                state,
                &mut playing,
                &mut hardware_paused,
                &mut pending_boundaries,
                &input,
                cancel,
            )? {
                return Ok(());
            }
            if !playing {
                break;
            }
        }
        if !playing {
            continue;
        }

        match input.poll() {
            WriterPoll::Block(block) => {
                let block = input.describe_block(&block)?;
                let submitted_before = state.submitted_frames.load(Ordering::Acquire);
                if let Some(boundary) = block.boundary {
                    pending_boundaries.push_back(PendingBoundary {
                        frame: submitted_before,
                        boundary,
                    });
                }
                let written = writer.write_all(block.bytes, || cancel.load(Ordering::Acquire))?;
                ensure!(
                    written == block.frames,
                    "{}",
                    input.format().frame_count_error()
                );
                state
                    .submitted_frames
                    .fetch_add(written as u64, Ordering::AcqRel);
                update_played(&writer, state, &mut pending_boundaries, label)?;
            }
            WriterPoll::Pending => {
                update_played(&writer, state, &mut pending_boundaries, label)?;
                thread::sleep(SOURCE_POLL_INTERVAL);
            }
            WriterPoll::Finished => {
                drain_stream(&writer, state, &mut pending_boundaries, cancel, true, label)?;
                state.finished.store(true, Ordering::Release);
                state.playing.store(false, Ordering::Release);
                playing = false;
            }
            WriterPoll::Failed => {
                state.source_failed.store(true, Ordering::Release);
                bail!("{} producer 失败", input.format().source_label());
            }
            WriterPoll::Stopped => return Ok(()),
        }
    }
}

fn handle_command(
    command: WriterCommand,
    writer: &mut AlsaFrameWriter,
    state: &DirectWriterState,
    playing: &mut bool,
    hardware_paused: &mut bool,
    pending_boundaries: &mut VecDeque<PendingBoundary>,
    input: &impl DirectWriterInput,
    cancel: &AtomicBool,
) -> Result<bool> {
    match command {
        WriterCommand::Play(response) => {
            let result = (|| {
                ensure!(
                    !state.source_failed.load(Ordering::Acquire)
                        && !state.output_failed.load(Ordering::Acquire),
                    "ALSA {} runtime 已失败",
                    input.format().source_label()
                );
                if *hardware_paused {
                    writer.pause(false)?;
                    *hardware_paused = false;
                }
                state.finished.store(false, Ordering::Release);
                state.playing.store(true, Ordering::Release);
                *playing = true;
                Ok(())
            })();
            let failed = result.is_err();
            let _ = response.send(result);
            if failed {
                state.output_failed.store(true, Ordering::Release);
                return Ok(true);
            }
        }
        WriterCommand::Pause(response) => {
            let result = if !*playing {
                Ok(())
            } else if writer.can_pause() && writer.state() == State::Running {
                writer.pause(true).map(|_| {
                    *hardware_paused = true;
                })
            } else if writer.can_pause() && writer.state() == State::Paused {
                *hardware_paused = true;
                Ok(())
            } else {
                drain_stream(
                    writer,
                    state,
                    pending_boundaries,
                    cancel,
                    false,
                    input.format().alsa_label(),
                )
                .and_then(|()| writer.prepare())
            };
            if result.is_ok() {
                *playing = false;
                state.playing.store(false, Ordering::Release);
            } else {
                state.output_failed.store(true, Ordering::Release);
            }
            let failed = result.is_err();
            let _ = response.send(result);
            if failed {
                return Ok(true);
            }
        }
        WriterCommand::Reset {
            duration_secs,
            response,
        } => {
            let result = (|| {
                ensure!(
                    !*playing,
                    "{} reset 要求先暂停",
                    input.format().alsa_label()
                );
                writer.drop_stream()?;
                writer.prepare()?;
                *hardware_paused = false;
                pending_boundaries.clear();
                input.reset();
                state.reset_timeline(duration_secs);
                Ok(())
            })();
            let failed = result.is_err();
            let _ = response.send(result);
            if failed {
                state.output_failed.store(true, Ordering::Release);
                return Ok(true);
            }
        }
        WriterCommand::Stop => {
            let _ = writer.drop_stream();
            state.playing.store(false, Ordering::Release);
            return Ok(true);
        }
    }
    Ok(false)
}

// 自然 EOF 的 XRUN 可能表示硬件已吃空最后一帧；暂停时仍按故障处理。
fn drain_stream(
    writer: &AlsaFrameWriter,
    state: &DirectWriterState,
    pending_boundaries: &mut VecDeque<PendingBoundary>,
    cancel: &AtomicBool,
    terminal_eof: bool,
    label: &str,
) -> Result<()> {
    let submitted = state.submitted_frames.load(Ordering::Acquire);
    let played = state.played_frames.load(Ordering::Acquire);
    if submitted <= played {
        return Ok(());
    }
    if writer.state() == State::Prepared {
        writer.start()?;
    }

    let deadline = Instant::now() + DRAIN_TIMEOUT;
    loop {
        ensure!(!cancel.load(Ordering::Acquire), "{label} drain 已取消");
        if terminal_eof && terminal_drain_state_is_complete(writer.state()) {
            complete_terminal_drain(state, pending_boundaries, submitted);
            return Ok(());
        }
        match writer.drain_once() {
            Ok(()) => {
                complete_terminal_drain(state, pending_boundaries, submitted);
                return Ok(());
            }
            Err(error) if terminal_eof && terminal_drain_xrun_is_complete(error.errno()) => {
                complete_terminal_drain(state, pending_boundaries, submitted);
                return Ok(());
            }
            Err(error) if matches!(error.errno(), libc::EAGAIN | libc::EINTR) => {
                // 非阻塞 drain 在曲末常先返回 EAGAIN；等待期间设备可能正好进入
                // XRUN。自然 EOF 不再读取 delay，避免把“最后一帧已播放完”误判成
                // 输出故障。暂停 drain 仍保持原来的严格 XRUN 处理。
                if !terminal_eof {
                    update_played(writer, state, pending_boundaries, label)?;
                }
                ensure!(Instant::now() < deadline, "{label} drain 超时");
                match writer.wait(100) {
                    Ok(_) => {}
                    Err(_error)
                        if terminal_eof && terminal_drain_state_is_complete(writer.state()) =>
                    {
                        complete_terminal_drain(state, pending_boundaries, submitted);
                        return Ok(());
                    }
                    Err(error) => return Err(error),
                }
            }
            Err(error) => return Err(anyhow::anyhow!(error).context(format!("{label} drain 失败"))),
        }
    }
}

fn terminal_drain_xrun_is_complete(errno: i32) -> bool {
    errno == libc::EPIPE
}

fn terminal_drain_state_is_complete(state: State) -> bool {
    matches!(state, State::Setup | State::XRun)
}

fn complete_terminal_drain(
    state: &DirectWriterState,
    pending_boundaries: &mut VecDeque<PendingBoundary>,
    submitted: u64,
) {
    state.played_frames.store(submitted, Ordering::Release);
    commit_boundaries(state, pending_boundaries, submitted);
}

fn update_played(
    writer: &AlsaFrameWriter,
    state: &DirectWriterState,
    pending_boundaries: &mut VecDeque<PendingBoundary>,
    label: &str,
) -> Result<()> {
    let submitted = state.submitted_frames.load(Ordering::Acquire);
    let played = match writer.state() {
        State::Prepared | State::Setup | State::Open => state.played_frames.load(Ordering::Acquire),
        State::XRun => bail!("{label} XRUN"),
        _ => played_from_delay(submitted, writer.delay()?),
    };
    let previous = state.played_frames.load(Ordering::Acquire);
    let played = played.max(previous).min(submitted);
    state.played_frames.store(played, Ordering::Release);
    commit_boundaries(state, pending_boundaries, played);
    Ok(())
}

fn commit_boundaries(
    state: &DirectWriterState,
    pending: &mut VecDeque<PendingBoundary>,
    played_frames: u64,
) {
    while pending
        .front()
        .is_some_and(|boundary| boundary.frame <= played_frames)
    {
        let boundary = pending.pop_front().expect("front 已确认存在");
        state.commit_boundary(boundary.frame, boundary.boundary);
    }
}

fn played_from_delay(submitted_frames: u64, delay_frames: alsa::pcm::Frames) -> u64 {
    let delay = u64::try_from(delay_frames.max(0)).unwrap_or(u64::MAX);
    submitted_frames.saturating_sub(delay)
}

fn duration_to_micros(duration_secs: f64) -> u64 {
    (duration_secs.max(0.0) * 1_000_000.0)
        .round()
        .clamp(0.0, u64::MAX as f64) as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dsd_position_uses_logical_bits_not_alsa_frame_rate_label() {
        let state = Arc::new(DirectWriterState::new(1.0));
        state.played_frames.store(88_200, Ordering::Release);
        let monitor = AlsaDirectMonitor {
            state,
            units_per_second: 2_822_400,
            units_per_frame: 32,
        };
        assert!((monitor.position() - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn terminal_eof_accepts_only_xrun_as_completed_drain() {
        assert!(terminal_drain_xrun_is_complete(libc::EPIPE));
        assert!(!terminal_drain_xrun_is_complete(libc::ESTRPIPE));
        assert!(!terminal_drain_xrun_is_complete(libc::EIO));
    }

    #[test]
    fn terminal_eof_accepts_setup_or_xrun_as_completed_state() {
        assert!(terminal_drain_state_is_complete(State::Setup));
        assert!(terminal_drain_state_is_complete(State::XRun));
        assert!(!terminal_drain_state_is_complete(State::Prepared));
        assert!(!terminal_drain_state_is_complete(State::Running));
        assert!(!terminal_drain_state_is_complete(State::Suspended));
    }

    #[test]
    fn played_frames_are_submitted_minus_nonnegative_delay() {
        assert_eq!(played_from_delay(1_000, 250), 750);
        assert_eq!(played_from_delay(1_000, -10), 1_000);
        assert_eq!(played_from_delay(100, 500), 0);
    }

    #[test]
    fn monitor_keeps_source_and_output_failures_distinct() {
        let state = Arc::new(DirectWriterState::new(1.0));
        let monitor = AlsaDirectMonitor {
            state: Arc::clone(&state),
            units_per_second: 48_000,
            units_per_frame: 1,
        };
        assert!(!monitor.failed());

        state.source_failed.store(true, Ordering::Release);
        assert!(monitor.source_failed());
        assert!(!monitor.output_failed());

        state.source_failed.store(false, Ordering::Release);
        state.output_failed.store(true, Ordering::Release);
        assert!(!monitor.source_failed());
        assert!(monitor.output_failed());
    }

    #[test]
    fn boundary_commits_only_after_played_position_reaches_it() {
        let state = DirectWriterState::new(1.0);
        state.exact_integer.store(true, Ordering::Release);
        let mut pending = VecDeque::from([PendingBoundary {
            frame: 480,
            boundary: WriterBoundary {
                duration_micros: 2_000_000,
                generation: 7,
                exact_integer: Some(false),
            },
        }]);
        commit_boundaries(&state, &mut pending, 479);
        assert_eq!(state.transition_count.load(Ordering::Acquire), 0);
        assert!(state.exact_integer.load(Ordering::Acquire));
        commit_boundaries(&state, &mut pending, 480);
        assert_eq!(state.transition_count.load(Ordering::Acquire), 1);
        assert_eq!(state.track_base_frame.load(Ordering::Acquire), 480);
        assert_eq!(state.boundary_generation.load(Ordering::Acquire), 7);
        assert_eq!(state.duration_micros.load(Ordering::Acquire), 2_000_000);
        assert!(!state.exact_integer.load(Ordering::Acquire));
    }

    #[test]
    fn boundary_commits_only_after_dac_side_frame_position_reaches_it() {
        let state = DirectWriterState::new(1.0);
        let mut pending = VecDeque::from([PendingBoundary {
            frame: 100,
            boundary: WriterBoundary {
                duration_micros: 2_000_000,
                generation: 11,
                exact_integer: None,
            },
        }]);
        commit_boundaries(&state, &mut pending, 99);
        assert_eq!(state.transition_count.load(Ordering::Acquire), 0);
        commit_boundaries(&state, &mut pending, 100);
        assert_eq!(state.transition_count.load(Ordering::Acquire), 1);
        assert_eq!(state.track_base_frame.load(Ordering::Acquire), 100);
        assert_eq!(state.boundary_generation.load(Ordering::Acquire), 11);
    }
}
