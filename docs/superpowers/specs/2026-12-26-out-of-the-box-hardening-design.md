# 子项目 A：部署开箱即用、核心 Bug 清零与开源脱敏重构设计规格

- **日期**：2026-12-26
- **范围**：路线图第 1 阶段（子项目 A）
- **状态**：已确认设计，待实施计划展开

---

## 1. 背景与目标

在合并 `webemu` 的不可变内容寻址游戏库、三阶段数据库迁移、656 款双语街机目录与 WebRTC TURN 穿透能力后，当前 `main` 分支具备扎实的生产底座，但面向「全新开源自托管部署」与「日常网页端使用」仍存在以下阻断问题与体验缺陷：

1. **全新空库无法直接启动，且内置核心未自动入库**：空库首次执行 `npm run dev` / `npm start` / `docker compose up` 时，迁移仅推进到 `expanded` 阶段便抛出需手动执行 `migrate-library.js` 的异常；且 `data/cores` 与 `data/bios` 未自动注册到 `core_artifacts` 表，空库无法上传任何 ROM。
2. **Docker 持久化路径缺失**：`Dockerfile` 与 `docker-entrypoint.sh` 未配置 `LIBRARY_ASSET_ROOT=/data/library-assets`，导致容器内上传的 ROM 写入临时文件系统，容器重建后丢失。
3. **局域网 / NAS HTTP 部署登录死循环**：`server/middleware/auth.js` 在 `NODE_ENV=production`（Docker 默认）下无条件给 `session` Cookie 添加 `Secure`，导致 `http://<NAS_IP>:3000` 访问时浏览器拒收 Cookie。
4. **网页端手动上传闭环断裂与 100MB 硬编码限制**：网页上传的 ROM 无 `build_validation_runs` 冒烟记录（`compatStatus = 'unverified'`），被公开接口与建房接口一律以 `409` 拒绝；且前端 `UploadDialog.vue` 硬编码了 `100 MB` 上限，修改 `MAX_UPLOAD_BYTES` 环境变量对前端无效。
5. **联机房间聊天框按键冲突**：访客在聊天框输入时被 `Player.vue` 的 `document` 捕获阶段监听拦截（`e.preventDefault()`），导致绑定为游戏按键的字母无法输入并误触发 2P 操作；主机在聊天框打字时事件冒泡至 `window`/`document`，误触发 RetroArch 1P 按键。
6. **文档、品牌署名与部署模板未脱敏**：`README.md` 与页脚仍停留在旧版架构与旧作者信息；`deploy/`、历史计划文档与部分测试用例中残留了私有部署域名和公网服务器 IP。

本子项目旨在一次性清零上述全部部署与核心可用性问题，实现真正的「一行命令开箱即用」与干净的通用开源发布标准。

---

## 2. 架构与模块设计

### 2.1 全新空库原子自举与内置核心/BIOS 自动入库

#### 2.1.1 空库识别与直达 `contracted` 自举（`server/db/fresh-bootstrap.js` + `server/db/index.js`）

- **空库判定（`isFreshEmptyDatabase(sqlite)`）**：
  查询 `sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`，仅当用户表与 `__drizzle_migrations` 表数量均为 `0` 时判定为全新空白数据库。
- **空库自举流程（`bootstrapFreshDatabase(sqlite, options)`）**：
  1. 调用现有 `loadMigrationManifest` 按序执行 `0000_baseline` 与 `0001_arcade_library_expand`；
  2. 在同一即时写事务内，确认 `roms`、`rooms`、`save_states`、`favorites` 行数均为 `0`，将 `library_migration_state.phase` 推进至 `'backfilled'`；
  3. 执行 `server/db/contract-migrations/0001_arcade_library_contract.sql` 的全部收缩语句，将 `library_migration_state.phase` 设为 `'contracted'`，并在 `__drizzle_migrations` 写入 `0002_arcade_library_contract_baseline` 的精确哈希与时间戳；
  4. 交由 `prepareDatabaseForRuntime(sqlite)` 完成后续契约结构校验（`assertContractOwnershipSchema`）以及未来增量迁移。
