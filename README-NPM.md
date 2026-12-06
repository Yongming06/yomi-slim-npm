# 无名杀引擎源码 · 单包 npm 构建工程（yomi-slim-npm）

本仓库是 `Yongming06/yomi-slim-src`（pnpm workspace 版源码仓）的**单包摊平版**：
根目录只有一个 `package.json`，用 **npm** 即可 `install → build → start`，不再需要 pnpm、不依赖 workspace 协议。
目的不是改玩法，而是**让构建工程在 npm 下把问题暴露出来**（AI Studio / 普通机器都能直接跑）。

- 上游：`libnoname/noname`（GPL-3.0-only，本仓库保留原 LICENSE）
- 参考仓（**未改动**）：`Yongming06/yomi-slim-src`
- 本仓库**不携带** 1.3GB 音频/立绘资产，见下文「裁剪说明」

## 1. 快速开始

要求：**Node.js ≥ 20.19**（实测 Node 24.21 / npm 11.19）。

```bash
npm install --no-audit --no-fund   # 安装依赖（约 240 个包）
npm run fetch-assets               # 拉取卡图/立绘/音效/字体（245 MB，见 §5；可选但推荐）
npm run build                      # 构建到 dist/（默认 lean：三步独立子进程；全量用 npm run build:full）
npm run start                      # 静态服务：http://0.0.0.0:3000/
```

其它命令：

| 命令 | 作用 |
|---|---|
| `npm run dev` | Vite dev server（`0.0.0.0:3000`）+ 文件后端（`127.0.0.1:8089`，`/readFile` `/writeFile` 等 dev 接口） |
| `npm run serve` | 等同 `npm run start`（只起静态服务，不重新构建） |
| `npm run fetch-assets` | 从 vc40 Release 下载资源包并解出 `apps/core/{image,audio,font,extension,theme}/`（幂等；`-- --force` 强制重解） |
| `npm run preview` | 构建 + 起服务（等价 `npm run build:lean && npm run start`；AI Studio 预览即用此命令） |
| `npm run build:lean` | **4GB / 0 swap 容器用**：jit / apps-core / 合并三步各起独立子进程（`--max-old-space-size`），子进程退出即释放内存（= 默认 `npm run build`） |
| `npm run build:full` | 全量构建：jit / apps-core / 合并**同一 Node 进程**顺序执行，内存峰值叠加（4GB 容器易 OOM，用默认 `npm run build`） |
| `npm run clean` | 删除 `dist/`、`apps/core/dist/`、`packages/jit/dist/` |

环境变量（`npm run start` / `serve`）：`HOST`（默认 `0.0.0.0`）、`PORT`（默认 `3000`）、`SERVE_DIR`（默认 `dist`）。

## 2. 目录结构

```
.
├── package.json            # 唯一的包清单（原 apps/core + packages/* + 根脚本的依赖合并于此）
├── tsconfig.json           # 原仓库根 tsconfig（slim 裁剪时丢失，已补回，否则 jit 的 d.ts 构建失败）
├── apps/core/              # 引擎本体（原 pnpm workspace 的 noname 包）
│   ├── index.html / noname.js / vite.config.ts
│   ├── scripts/build.ts    # 引擎 vite 构建（已去掉 @noname/jit 包名依赖）
│   ├── noname/ character/ card/ mode/ layout/ game/ typings/
│   ├── theme/              # 主题皮肤（104 个文件，**已入库**；fetch-assets 会原位刷新同一份字节）
│   └── image|audio|font|extension/   # 空占位（.gitkeep）
├── packages/
│   ├── jit/                # Vite 插件（src 为源码，构建时先用 tsup 编到 packages/jit/dist）
│   ├── fs/                 # dev 用文件后端（fastify；`npm run dev` 起在 8089）
│   ├── server/             # 联机服务端源码（不参与本构建，保留备查）
│   └── extension/          # 空（扩展包脚手架未承接，见 §5）
├── .cache/                 # 下载缓存（APK + manifest，git 忽略）
├── scripts/
│   ├── fetch-assets.mjs    # 资源拉取：下载 245 MB APK → 校验 → 解包（零额外依赖）
│   ├── build.ts            # 构建总入口：jit → apps/core → 合并 dist → postbuild-fix
│   ├── build-jit.ts        # 用 tsup API 构建 packages/jit
│   ├── dev.ts              # 并发起 fs 后端 + vite dev
│   ├── serve.mjs           # 零依赖静态服务器（node:http）
│   └── postbuild-fix.ts    # 清 .bak 污染 / 修 index.html 裸名 src / 断言
├── docs/                   # 空占位（构建会复制到 dist/docs）
└── dist/                   # 构建产物（git 忽略）
```

