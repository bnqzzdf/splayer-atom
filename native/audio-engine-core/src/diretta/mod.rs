#[cfg(feature = "diretta")]
use std::path::Path;

#[cfg(feature = "diretta")]
use anyhow::anyhow;
use anyhow::Result;

#[cfg(feature = "diretta")]
use crate::direct_dsd::DirectDsdFormat;
#[cfg(feature = "diretta")]
use crate::direct_pcm::DirectPcmFormat;

#[cfg(feature = "diretta")]
const _: bool = diretta_sys::LINKED;

pub const DEVICE_PREFIX: &str = "diretta:";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirettaDevice {
    pub id: String,
    pub name: String,
    pub interface_name: Option<String>,
}

pub fn selector_target(selector: &str) -> Option<&str> {
    selector
        .strip_prefix(DEVICE_PREFIX)
        .filter(|value| !value.is_empty())
}

pub fn selector_for(target_id: &str) -> String {
    format!("{DEVICE_PREFIX}{target_id}")
}

#[cfg(feature = "diretta")]
mod imp {
    use std::ffi::{c_char, c_void, CStr, CString};
    use std::ptr::NonNull;

    use super::*;
    use crate::direct_dsd::{
        direct_dsd_release_block, diretta_dsd_next_block, DirectDsdBitOrder, DirectDsdMonitor,
        DirectDsdSource, DirectDsdStageHandle,
    };
    use crate::direct_pcm::{
        direct_pcm_release_block, diretta_pcm_next_block, DirectPcmMonitor, DirectPcmSource,
        DirectPcmStageHandle,
    };

    use crate::direct_storage::change_diretta_block_ref;

    const TEXT_CAPACITY: usize = 256;
    const MAX_SCAN_DEVICES: usize = 32;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct RawDevice {
        id: [c_char; TEXT_CAPACITY],
        name: [c_char; TEXT_CAPACITY],
    }

    impl Default for RawDevice {
        fn default() -> Self {
            Self {
                id: [0; TEXT_CAPACITY],
                name: [0; TEXT_CAPACITY],
            }
        }
    }

    type NextBlockCallback = unsafe extern "C" fn(
        context: *mut c_void,
        data: *mut *const u8,
        len: *mut usize,
        token: *mut *const c_void,
    ) -> bool;
    type ReleaseBlockCallback = unsafe extern "C" fn(context: *mut c_void);
    type ChangeBlockRef = unsafe extern "C" fn(token: *const c_void, retain: bool);

    unsafe extern "C" {
        fn atom_diretta_last_error() -> *const c_char;
        fn atom_diretta_scan(devices: *mut RawDevice, capacity: usize) -> usize;
        fn atom_diretta_open_direct(
            target_id: *const c_char,
            sample_rate: u32,
            channels: u16,
            storage_bits: u8,
            wire_storage_bits: *mut u8,
            source_context: *mut c_void,
            next_block: NextBlockCallback,
            release_block: ReleaseBlockCallback,
            change_ref: ChangeBlockRef,
        ) -> *mut c_void;
        fn atom_diretta_open_dsd_direct(
            target_id: *const c_char,
            bit_rate: u32,
            channels: u16,
            source_lsb_first: bool,
            wire_lsb_first: *mut bool,
            source_context: *mut c_void,
            next_block: NextBlockCallback,
            release_block: ReleaseBlockCallback,
            change_ref: ChangeBlockRef,
        ) -> *mut c_void;
        fn atom_diretta_play(handle: *mut c_void) -> bool;
        fn atom_diretta_pause(handle: *mut c_void) -> bool;
        fn atom_diretta_close(handle: *mut c_void);
    }

    fn last_error(fallback: &str) -> anyhow::Error {
        let message = unsafe {
            let ptr = atom_diretta_last_error();
            if ptr.is_null() {
                None
            } else {
                CStr::from_ptr(ptr)
                    .to_str()
                    .ok()
                    .filter(|value| !value.is_empty())
            }
        };
        anyhow!(message.unwrap_or(fallback).to_owned())
    }

    fn raw_text(value: &[c_char; TEXT_CAPACITY]) -> String {
        unsafe { CStr::from_ptr(value.as_ptr()) }
            .to_string_lossy()
            .into_owned()
    }

