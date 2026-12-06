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

step("3/4 合并产物到 dist/");
console.log("合并打包结果");
await fs.rm("dist", { recursive: true, force: true });
await fs.mkdir("dist", { recursive: true });
await fs.cp("apps/core/dist", "dist", { recursive: true });

// 资源目录保持空占位（仓库不携带 1.3GB 资产）；构建照常通过，运行时资源 404 属预期。
for (const dir of ["audio", "image", "extension"]) {
    const src = path.join("apps/core", dir);
    if (!existsSync(src)) {
        console.warn(`[build] 跳过缺失目录 ${src}（空占位）`);
        continue;
    }
    await fs.cp(src, path.join("dist", dir), { recursive: true });
}
if (existsSync("docs")) {
    await fs.cp("docs", "dist/docs", { recursive: true });
}
if (existsSync(".nomedia")) {
    await fs.cp(".nomedia", "dist/.nomedia");
}
if (existsSync("LICENSE")) {
    await fs.cp("LICENSE", "dist/LICENSE");
}
if (existsSync("README.md")) {
    await fs.cp("README.md", "dist/README.md");
}

step("4/4 构建后处理（postbuild-fix）");
const { fixDist } = await import("./postbuild-fix.ts");
fixDist();

if (!existsSync("dist/index.html")) {
    throw new Error("[build] dist/index.html 缺失，构建失败");
}
console.log("\n[build] 完成：dist/index.html 已生成");