## 3. 从 pnpm workspace 到单包的改造映射

| 原状 | 单包做法 | 原因 |
|---|---|---|
| `pnpm-workspace.yaml` + 各子包 `package.json`（含 `workspace:*`） | 全部删除，依赖合并进根 `package.json` | npm 不支持 `workspace:` 协议，`npm install` 直接失败 |
| 根 `pnpm -F noname... build` | 根 `scripts/build.ts` 直接以 `apps/core` 为 cwd 调 `apps/core/scripts/build.ts` | 去掉包管理器过滤能力 |
| `pnpm -F @noname/jit build`（tsup CLI） | `scripts/build-jit.ts` 调 tsup **API**，显式 `cwd` + POSIX 绝对路径 | 见问题 2/3 |
| `import jit from "@noname/jit"` | `apps/core/scripts/build.ts` 顶层 `await import("../../../packages/jit/dist/index.js")` | 单包后没有 `@noname/jit` 包名可解析；jit 由根构建先行产出 |
| `pnpm -F ./packages/extension/** build` | 未承接（扩展脚手架依赖 workspace 的 `noname` 包） | 见 §5「未承接项」 |
| `pnpm -F @noname/fs dev` | `scripts/dev.ts` 用 `node + tsx` 直接跑 `packages/fs/src/entry.ts` | 不依赖包管理器 |
| 生产静态服务（原用 `@noname/fs` 起在 8089） | `scripts/serve.mjs`（node:http，零依赖，0.0.0.0:3000） | 生产态只需读文件；也避免把带写接口的 dev 后端暴露出去 |
| `import.meta.main` 判断入口 | 构建脚本直接 `await main()` | `import.meta.main` 只在 Node ≥ 24.2 存在，AI Studio 常见 Node 20/22 会「静默不执行」 |

## 4. npm 下暴露的问题清单（本仓库实际遇到 + 修法）

> 全部在**全新目录、全新 `npm install`**下复现；日志见交付回执中的 `_work/evidence/NPMSINGLE01-20261206/`。

