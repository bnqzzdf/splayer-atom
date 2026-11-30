
use std::f32::consts::PI;

pub const EQ_FREQUENCIES: [f32; EQ_BAND_COUNT] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];

pub const EQ_Q: f32 = 1.4;

pub const EQ_BAND_COUNT: usize = 10;

const BAND_GAIN_LIMIT_DB: f32 = 15.0;

const PREAMP_LIMIT_DB: f32 = 12.0;

fn db_to_linear(db: f32) -> f32 {
    10.0_f32.powf(db / 20.0)
}

#[derive(Clone, Copy, Debug)]
struct BiquadFilter {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl BiquadFilter {
    fn passthrough() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn set_peaking(&mut self, freq: f32, sample_rate: f32, q: f32, gain_db: f32) {
        if gain_db.abs() < 1e-3 {
            self.b0 = 1.0;
            self.b1 = 0.0;
            self.b2 = 0.0;
            self.a1 = 0.0;
            self.a2 = 0.0;
            return;
        }
        let amp = 10.0_f32.powf(gain_db / 40.0);
        let omega = 2.0 * PI * freq / sample_rate;
        let sin_omega = omega.sin();
        let cos_omega = omega.cos();
        let alpha = sin_omega / (2.0 * q);

        let b0 = 1.0 + alpha * amp;
        let b1 = -2.0 * cos_omega;
        let b2 = 1.0 - alpha * amp;
        let a0 = 1.0 + alpha / amp;
        let a1 = -2.0 * cos_omega;
        let a2 = 1.0 - alpha / amp;

        let inv_a0 = 1.0 / a0;
        self.b0 = b0 * inv_a0;
        self.b1 = b1 * inv_a0;
        self.b2 = b2 * inv_a0;
        self.a1 = a1 * inv_a0;
        self.a2 = a2 * inv_a0;
    }

    #[inline]
    fn process_sample(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }

    fn reset_state(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

pub struct Equalizer {
    filters: Vec<[BiquadFilter; EQ_BAND_COUNT]>,
    sample_rate: f32,
    band_gains_db: [f32; EQ_BAND_COUNT],
    preamp_linear: f32,
    enabled: bool,
}

impl Equalizer {
    pub fn new(sample_rate: u32, channels: u16) -> Self {
        Self {
            filters: vec![[BiquadFilter::passthrough(); EQ_BAND_COUNT]; usize::from(channels)],
            sample_rate: sample_rate as f32,
            band_gains_db: [0.0; EQ_BAND_COUNT],
            preamp_linear: 1.0,
            enabled: false,
        }
    }

    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    pub fn set_output_format(&mut self, sample_rate: u32, channels: u16) {
        let rate = sample_rate as f32;
        let channels = usize::from(channels);
        let rate_changed = (self.sample_rate - rate).abs() >= f32::EPSILON;
        let channels_changed = self.filters.len() != channels;
        if !rate_changed && !channels_changed {
            return;
        }
        self.sample_rate = rate;
        if channels_changed {
            self.filters = vec![[BiquadFilter::passthrough(); EQ_BAND_COUNT]; channels];
        }
        self.recompute_coefficients();
    }

    pub fn enabled(&self) -> bool {
        self.enabled
    }

    pub fn set_band_gains(&mut self, gains_db: &[f32]) {
        for (i, gain) in gains_db.iter().take(EQ_BAND_COUNT).enumerate() {
            let v = if gain.is_finite() { *gain } else { 0.0 };
            self.band_gains_db[i] = v.clamp(-BAND_GAIN_LIMIT_DB, BAND_GAIN_LIMIT_DB);
        }
        self.recompute_coefficients();
    }

    pub fn set_preamp_db(&mut self, db: f32) {
        let v = if db.is_finite() { db } else { 0.0 };
        let clamped = v.clamp(-PREAMP_LIMIT_DB, PREAMP_LIMIT_DB);
        self.preamp_linear = db_to_linear(clamped);
    }

    pub fn reset_state(&mut self) {
        for channel in self.filters.iter_mut() {
            for filter in channel.iter_mut() {
                filter.reset_state();
            }
        }
    }

    fn recompute_coefficients(&mut self) {
        for channel in self.filters.iter_mut() {
            for (i, filter) in channel.iter_mut().enumerate() {
                filter.set_peaking(
                    EQ_FREQUENCIES[i],
                    self.sample_rate,
                    EQ_Q,
                    self.band_gains_db[i],
                );
            }
        }
    }

    pub fn process_interleaved(&mut self, samples: &mut [f32]) {
        let channels = self.filters.len();
        if !self.enabled || channels == 0 {
            return;
        }
        let preamp = self.preamp_linear;
        for frame in samples.chunks_exact_mut(channels) {
            for (channel, sample) in frame.iter_mut().enumerate() {
                let mut value = *sample * preamp;
                for band in 0..EQ_BAND_COUNT {
                    value = self.filters[channel][band].process_sample(value);
                }
                *sample = value;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn processes_every_output_channel_independently() {
        let mut equalizer = Equalizer::new(48_000, 6);
        equalizer.set_enabled(true);
        equalizer.set_preamp_db(6.0);
        let mut samples = vec![0.1, -0.2, 0.3, -0.4, 0.5, -0.6];

        equalizer.process_interleaved(&mut samples);

        for (actual, original) in samples.iter().zip([0.1_f32, -0.2, 0.3, -0.4, 0.5, -0.6]) {
            assert!(actual.abs() > original.abs());
        }
    }

    #[test]
    fn rebuilds_filters_when_output_channel_count_changes() {
        let mut equalizer = Equalizer::new(48_000, 2);
        equalizer.set_output_format(96_000, 8);

        assert_eq!(equalizer.filters.len(), 8);
        assert_eq!(equalizer.sample_rate, 96_000.0);
    }
}
