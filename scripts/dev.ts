/**
 * 开发模式：同时启动
 *   1) packages/fs 文件后端（dev 专用 /readFile /writeFile 等接口，127.0.0.1:8089）；
 *   2) apps/core 的 Vite dev server（0.0.0.0:3000，AI Studio / 局域网可访问）。
 *
 * 原工程由 `pnpm -F ... dev` 起两个进程；单包后直接用 node 调 tsx / vite 的 CLI，
 * 不依赖任何包管理器的 workspace 过滤能力。
 */
import { spawn } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const tsxCli = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const viteCli = path.join(root, "node_modules", "vite", "bin", "vite.js");

const children = [];

function run(label, cwd, args) {
    console.log(`[dev] 启动 ${label}: node ${args.join(" ")}  (cwd=${cwd})`);
    const child = spawn(process.execPath, args, { cwd, stdio: "inherit" });
    child.on("exit", code => {
        console.log(`[dev] ${label} 退出，code=${code}`);
    });
    children.push(child);
}

// 1) 文件后端（--debug 避免自动开浏览器；--dirname 指向 apps/core）
run("fs-server", root, [tsxCli, "packages/fs/src/entry.ts", "--debug", "--dirname=apps/core"]);
// 2) Vite dev server
run("vite", path.join(root, "apps/core"), [viteCli, "--host", "0.0.0.0", "--port", "3000"]);

for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
        for (const child of children) child.kill("SIGTERM");
        process.exit(0);
    });
}