- **存量半迁移库保护不变**：
  若数据库启动时已包含任何表（非空白数据库）且 `phase !== 'contracted'`，`isFreshEmptyDatabase(sqlite)` 返回 `false`，直接进入 `prepareDatabaseForRuntime(sqlite)` 并按既有 fail-closed 策略报错退出，确保现有 280 项迁移安全测试零回归。

#### 2.1.2 内置核心与 BIOS 幂等种子化（`server/services/core-seed.js`）

- **触发时机**：`server/db/index.js` 的 `runMigrations()` 在数据库到达 `contracted` 且创建初始管理员后，调用 `seedBuiltinCores(sqlite, { coresDir, biosDir, assetRoot })`。
- **扫描与入库规则**：
  - 支持环境变量 `CORES_DIR`（默认 `data/cores`）、`BIOS_DIR`（默认 `data/bios`）、`LIBRARY_ASSET_ROOT`（默认 `data/library-assets`）；若 `CORES_DIR` 目录不存在或为空则安全跳过（不阻塞自定义纯测试环境）。
  - 遍历仓库内置核心集合（`fbneo`、`mame2003_plus`、`fbalpha2012`、`fbalpha2012_cps1`、`fbalpha2012_cps2`、`fceumm`、`nestopia`、`quicknes`、`snes9x`、`mgba`、`gambatte`、`gearboy`、`tgbdual`、`vba_next`、`genesis_plus_gx`、`picodrive`、`gearsystem`、`pcsx_rearmed`）：
    - 当 `<core>.js` 与 `<core>.wasm` 同时存在，且数据库中尚无该 `coreName` 的 `is_enabled = 1` 记录时：
      1. 使用 `contentStore.putBytes` 将 `.js`（`hashMode: 'lf-normalized-text'`）与 `.wasm`（`hashMode: 'raw'`）存入 `LIBRARY_ASSET_ROOT` 并通过 `ensureAssetRecord` 写入 `assets`；
      2. 按核心平台关联扫描对应 BIOS 目录（街机核心关联 `BIOS_DIR/arcade/*.zip`，`fceumm`/`nestopia` 关联 `BIOS_DIR/fds/disksys.rom`，`pcsx_rearmed` 关联 `BIOS_DIR/psx/*.bin` 中实际存在的文件），生成有序 `core-bios-manifest-v1` JSON 并存入 `assets`；
      3. 计算确定性 `computeCoreArtifactFingerprint`（`displayVersion: 'builtin-v1'`，`sourceCommit: 'builtin-seed'`），写入 `core_artifacts`（`is_enabled = 1`，`provenance_json` 包含标准 `bios.members` 结构，确保 `/api/cores/...` 与 `/api/bios/...` 路由可直接读取）。
  - **幂等性**：若某 `coreName` 已存在已启用的 `core_artifacts` 记录（例如生产环境已通过导入契约注册了精确版本的 `fbneo`），则跳过该核心，绝不覆盖生产已锁定的核心契约。

#### 2.1.3 Docker 与环境变量持久化对齐

- **`Dockerfile`**：`ENV` 新增 `LIBRARY_ASSET_ROOT=/data/library-assets` 与 `COOKIE_SECURE=auto`。
- **`docker-entrypoint.sh`**：初始化目录增加 `/data/library-assets`。
- **`docker-compose.yml` & `.env.example`**：补充 `LIBRARY_ASSET_ROOT`、`COOKIE_SECURE`、`MAX_STATE_BYTES`、`TURN_URLS`、`TURN_SHARED_SECRET`、`TURN_CREDENTIAL_TTL_SECONDS` 说明。
- **`.gitignore`**：新增 `data/library-assets/`，防止本地运行生成的寻址资产误入工作区。

---

### 2.2 自适应 `Secure` Cookie 策略（`server/middleware/auth.js`）

