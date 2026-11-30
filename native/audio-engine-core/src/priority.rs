
use std::sync::atomic::{AtomicBool, Ordering};

use tracing::{debug, info, warn};

const OUTPUT_RT_PRIORITY: i32 = 70;

static FAILURE_REPORTED: AtomicBool = AtomicBool::new(false);

fn priority_for_limit(limit: libc::rlim_t) -> i32 {
    if limit == 0 || limit >= OUTPUT_RT_PRIORITY as libc::rlim_t {
        OUTPUT_RT_PRIORITY
    } else {
        limit as i32
    }
}

fn target_priority() -> i32 {
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    if unsafe { libc::getrlimit(libc::RLIMIT_RTPRIO, &mut limit) } != 0 {
        return OUTPUT_RT_PRIORITY;
    }
    priority_for_limit(limit.rlim_cur)
}

pub fn boost_current_audio_thread(name: &str) {
    let priority = target_priority();
    let param = libc::sched_param {
        sched_priority: priority,
    };
    let code = unsafe {
        libc::sched_setscheduler(0, libc::SCHED_FIFO | libc::SCHED_RESET_ON_FORK, &param)
    };
    if code == 0 {
        info!(thread = name, priority, "音频输出线程已切换为 SCHED_FIFO");
        return;
    }
    let error = std::io::Error::last_os_error();
    if FAILURE_REPORTED.swap(true, Ordering::Relaxed) {
        debug!(thread = name, priority, %error, "音频输出线程切换 SCHED_FIFO 失败");
    } else {
        warn!(
            thread = name,
            priority,
            %error,
            "音频输出线程切换 SCHED_FIFO 失败，按普通优先级继续；可为服务配置 LimitRTPRIO"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn priority_is_clamped_by_rtprio_soft_limit() {
        assert_eq!(priority_for_limit(0), OUTPUT_RT_PRIORITY);
        assert_eq!(priority_for_limit(40), 40);
        assert_eq!(priority_for_limit(95), OUTPUT_RT_PRIORITY);
        assert_eq!(priority_for_limit(libc::RLIM_INFINITY), OUTPUT_RT_PRIORITY);
    }
}