    fn interface_name(target_id: &str) -> Option<String> {
        let scope = target_id.split('%').nth(1)?.split(',').next()?;
        let index = scope.parse::<libc::c_uint>().ok()?;
        let mut buffer = [0 as c_char; libc::IFNAMSIZ];
        let ptr = unsafe { libc::if_indextoname(index, buffer.as_mut_ptr()) };
        if ptr.is_null() {
            return None;
        }
        unsafe { CStr::from_ptr(ptr) }
            .to_str()
            .ok()
            .filter(|name| !name.is_empty())
            .map(ToOwned::to_owned)
    }

    pub fn scan_devices() -> Result<Vec<DirettaDevice>> {
        let mut raw = vec![RawDevice::default(); MAX_SCAN_DEVICES];
        let discovered = unsafe { atom_diretta_scan(raw.as_mut_ptr(), raw.len()) };
        if discovered == 0 {
            let error = last_error("");
            if error.to_string().is_empty() {
                return Ok(Vec::new());
            }
            return Err(error);
        }
        let count = discovered.min(raw.len());
        Ok(raw
            .into_iter()
            .take(count)
            .filter_map(|device| {
                let id = raw_text(&device.id);
                if id.is_empty() {
                    return None;
                }
                let name = raw_text(&device.name);
                Some(DirettaDevice {
                    id: selector_for(&id),
                    name: if name.is_empty() {
                        "Diretta Target".to_string()
                    } else {
                        name
                    },
                    interface_name: interface_name(&id),
                })
            })
            .collect())
    }

    pub struct DirettaDirectConnection {
        raw: NonNull<c_void>,
        source: DirectPcmSource,
    }

    unsafe impl Send for DirettaDirectConnection {}

    impl DirettaDirectConnection {
        pub fn open_local_at(
            selector: &str,
            path: &Path,
            position_secs: f64,
        ) -> Result<(Self, f64)> {
            let (source, actual_position) =
                DirectPcmSource::open_diretta_local_at(path, position_secs)?;
            Self::open_source(selector, source, actual_position)
        }

        pub fn open_local_segment(
            selector: &str,
            path: &Path,
            start_frame75: u64,
            end_frame75: Option<u64>,
        ) -> Result<(Self, f64)> {
            let (source, actual_position) =
                DirectPcmSource::open_diretta_local_segment(path, start_frame75, end_frame75)?;
            Self::open_source(selector, source, actual_position)
        }

        fn open_source(
            selector: &str,
            mut source: DirectPcmSource,
            actual_position: f64,
        ) -> Result<(Self, f64)> {
            let target = selector_target(selector)
                .ok_or_else(|| anyhow!("invalid Diretta output selector"))?;
            let target = CString::new(target).map_err(|_| anyhow!("invalid Diretta target id"))?;
            let format = source.format();
            anyhow::ensure!(
                source.diretta_integer_source(),
                "Diretta Source Direct 需要可输出的 integer PCM"
            );
            let mut wire_storage_bits = format.storage_bits;
            let raw = unsafe {
                atom_diretta_open_direct(
                    target.as_ptr(),
                    format.sample_rate,
                    format.channels,
                    format.storage_bits,
                    &mut wire_storage_bits,
                    source.callback_context(),
                    diretta_pcm_next_block,
                    direct_pcm_release_block,
                    change_diretta_block_ref,
                )
            };
            let raw = NonNull::new(raw)
                .ok_or_else(|| last_error("failed to open Diretta Source Direct target"))?;
            if wire_storage_bits != format.storage_bits {
                if let Err(error) = source.enable_diretta_s16_widening() {
                    unsafe { atom_diretta_close(raw.as_ptr()) };
                    return Err(error);
                }
            }
            Ok((Self { raw, source }, actual_position))
        }

        pub fn format(&self) -> DirectPcmFormat {
            self.source.format()
        }

        pub fn play(&mut self) -> Result<()> {
            if unsafe { atom_diretta_play(self.raw.as_ptr()) } {
                Ok(())
            } else {
                Err(last_error("failed to start Diretta Source Direct playback"))
            }
        }

        pub fn pause(&mut self) -> Result<()> {
            if unsafe { atom_diretta_pause(self.raw.as_ptr()) } {
                Ok(())
            } else {
                Err(last_error("failed to pause Diretta Source Direct playback"))
            }
        }

        pub fn seek_while_paused(&mut self, position_secs: f64) -> Result<f64> {
            self.source.seek_while_paused(position_secs)
        }

        pub fn seek_segment_while_paused(
            &mut self,
            start_frame75: u64,
            end_frame75: Option<u64>,
            position_secs: f64,
        ) -> Result<f64> {
            self.source
                .seek_segment_while_paused(start_frame75, end_frame75, position_secs)
        }

