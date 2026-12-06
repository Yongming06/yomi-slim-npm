/**
 * 低内存构建（4GB / 0 swap 容器用）：`npm run build:lean`。
 *
 * 与 `npm run build` 的区别只有「进程边界」：
 *   build      —— 同一个 Node 进程里依次 buildJit → execFileSync(core) → assemble；
 *                 jit 与 core 的内存峰值会叠在父进程上（AI Studio 实测 OOM）。
 *   build:lean —— 每一步都 spawn 一个**独立 Node 子进程**，`--max-old-space-size` 给硬上限，
 *                 子进程退出即把内存还给 OS；父进程只做编排（RSS 通常 < 100MB）。
 *
 * 步骤：jit(tsup+terser) → apps/core(vite) → assemble(合并+postbuild)。
 * 任一步非 0 立即退出，并打印该步的耗时与父进程 RSS。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);

const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
if (!fs.existsSync(tsxCli)) {
    console.error(`[build:lean] 找不到 tsx CLI：${tsxCli}（请先 npm install）`);
    process.exit(1);
}

// 每步的堆上限：jit 要 terser 压缩 4MB service-worker；core 是 vite 多入口；assemble 很小。
const steps = [
    { name: "1/3 jit（tsup + terser）", cwd: root, args: ["scripts/build-jit.ts"], heap: 1536 },
    { name: "2/3 apps/core（vite）", cwd: path.join(root, "apps/core"), args: ["scripts/build.ts"], heap: 1536 },
    { name: "3/3 assemble（合并 + postbuild-fix）", cwd: root, args: ["scripts/assemble.ts"], heap: 512 },
];

const rssMB = () => `${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB`;
console.log(`[build:lean] 父进程 RSS 起始：${rssMB()}；每步独立子进程 + --max-old-space-size`);

for (const step of steps) {
    const t0 = Date.now();
    console.log(`\n===== [build:lean] ${step.name}（heap ${step.heap}MB，cwd=${path.relative(root, step.cwd) || "."}）=====`);
    const r = spawnSync(process.execPath, [`--max-old-space-size=${step.heap}`, tsxCli, ...step.args], {
        cwd: step.cwd,
        stdio: "inherit",
        env: process.env,
    });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.error) {
        console.error(`[build:lean] 步骤失败：${r.error.message}`);
        process.exit(1);
    }
    if (r.status !== 0) {
        console.error(`[build:lean] 步骤「${step.name}」退出码 ${r.status}（${secs}s），终止构建。`);
        process.exit(r.status ?? 1);
    }
    console.log(`[build:lean] 完成：${step.name}（${secs}s）；子进程已退出，父进程 RSS ${rssMB()}`);
}

if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
    console.error("[build:lean] dist/index.html 缺失，构建失败");
    process.exit(1);
}
console.log("\n[build:lean] 全部完成：dist/index.html 已生成");
