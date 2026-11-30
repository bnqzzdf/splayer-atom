# GentooPlayer（OpenRC）服务管理

> 最后更新：2026-11-30

GentooPlayer 使用 OpenRC。多架构包的 `install.sh` 使用 `--init openrc` 时会注册并启动服务。
产物布局和 `data/` 持久数据说明见 [Core 部署](./core-deployment.md)。

## 部署：在 GP 上首次安装

产物、安装布局、`data/` 的语义与 systemd 部署完全相同（见
[Core 部署与升级](./core-deployment.md)），差别只在服务注册这一步。

1. 用多架构发布包安装（`install.sh` 会检测 CPU 变体、安装到 `/opt/splayer-atom-core` 并注册 OpenRC 服务）：

```sh
tar -xzf splayer-atom-core-<版本>-<提交>-<日期>-linux-x86_64-multi.tar.gz -C /tmp
sudo /tmp/<解包目录>/install.sh --init openrc --user splayer-atom --cpu auto
```

单架构产物仍可手动解包到安装根（归档顶层就是安装根，没有外层目录）：

```sh
sudo mkdir -p /opt/splayer-atom-core
sudo tar -xzf splayer-atom-core-<版本>-<提交>-bundled-linux-x64.tar.gz -C /opt/splayer-atom-core
```

2. 安装器已启动服务，验证状态与接口：

```sh
rc-service splayer-atom-core status
curl -s http://127.0.0.1:14558/api/info
```

3. 安装器已注册 OpenRC 服务；如需单独重装，使用产物内脚本（**不要用
   `service/install-systemd.sh`**，GP 上没有 systemctl）：

```sh
sudo ./service/install-openrc.sh --user splayer-atom   # 普通 ALSA Core
# 或: sudo ./service/install-openrc.sh --diretta        # Diretta Host / root
```

安装器做的事：把 `service/splayer-atom-core.openrc` 装成 `/etc/init.d/splayer-atom-core`（0755）——
安装根就是默认的 `/opt/splayer-atom-core` 时**按原样安装**（可与产物内文件校验 md5），换到别的根
则把这行字面路径一并改写；再写 `/etc/conf.d/splayer-atom-core`（非默认根才写 `SPLAYER_ATOM_ROOT`，
`--user` 模式再写 `command_user`），并在重装时**保留你在 conf.d 里自己加的行**。
它不替你启动、也不设开机自启（与 `install-systemd.sh` 的口径一致）；在 systemd 主机上它会
直接拒绝并提示改用 `install-systemd.sh`。

装完它会**再跑一次 GentooPlayer 自己的探针**（`script/enable/values.sh <服务>`）并打印结果；
如果探针报 `NOT INSTALLED`，会额外打一行 `WARNING`——正是为了拦住「服务能跑、但菜单里没有
开关」这种静默集成缺陷（详见开发要点里 `command=` 必须写字面路径的约束）。

4. 开机自启 + 立即启动：

```sh
sudo rc-update add splayer-atom-core default
sudo rc-service splayer-atom-core start
rc-service splayer-atom-core status   # exit 0 = started；3 = stopped
```

> 同一台机器上如果还启用了上一代 `splayer-headless`，它与 Core 的默认端口相同（都是 **14558**）：
> 先停掉它，或在 `/etc/conf.d/splayer-atom-core` 里 `export ATOM_SERVER_PORT=<其它端口>`，否则 Core
> 起动即 `EADDRINUSE`（有界重启约 11 次后放弃，`status` 变 stopped）。

5. 核对运行面：

```sh
rc-update show -v | grep splayer-atom-core     # 自启登记
rc-status default                              # 该运行级全部服务状态
curl -s http://127.0.0.1:14558/api/info        # atomVersion / atomCommit / sourceDirty
tail -n 50 /var/log/splayer-atom-core.log
```

如果 GentooPlayer 菜单显示 **NOT INSTALLED**，检查 `/etc/init.d/splayer-atom-core` 的
`command=` 是否为启动器的绝对路径。

## 升级与回滚

流程与 [Core 部署与升级](./core-deployment.md) 的目录级升级一致，唯一区别是把 `systemctl`
换成 `rc-service`。原则不变：**保留完整的旧安装**，让回滚永远不依赖「旧 Core 去读新 Core 迁移过的
`data/`」。

```sh
# 1) 停服务并确认（3 = stopped）
sudo rc-service splayer-atom-core stop
rc-service splayer-atom-core status

# 2) 旧安装整体改名，保留升级前的 data/
sudo mv /opt/splayer-atom-core /opt/splayer-atom-core.rollback

# 3) 解包新产物到原路径
sudo mkdir -p /opt/splayer-atom-core
sudo tar -xzf <新产物>.tar.gz -C /opt/splayer-atom-core

# 4) 用升级前持久状态的副本回填（复制而非移动）
sudo rm -rf /opt/splayer-atom-core/data
sudo cp -a /opt/splayer-atom-core.rollback/data /opt/splayer-atom-core/data

# 5) 只在服务定义本身有变化时才重装 init.d；然后启动
sudo install -m 0755 ./splayer-atom-core.openrc /etc/init.d/splayer-atom-core
sudo rc-service splayer-atom-core start
```

与 systemd 部署的三处差异：

- **运行级登记不受升级影响**：`/etc/runlevels/default/<x>` 是指向 `/etc/init.d/<x>` 的软链，
  只要服务名不变，升级无需再 `rc-update add`（重装 init.d 也不会动软链）。