        pub fn monitor(&self) -> DirectPcmMonitor {
            self.source.monitor()
        }

        pub fn exact_pcm(&self) -> bool {
            self.source.exact_integer_source()
        }

        pub fn stage_handle(&self) -> DirectPcmStageHandle {
            self.source.diretta_stage_handle()
        }

        pub fn set_duration(&self, duration_secs: f64) {
            self.source.set_duration(duration_secs);
        }
    }

    impl Drop for DirettaDirectConnection {
        fn drop(&mut self) {
            unsafe { atom_diretta_close(self.raw.as_ptr()) };
        }
    }

    pub struct DirettaDirectDsdConnection {
        raw: NonNull<c_void>,
        source: DirectDsdSource,
    }

    unsafe impl Send for DirettaDirectDsdConnection {}

    impl DirettaDirectDsdConnection {
        pub fn open_local_at(
            selector: &str,
            path: &Path,
            position_secs: f64,
        ) -> Result<(Self, f64)> {
            let (source, actual_position) = DirectDsdSource::open_local_at(path, position_secs)?;
            Self::open_source(selector, source, actual_position, None)
        }

        pub fn open_local_segment(
            selector: &str,
            path: &Path,
            start_frame75: u64,
            end_frame75: Option<u64>,
            duration_secs: f64,
        ) -> Result<(Self, f64)> {
            let (source, actual_position) = DirectDsdSource::open_local_segment(
                path,
                start_frame75,
                end_frame75,
                duration_secs,
            )?;
            Self::open_source(
                selector,
                source,
                actual_position,
                Some((start_frame75, end_frame75)),
            )
        }

        fn open_source(
            selector: &str,
            mut source: DirectDsdSource,
            actual_position: f64,
            segment: Option<(u64, Option<u64>)>,
        ) -> Result<(Self, f64)> {
            let target = selector_target(selector)
                .ok_or_else(|| anyhow!("invalid Diretta output selector"))?;
            let target = CString::new(target).map_err(|_| anyhow!("invalid Diretta target id"))?;
            let format = source.format();
            let source_lsb_first = format.bit_order == DirectDsdBitOrder::LsbFirst;
            let mut wire_lsb_first = source_lsb_first;
            let raw = unsafe {
                atom_diretta_open_dsd_direct(
                    target.as_ptr(),
                    format.bit_rate,
                    format.channels,
                    source_lsb_first,
                    &mut wire_lsb_first,
                    source.callback_context(),
                    diretta_dsd_next_block,
                    direct_dsd_release_block,
                    change_diretta_block_ref,
                )
            };
            let raw = NonNull::new(raw)
                .ok_or_else(|| last_error("failed to open Diretta Native DSD target"))?;
            let wire_bit_order = if wire_lsb_first {
                DirectDsdBitOrder::LsbFirst
            } else {
                DirectDsdBitOrder::MsbFirst
            };
            if wire_bit_order != format.bit_order {
                let adapt = if let Some((start_frame75, end_frame75)) = segment {
                    source.set_wire_bit_order_segment_while_paused(
                        wire_bit_order,
                        start_frame75,
                        end_frame75,
                        actual_position,
                    )
                } else {
                    source.set_wire_bit_order_while_paused(wire_bit_order, actual_position)
                };
                if let Err(error) = adapt {
                    unsafe { atom_diretta_close(raw.as_ptr()) };
                    return Err(anyhow!(
                        "failed to adapt Native DSD wire bit order: {error}"
                    ));
                }
            }
            Ok((Self { raw, source }, actual_position))
        }

        pub fn format(&self) -> DirectDsdFormat {
            self.source.format()
        }

        pub fn play(&mut self) -> Result<()> {
            if unsafe { atom_diretta_play(self.raw.as_ptr()) } {
                Ok(())
            } else {
                Err(last_error("failed to start Diretta Native DSD playback"))
            }
        }

        pub fn pause(&mut self) -> Result<()> {
            if unsafe { atom_diretta_pause(self.raw.as_ptr()) } {
                Ok(())
            } else {
                Err(last_error("failed to pause Diretta Native DSD playback"))
            }
        }

        pub fn seek_while_paused(&mut self, position_secs: f64) -> Result<f64> {
            self.source.seek_while_paused(position_secs)
        }

        pub fn seek_segment_while_paused(
            &mut self,
            start_frame75: u64,
            end_frame75: Option<u64>,
            position_secs: f64,
        ) -> Result<f64> {
            self.source
                .seek_segment_while_paused(start_frame75, end_frame75, position_secs)
        }

