# 子项目 D：游戏库精细化管理与联机对战增强设计说明

- **日期**：2026-12-26
- **状态**：待用户确认
- **前置基线**：`main` @ `d1ec4f7`（子项目 A、B、C 已全部合入并通过 GitHub Actions CI）

---

## 1. 背景与目标

在完成开箱即用加固（子项目 A）、多槽位存档与操控热键（子项目 B）、本地 1P–4P 多人同屏与客厅手柄导航（子项目 C）之后，平台在**日常建库效率**与**多人联机房间秩序**上仍存在两类高频体验短板：

1. **游戏库精细化管理短板**：
   - `UploadDialog.vue` 仅支持单文件上传，玩家整理十几个 FC / GBA / SFC / MD ROM 时需要反复弹窗逐个提交。
   - 手动上传的主机与街机 ROM 没有关联导入批次缩略图，在游戏库中一律显示 `NO SIGNAL` 占位图，缺少本地上传封面与游戏内一键截屏设为封面的能力。
   - `Gallery.vue` 仅有厂商大类（街机 / 任天堂 / 世嘉 / 索尼）Tab，缺少按具体主机平台（如 FC、SFC、GBA、MD、PS1）过滤以及「最近游玩」快捷入口。
2. **联机对战秩序与状态感知短板**：
   - 多名访客进入同一房间（`allowPlay = true`）时，所有访客的按键与投币脉冲都会无差别注入主机 2P，导致多人围观时互相抢键串键。
   - 房间内与对战大厅缺少实时 WebRTC 往返延迟（`Ping ms`）质量指示及房间在线人数展示；手柄与移动端玩家打字不便，缺少一键快捷互动短语。

本子项目在不改动受 SHA-256 契约锁定的 SQLite 表结构（零 DDL 变更）前提下，一次性补齐上述全部能力并同步更新 `README.md` v2 功能文档。

---

## 2. 核心设计方案

### 2.1 多文件批量拖拽上传队列（`UploadDialog.vue`）

- **统一队列模型**：
  - `<input type="file" multiple>` 与拖拽区支持一次选入或追加多个 ROM 文件，队列项结构为：
    `{ id, file, title, platform, status: 'pending' | 'uploading' | 'done' | 'error', progress, error, rom }`。
  - 文件入队时自动提取无扩展名标题、调用 `guessPlatform(file.name)` 推断平台，并校验 `file.size <= maxBytes`（超限项直接标记 `error`，不阻塞同批其余文件）。
- **单文件 / 多文件自适应视图**：
  - **单文件（`queue.length <= 1`）**：完整保留现有标题输入、平台网格、`isPublic` 开关及「作为已有游戏的版本（`asVariant`）」父 ROM 选择体验。
  - **多文件批量队列（`queue.length > 1`）**：
    - 展示可滚动的文件队列清单，每行支持独立修改标题、独立切换 `<select>` 目标平台、查看进度百分比 / `✓ 已上传` / `✕ 错误原因` 以及移除单条项；同时提供「统一套用平台」快捷下拉（便于批量导入 `.zip` 格式的 FC / SFC / GBA ROM）。
    - 底部保留共享的 `isPublic` 公开开关（遵循 `canPublishDirectly` 权限），隐藏仅适用于单文件的 `asVariant` 变体绑定。
- **串行可靠上传**：
  - 点击上传后按队列顺序串行调用 `POST /api/roms/upload`，避免并发请求争抢后端 `contentStore.acquireMutationLock` 导致 `503 内容库正在维护`。
  - 每成功上传一项立即 `emit('uploaded', rom)` 实时刷新 `MyRoms.vue` 列表；全部成功自动关闭弹窗，若有失败项则保留失败队列支持修正平台或一键重试。

### 2.2 自定义游戏封面与游戏内一键截屏设为封面