- **`rc-service stop` 会等 `supervise-daemon` 把进程收干净**，返回后 `status` 应为 3；
  若仍是 0，先看 `/var/log/<x>.err.log`，再用 `rc-service <x> zap` 复位状态缓存。
- **GP 的 ramdisk 模式（`/usr` 为 tmpfs）下 `/etc` 的改动不持久**。本基线机是常规根文件系统
  （`mount -l` 里没有 `on /usr type tmpfs`），所以 `rc-update`/`install` 的结果能跨重启保留；
  如果在 ramdisk 模式的机器上部署，必须确认改动落在持久层，否则重启即回退。

回滚就是把回滚目录换回来再启动：

```sh
sudo rc-service splayer-atom-core stop
sudo mv /opt/splayer-atom-core /opt/splayer-atom-core.failed
sudo mv /opt/splayer-atom-core.rollback /opt/splayer-atom-core
sudo rc-service splayer-atom-core start
rc-status default                                   # 自启登记应仍在
curl -s http://127.0.0.1:14558/api/info             # 版本/提交应回到升级前
```

## 服务管理速查

```sh
rc-service <x> start|stop|restart|status|zap   # 单个服务；status: 0=started, 3=stopped
rc-service -l                                  # 列出全部可用服务
rc-service -e <x>                              # 是否存在该 init.d（rc=0 存在）
rc-service -Z <x> start                        # 干跑，只打印将要执行的步骤
rc-update add|del <x> default                  # 开机自启登记 / 撤销
rc-update show -v                              # 服务 → 运行级 一览（脚本里判自启用它）
rc-status default                              # 某运行级状态
rc-status --servicelist --nocolor              # 全部服务状态（面板用的就是这条）
rc-status --crashed                            # 崩溃过的服务
openrc default                                 # 重新走一遍 default 运行级
```

状态缓存在 `/run/openrc/`（`daemons`、`failed`、`inactive`、`options`、`scheduled` 等），
不要手改；需要把服务从异常状态复位时用 `rc-service <x> zap`。

日志与运行面：

| 内容            | 位置                                                              |
| --------------- | ----------------------------------------------------------------- |
| 服务 stdout     | `/var/log/<x>.log`（`output_log`）                                |
| 服务 stderr     | `/var/log/<x>.err.log`（`error_log`）                             |
| GP 面板操作历史 | `/opt/.gentooplayer/web/logs/`                                    |
| OpenRC 自身     | 默认**不**写 `/var/log/rc.log`（`/etc/rc.conf` 未开 `rc_logger`） |
| Core 运行面     | `curl http://127.0.0.1:14558/api/info`、`/api/session`            |

## 排障清单

| 现象                                                      | 先看什么                                          | 常见根因                                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status` 是 started，功能不通                             | `/var/log/<x>.err.log`、子进程是否在              | 无限重启掩盖了子进程崩溃（`respawn_max=0` + SIGILL/缺库）                                                                                                                                                        |
| `status` 是 3，起不来                                     | `/var/log/<x>.err.log`、`depend()`                | 依赖未满足（`need net` 但网络没起来）、`command=` 路径不存在                                                                                                                                                     |
| 改了 init.d 没生效                                        | `rc-service <x> zap` 后重试                       | 状态缓存仍是旧状态                                                                                                                                                                                               |
| 开机不自启                                                | `rc-update show -v`、`/etc/runlevels/default/<x>` | 忘了 `rc-update add`，或一次性服务自己 `stop` 了                                                                                                                                                                 |
| 菜单里关掉了但还在跑                                      | `rc-status default`、`ps`                         | 服务被其它运行级或手工命令拉起；`disable` 只管 default 运行级                                                                                                                                                    |
| 菜单显示 NOT INSTALLED                                    | `/etc/init.d/<x>` 的 `command=`                   | GP 的探针按 `command=` 指向的文件是否存在判断（见 `script/enable/values.sh`） （探针**不解析变量**）；`command=` 必须是**字面绝对路径**，写成 `${VAR}/…` 或经解释器包装（python/bash/node 之类）都会被判成未安装 |
| 脚本里 `systemctl` 报 not found                           | —                                                 | GP 没有 systemd，服务管理必须走 `rc-*`（本页骨架已按此写）                                                                                                                                                       |
| conf.d 里改了参数不生效                                   | 脚本里该项是不是 `VAR=默认`                       | 普通赋值会覆盖 conf.d 的值；必须写成 `: "${VAR:=默认}"`（OpenRC 先 source conf.d）                                                                                                                               |
| 起动即 `EADDRINUSE: address already in use 0.0.0.0:14558` | `ss -ltnp \| grep 14558` 看谁占着                 | 上一代 `splayer-headless` 默认也监听 **14558**（实测某台 GP 上它开机自启并占用）；停掉它，或在 `/etc/conf.d/splayer-atom-core` 里 `export ATOM_SERVER_PORT=<其它端口>` 给 Core 换端口                            |
| 起动后 `status` 是 started，但日志反复重启                | `tail /var/log/splayer-atom-core.err.log`         | 端口冲突、缺库等启动期错误；有界重启约 11 次后放弃并把状态降为 stopped，不限次时只会一直显示 started                                                                                                             |

## 相关文件

- 产物内的 systemd 安装路径：[Core 部署与升级](./core-deployment.md)
- 产物内的 OpenRC 资产：`service/splayer-atom-core.openrc`（服务脚本）与
  `service/install-openrc.sh`（安装器）；源文件在 `scripts/atom/core-system/`
- 构建门禁与产物命名：[构建与打包](./build-and-packaging.md)