- 新增纯函数 `shouldUseSecureCookie(c, env = process.env)`：
  1. 读取 `String(env.COOKIE_SECURE ?? 'auto').trim().toLowerCase()`；
  2. 若为 `'true'` 或 `'1'`，返回 `true`；
  3. 若为 `'false'` 或 `'0'`，返回 `false`；
  4. 默认 `'auto'` 模式：
     - 检查 `c.req.header('x-forwarded-proto')` 首跳（按逗号分割取第 1 项去空白并小写），若存在则判断是否为 `'https'`；
     - 否则解析 `c.req.url`，判断协议是否为 `'https:'`。
- `setCookie(c, token, expiresAt)` 与 `clearCookie(c)` 统一根据 `shouldUseSecureCookie(c)` 决定是否附加 `Secure` 属性。

---

### 2.3 网页手动上传分级信任与动态上传大小限制

#### 2.3.1 站点设置与配置下发（`server/routes/settings.js`、`src/views/Admin.vue`）

- `settings.js`：
  - `DEFAULTS` 新增 `allowUserPublicUpload: '0'`，加入 `PUBLIC_KEYS` 与 `WRITABLE_KEYS`；
  - 新增导出函数 `getMaxUploadBytes(env = process.env)`（解析 `env.MAX_UPLOAD_BYTES`，正整数有效，否则回退 `100 * 1024 * 1024`）；
  - `GET /api/settings` 响应体合并返回 `maxUploadBytes: getMaxUploadBytes()`（只读数值字段，不可通过 `PATCH /api/admin/settings` 覆写）。
- `Admin.vue`：
  - 在「站点设置」面板新增「允许普通用户直接公开上传的 ROM」开关（绑定 `form.allowUserPublicUpload`，说明文案：“关闭时普通用户上传的 ROM 默认私密，仍可自建房间对战；管理员上传不受限制”）。

#### 2.3.2 构建来源识别与公开/建房判定（`server/services/publication-policy.js`、`server/routes/roms.js`、`server/routes/rooms.js`）

- **来源定义**：
  - **批量导入构建（Batch Build）**：在 `batch_build_refs` 表中存在引用的 `romBuildId`，或由旧库回填（`legacy-opaque-v1`）产生且无手动标记的构建。
  - **网页手动上传构建（Manual Build）**：通过 `POST /api/roms/upload` 创建，在 `rom_builds.static_failure_details_json` 中显式记录 `{"sourceKind":"manual","runtimeArchiveFileName":"..."}` 且不在 `batch_build_refs` 中。
- **`publicationMode({ rom, build, hasBatchReference = false, isManualBuild = false })` 扩展**：
  1. `build.compatStatus === 'ready'` → 返回 `'verified'`；
  2. `isManualBuild && !hasBatchReference && build.staticStatus === 'complete'` → 返回 `'manual'`；
  3. 实验开关 `experimentalPublicationEnabled()` 命中时 → 返回 `'experimental'`；
  4. 其余情况 → 返回 `null`。
- **手动上传公开权限规则（`canPublishRom({ user, build, isManualBuild, allowUserPublicUpload })`）**：
  - 若 `build.compatStatus === 'ready'`：允许上传者本人或管理员设为公开；
  - 若为 `isManualBuild && build.staticStatus === 'complete'`：
    - `user.role === 'admin'` → **允许**在上传时直接设 `isPublic = true` 或通过 `PATCH /api/roms/:id` 切换为公开；
    - 普通用户 → 仅当 `allowUserPublicUpload === '1'` 时允许设为公开；否则上传时强制 `isPublic = false`，调用 `PATCH /api/roms/:id { isPublic: true }` 返回 `403`（`{ error: '当前仅管理员可公开未验证的手动上传 ROM' }`）；
  - 已公开的 ROM 无论当前状态如何，上传者或管理员均可随时切回 `isPublic = false`（私密）。
