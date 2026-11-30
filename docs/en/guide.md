# User Guide

> Last updated: 2026-11-30

SPlayer Atom is adapted from SPlayer-Next and consists of one Linux x86-64 / aarch64 Core plus a browser-based Web Control. Node is the default release runtime, while Bun is an experimental flavor. After deploying Core, open the Web page served by Core.

## Library

Add music directories from the Core host and start a scan. Directory selection refers to the Core filesystem, not the browser device.

Local search, album/artist aggregation, tag editing, CUE virtual tracks, and SACD stereo virtual tracks are supported.

Folder browsing supports paging, pinned directories, physical-name search, current-directory filtering, list/grid views, scoped scanning, and batch operations. Song lists offer regular and compact densities, with sorting preferences stored separately by page category rather than changing the Core queue.

## Playback and queue

Core manages the queue, current track, repeat/shuffle modes, auto-next, error recovery, and playback position. Refreshing or closing a browser does not interrupt playback running in Core.

The player layout switcher in the top-left of the player view offers Classic, Fullscreen Cover, and AM layouts. Each browser keeps its own display preference.

## Outputs

The player bar exposes one Core-backed output selector for ALSA, optional Diretta Source Direct, and UPnP Renderer devices.

## Providers

Atom has Core/Web paths for Netease, QQ Music (QM), Kugou (KG), Qobuz, and TIDAL. QM/KG support QR and manual cookie login; Qobuz supports browser OAuth and manual token entry. Core persists credentials and projects login status without credentials. A manually entered cookie or token passes through the browser form during login. Full real-account playback acceptance remains open in the [roadmap](./atom-roadmap.md).

See [Streaming Services](./streaming.md) for self-hosted media servers.

## Lyrics

LRC, QRC, YRC, and TTML presentation is supported, including translation, romanization, word timing, and offsets. Lyrics rendering in the browser does not affect the playback process in Core.

## Downloads and cache

Download and cache directories live on the Core host. Web Control selects Core directories and does not save media to the browser device.

## Plugins

Plugins run in a Core child process and can extend source resolution and playback control.

Open **Settings → Plugin Management** and import a trusted HTTPS URL for a plugin script. Core
downloads, validates, and enables the plugin. Use the card to configure, disable, or uninstall it.
Uninstalling removes the script and its plugin data. The card shows error details if loading fails.

See [Plugin Development](./plugins/index.md) for the supported API and LX compatibility.

## Multiple controls

Multiple browsers may connect to one Core and stay synchronized with the same queue, login status, and output selection.
