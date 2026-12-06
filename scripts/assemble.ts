/**
 * 组装阶段：apps/core/dist + 静态资产 → 根 dist，然后跑 postbuild-fix 断言。
 * 单独成文件，是为了让 build:lean 可以用独立子进程执行（进程退出即释放内存）。
 */
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);

export async function assemble(): Promise<void> {
    console.log("合并打包结果");
    await fs.rm("dist", { recursive: true, force: true });
    await fs.mkdir("dist", { recursive: true });
    await fs.cp("apps/core/dist", "dist", { recursive: true });

    // 资源目录保持空占位（仓库不携带资产）；构建照常通过，运行时资源 404 属预期。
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

    const { fixDist } = await import("./postbuild-fix.ts");
    fixDist();

    if (!existsSync("dist/index.html")) {
        throw new Error("[build] dist/index.html 缺失，构建失败");
    }
    console.log("\n[build] 完成：dist/index.html 已生成");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
    await assemble();
}