- **零 DDL 契约兼容存储（`POST /api/roms/:id/thumbnail`）**：
  - 鉴权：要求已登录，且当前用户为该 ROM 所有者或管理员（`rom.userId === user.id || user.role === 'admin'`），否则返回 `403`。
  - 输入校验：支持 `multipart/form-data`（`file` 字段）与原始二进制图像体，大小上限 `5 MB`（超限返回 `413`）；服务端严格校验文件头魔数（PNG `89 50 4E 47`、JPEG `FF D8 FF`、WebP `RIFF....WEBP`），拒绝 SVG / HTML 等非位图格式（返回 `400`）。
  - 内容寻址落盘与引用更新：
    1. 获取 `contentStore.acquireMutationLock`，通过 `contentStore.putBytes({ bytes, expectedSha256, expectedSize, kind: 'thumbnail' })` 写入去重内容库。
    2. 在 SQLite 事务中查找或创建 `assets`（`kind = 'thumbnail'`），插入新的 `rom_asset_refs` 记录（`romId`, `assetId`, `matchKind = 'exact'`, `sourceSetName = rom.setNameNormalized`, `sourceFileSha256 = sha256`, `importBatchId = null`），并更新 `roms.activeThumbnailRefId = newRef.id`。
    3. 清理该 ROM 先前被替换的手动缩略图引用（仅限 `importBatchId IS NULL` 的旧 `rom_asset_refs` 行，绝不触碰任何导入批次历史记录），并在事务外回收无任何引用的孤儿缩略图文件。
  - 缓存与权限联动：`GET /api/roms/:id/thumbnail?v=<sha256>` 现有逻辑对 `importBatchId === null` 的公开封面自动返回 `public, max-age=0, must-revalidate`、对私有封面返回 `private, no-store`，且 `Gallery.vue` 自动展示 `本作截图` 标记。
- **双入口前端交互**：
  - **`MyRoms.vue` 本地封面上传**：每行展示 `4:3` 迷你封面缩略图与「封面」上传按钮（`data-testid="upload-cover-btn"`），选图后即刻上传并刷新当前行封面。
  - **游戏内一键截屏设为封面（`useEmulator.js` + `EmulatorPortal.vue` + `ControlPopover.vue` + `Player.vue`）**：
    - `useEmulator` 新增 `captureCoverBlob()`：从运行中模拟器截取清晰画面并按比例限制最大边 `640px` 导出 PNG `Blob`。
    - 当单人或房主有该 ROM 编辑权限（所有者或管理员）且模拟器已启动时，`ControlPopover.vue` 显示「设为游戏封面」按钮（`data-testid="ctrl-set-cover"`），点击一键抓帧上传并弹出 Toast 提示。

### 2.3 细粒度主机平台筛选与「最近游玩」快捷标签

- **`src/composables/useRecentPlays.js`**：
  - 按当前登录用户隔离存储（`recent-plays:<userId|guest>`）最多 `24` 条 `{ romId, playedAt }` 记录。
  - `Player.vue` 在本地模拟器启动完成（`onBooted`）或联机访客收到主机视频画面（`onVideoPlaying`）时自动调用 `recordRecentPlay(romMeta.id)`。
- **`Gallery.vue` 增强**：
  - 顶栏平台 Tab 新增「最近游玩」标签（`data-testid="recent-tab"`，按最近游玩时间倒序排列已加载库中匹配的 ROM）。
  - `.filter-bar` 在现有「核心」「版本类型」旁新增「具体平台」下拉框（`data-testid="platform-filter"`，按当前可见 ROM 动态列出如 `街机 (ARCADE)`、`FC`、`NES`、`SFC`、`GBA`、`MD`、`PS1` 等），与厂商 Tab、`hasFilters`、`clearFilters()` 完整联动，且兼容手柄 `A` 键循环切换。

### 2.4 联机房间 2P 专席控制权交接（Player 2 Seat Handoff）

- **信令中心状态管理（`server/room-hub.js`）**：
  - 内存房间结构新增 `allowPlay: boolean` 与 `p2PeerId: string | null`，并导出 `getOnlinePeerCount(code)` 与 `setRoomAllowPlay(code, allowPlay)`（供 `PATCH /api/rooms/:code` 实时同步权限；当 `allowPlay` 改为 `false` 时自动清空 `p2PeerId` 并广播）。
  - **自动入座与离席规则**：
    - 当 `allowPlay !== false` 且房间当前无在场 `p2PeerId` 时，首位加入的非房主访客自动获得 `p2PeerId`（保持单访客开房即玩体验）；后续加入的访客默认处于观战席（`p2PeerId !== peer.id`），彻底杜绝多人同时进房抢键。
    - 当执掌 `2P` 的访客离开房间时，`p2PeerId` 重置为 `null` 并随 `peer-left` 广播，避免把正在观战的其他访客突然推上场。
  - **专席交接信令消息**：
    - `assign-p2`（仅房主可发）：指定某个在场非房主 `peerId` 接管 `2P`，或传 `null` 收回为全员观战。
    - `claim-p2`（访客在 `allowPlay && !p2PeerId` 空缺时可发）：主动坐上 `2P` 席位。
    - `release-p2`（当前 `2P` 访客可发）：主动让出 `2P` 回到观战席，方便朋友轮流接力上机。
    - 每次变更均向全房广播 `{ type: 'seat-updated', p2PeerId, allowPlay }`，`welcome` / `peer-joined` / `peer-left` 同步携带 `p2PeerId` 与 `allowPlay`。
