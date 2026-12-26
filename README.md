# 童年游戏厅 · Childhood Arcade v2

```
 ██████ ██   ██ ██ ██      ██████  ██   ██  ██████   ██████  ██████
██      ██   ██ ██ ██      ██   ██ ██   ██ ██    ██ ██    ██ ██   ██
██      ███████ ██ ██      ██   ██ ███████ ██    ██ ██    ██ ██   ██
██      ██   ██ ██ ██      ██   ██ ██   ██ ██    ██ ██    ██ ██   ██
 ██████ ██   ██ ██ ███████ ██████  ██   ██  ██████   ██████  ██████
                ▸  ARCADE · 1985 - 2026 · INSERT COIN  ◂
```

> 自托管的 **多平台怀旧游戏厅 v2** · SHA-256 内容寻址构建库 · 18 款内置模拟器核心 · 云存档 · WebRTC + TURN 跨网联机对战
> Maintained by **[abcdshiwo](https://github.com/abcdshiwo/childhood-arcade)**

[![license: MIT](https://img.shields.io/badge/license-MIT-6366F1.svg)](./LICENSE)
![version](https://img.shields.io/badge/version-v2.0.0-6366F1)
![stack](https://img.shields.io/badge/stack-Vue%203%20·%20Hono%204%20·%20SQLite-6366F1)
![node](https://img.shields.io/badge/node-%E2%89%A524-10B981)

在自己的服务器、家庭主机或 NAS 上一键部署专属怀旧游戏厅——全面覆盖 **街机（CPS1 / CPS2 / Neo Geo / PGM / 经典街机）与 FC / FDS / SFC / GB / GBC / GBA / MD / SMS / GG / PS1** 等 14 大平台。无需安装任何客户端，打开浏览器即可游玩、跨端同步云存档，并通过房间码邀请好友跨网 WebRTC 实时同屏对战或围观聊天。

---

## 🌟 v2 核心架构与特性

### 1. 内容寻址不可变游戏库与精细化管理（Content-Addressed Library）
- **SHA-256 资产去重与指纹锁定**：所有核心（`.js` / `.wasm`）、BIOS 清单、ROM 归档与封面缩略图均按 SHA-256 存入 `data/library-assets/` 内容寻址仓库，引用计数保护，杜绝升级丢档与版本串档。
- **不可变构建绑定（Immutable Build Contract）**：云存档、本地存档与联机房间严格绑定精确的 `romBuildId + coreArtifactFingerprint + contentManifestSha256`，母版（Parent）与变体/克隆（Split Clone）依赖链自动解析。
- **多文件批量拖拽上传与一键封面设置**：
  - 支持一次拖入/多选多个 ROM 构建批量队列，按扩展名自动识别平台并支持统一套用平台、串行可靠入库；单文件上传支持绑定为既有游戏的变体版本。
  - 支持在「我的 ROM」上传自定义 PNG / JPG / WebP 封面，或在游戏运行中打开控制菜单**一键截取当前画面设为游戏封面**。
  - 游戏库支持按**具体主机平台（FC / SFC / GBA / MD / PS1 等）**、核心、版本类型组合筛选，并内置**「最近游玩」**快捷标签。
- **分层信任上传策略**：
  - **网页手动上传**：上传后即可单机游玩或创建好友联机房间；管理员可直接设为公开，普通用户默认私密（管理员可在后台一键开启「允许普通用户公开手动上传的 ROM」）。
  - **批量审计导入管线**：支持基于 DAT 契约与 Headless Chromium WebGL 冒烟验证（`tools/arcade-import/` & `tools/arcade-smoke/`）的大规模街机库导入与回滚。

### 2. 14 大平台 · 18 款本地化核心与双轨多槽位存档
- **零外部 CDN 依赖**：仓库 `data/cores/` 与 `data/bios/` 内置全部 18 款 Emscripten WASM 核心及街机 / FDS 开源固件，全新空库首次启动时自动完成契约建表与核心注册，离线内网亦可直接运行。
- **多街机核心精准覆盖**：内置 `fbneo`、`mame2003_plus`、`fbalpha2012`、`fbalpha2012_cps1`、`fbalpha2012_cps2` 五大街机核心，搭配 **656 款经典街机中英双语目录**、作品搜索（中文名 / 英文名 / Set Name）与克隆版本切换，支持 **CRT 扫描线显示滤镜**。
- **5+2 多槽位云端/离线存档与无阻塞电池记忆（SRAM）**：
  - 提供 **5 个带实时画面缩略图的手动存档槽（支持 `.state` 导入/导出）** + **退出自动存档槽（可开关）** + **RPG 电池记忆（SRAM）30 秒增量静默同步**，云端与浏览器 IndexedDB 双轨自动择优恢复。
  - 支持 WebAudio 零延迟音量调节与静音（不影响联机房主推流音频）、暂停/重置、按住 `Tab` 倍速快进、桌面热键（`F5` 快存 / `F8` 快读 / `F2` 存档抽屉 / `F9` 静音 / `F10` 暂停）以及**零丢档键位热重载**。

### 3. 跨网 WebRTC + TURN 联机对战大厅与 2P 专席交接
- **免客户端浏览器开房与在线感知**：支持公开大厅房间（实时显示在线人数）、6 位房间码直连与 bcrypt 密码房；支持「双人对战模式」与「全员观战模式」实时切换。
- **2P 专席控制权交接与实时 Ping 延迟指示**：
  - 多人进房不再抢键：首位进入的访客自动入座 `2P`、其余访客自动观战；房主可随时一键将 `2P` 控制权移交给任意在场访客（或收回为全员观战），访客亦可主动让座接力，交接瞬间自动释放未松开按键防卡键。
  - 顶栏房间徽章与成员面板实时展示 WebRTC DataChannel 往返延迟（`Ping ms` 绿/黄/红质量灯），并内置免打字**快捷互动短语栏**。
- **跨运营商 NAT 穿透与断线自愈**：内置 Coturn 动态短期 HMAC 凭证签发（`TURN_URLS` + `TURN_SHARED_SECRET`）、按协商轮次隔离的 ICE 候选缓冲与指数退避自动重连；聊天输入框与游戏按键完全隔离。

### 4. 本地 1P–4P 多人同屏、客厅手柄导航与全端操控
- **本地 1P–4P 同屏控制中心**：支持 `1P–4P` 独立键盘与手柄配置、物理手柄槽位独占分配、一键套用 **「1P 键盘 + 2P 手柄」** 单手柄双打预设，以及单机街机 `2P–4P` 快捷投币/开始。
- **客厅全手柄 UI 空间导航（Couch Mode）**：接入任意标准手柄后自动启用 2D 空间焦点导航（方向键/左摇杆浏览卡片与菜单，`A` 确认/切换下拉，`B` 返回/关闭弹窗，游戏内按 `Guide / Home` 或 `L3 + R3` 呼出控制菜单且自动屏蔽后台游戏串键）。
- **移动 H5 与自适应会话**：移动端配备 8 向摇杆 + **MOBA 滑触多键** + **持久化连发开关**；服务端默认 `COOKIE_SECURE=auto` 自动适配局域网 HTTP 与公网反向代理 HTTPS。

---

## 🎮 支持平台与核心矩阵

| 平台标识 | 平台名称 | 默认核心 | 备选内置核心 | 常见格式 |
|---|---|---|---|---|
| `arcade` | 街机 Arcade | `fbneo` | `mame2003_plus`, `fbalpha2012`, `fbalpha2012_cps1`, `fbalpha2012_cps2` | `.zip` |
| `nes` / `famicom` | 红白机 FC / NES | `fceumm` | `nestopia`, `quicknes` | `.nes`, `.zip` |
| `fds` | 磁碟机 Famicom Disk System | `fceumm` | `nestopia` | `.fds`, `.zip` |
| `sfc` / `snes` | 超级任天堂 SFC / SNES | `snes9x` | — | `.sfc`, `.smc`, `.zip` |
| `gb` / `gbc` | Game Boy / Color | `mgba` | `gambatte`, `gearboy`, `tgbdual` | `.gb`, `.gbc`, `.zip` |
| `gba` | Game Boy Advance | `mgba` | `vba_next` | `.gba`, `.zip` |
| `megadrive` / `genesis` | 世嘉 MD / Genesis | `genesis_plus_gx` | `picodrive` | `.md`, `.bin`, `.gen`, `.zip` |
| `sms` / `gamegear` | Master System / Game Gear | `genesis_plus_gx` | `gearsystem` | `.sms`, `.gg`, `.zip` |
| `psx` | PlayStation 1 | `pcsx_rearmed` | — | `.bin`, `.cue`, `.chd`, `.pbp` |

> 注：仓库已预置街机、FDS 与 PS1 等平台基础固件；如需补充额外 BIOS 文件，放入 `data/bios/<平台目录>/` 后重启服务即可自动刷新内置核心的 BIOS 清单指纹。

---

## 🚀 快速开始

### 方式一：Docker Compose 一键部署（推荐）

仓库内置多阶段 `Dockerfile` 与开箱即用的 `docker-compose.yml`：

```bash
git clone https://github.com/abcdshiwo/childhood-arcade.git
cd childhood-arcade

# 本地构建并后台启动
docker compose up -d --build
```

启动后浏览器访问：`http://localhost:3000`（或 `http://<你的服务器或NAS局域网IP>:3000`）。

- **初始管理员账号**：`admin`
- **初始管理员密码**：`admin123`（**首次登录后请立即在个人页修改密码，或在启动前通过环境变量设置强密码**）
- **持久化卷**：`./data:/data`（包含 SQLite 数据库 `app.db`、内容寻址资产库 `library-assets/` 与存档 `saves/`，容器重建不会丢失数据）

### 方式二：Node.js 源码运行 / 二次开发

**环境要求**：Node.js `>= 24`（需具备编译 `better-sqlite3` 的基础工具链或预编译环境）、npm。

```bash
# 1. 安装依赖
npm ci

# 2. 复制环境变量模板（全部可选）
cp .env.example .env

# 3. 开发模式（并发启动 Hono API :3000 + Vite HMR :5173）
npm run dev
```

生产构建与启动：

```bash
npm ci
npm run build
npm start
```

---

## ⚙️ 环境变量说明

所有环境变量均为可选，默认配置即可直接启动：

| 变量名 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3000` | HTTP 与 WebSocket 共用监听端口 |
| `HOST` | `0.0.0.0` | 监听地址（公网反代双机部署可设为 `127.0.0.1`） |
| `DB_PATH` | `data/app.db` | SQLite 数据库文件路径（Docker 镜像内默认为 `/data/app.db`） |
| `LIBRARY_ASSET_ROOT` | `data/library-assets` | SHA-256 内容寻址资产仓库根目录 |
| `CORES_DIR` | `data/cores` | 内置 WASM 核心目录（启动时自动扫描并注册至资产库） |
| `BIOS_DIR` | `data/bios` | 内置及用户补充的 BIOS 目录 |
| `SAVES_DIR` | `data/saves` | 云端即时存档存储目录 |
| `ADMIN_USERNAME` | `admin` | 空库首次启动自动创建的管理员用户名 |
| `ADMIN_PASSWORD` | `admin123` | 空库首次启动自动创建的管理员初始密码 |
| `COOKIE_SECURE` | `auto` | 会话 Cookie `Secure` 策略：`auto`（识别 HTTPS 与 `X-Forwarded-Proto`）、`true`、`false` |
| `MAX_UPLOAD_BYTES` | `104857600` | 网页单文件上传体积上限（默认 100 MiB，前后端自动同步） |
| `MAX_STATE_BYTES` | `8388608` | 单次云端即时存档体积上限（默认 8 MiB） |
| `TURN_URLS` | 空 | 逗号分隔的 `turn:` / `turns:` 地址列表，配置后为联机房间下发穿透服务器 |
| `TURN_SHARED_SECRET` | 空 | 与 Coturn `static-auth-secret` 对应的共享密钥，用于签发短期 HMAC 凭证 |
| `TURN_CREDENTIAL_TTL_SECONDS` | `3600` | 动态 TURN 凭证有效期（秒，范围 `60`–`86400`） |

---

## 🌐 反向代理与公网联机部署

- **Nginx + WebSocket 反代**：单端口同时承载静态资源、REST API 与 `/api/rooms/:code/ws` 信令通道，反代需透传 `Upgrade`、`Connection` 与 `X-Forwarded-Proto` 请求头。
- **跨网 TURN 中继**：跨运营商或对称型 NAT 环境下对战建议部署 Coturn。
- 完整的生产级 **Nginx 配置模板、Coturn 配置、systemd 守护单元与双机隧道部署指南** 位于 [`deploy/README.md`](./deploy/README.md)。

---

## 🏗 系统架构

```
┌─────────────────────────── Browser (Vue 3 + Vite 6) ───────────────────────────┐
│  Gallery / MyRoms / Admin / Rooms                                              │
│  Player ──▶ EmulatorPortal (Nostalgist 0.21 · RetroArch WASM · CRT Filter)     │
│                │ canvas.captureStream(60) + WebAudio MediaStreamDestination    │
│                ▼                                                               │
│         WebRTC PeerConnection (STUN / Coturn HMAC) ◀──▶ DataChannel (P2 Input) │
└──────────────────────────────────────┬─────────────────────────────────────────┘
                                       │ HTTP REST + WebSocket /api/rooms/:code/ws
┌──────────────────────────────────────▼─────────────────────────────────────────┐
│  Hono 4 Server (server/)                                                       │
│  ├── auth / settings / admin / saves / rooms / room-hub + turn-credentials     │
│  ├── roms / rom-builds / cores / bios (immutable SHA-256 artifact streaming)   │
│  └── fresh-bootstrap + core-seed + library migration state machine             │
└──────────────────┬───────────────────────────────────────┬─────────────────────┘
                   │ Drizzle ORM                           │ Content Store
┌──────────────────▼──────────────────┐ ┌──────────────────▼─────────────────────┐
│  SQLite (better-sqlite3, WAL)       │ │  data/library-assets/ & data/saves/    │
│  users · sessions · roms · builds   │ │  SHA-256 deduplicated cores, BIOS,     │
│  assets · validation_runs · rooms   │ │  ROM archives, thumbnails & states     │
└─────────────────────────────────────┘ └────────────────────────────────────────┘
```

---

## 🧪 测试与质量门禁

项目配备三层自动化测试矩阵（Node 契约/接口测试 + Vitest 组件测试 + Playwright 真实浏览器测试）以及提交前文件审计守卫：

```bash
# 运行全部三层测试套件（Node + Component + Browser）
npm test

# 分别运行单层套件
npm run test:node
npm run test:component
npm run test:browser

# 提交前检查暂存区（拦截私有 ROM / 存档 / 调试截图误提交）
npm run check:arcade-staged
```

---

## 📝 开源许可与免责声明

本项目基于 [MIT License](./LICENSE) 开源：
- `Copyright (c) 2026 abcdshiwo`
- `Copyright (c) 2026 YiZe`（致谢早期原型基础）

**版权声明**：本仓库**不附带、不分发任何商业游戏 ROM 文件**。请仅上传和游玩您拥有合法授权或个人合法备份的自有 ROM；仓库内置的开源模拟器核心遵循各自上游开源协议。

```
            ▸ PRESS START TO CONTINUE ◂
                 1985 ─ 2026 · v2.0
```
