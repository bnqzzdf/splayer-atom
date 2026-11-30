
const TARGET_RMS: f32 = 0.2;

const WINDOW_DURATION_SECS: f32 = 0.4;

const INITIAL_WINDOW_DURATION_SECS: f32 = 0.1;

const INITIAL_SMOOTHING: f32 = 0.4;

const NORMAL_SMOOTHING: f32 = 0.08;

const MAX_GAIN: f32 = 3.0;

const MIN_GAIN: f32 = 0.1;

const PEAK_HEADROOM: f32 = 0.95;

const INITIAL_WINDOWS: u32 = 3;

pub struct LoudnessAnalyzer {
    window_size: usize,
    initial_window_size: usize,
    sum_squares: f64,
    sample_count: usize,
    current_gain: f32,
    has_replay_gain: bool,
    windows_completed: u32,
}

impl LoudnessAnalyzer {
    pub fn new(sample_rate: u32, channels: u16) -> Self {
        let samples_per_sec = sample_rate as f32 * channels as f32;
        Self {
            window_size: (samples_per_sec * WINDOW_DURATION_SECS) as usize,
            initial_window_size: (samples_per_sec * INITIAL_WINDOW_DURATION_SECS) as usize,
            sum_squares: 0.0,
            sample_count: 0,
            current_gain: 1.0,
            has_replay_gain: false,
            windows_completed: 0,
        }
    }

    pub fn set_has_replay_gain(&mut self, has: bool) {
        self.has_replay_gain = has;
    }

    pub fn process(&mut self, samples: &[f32]) -> f32 {
        if self.has_replay_gain {
            return 1.0;
        }

        let mut peak = 0.0_f32;
        for &sample in samples {
            peak = peak.max(sample.abs());
            self.sum_squares += (sample as f64) * (sample as f64);
            self.sample_count += 1;
        }

        let is_initial = self.windows_completed < INITIAL_WINDOWS;
        let window = if is_initial {
            self.initial_window_size
        } else {
            self.window_size
        };
        let smoothing = if is_initial {
            INITIAL_SMOOTHING
        } else {
            NORMAL_SMOOTHING
        };

        if self.sample_count >= window {
            let rms = (self.sum_squares / self.sample_count as f64).sqrt() as f32;

            if rms > 1e-6 {
                let target_gain = (TARGET_RMS / rms).clamp(MIN_GAIN, MAX_GAIN);
                self.current_gain += smoothing * (target_gain - self.current_gain);
            }

            self.sum_squares = 0.0;
            self.sample_count = 0;
            self.windows_completed = self.windows_completed.saturating_add(1);
        }

        if peak > 1e-6 {
            self.current_gain = self.current_gain.min(PEAK_HEADROOM / peak);
        }

        self.current_gain
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drops_gain_before_loud_transient_clips() {
        let mut analyzer = LoudnessAnalyzer::new(48000, 2);

        let initial_quiet = vec![0.04; 4800 * 2];
        for _ in 0..3 {
            analyzer.process(&initial_quiet);
        }
        let normal_quiet = vec![0.04; 19200 * 2];
        analyzer.process(&normal_quiet);

        let loud = vec![0.8; 960 * 2];
        let gain = analyzer.process(&loud);

        assert!(gain * 0.8 <= 0.95);
    }
}