        pub fn monitor(&self) -> DirectDsdMonitor {
            self.source.monitor()
        }

        pub fn stage_handle(&self) -> DirectDsdStageHandle {
            self.source.stage_handle()
        }
    }

    impl Drop for DirettaDirectDsdConnection {
        fn drop(&mut self) {
            unsafe { atom_diretta_close(self.raw.as_ptr()) };
        }
    }
}

#[cfg(not(feature = "diretta"))]
mod imp {
    use super::*;

    pub fn scan_devices() -> Result<Vec<DirettaDevice>> {
        Ok(Vec::new())
    }
}

pub use imp::scan_devices;
#[cfg(feature = "diretta")]
pub use imp::{DirettaDirectConnection, DirettaDirectDsdConnection};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selectors_share_the_existing_device_id_space() {
        let selector = selector_for("fe80::1234%2");
        assert_eq!(selector, "diretta:fe80::1234%2");
        assert_eq!(selector_target(&selector), Some("fe80::1234%2"));
        assert_eq!(selector_target("default_output"), None);
        assert_eq!(selector_target("diretta:"), None);
    }

    #[test]
    fn bridge_pull_callback_is_copy_free_and_native_dsd_has_no_sample_conversion() {
        let bridge = include_str!("../../../diretta-sys/src/bridge.cpp");
        let callback = bridge
            .split("bool pull(diretta_stream& stream)")
            .nth(1)
            .and_then(|tail| tail.split("const void* retain(").next())
            .expect("Diretta pull callback body should exist");
        for forbidden in ["memcpy", "setStream", "resize(", "mutex", "new "] {
            assert!(!callback.contains(forbidden));
        }
        assert!(callback.contains("stream.Data.P"));
        assert!(callback.contains("stream.Size"));

        let dsd_open = bridge
            .split("void* atom_diretta_open_dsd_direct(")
            .nth(1)
            .and_then(|tail| tail.split("bool atom_diretta_play").next())
            .expect("Native DSD bridge entry should exist");
        for required in ["FMT_DSD1", "FMT_DSD_SIZ_32", "FMT_DSD_LSB", "FMT_DSD_MSB"] {
            assert!(dsd_open.contains(required));
        }
        for forbidden in ["DSD2PCM", "DoP", "memcpy", "reverse_bits"] {
            assert!(!dsd_open.contains(forbidden));
        }
    }

    #[test]
    fn bridge_completes_disconnect_before_releasing_the_connection() {
        let bridge = include_str!("../../../diretta-sys/src/bridge.cpp");
        let connection = bridge
            .split("struct DirettaConnection")
            .nth(1)
            .and_then(|tail| tail.split("bool discover(").next())
            .expect("Diretta connection body should exist");
        assert!(connection.contains("~DirettaConnection()"));
        assert!(connection.contains("shutdown();"));
        assert!(connection.contains("disconnect_flgset();"));
        assert!(connection.contains("disconnect(true);"));
        assert!(connection.contains("disconnectWait();"));
        assert!(connection.contains("sync->close();"));
        assert!(!connection.contains("disconnect(false);"));
        assert!(!connection.contains("kDisconnectTimeout"));
    }

    #[test]
    fn bridge_adapts_rev2_control_ids_without_touching_media_packets() {
        let bridge = include_str!("../../../diretta-sys/src/bridge.cpp");
        let wire = include_str!("../../../diretta-sys/src/diretta_wire_rev.hpp");
        for required in [
            "0x7f00",
            "0x1f00",
            "0x7f01",
            "0x1f01",
            "0x7f02",
            "0x2f02",
            "id + 0x1000",
            "id + 0x2000",
            "data[0] != 0x64 || data[1] != 0x00",
            "wire_rewrite_control_header",
        ] {
            assert!(wire.contains(required), "wire map missing {required}");
        }
        for required in [
            "setting.LimitVersion = 2;",
            "info.version",
            "peer_rev2 = target_version == 2",
            "set_auto_peer_version(false);",
            "set_peer_rev2(false);",
            "DIRETTA::Sync::MSMODE_MS2",
            "set_peer_rev2(true)",
            "set_control_port(target.get_port_host())",
            "set_auto_peer_version(true)",
            "peer_rev2 ? nullptr : &connection->raw",
            "if (!is_control) continue;",
            "wire_rewrite_control_header",
        ] {
            assert!(bridge.contains(required), "bridge missing {required}");
        }
        assert!(bridge.contains("} else {\n      connection->raw.raw_open();\n    }"));
    }
}
