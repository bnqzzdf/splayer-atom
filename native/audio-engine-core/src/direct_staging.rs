use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use anyhow::Result;

pub(super) struct DirectStaging<T> {
    epoch: AtomicU64,
    candidate: Mutex<Option<(u64, T)>>,
}

impl<T> DirectStaging<T> {
    pub(super) fn new() -> Self {
        Self {
            epoch: AtomicU64::new(0),
            candidate: Mutex::new(None),
        }
    }

    pub(super) fn stage(&self, prepare: impl FnOnce() -> Result<T>) -> Result<bool> {
        let epoch = self.epoch.fetch_add(1, Ordering::AcqRel).wrapping_add(1);
        let candidate = prepare()?;
        if self.epoch.load(Ordering::Acquire) != epoch {
            return Ok(false);
        }
        let previous = {
            let mut slot = self
                .candidate
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if self.epoch.load(Ordering::Acquire) != epoch {
                return Ok(false);
            }
            slot.replace((epoch, candidate))
        };
        drop(previous);
        Ok(true)
    }

    pub(super) fn cancel(&self) {
        self.epoch.fetch_add(1, Ordering::AcqRel);
        let previous = self
            .candidate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        drop(previous);
    }

    pub(super) fn take_current(&self) -> Option<(u64, T)> {
        let epoch = self.epoch.load(Ordering::Acquire);
        let entry = self
            .candidate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        match entry {
            Some((entry_epoch, candidate)) if entry_epoch == epoch => {
                Some((entry_epoch, candidate))
            }
            _ => None,
        }
    }

    pub(super) fn restore(&self, entry: (u64, T)) {
        if self.epoch.load(Ordering::Acquire) != entry.0 {
            return;
        }
        let mut slot = self
            .candidate
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.epoch.load(Ordering::Acquire) == entry.0 && slot.is_none() {
            *slot = Some(entry);
        }
    }
}
