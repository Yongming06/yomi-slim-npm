/**
 * 单包 npm 构建总入口。
 *
 * 原 pnpm workspace 的构建链是三层：
 *   根 scripts/build.ts  →  pnpm -F noname... build（apps/core/scripts/build.ts）  →  pnpm -F @noname/jit build
 * 摊平成单包后改为在本文件里顺序执行，不再依赖 pnpm 的 -F 过滤：
 *   1) buildJit()   —— 用 tsup 构建 packages/jit（vite 插件，必须先生成 dist）；
 *   2) core build   —— 以 apps/core 为 cwd 运行 apps/core/scripts/build.ts（vite 多入口构建）；
 *   3) 合并产物     —— apps/core/dist + 静态资产 → 根 dist；
 *   4) postbuild    —— 清 .bak 污染、修 index.html 裸名 src、断言（失败 exit 1）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { buildJit } from "./build-jit.ts";

const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);

function step(name: string) {
    console.log(`\n===== [build] ${name} =====`);
}

step("1/4 构建 packages/jit（vite 插件）");
await buildJit();

step("2/4 构建 apps/core（vite）");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
if (!existsSync(tsxCli)) {
    throw new Error(`[build] 找不到 tsx CLI：${tsxCli}（请先执行 npm install）`);
}
execFileSync(process.execPath, [tsxCli, "scripts/build.ts"], {
    cwd: path.join(root, "apps/core"),
    stdio: "inherit",
});

step("3/4 合并产物到 dist/ + postbuild-fix");
const { assemble } = await import("./assemble.ts");
await assemble();


