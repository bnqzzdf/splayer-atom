# SPlayer Atom hardware release checklist

> Last updated: 2026-11-30

This document records the manual acceptance steps for a target audio host. Source builds, fixtures and
fake ALSA/Diretta cannot replace functional verification on the actual output device; DAC-side
bitstream evidence is required only when making an end-to-end accuracy claim.

## 1. Prerequisites

- Use a current-architecture Core package built from a clean checkout that has passed the final-artifact smoke (`*-linux-x86_64-multi.tar.gz`, `*-linux-aarch64-multi.tar.gz`, or a single-architecture `tar.gz`).
- Formal builds use reference Node `24.22.2`; the minimum requirement for running under system-runtime is Node `22.19.0`, and bundled-runtime must confirm that the actual process uses the Node inside the package.
- A Diretta-branded artifact must record `diretta=true`, `direttaSdkRelease=148`, and be produced by the controlled SDK 148 gate.
- ALSA acceptance uses an explicit real `alsa:hw:*` device and does not substitute `default`, PipeWire or PulseAudio.
- The Linux Diretta Host Core runs as root; a normal user discovering a Target does not mean it has permission to connect.
- Set up the acceptance queue in Web Control in advance. The diagnostic script does not insert, rewrite or clear the queue.

The recommended queue contains at least:

- Lossless PCM at two or more source sample rates; the current development-period Diretta real-hardware
  coverage ceiling is 768 kHz, and the release smoke re-verifies at least one common rate and the
  highest promised rate.
- Native DSD; the current development-period Diretta real-hardware coverage ceiling is DSD512, and the
  release smoke re-verifies at least one common DSD rate and the highest promised rate.
- Three consecutive tracks, for Core-owned auto-next and long-play.
- One online HTTP lossless Track, for Diretta exact-byte materialization.

## 2. Default read-only diagnostics

The Core default address is `http://127.0.0.1:14558`:

```bash
ARTIFACT=/path/to/the-built-system-linux-x64.tar.gz
pnpm check:hardware-release -- \
  --artifact "$ARTIFACT"
```

Run the checklist against an artifact built from the target Git commit, and record and cross-check the
`atomCommit` in the artifact's `runtime.json` to confirm its source identity.

A remote trusted-LAN Core uses an explicit origin:

```bash
pnpm check:hardware-release -- --base-url http://192.168.1.20:14558
```

The default invocation reads only `/api/info`, `/api/status`, `/api/session` and
`/api/output/devices`. The output contains the artifact SHA256, Core identity/capability, categorized
ALSA/Diretta outputs, player state and sanitized session metadata; it does not output local paths,
cover-art URLs or the final playable URL.

`scripts/atom/check-hardware-release.ts` prints the report as JSON, and the report top level contains
`schemaVersion` and `readOnly`: `readOnly` being `true` means this run performed read-only diagnostics
only and executed no `--select-output` / `--play-*` action
(`scripts/atom/check-hardware-release.ts:369-371`). When `errors` is non-empty or any action is `FAIL`,
the script sets the exit code to 1 (`scripts/atom/check-hardware-release.ts:418-419`), so it can be used
directly as a gate: a non-zero exit code from the default read-only run means the diagnostics themselves
found a problem.

A Diretta discovery failure on `/api/output/devices` records only that endpoint's error. Do not treat
user-space discovery success as proof of connection permission, and do not infer from a
discovery/connection timeout that the Target is broken, occupied or should be reset.

## 3. Explicit playback and output actions

Run the default read-only diagnostics first, and copy the actual queue index and output id from the
report. The parameters below change the current output or playback state and must be explicitly executed
by the acceptor.

### PCM / ALSA

```bash
pnpm check:hardware-release -- \
  --select-output 'alsa:hw:CARD=USB,DEV=0' \
  --play-pcm-index 0
```

The script confirms that the queue metadata is PCM before sending the playback command. The acceptor
must manually record the sample rate, bit depth and channels shown by the DAC; the script cannot prove
the final hardware bitstream from the Control Protocol.

### Native DSD / Diretta

```bash
pnpm check:hardware-release -- \
  --select-output 'diretta:TARGET_ID' \
  --play-dsd-index 1
```

The script confirms that the queue metadata is Native DSD before sending the playback command.
Acceptance must manually confirm that the Target/DAC shows the native DSD rate and channels, and that
there is no PCM fallback, DoP, resampling, volume processing, DSP or DSD-to-PCM.

If the Target does not accept exactly the same format, the expected result is an explicit failure. A
Source Direct failure must not be bypassed by rewriting settings, queue, database, software volume or
output format.

### Auto-next / long-play

```bash
pnpm check:hardware-release -- \
  --play-pcm-index 0 \
  --observe-seconds 1800 \
  --expect-advances 2
```

The observation only polls the authoritative `/api/session`; it does not trigger next.
`observedAdvances` only proves Track boundary changes in the Core session; actual continuous sound,
absence of pops/truncation and the DAC indication still require manual confirmation.

### Output switch

Execute an explicit `--select-output` for the ALSA and Diretta outputs respectively, recording each
time:

- The selected output before and after the switch.
- Whether the current Track continues playing after Core reload/materialize.
- Whether the sample rate / DSD indication still matches the source after the switch.
- Whether the subsequent auto-next is still completed by Core.
- Whether failure remains explicit and does not silently switch back to another output.

## 4. Acceptance matrix

Record `PASS`, `FAIL` or `BLOCKED` for each combination; software fixtures must not be used to fill in
for real-hardware results:

- ALSA: PCM rates / bit depths / channels.
- ALSA: Native DSD (only when the product path explicitly supports that device combination).
- Diretta: PCM verified up to 768 kHz and the supported rates below it; the release candidate re-verifies
  representative rate / bit depth / channels and the highest promised rate.
- Diretta: Native DSD verified up to DSD512 and the supported rates below it; the release candidate
  re-verifies representative DSD rate / channels / equivalent bit order and the highest promised rate.
- Local files and online HTTP lossless materialization.
- Single-track start/stop, three-track auto-next, ALSA ↔ Diretta output switch.
- The mixed PCM/DSD overnight loop is already complete; for the release candidate it is enough to record
  short continuous playback, Track count, error/recovery counts and memory trend for the final artifact,
  unless this release changed the playback/output lifecycle.
- Service lifecycle: on systemd targets run `systemctl start/stop/restart`; on OpenRC targets
  (GentooPlayer) run `rc-service start/stop/restart` (`status` exits 0=started, 3=stopped). Exercise
  SIGTERM, upgrade and rollback on both; see
  [GentooPlayer (OpenRC) Service Management](./gentooplayer-openrc.md).

## 5. Acceptance record template

```text
Result: PASS | FAIL | BLOCKED
Date/timezone:
Operator:

Artifact file:
Artifact SHA256:
Atom version / commit / sourceDirty:
Core protocol / Node variant / Node version:
Diretta capability / Host SDK release:

Distro / kernel / arch:
DAC / ALSA device id:
Diretta Target:
Source kind / codec / rate / bits / channels / DSD rate:
Expected DAC indication:
Observed DAC indication:

Auto-next observed / expected:
Output switch result:
Continuous-play duration / tracks:
Memory start / peak / end:
Failure step and exact sanitized error:
User-selected sanitized log attachment:
Notes:
```

Records must not contain cookies, tokens, Authorization, provider credentials, the final playable URL,
unnecessary private paths or complete private logs. If a log is needed, attach only the minimal excerpt
that the acceptor explicitly selected and sanitized.