- **建房联机规则（`server/routes/rooms.js` `readyActiveBuild`）**：
  - 当目标 ROM 存在 `staticStatus === 'complete'` 的 `activeBuildId` 时：
    - 若构建为批量导入构建：仍要求 `publicationMode` 非空（即 `'verified'` 或开启实验模式下的 `'experimental'`）；
    - 若构建为手动上传构建（`isManualBuild`）：只要请求者通过了 `rooms.js` 的 ROM 访问校验（ROM 归属本人、`rom.isPublic === true` 或管理员），`readyActiveBuild` 即返回 `{ build, core, publicationMode: 'manual' }`，允许创建公开或私密对战房间！
- **前端界面联动（`UploadDialog.vue`、`MyRoms.vue`、`Admin.vue`）**：
  - `UploadDialog.vue`：
    - 通过 `useSettings()` 获取 `settings.maxUploadBytes`（未加载完成时回退 `100 * 1024 * 1024`），动态展示 `最大 X MB` 并以此做前端体积拦截；
    - 仅当 `isAdmin || settings.allowUserPublicUpload === '1'` 时可开启「公开给所有玩家」开关；否则禁用该开关并显示提示文案“当前站点仅管理员可直接公开上传，上传后你仍可自己游玩或开房联机”。
  - `MyRoms.vue` 与 `Admin.vue`：
    - 将原有的 `rom.compatStatus !== 'ready'` 硬禁用逻辑更新为辅助判定 `canToggleRomPublic(rom, { isAdmin, allowUserPublicUpload })`，让管理员及授权下的手动上传 ROM（`publicationMode === 'manual'`）可在列表页顺畅切换公开/私密，并展示清晰状态标签（`手动上传` / `已验证` / `待验证`）。

---

### 2.4 联机聊天输入焦点隔离（`src/utils/editableTarget.js`、`src/views/Player.vue`、`src/components/emulator-portal/RoomPanel.vue`）

- 新增轻量工具函数 `src/utils/editableTarget.js`：
  - `isEditableEventTarget(target)`：当 `target` 为元素且满足 `tagName` 属于 `INPUT` / `TEXTAREA` / `SELECT`，或 `target.isContentEditable === true`，或 `target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')` 非空时返回 `true`。
- `src/views/Player.vue`：
  - `guestKeyHandler(e)`：若 `isEditableEventTarget(e.target)` 为 `true`，立即 `return`（不调用 `e.preventDefault()`，不发送 WebRTC `input` 数据帧）；
  - `onKeyDown(e)`：若 `isEditableEventTarget(e.target)` 为 `true`，按 `Escape` 时仅对目标输入框执行 `e.target.blur?.()` 而不触发 `goBack()` 退出游戏。
- `src/components/emulator-portal/RoomPanel.vue`：
  - 在聊天 `<input>`（或外层 `.room-panel` 表单区域）绑定 `@keydown.stop`、`@keyup.stop`、`@keypress.stop`，阻断键盘事件向 `document`/`window` 冒泡，防止主机端 Emscripten/RetroArch 全局键盘监听器在房主打字时触发 1P 移动、投币或开始键，同时保持表单自身的 `Enter` 提交与输入功能完整可用。

---

### 2.5 `README.md` 重写、品牌更新与公网配置全面脱敏

- **`README.md` 全量重写**：
  - 移除已失效的旧演示站链接、旧 Docker Hub 镜像地址与过时说明；
  - 系统呈现 v2 完整特性：14 大怀旧平台、多街机核心（FBNeo / MAME2003+ / FBAlpha2012 CPS1·CPS2）、SHA-256 内容寻址不可变构建仓库、656 款街机中英双语检索目录、街机投币/开始脉冲顶栏与 CRT 扫描线滤镜、WebRTC + Coturn 穿透对战与断线自愈、MOBA 多点触控与连发、自适应局域网/反代登录与分级上传体系；
  - 更新准确的源码开发、生产运行、Docker / Docker Compose 部署命令、完整环境变量表与 Nginx / Coturn 反代说明。
