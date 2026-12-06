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

    await addCharacterIndexStubs();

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

/**
 * 兼容 shim：为每个武将包额外产出 `dist/character/<name>/index.js`（re-export 同名平铺产物）。
 *
 * 背景（CHARLOAD01）：`apps/core/noname/init/import.ts:9` 在生产构建里按
 *   `/character/${name}` + `.js` → `/character/<name>.js` 加载；
 * 但 AI Studio 预览环境实测请求的是 `/character/<name>/index.js`（DEV 分支形态）。
 * 无论哪条分支，补一个「同名目录 + index.js 转出口」都能命中，且不改任何玩法代码。
 * 只生成转出口（不复制文件），体积可忽略。
 */
async function addCharacterIndexStubs(): Promise<void> {
    const src = path.join(root, "dist", "character");
    if (!existsSync(src)) return;
    const entries = await fs.readdir(src, { withFileTypes: true });
    let n = 0;
    for (const ent of entries) {
        if (!ent.isFile() || !ent.name.endsWith(".js")) continue;
        const name = ent.name.slice(0, -3);
        const dir = path.join(src, name);
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, "index.js"), `// 副作用导入：<name>.js 是经典脚本，靠末尾 define({...}) 自注册，没有 ESM 导出\nimport "../${name}.js";\n`, "utf8");
        n++;
    }
    console.log(`[assemble] 武将包兼容 shim：${n} 个 character/<name>/index.js`);
}
