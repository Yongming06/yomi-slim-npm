/**
 * 构建 packages/jit（原 @noname/jit，pnpm workspace 包）。
 *
 * 原工程由 `pnpm -F @noname/jit build` 调用 packages/jit/build.ts；
 * 单包后直接调用 tsup API。
 *
 * ⚠ npm 实测坑（NPMSINGLE01）：
 *   1) tsup 编程式 `build()` 的 entry 走 `tinyglobby.glob()`，**Windows 反斜杠绝对路径匹配不到**
 *      ⇒ `Cannot find ...\src\index.ts`；必须传正斜杠（POSIX）路径。
 *   2) 仅 `process.chdir()` 也不够（实测报 `Could not resolve "src/index.ts"`），
 *      还要显式给 `cwd`，让 tsup 的 esbuild/tsconfig 解析有确定基准。
 */
import { build } from "tsup";
import fs from "node:fs/promises";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const jitDir = path.join(root, "packages", "jit");
const jitDist = path.join(jitDir, "dist");

export async function buildJit(): Promise<void> {
    if (!(await fs.stat(jitDir).catch(() => null))) {
        throw new Error(`[build-jit] 找不到 ${jitDir}`);
    }
    // tinyglobby 只认正斜杠路径（Windows 反斜杠会「Cannot find」）
const posix = (p: string) => p.replace(/\\/g, "/");
const entry = (name: string) => posix(path.join(jitDir, "src", name));

    // vite 插件本体（node 侧，core 构建脚本直接 import）
    await build({
        config: false,
        cwd: jitDir,
        clean: true,
        entry: [entry("index.ts")],
        outDir: posix(jitDist),
        format: ["esm"],
        platform: "node",
        dts: true,
    });
    // 浏览器侧入口（会被注入 index.html）
    await build({
        config: false,
        cwd: jitDir,
        entry: [entry("entry.ts")],
        outDir: posix(jitDist),
        format: ["esm"],
        platform: "browser",
    });
    // service-worker（打包 typescript / @vue/compiler-sfc / dedent）
    await build({
        config: false,
        cwd: jitDir,
        entry: [entry("service-worker/index.ts")],
        outDir: posix(path.join(jitDist, "service-worker")),
        format: ["esm"],
        platform: "browser",
        bundle: true,
        noExternal: ["typescript", "@vue/compiler-sfc", "dedent"],
        minify: "terser",
    });
    await fs.cp(path.join(jitDir, "public"), path.join(jitDist, "public"), { recursive: true });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
    await buildJit();
    console.log("[build-jit] packages/jit 构建完成");
}