- **页脚与许可证合规更新**：
  - `src/App.vue`：页脚更新为 `{{ settings.siteTitle }} · Maintained by abcdshiwo · v2.0`；
  - `LICENSE`：在 MIT 许可头保留原始 `Copyright (c) 2026 YiZe` 声明的同时，新增 `Copyright (c) 2026 abcdshiwo`。
- **仓库公网信息脱敏**：
  - 将 `.github/workflows/ci.yml`、`deploy/**`、`docs/superpowers/**`、`tools/arcade-smoke/README.md` 以及 `test/**` 中的真实域名、反向代理/中继公网 IP、应用内网源站公网 IP 与非标 SSH 端口，全部替换为 RFC 2606 / RFC 5737 保留示例值：
    - 域名：`arcade.example.com`
    - 代理/TURN 示例 IP：`203.0.113.10`
    - 应用机示例 IP：`198.51.100.20`
    - 示例 SSH 端口：`2222`
  - 保证 `.github/workflows/ci.yml` 中的 Nginx 自签证书校验、SSHD `Match` 语法校验与 Systemd 单元校验全部同步适配并通过。

---

## 3. 测试与验收标准

1. **空库自举与核心种子测试（`test/fresh-bootstrap.test.js`）**：
   - 全新空白 SQLite 文件执行 `runMigrations()` 后，`library_migration_state.phase` 为 `'contracted'`，默认管理员创建成功，`core_artifacts` 自动注册内置核心与对应 BIOS；
   - 紧接着在空库上调用 `POST /api/roms/upload` 上传 `.nes` / `.zip` 文件返回 `200`，构建与资产完整可下载；
   - 已处于 `expanded` 或 `backfilled` 的半迁移数据库启动时依旧拒绝并提示运行 `migrate-library.js`（既有迁移安全测试全部保持通过）。
2. **自适应 Cookie 测试（`test/auth-cookie.test.js`）**：
   - `NODE_ENV=production` 下通过 `http://192.168.1.10:3000/api/auth/login` 登录，响应 `Set-Cookie` **不含** `Secure`；
   - 带 `X-Forwarded-Proto: https` 或 `https://` 请求时，响应 `Set-Cookie` **包含** `Secure`；
   - `COOKIE_SECURE=true` 与 `COOKIE_SECURE=false` 强制覆盖生效。
3. **手动上传分级信任与动态大小测试（`test/manual-upload-policy.test.js`）**：
   - `GET /api/settings` 返回服务端配置的 `maxUploadBytes` 与 `allowUserPublicUpload`；
   - 管理员手动上传并传 `isPublic=true` 直接公开成功，出现在 `GET /api/roms/public`；
   - 普通用户在 `allowUserPublicUpload='0'` 时上传始终为私密，手动 `PATCH` 公开返回 `403`，但可用该私有 ROM 成功调用 `POST /api/rooms` 创建对战房间；
   - 开启 `allowUserPublicUpload='1'` 后，普通用户可上传公开或切换公开；
   - 批量导入（含 `batch_build_refs`）的未验证构建依旧禁止公开与建房（除非开启实验开关）。
4. **聊天输入焦点隔离测试（`test/chat-input-isolation.test.js` & 组件测试）**：
   - 在 `RoomPanel` 聊天输入框聚焦输入 `w`、`a`、`s`、`d`、`j`、`k`、`1`、`Enter` 时，既不触发 `e.preventDefault()` 吞字，也不向父级 `document`/`window` 冒泡触发主机或访客游戏按键；失焦回到画布后游戏按键恢复正常。
5. **脱敏守卫测试（`test/repo-sanitization.test.js`）**：
   - 扫描仓库所有受 Git 跟踪的文本文件，确保不包含任何原私有域名、公网服务器 IP 或非标运维端口残留。
6. **全量回归门禁**：
   - `npm test`（Node + Component + Browser 全套）、`npm run build`、`npm audit --omit=dev`、`npm run check:arcade-staged` 与 GitHub Actions CI 全部 0 错误通过。
