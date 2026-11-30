# GentooPlayer (OpenRC) Service Management

> Last updated: 2026-11-30

GentooPlayer uses OpenRC. The multi-architecture `install.sh` registers the service and starts it
when used with `--init openrc`. See [Core Deployment](./core-deployment.md) for package layout and the
persistent `data/` directory.

## Deployment: first install on GP

The artifact, the installation layout and the meaning of `data/` are identical to the systemd
deployment (see [Core Deployment and Upgrade](./core-deployment.md)); only service registration
differs.

1. Install from the multi-architecture release package (`install.sh` detects the CPU variant,
   installs to `/opt/splayer-atom-core`, and registers the OpenRC service):

```sh
tar -xzf splayer-atom-core-<version>-<commit>-<date>-linux-x86_64-multi.tar.gz -C /tmp
sudo /tmp/<extracted-dir>/install.sh --init openrc --user splayer-atom --cpu auto
```

A single-architecture artifact can still be unpacked manually into the installation root (the
archive top level _is_ the installation root; there is no outer directory):

```sh
sudo mkdir -p /opt/splayer-atom-core
sudo tar -xzf splayer-atom-core-<version>-<commit>-bundled-linux-x64.tar.gz -C /opt/splayer-atom-core
```

2. The installer has already started the service; verify its status and API:

```sh
rc-service splayer-atom-core status
curl -s http://127.0.0.1:14558/api/info
```

3. The installer already registered the OpenRC service. To reinstall it separately, use the
   artifact's script (**do not use `service/install-systemd.sh`** — GP has no systemctl):

```sh
sudo ./service/install-openrc.sh --user splayer-atom   # plain ALSA Core
# or: sudo ./service/install-openrc.sh --diretta        # Diretta Host / root
```

What the installer does: it installs `service/splayer-atom-core.openrc` as
`/etc/init.d/splayer-atom-core` (0755) — **verbatim** when the install root is the default
`/opt/splayer-atom-core` (so it can be checked against the artifact by md5), and with that literal
path rewritten when the root differs; it then writes `/etc/conf.d/splayer-atom-core`
(`SPLAYER_ATOM_ROOT` only for a non-default root, plus `command_user` in `--user` mode) and keeps any
lines you added to conf.d yourself when reinstalling. It does not start or enable the service (same
contract as `install-systemd.sh`), and on a systemd host it refuses and points at
`install-systemd.sh`.

After installing it also **runs GentooPlayer's own probe** (`script/enable/values.sh <service>`) and
prints the result; if the probe reports `NOT INSTALLED` it prints an extra `WARNING`. That is exactly
what catches the silent integration failure where the service runs but the menu has no switch (see
the literal `command=` constraint in the development section).

4. Enable at boot and start it now:

```sh
sudo rc-update add splayer-atom-core default
sudo rc-service splayer-atom-core start
rc-service splayer-atom-core status   # exit 0 = started; 3 = stopped
```

> If the previous-generation `splayer-headless` is also enabled on the same machine it uses the same
> default port as Core (**14558**): stop it first, or `export ATOM_SERVER_PORT=<port>` in
> `/etc/conf.d/splayer-atom-core`, otherwise Core fails at startup with `EADDRINUSE` (the bounded
> restart gives up after about 11 crashes and the state drops to stopped).

5. Verify the runtime surface:

```sh
rc-update show -v | grep splayer-atom-core     # boot registration
rc-status default                              # all services in that runlevel
curl -s http://127.0.0.1:14558/api/info        # atomVersion / atomCommit / sourceDirty
tail -n 50 /var/log/splayer-atom-core.log
```

If the GentooPlayer menu reports **NOT INSTALLED**, check that the `command=` line in
`/etc/init.d/splayer-atom-core` uses the absolute path to the launcher.

## Upgrade and rollback

The flow is the same directory-level upgrade as
[Core Deployment and Upgrade](./core-deployment.md); the only difference is replacing `systemctl`
with `rc-service`. The principle is unchanged: **keep the complete previous installation** so a
rollback never depends on an old Core reading `data/` already migrated by a new Core.

```sh
# 1) Stop and confirm (3 = stopped)
sudo rc-service splayer-atom-core stop
rc-service splayer-atom-core status

# 2) Rename the old installation, keeping its pre-upgrade data/
sudo mv /opt/splayer-atom-core /opt/splayer-atom-core.rollback

# 3) Unpack the new artifact into the original path
sudo mkdir -p /opt/splayer-atom-core
sudo tar -xzf <new-artifact>.tar.gz -C /opt/splayer-atom-core

# 4) Restore a copy of the pre-upgrade persistent state (copy, do not move)
sudo rm -rf /opt/splayer-atom-core/data
sudo cp -a /opt/splayer-atom-core.rollback/data /opt/splayer-atom-core/data

# 5) Reinstall init.d only when the service definition itself changed, then start
sudo install -m 0755 ./splayer-atom-core.openrc /etc/init.d/splayer-atom-core
sudo rc-service splayer-atom-core start
```

Three differences from the systemd deployment:

- **The runlevel registration is not affected by an upgrade**: `/etc/runlevels/default/<x>` is a
  symlink to `/etc/init.d/<x>`, so as long as the service name stays the same no `rc-update add` is
  needed (reinstalling init.d does not touch the symlink either).