| # | 报错 / 现象 | 根因 | 修法 |
|---|---|---|---|
| 1 | `npm install` 失败：`Unsupported URL Type "workspace:"` | 子包依赖写的是 `@noname/fs`/`@noname/jit`: `workspace:*`（pnpm 专有协议） | 删除所有子包 `package.json`，依赖平铺到根；源码改用相对路径 / 直接调用 |
| 2 | `tsup` 报 `Could not resolve "src/index.ts"` | 编程式 `build()` 不按 `process.chdir()` 解析相对 entry | 显式传 `cwd: packages/jit`，entry 用**绝对**路径 |
| 3 | `tsup` 报 `Cannot find ...\packages\jit\src\index.ts`（文件明明存在） | entry 走 `tinyglobby.glob()`，**Windows 反斜杠绝对路径匹配不到** | entry/outDir 统一转 POSIX（`\` → `/`） |
| 4 | `tsup` dts 阶段 TS2792/TS1192/TS1343（找不到 `vite`、`fs` 无默认导出、`import.meta` 不允许） | slim 裁剪时**丢了根 `tsconfig.json`**，TS 退回默认配置 | 补回根 `tsconfig.json`（target/module ESNext、moduleResolution Bundler、esModuleInterop） |
| 5 | 引擎构建报 `ReferenceError: jit is not defined` | 把 jit 的 `await import()` 放进了 `main()` 作用域，而 `buildSelf()` 在 main 外 | 提到模块顶层 `const { default: jit } = await import(...)` |
| 6 | `viteStaticCopy` / 合并步骤 `ENOENT`（`font`、`audio`、`image`、`extension`、`docs`） | 裁剪仓只有源码，这些资源目录本就不存在 | 建空占位目录 + `.gitkeep`；合并脚本对缺失目录只告警不失败 |
| 7 | `[vite:define] remove C:\...\Temp\esbuild-xxx: Access is denied.` | **宿主环境坑（非本仓库逻辑）**：esbuild 在 transform 大文件（本例 `eslint-linter-browserify/linter.mjs`，4.1 MB）时会写临时文件再删；在 **DSH 工作区路径下**删除必失败。同一份 `esbuild.exe`（sha256 相同、0.27.3/0.27.7 均试）放到工作区外（`D:\tmp-esb-test`、`%TEMP%`）即正常 | **构建放到工作区外目录执行**（本仓库验收即如此）；代码层面无需改动。若再遇到，用 `npm run build` 的日志定位是否又是该路径问题 |
| 8 | `npm warn install-scripts 3 packages have install scripts not yet covered by allowScripts` | npm 11.19 新增安装脚本白名单（`esbuild`/`core-js-bundle` 的 postinstall 未执行） | 不影响：esbuild 的平台二进制来自 optionalDependency `@esbuild/win32-x64`，postinstall 只是校验；`core-js-bundle` 的 postinstall 只是捐赠提示。无需 `install-scripts approve` |
| 9 | 构建末尾 `fatal: not a git repository` | `apps/core/scripts/build.ts` 的 `writeBuildInfo()` 会取 `git rev-parse HEAD`，非 git 环境取不到 | 已 try/catch，commit 记 `local`，属预期。正式发布时在 git 仓库内构建即可带上 commit |
| 10 | 解包后中文文件名乱码（`dc_zhangyì.mp3` → `dc_zhangy├¼.mp3`） | APK 内 **0 条 zip 条目带 UTF-8 flag（bit 11）**，按规范应视为 cp437；打包工具实际写的是 UTF-8 字节 | 对无 flag 的名字**直接按 UTF-8 解码**（等价 Python `name.encode("cp437").decode("utf-8")`），出现替换符再回退 latin1；`scripts/fetch-assets.mjs` 已内置 |

## 5. 裁剪说明与已知 404

- 仓库**不含** `image/`、`audio/`、`font/`、`extension/` 的真实资产（上游约 1.3 GB），只留空占位目录；
  `theme/` 例外：它只有 ~1 MB，已完整入库（104 文件），`fetch-assets` 也覆盖它（原位刷新，字节不变）；
  真实资源用 `npm run fetch-assets` 拉取：

  | 项 | 值 |
  |---|---|
  | 源 | `https://github.com/Yongming06/yomi-slim-vc40/releases/download/slim-vc40/yomi-release-1.0.29-slim-test1-lite-vc40-20261206-0350.apk` |
  | 大小 | **245,683,375 B** |
  | sha256 | `e35feec9e3732bd8060ac84daafecce909a47b159bce9e834b79ed3e8088c63a`（不符即停，不解包） |
  | 解出 | 只取 `assets/public/{image,audio,font,extension,theme}/**` → `apps/core/{image,audio,font,extension,theme}/` |
  | 缓存 | `.cache/`（已 gitignore）：APK 只下一次，之后校验后复用；`-- --force` 只强制重解 |
  | 依赖 | **零额外 npm 依赖**：脚本内置 ZIP 中央目录解析 + `node:zlib`，Linux/Windows 通用 |
  | 网络 | 直连 GitHub；若在公司/校园代理后报 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`，用系统证书重试：`NODE_OPTIONS=--use-system-ca npm run fetch-assets`（Node ≥ 22.15/24） |
- **未执行 `fetch-assets` 时**仍然可以构建/启动，只是以下资源会 404（属预期）：
  - `/image/character/*.jpg`、`/image/card/*.png` 等立绘/卡图；
  - `/audio/**` 音效与语音；
  - `/font/**` 字体；
  - `/extension/**` 扩展内容。
  - `theme/**` 不受影响：它已在仓库里，未执行 `fetch-assets` 也有样式。

### 5.1 实测已知 404（CHARLOAD02 · 全新目录 + 真浏览器 CDP 采集）

> **时间口径**：下表是 **`ae2f321` 时（补 `card_style` 之前）**的实测快照；其中第 3 行 `/theme/style/card`
> 已被后续提交消除，修后读数见 §5.2。

验收口径：全新目录 `npm install` → `npm run fetch-assets`（2503 文件 / 224.3 MB，其中 theme 104）→
`npm run build:lean` → `npm run start`（`127.0.0.1:3000`）；用 CDP 打开 `Network` / `Runtime` / `Log` 三域录全过程。
首页共 **3 次导航**（首次 + service worker 接管后的自刷新）、821 个响应：HTTP 4xx **6 条**（去重 5 类，见下表）；
`console.error` **0 条**、`exceptionThrown` **0 条**、`武将包《…》加载失败` **0 条**、`character/*.js` **32/32 = 200**；
`/character/<name>/index.js` 兼容 shim 抽测 `bingshi` / `standard` / `shenhua` / `yomi_char_ba` 均 200。

| # | 请求 | 次数 | 分类 | 成因（file:line / 证据） |
|---|---|---|---|---|
| 1 | `/preload.js` | 2 | 噪音（预期 404） | `apps/core/noname/entry.ts:71` 用动态 `import("/preload.js")` 探测 Electron 预加载；失败即回退 `init/browser.js` |
| 2 | `/favicon.ico` | 1 | 噪音 | 仓库与构建产物都没有 favicon |
| 3 | `/theme/style/card` | 1 | ~~上游同款~~ **已消除（见 §5.2）** | `game/config.json` 无 `card_style` 键（本仓与 APK 内同文件 **sha256 全等**：`112e7fbe87075eed…`）；`lib.init.css()` 的 `file` 为空时不拼 `/<file>.css`（`noname/library/init/index.js:173`），`<link>` 指向目录 ⇒ 404。样式本身齐全：`/theme/style/card/default.css` = 200 |
| 4 | `/image/background/ol_bg.jpg` | 1 | **lite 真缺**（容忍） | 首次启动把背景写成 `ol_bg`（`noname/library/init/index.js:525`）；lite APK `image/background/` 只有 3 张，无 `ol_bg.jpg` |
| 5 | `/audio/background/music_default.mp3` | 1 | **lite 真缺**（容忍） | `game/config.json` 的 `background_music: "music_default"`；lite APK `audio/background/` 只有 2 首，无 `music_default.mp3` |

另有一条**非 404** 的一次性 MIME 报错：`/jit-test.ts` 在首次访问（SW 未接管）时被静态服务以 `text/plain` 返回，
模块导入被拒；jit 插件的 service worker 接管后同一文件以 `text/javascript` 200 返回，属自愈噪音。

> 手动 `curl /theme/style/card` 仍会 404（它是目录，`scripts/serve.mjs` 对目录只尝试 `index.html`）；
> 但页面**已不再请求它**，样式请求改为 `/theme/style/card/default.css`，见 §5.2。

### 5.2 已消除的 404：`/theme/style/card`（补 `card_style`）

`apps/core/game/config.json` 增 `"card_style": "default"`：键名取自消费点
`noname/init/index.ts:954` 的 `config.get("card_style")`；值 `default` 是
`noname/library/index.js:2383` 菜单项的 `init`，对应文件 `theme/style/card/default.css`（13 B）。

- **为什么**：`lib.init.css(path, file)` 在 `file` 为空时不拼 `/<file>.css`
  （`noname/library/init/index.js:173`）⇒ 缺键时 `<link href="/theme/style/card">` 指向目录 ⇒ 每次加载固定 1～2 条 404。
- **修后实测**（全新目录 + CDP 两轮冷 profile）：852 / 980 个响应；`<link>` 请求
  **`/theme/style/card/default.css` → 200 `text/css`**，`/theme/style/card` 目录请求 **0 次**；
  HTTP 404 去重 **4 类**（`preload.js`×2 / `favicon.ico` / `ol_bg.jpg` / `music_default.mp3`）；
  `console.error` **0**、`exceptionThrown` **0**、`武将包《…》加载失败` **0**、`character/*.js` **32/32 = 200**。
- **与 APK 的有意偏离**：本仓 `game/config.json` 因此不再与 APK 内 `assets/public/game/config.json`
  sha256 全等（APK 原值 `112e7fbe…`，本仓修后 `7d3766c5…`）。这是创作者 2026-12-06 拍板的**有意补默认值**；
  若要让 vc40/APK 也一致，需在 vc40 侧同样补该键。

### 5.3 其它已知小瑕疵与静态后端口径

- 已知小瑕疵（**上游同款行为，不影响启动**）：`dist/index.html` 的 importmap 里 `pinyin-pro` 指向
  `/node_modules/pinyin-pro/dist/index.js`，而 Vite 实际产出的是 `dist/node_modules/pinyin-pro/dist/esm/index.js`；
  当前构建产物中**没有任何裸 `pinyin-pro` import**，所以不会被请求。若要给扩展用裸导入，请改 importmap 指向 `esm/index.mjs`。
- **静态模式的文件后端**：`npm run start` 的 `scripts/serve.mjs` 内置同源**只读**文件后端
  （`/checkFile` `/readFile` `/readFileAsText` `/getFileList`，从 `dist/` 读），
  启动探测通过、控制台不再报 `文件读写函数初始化失败: IO_ERROR`；
  `/writeFile` 等写接口只写**进程内内存覆盖层**（会话内可读回、刷新即失，不落盘），
  删除磁盘文件返回 `501 只读模式`（明确失败，不静默）。
- **未承接项（不是静默删功能，是明示不做）**：
  - `init:extension` 扩展脚手架：模板依赖 pnpm workspace 的 `noname` 包，npm 单包下无法成立；
    模板保留在 `scripts/extension-template/`（已去掉 `workspace:*`），源码参考仍在 `yomi-slim-src`。
  - `lint`：slim 裁剪仓没有 `eslint.config.js`，本工程不提供 lint 脚本。
  - `packages/server`：联机服务端源码保留，但不在本构建链内（引擎构建不引用它）。

### 5.4 复验：武将包 shim（`9b46554`）与 `/character/<name>/index.ts` 404 噪音

`9b46554` 把 `scripts/assemble.ts:74` 生成的 32 个 `dist/character/<name>/index.js` 从
`export { default } from "../<name>.js"` 改成**副作用导入** `import "../<name>.js"` ——
`<name>.js` 是经典脚本、末尾 `define({...})` 自注册，**没有 ESM 导出**，旧写法会在链接期报
`does not provide an export named 'default'`。

**关于 `/character/<name>/index.ts` 404（加载器探测噪音，不影响加载）**：`noname/init/import.ts:8-10` 按构建态选路径 ——
`import.meta.env.DEV ? `/character/${name}/index` : `/character/${name}`；`importFunction()`（同文件 `:56-60`）先试 `.js`，
仅在**安全上下文**下失败时回落 `.ts`。⇒ dev（vite）里会先探 `/character/<name>/index.js`、再探 `.../index.ts`，
这两次 404 只是"先试 dev 路径"的**噪音**，随后生产路径 `/character/<name>.js` 200、加载不受影响。
**本仓 `build:lean` + `start` 的产物实测：生产构建里加载器根本不请求 `index.*`** ——
CDP 五轮（`SHIMVERIFY-20261206`）里 `/character/*/index.js` 与 `*.ts` 的请求数均为 **0**，
32 个包全走 `/character/<name>.js`（**32/32 = 200**）。因此探针里的 `shimAll200=false` **不代表 shim 坏了**，
而是"生产路径不请求 shim"。

**复验读数**（全新目录 clone `9b46554` → `npm install` → `npm run fetch-assets`（2503 文件 / 224.3 MB）→
`npm run build:lean`（EXIT=0，assemble 报 32 个 shim）→ `npm run start` 3000；headless Edge 冷 profile，5 轮）：

| 判据 | 读数 |
|---|---|
| console / exception 里的 `does not provide an export named 'default'` | **0** |
| `武将包《…》加载失败` | **0** |
| `console.error` / `exceptionThrown` | **0 / 0** |
| `character/<name>.js` | **32/32 = 200**；`loadingFailed` 只有 SW 接管的 `net::ERR_ABORTED`，无资源型失败 |
| 主菜单「启」→ 选将 | DOM 出现「选择角色」框（例：界郭图逢纪 / 亚子（礼服） / 徐盛 —— 来自 3 个不同包） |
| 「自由选将」将池 | `.character` 节点 **418** 个（跨包：雷电将军 / 摩拉克斯 / 神曹操 / 神关羽 …） |
| HTTP 404 去重 | **6 类**：`/preload.js` / `/favicon.ico` / `/image/background/ol_bg.jpg` / `/audio/background/music_default.mp3` / `/font/huangcao.woff2` / `/font/xingkai.woff2`（最后两个属 lite **真缺**：`fetch-assets` 只带 `motoyamaru` / `shousha` / `suits` / `xinwei` 四个字体） |
| `/character/<name>/index.js` · `.ts` 请求 | **0 · 0**（见上：生产路径不请求） |

**shim 到底给谁用**：`005a68f` 的提交说明写明「AI Studio 预览实测请求 `/character/<name>/index.js`」——
即只有**会走 `/character/<name>/index.js` 的环境**（AI Studio 预览）才吃这 32 个 shim；
本仓 `build:lean` + `serve` 走 `/character/<name>.js`，**不会请求 shim**。
**A/B 反证**（同一产物、同一静态服务、冷 profile）：把 `dist/character/yomi_char_ba/index.js` 换回旧写法
`export { default } from "../yomi_char_ba.js";` 再跑一轮，读数**完全不变**（`exportNamedDefault` 0 / `packLoadFailed` 0 /
`console.error` 0 / `character/<name>.js` 32/32）——正好证明这两个路径在本环境里是**解耦**的：
本环境的加载失败风险为 0，而 shim 的正确性（副作用导入非 `export { default }`）**只能在 AI Studio 预览里验证**，
本轮标记为「**待 AI Studio 复验**」，不做「已修」声明。

> 另有一条**随选将出现的** 404（4/5 轮未命中、1 轮命中）：`/image/character/xin_zhangliang.jpg`。
> 该 id 在 `dist/character/rank.js` / `refresh.js` 里有定义，但 lite 资产集（`apps/core/image/character/`，861 个文件）里只有
> `re_zhangliang.jpg`，**属 lite 真缺立绘**，不影响加载与对局（引擎回落到默认立绘）。

## 5.5 低内存构建（4GB 容器 / 无 swap）

`npm run build:full` 在**同一个 Node 进程**里先建 jit（tsup + terser 压 4MB service-worker），再 `execFileSync` 起 apps/core 的 vite；
AI Studio 4GB/0swap 实测两步峰值叠加会 OOM 重启。**自 2026-12-07 起 `npm run build` 默认就是 lean（内部即本命令）**，全量构建保留为 `npm run build:full`：

```bash
npm run build          # = build:lean（默认）
npm run build:lean     # 显式写法，二者等价
```

- 三步各自 `node --max-old-space-size=<cap> tsx ...` **独立子进程**：`jit 1536MB` → `apps/core 1536MB` → `assemble 512MB`；
- 子进程退出后内存归还 OS，父进程只做编排（RSS 约 50–80MB），不再有「父进程扛着 jit 峰值」；
- 任一步非 0 立即中止并打印该步耗时；产物与 `npm run build:full` 完全一致（同 `dist/index.html` + postbuild-fix 断言）。

## 6. AI Studio / 容器导入提示

1. 选 **Node.js** 运行时，版本 ≥ 20.19（推荐 22 或 24）。
2. **AI Studio 预览用 `npm run preview`**（= `npm run build:lean` + `npm run start`）：一条命令完成构建并起服务。
   已经构建过（`dist/index.html` 存在）时，直接 `npm run start` 即可，不必重复构建。
3. **容器重置后**（`node_modules` / `dist` / 下载的资源全丢）必须按序重跑：
   `npm install` → `npm run fetch-assets` → `npm run preview`（或 `npm run build:lean` + `npm run start`）。
4. **`build` 默认 lean**：`npm run build` 等价 `npm run build:lean`（三步独立子进程）；全量单进程构建保留为 `npm run build:full`。
   4GB / 0 swap 容器请**不要**用 `build:full`，会 OOM 重启 —— 低内存口径见 §5.5。
5. 启动建议显式给 `HOST=0.0.0.0 PORT=3000`（容器里默认 `PORT=8080` 常被 nginx 占用）。
6. 服务监听 **`0.0.0.0:3000`**（容器/云 IDE 需要非回环地址才能被代理访问）；`npm run dev` 同样监听 `0.0.0.0:3000`。
7. `npm run dev` 会额外起 `127.0.0.1:8089` 的文件后端（引擎 dev 专用接口），**不要只暴露 3000 以外的端口**。
   端口可用环境变量覆盖：`YOMI_DEV_PORT`（8081）、`YOMI_DEV_HOST`（127.0.0.1）、`YOMI_FS_PORT`（8089）、`YOMI_SIGNER_PORT`（8791）；
   后端没起时代理会返回错误状态，但 **dev server 不会崩**。
8. 首次 `npm install` 约 240 个包（网络正常时 1–4 分钟）。

## 7. 本次验收记录（2026-12-06）

在**工作区外的全新目录** `D:\tmp-npmbuild-20261206`（不复用任何 node_modules、不使用 pnpm）：

| 步骤 | 命令 | 结果 |
|---|---|---|
| 安装 | `npm install --no-audit --no-fund` | EXIT=0，`added 239 packages` |
| 构建 | `npm run build` | EXIT=0，`dist/` 1,130 个文件 / 62 MB，含 `dist/index.html`；`[postbuild-fix] .bak 清理 0 个 / 裸名 src 修复 4 处 / 断言通过` |
| 启动 | `npm run start` | `[serve] ... http://0.0.0.0:3000/` |
| 探活 | `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/` | `200`（`/noname/entry.js`、`/game/game.js` 同为 200） |

