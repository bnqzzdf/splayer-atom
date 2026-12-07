# AGENTS.md

## Scope and authority

- Product: Linux x86-64/aarch64 Node Core (`core/`) + browser Web Control (`src/`) over Core HTTP/WS; single user on a trusted LAN with one active output.
- Core owns music-domain state, persistence, credentials, queue, playback policy, source resolution, cache/preload, downloads, statistics, plugins, and output assignment.
- Web Control sends high-level commands, consumes snapshots/events, and owns browser-local display preferences; playable URLs, retry/skip policy, and Source Direct staging stay Core-owned.
- Solve actual problems with the smallest concrete change. Reuse existing models, services, and contracts; never duplicate business authority or canonical state.
- Do not add speculative safeguards, fallback paths, or abstractions without demonstrated need or repeated duplication. Protocol, storage, and UI representations may differ without becoming new authorities.

## Domain invariants

- Diretta is strict Source Direct: preserve PCM effective bit depth, rate, and channels, and preserve native DSD logical one-bit sequence, rate, and channels. Lossless decode/container adaptation is allowed and bit-perfect; lossy float→int PCM is allowed on the decoder thread without altering the lossless integer path or claiming bit-perfect fidelity. Reject unsupported Target formats explicitly; no silent DSP, resampling, gain, fade, DoP, or fallback.
- Frontend/protocol time is milliseconds; convert native seconds at the Core boundary.
- Persist lightweight canonical `Track` values; load details/lyrics on demand. Caches require explicit eviction; pause RAF/canvas/high-frequency UI work while Web Control is hidden.
- Host media files are user-owned: never add commands or UI that delete music files.

## Style and commits

- Default to no comments; names and types carry intent. Comment only what code cannot show (external API quirks, deliberate non-implementation, ordering/race guards) in 1–2 Chinese sentences explaining why; update or remove comments invalidated by your changes.
- Commit titles use Conventional Commits with a one-line Chinese summary (`<type>: <summary>`).
- Verify changes with `pnpm typecheck && pnpm lint && pnpm test`.