- **`rc-service stop` waits for `supervise-daemon` to reap the process**; after it returns, `status`
  should be 3. If it is still 0, check `/var/log/<x>.err.log` first, then reset the state cache with
  `rc-service <x> zap`.
- **In GP's ramdisk mode (`/usr` as tmpfs) changes under `/etc` do not persist.** The baseline
  machine here uses a regular root filesystem (no `on /usr type tmpfs` in `mount -l`), so
  `rc-update`/`install` results survive a reboot. When deploying on a ramdisk-mode machine, verify
  the change landed on the persistent layer, otherwise it reverts on reboot.

Rolling back means swapping the rollback directory in and starting again:

```sh
sudo rc-service splayer-atom-core stop
sudo mv /opt/splayer-atom-core /opt/splayer-atom-core.failed
sudo mv /opt/splayer-atom-core.rollback /opt/splayer-atom-core
sudo rc-service splayer-atom-core start
rc-status default                                   # boot registration should still be there
curl -s http://127.0.0.1:14558/api/info             # version/commit should be back to the previous build
```

## Service management cheat sheet

```sh
rc-service <x> start|stop|restart|status|zap   # one service; status: 0=started, 3=stopped
rc-service -l                                  # list every available service
rc-service -e <x>                              # does that init.d exist (rc=0 means yes)
rc-service -Z <x> start                        # dry run, prints the steps it would take
rc-update add|del <x> default                  # register / unregister boot startup
rc-update show -v                              # service → runlevel overview (scripts use this for the enabled check)
rc-status default                              # state of one runlevel
rc-status --servicelist --nocolor              # every service state (this is what the panel uses)
rc-status --crashed                            # services that crashed
openrc default                                 # re-run the default runlevel
```

State is cached under `/run/openrc/` (`daemons`, `failed`, `inactive`, `options`, `scheduled`, …).
Do not edit it by hand; use `rc-service <x> zap` to reset a service from an abnormal state.

Logs and runtime surface:

| Content                    | Location                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------- |
| Service stdout             | `/var/log/<x>.log` (`output_log`)                                                      |
| Service stderr             | `/var/log/<x>.err.log` (`error_log`)                                                   |
| GP panel operation history | `/opt/.gentooplayer/web/logs/`                                                         |
| OpenRC itself              | does **not** write `/var/log/rc.log` by default (`rc_logger` is off in `/etc/rc.conf`) |
| Core runtime surface       | `curl http://127.0.0.1:14558/api/info`, `/api/session`                                 |

## Troubleshooting checklist

| Symptom                                                               | Look at first                                            | Usual root cause                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status` says started but the feature does not work                   | `/var/log/<x>.err.log`, whether the child process exists | unlimited restart hides a child crash (`respawn_max=0` plus SIGILL/missing library)                                                                                                                                                                                                    |
| `status` is 3, it will not start                                      | `/var/log/<x>.err.log`, `depend()`                       | unmet dependency (`need net` before the network is up), missing `command=` path                                                                                                                                                                                                        |
| Edited init.d but nothing changed                                     | `rc-service <x> zap`, then retry                         | the state cache still holds the old state                                                                                                                                                                                                                                              |
| No startup at boot                                                    | `rc-update show -v`, `/etc/runlevels/default/<x>`        | missing `rc-update add`, or a one-shot service stopped itself                                                                                                                                                                                                                          |
| Turned off in the menu but still running                              | `rc-status default`, `ps`                                | started by another runlevel or by hand; `disable` only covers the default runlevel                                                                                                                                                                                                     |
| Menu shows NOT INSTALLED                                              | `command=` in `/etc/init.d/<x>`                          | GP's probe checks whether the file `command=` points at exists (see `script/enable/values.sh`) (the probe does **not** expand variables); `command=` must be a **literal absolute path** — a `${VAR}/…` form or an interpreter wrapper (python/bash/node) is reported as not installed |
| `systemctl` not found inside a script                                 | —                                                        | GP has no systemd; service management must use `rc-*` (the skeleton above already does)                                                                                                                                                                                                |
| conf.d change has no effect                                           | is that line a plain `VAR=default` in the script         | a plain assignment overrides conf.d; use `: "${VAR:=default}"` (OpenRC sources conf.d first)                                                                                                                                                                                           |
| Startup fails with `EADDRINUSE: address already in use 0.0.0.0:14558` | `ss -ltnp \| grep 14558`                                 | The previous-generation `splayer-headless` also listens on **14558** by default (on one GP machine it was enabled at boot and held the port); stop it, or give Core another port with `export ATOM_SERVER_PORT=<port>` in `/etc/conf.d/splayer-atom-core`                              |
| `status` says started but the log shows repeated restarts             | `tail /var/log/splayer-atom-core.err.log`                | A startup-time error such as a port conflict or a missing library; the bounded restart gives up after about 11 crashes and drops the state to stopped, while an unbounded setting would only ever report started                                                                       |

## Related files

- systemd installation path inside the artifact: [Core Deployment and Upgrade](./core-deployment.md)
- OpenRC assets inside the artifact: `service/splayer-atom-core.openrc` (service script) and
  `service/install-openrc.sh` (installer); sources live in `scripts/atom/core-system/`
- Build gates and artifact naming: [Build and Packaging](./build-and-packaging.md)
