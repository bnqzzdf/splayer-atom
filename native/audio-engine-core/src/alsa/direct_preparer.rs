use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use anyhow::{Context, Result};

use super::direct_writer::{DirectFormatKind, WriterPoll, SOURCE_POLL_INTERVAL};

const PACK_QUEUE_DEPTH: usize = 4;

enum PreparerCommand {
    Play(mpsc::SyncSender<()>),
    Pause(mpsc::SyncSender<()>),
    Reset(mpsc::SyncSender<()>),
    Stop,
}

pub(super) struct PackedBlock<B> {
    pub(super) data: Option<Vec<u8>>,
    pub(super) frames: usize,
    pub(super) boundary: Option<B>,
    pub(super) recycle_tx: mpsc::SyncSender<Vec<u8>>,
}

impl<B> PackedBlock<B> {
    pub(super) fn data(&self) -> &[u8] {
        self.data.as_deref().unwrap_or_default()
    }
}

impl<B> Drop for PackedBlock<B> {
    fn drop(&mut self) {
        if let Some(mut data) = self.data.take() {
            data.clear();
            let _ = self.recycle_tx.try_send(data);
        }
    }
}

pub(super) struct PackedPreparer {
    label: &'static str,
    command_tx: mpsc::Sender<PreparerCommand>,
    worker: Option<JoinHandle<()>>,
}