仓库自身（不含 `node_modules`、`dist`）：**846 个文件 / 30 MB**，无密钥、无 `workspace:` 引用、无锁文件。

### 7.1 默认构建切 lean（2026-12-07 · PREVIEW01）

`build` 改指 `scripts/build-lean.mjs`（全量入口保留为 `build:full`）、`preview` 改走 `build:lean` 之后，在同一克隆（HEAD `307948c`，工作区外目录 `D:\Documents\_npmwork-20261207`）复验：

| 步骤 | 命令 | 结果 |
|---|---|---|
| 安装 | `npm install --no-audit --no-fund` | EXIT=0（node v24.21.0 / npm 11.19.0） |
| 构建 | `npm run build:lean` | EXIT=0；`dist/` 1,162 个文件 / 62 MB，含 `dist/index.html`；`[postbuild-fix] .bak 清理 0 个 / 裸名 src 修复 4 处 / 断言通过` |
| 启动 | `HOST=0.0.0.0 PORT=3000 npm run start` | `[serve] ... http://0.0.0.0:3000/`（root 指向 `dist/`） |
| 探活 | `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/` | **200**（`/noname/entry.js`、`/game/game.js` 同为 200） |

命令解析（`node -e` 实读 `package.json`）：`build` = `build:lean` = `node scripts/build-lean.mjs`；`build:full` = `tsx scripts/build.ts`；`preview` = `npm run build:lean && npm run start`；`dev` 未改（`tsx scripts/dev.ts`，仍走 Vite）。