- **主机与访客双向门禁及防卡键保护（`useWebRTC.js` + `Player.vue`）**：
  - `useWebRTC.js` 的 `onDataMessage(message, entry.peerId)` 透传发送方 `peerId`。
  - 主机跟踪 `heldNetplayP2Buttons` 集合：每当 `p2PeerId` 切换、访客断线或 `allowPlay` 关闭时，立即释放所有未松开的 P2 按键与脉冲（`dispatchP2Button('up', btn)` + `releaseMappedPulses('p2')`），防止交接瞬间残留方向键/攻击键长按。
  - 主机仅接受当前授权 `p2PeerId` 发来的 `input` 与 `control-pulse`（若旧版最小测试桩 `welcome` 未携带 `p2PeerId` 字段，则自动回退兼容单访客直通模式）。
  - 访客端仅当自身为当前 `p2PeerId` 且 `allowPlay !== false` 时才开启键盘/手柄/虚拟按键转发与投币开始按钮。

### 2.5 实时 WebRTC Ping 延迟指示灯、大厅在线人数与快捷互动短语

- **WebRTC DataChannel RTT 测量（`useWebRTC.js`）**：
  - 在已打开的 `controls` 数据通道上每 `2000 ms` 发送轻量 `{ type: 'ping', ts }`，对端立即回包 `{ type: 'pong', ts }`，计算应用层真实往返耗时 `rttMs` 并通过 `onLatency(rttMs, peerId)` 回调上报，组件销毁或通道关闭时自动清理定时器。
  - 信号质量分级：`<= 60 ms` 绿色（极佳）、`61–140 ms` 黄色（良好）、`> 140 ms` 红色（高延迟）。
- **UI 呈现（`Player.vue`、`RoomPanel.vue`、`Rooms.vue`）**：
  - `Player.vue` 顶栏房间徽章 `.room-chip` 实时显示在线人数 + 当前联机 `Ping ms` 质量圆点。
  - `RoomPanel.vue` 成员列表展示每位成员身份标签（`主机` / `2P 玩家` / `观战`）、`Ping ms` 徽章以及席位操作按钮（房主端显示「设为 2P / 收回 2P」，访客端显示「坐上 2P / 让出 2P」）。
  - `server/routes/rooms.js` 在 `GET /api/rooms` 与 `GET /api/rooms/mine` 返回 `onlineCount`，`Rooms.vue` 房间卡片实时展示 `X 人在线`。
- **房间快捷互动短语（`RoomPanel.vue`）**：
  - 聊天输入框上方提供单行快捷短语栏（`🪙 投币开打！`、`🔥 漂亮！`、`⏳ 等我一下`、`🎮 换人上！`、`👏 好配合！`），内置 `1.2s` 防刷屏冷却，一键调用现有 `send` 聊天通道发送。

---

## 3. 测试与验收标准

1. **后端与信令单测（`node --test`）**：
   - `POST /api/roms/:id/thumbnail`：验证 PNG/JPEG/WebP 魔数通过、SVG/伪造头拦截、5MB 大小限制、非所有者 `403`、内容寻址去重与旧手动缩略图引用回收、契约数据库完整性。
   - `server/room-hub.js` & `useWebRTC.js`：验证首位访客自动入座 `2P`、第二位访默认观战、房主 `assign-p2` 交接/收回、访客 `release-p2` / `claim-p2` 接力、`onlineCount` 统计，以及 DataChannel `ping`/`pong` RTT 计算与定时器清理。
2. **前端组件测试（`vitest`）**：
   - `UploadDialog.vue` 多文件拖拽队列自动识别平台、逐项串行上传进度与结果处理。
   - `Gallery.vue` 具体主机平台下拉筛选与「最近游玩」Tab 排序过滤。
   - `RoomPanel.vue` 2P 席位标签与交接按钮、Ping 延迟展示、快捷短语发送与冷却。
3. **全量回归与文档同步**：
   - 更新 `README.md` 功能总览，确保 `npm audit --omit=dev`、`npm test`（Node + Component + Browser 全三层）、`npm run build`、`test/repo-sanitization.test.js`、`npm run check:arcade-staged` 全部零错误通过。