impl PackedPreparer {
    pub(super) fn spawn<L, B: Send + 'static>(
        format: DirectFormatKind,
        cancel: Arc<AtomicBool>,
        poll: impl Fn() -> WriterPoll<L> + Send + 'static,
        pack: impl Fn(L, &mpsc::SyncSender<Vec<u8>>, &mpsc::Receiver<Vec<u8>>) -> Result<PackedBlock<B>>
            + Send
            + 'static,
    ) -> Result<(Self, mpsc::Receiver<WriterPoll<PackedBlock<B>>>)> {
        let (name, label) = match format {
            DirectFormatKind::Pcm => ("alsa-pcm-prepare", "ALSA PCM"),
            DirectFormatKind::Dsd => ("alsa-dsd-prepare", "ALSA Native DSD"),
        };
        let (command_tx, command_rx) = mpsc::channel();
        let (ready_tx, ready_rx) = mpsc::sync_channel(PACK_QUEUE_DEPTH);
        let (recycle_tx, recycle_rx) = mpsc::sync_channel(PACK_QUEUE_DEPTH + 1);

        let worker = thread::Builder::new()
            .name(name.into())
            .spawn(move || {
                run_packed_preparer(
                    poll, pack, &cancel, command_rx, ready_tx, recycle_tx, recycle_rx,
                );
            })
            .with_context(|| format!("启动 {label} preparer 失败"))?;
        Ok((
            Self {
                label,
                command_tx,
                worker: Some(worker),
            },
            ready_rx,
        ))
    }

    pub(super) fn play(&self) -> Result<()> {
        self.request(PreparerCommand::Play)
    }

    pub(super) fn pause(&self) -> Result<()> {
        self.request(PreparerCommand::Pause)
    }

    pub(super) fn reset(&self) -> Result<()> {
        self.request(PreparerCommand::Reset)
    }

    fn request(&self, command: impl FnOnce(mpsc::SyncSender<()>) -> PreparerCommand) -> Result<()> {
        let (response_tx, response_rx) = mpsc::sync_channel(0);
        self.command_tx
            .send(command(response_tx))
            .with_context(|| format!("提交 {} preparer 命令失败", self.label))?;
        response_rx
            .recv()
            .with_context(|| format!("等待 {} preparer 命令失败", self.label))?;
        Ok(())
    }

    pub(super) fn stop(&mut self) {
        let _ = self.command_tx.send(PreparerCommand::Stop);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

impl Drop for PackedPreparer {
    fn drop(&mut self) {
        self.stop();
    }
}

pub(super) enum DirectInput<C, B> {
    Direct(C),
    Packed(mpsc::Receiver<WriterPoll<PackedBlock<B>>>),
}

pub(super) enum InputBlock<L, B> {
    Direct(L),
    Packed(PackedBlock<B>),
}

impl<C, B> DirectInput<C, B> {
    pub(super) fn poll<L>(
        &self,
        read_direct: impl FnOnce(&C) -> WriterPoll<L>,
    ) -> WriterPoll<InputBlock<L, B>> {
        match self {
            Self::Direct(consumer) => read_direct(consumer).map(InputBlock::Direct),
            Self::Packed(receiver) => match receiver.try_recv() {
                Ok(event) => event.map(InputBlock::Packed),
                Err(mpsc::TryRecvError::Empty) => WriterPoll::Pending,
                Err(mpsc::TryRecvError::Disconnected) => WriterPoll::Failed,
            },
        }
    }

    pub(super) fn reset(&self) {
        if let Self::Packed(receiver) = self {
            while receiver.try_recv().is_ok() {}
        }
    }
}

fn run_packed_preparer<L, B>(
    poll: impl Fn() -> WriterPoll<L>,
    pack: impl Fn(L, &mpsc::SyncSender<Vec<u8>>, &mpsc::Receiver<Vec<u8>>) -> Result<PackedBlock<B>>,
    cancel: &AtomicBool,
    command_rx: mpsc::Receiver<PreparerCommand>,
    ready_tx: mpsc::SyncSender<WriterPoll<PackedBlock<B>>>,
    recycle_tx: mpsc::SyncSender<Vec<u8>>,
    recycle_rx: mpsc::Receiver<Vec<u8>>,
) {
    let mut active = false;
    let mut pending = None;
    loop {
        if cancel.load(Ordering::Acquire) {
            let _ = ready_tx.try_send(WriterPoll::Stopped);
            return;
        }

        while let Ok(command) = command_rx.try_recv() {
            if apply_preparer_command(command, &mut active, &mut pending) {
                return;
            }
        }

        if !active {
            match command_rx.recv_timeout(Duration::from_millis(20)) {
                Ok(command) => {
                    if apply_preparer_command(command, &mut active, &mut pending) {
                        return;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
            continue;
        }

        if let Some(event) = pending.take() {
            let terminal = matches!(
                &event,
                WriterPoll::Finished | WriterPoll::Failed | WriterPoll::Stopped
            );
            match ready_tx.try_send(event) {
                Ok(()) => {
                    if terminal {
                        active = false;
                    }
                }
                Err(mpsc::TrySendError::Full(event)) => {
                    pending = Some(event);
                    thread::sleep(SOURCE_POLL_INTERVAL);
                }
                Err(mpsc::TrySendError::Disconnected(_)) => return,
            }
            continue;
        }

        pending = match poll() {
            WriterPoll::Block(lease) => match pack(lease, &recycle_tx, &recycle_rx) {
                Ok(value) => Some(WriterPoll::Block(value)),
                Err(_) => Some(WriterPoll::Failed),
            },
            WriterPoll::Pending => {
                thread::sleep(SOURCE_POLL_INTERVAL);
                None
            }
            WriterPoll::Finished => Some(WriterPoll::Finished),
            WriterPoll::Failed => Some(WriterPoll::Failed),
            WriterPoll::Stopped => Some(WriterPoll::Stopped),
        };
    }
}

fn apply_preparer_command<T>(
    command: PreparerCommand,
    active: &mut bool,
    pending: &mut Option<WriterPoll<T>>,
) -> bool {
    match command {
        PreparerCommand::Play(response) => {
            *active = true;
            let _ = response.send(());
            false
        }
        PreparerCommand::Pause(response) => {
            *active = false;
            let _ = response.send(());
            false
        }
        PreparerCommand::Reset(response) => {
            *active = false;
            *pending = None;
            let _ = response.send(());
            false
        }
        PreparerCommand::Stop => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preparer_pause_preserves_pending_but_reset_discards_it() {
        let mut active = true;
        let mut pending = Some(WriterPoll::<()>::Finished);
        let (pause_tx, pause_rx) = mpsc::sync_channel(0);
        let waiter = std::thread::spawn(move || pause_rx.recv().unwrap());
        assert!(!apply_preparer_command(
            PreparerCommand::Pause(pause_tx),
            &mut active,
            &mut pending,
        ));
        waiter.join().unwrap();
        assert!(!active);
        assert!(matches!(pending, Some(WriterPoll::Finished)));

        let (reset_tx, reset_rx) = mpsc::sync_channel(0);
        let waiter = std::thread::spawn(move || reset_rx.recv().unwrap());
        assert!(!apply_preparer_command(
            PreparerCommand::Reset(reset_tx),
            &mut active,
            &mut pending,
        ));
        waiter.join().unwrap();
        assert!(pending.is_none());
    }
}
