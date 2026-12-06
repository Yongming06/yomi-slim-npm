// [BUILD01] 构建后处理：裸名 src 根治 + .bak 污染清理
// 用途：`scripts/build.ts` 在 dist 组装完成后调用 fixDist()，失败即抛错（build.ts 转成 exit 1）。
// 背景：
//   1) vite build 对部分 chunk 产出裸名 `src="vue"` —— importmap 只作用于 `import` 语句，
//      不管 `<script src>`；浏览器把裸名当相对路径 → `/vue` 404 → 相关 Vue 组件模块加载失败
//      （2026-11-30 两次实测：DIST01 手工修、PERF02 重建后复发）。
//   2) 构建把 `*.bak-*`（历史备份）一并打进了 dist，属产物污染。

import fs from "node:fs";
import path from "node:path";

/** 裸名 src 的统一正则：src 值不以 "." 或 "/" 开头的即为裸名 */
const BARE_SRC_RE = /src="([^"./][^"]*)"/g;

/** 从 index.html 的 importmap 里读出 vue 的目标路径，并转成相对（./）形式 */
export function readVueRelTarget(html: string): string {
	const m = html.match(/"vue"\s*:\s*"([^"]+)"/);
	if (!m || !m[1]) {
		throw new Error("[postbuild-fix] importmap 中找不到 vue 映射，拒绝静默跳过");
	}
	const v = m[1];
	return v.startsWith("/") ? "." + v : v;
}

/** 把 index.html 里的裸名 src="vue" 替换为 importmap 中的相对路径；返回修复处数 */
export function fixIndexHtml(indexFile: string): number {
	const html = fs.readFileSync(indexFile, "utf8");
	const vueRel = readVueRelTarget(html);
	let changed = 0;
	const out = html.replace(BARE_SRC_RE, (full: string, bare: string) => {
		if (bare === "vue") {
			changed++;
			return `src="${vueRel}"`;
		}
		return full; // 其它裸名不动，交给 assertNoBareSrc 报错
	});
	if (changed > 0) {
		fs.writeFileSync(indexFile, out);
	}
	return changed;
}

/** 断言：index.html 中不得再有裸名 src；有则抛错（fail-closed） */
export function assertNoBareSrc(indexFile: string): void {
	const html = fs.readFileSync(indexFile, "utf8");
	const bad: string[] = [];
	for (const m of html.matchAll(BARE_SRC_RE)) {
		bad.push(m[1]);
	}
	if (bad.length > 0) {
		throw new Error(`[postbuild-fix] 残留裸名 src ${bad.length} 处：${[...new Set(bad)].join(", ")}`);
	}
}

/** 递归删除 dist 内的 *.bak-* 文件；返回删除个数 */
export function cleanBakFiles(rootDir: string): number {
	let removed = 0;
	const walk = (dir: string): void => {
		for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
			const p = path.join(dir, ent.name);
			if (ent.isDirectory()) {
				walk(p);
			} else if (ent.name.includes(".bak-")) {
				fs.unlinkSync(p);
				removed++;
			}
		}
	};
	if (fs.existsSync(rootDir)) {
		walk(rootDir);
	}
	return removed;
}

/** 构建后总入口：清理 → 修复 → 断言（任何一步失败都抛错） */
export function fixDist(distDir = "dist"): { removedBak: number; fixedSrc: number } {
	const indexFile = path.join(distDir, "index.html");
	if (!fs.existsSync(indexFile)) {
		throw new Error(`[postbuild-fix] 找不到 ${indexFile}`);
	}
	const removedBak = cleanBakFiles(distDir);
	const fixedSrc = fixIndexHtml(indexFile);
	assertNoBareSrc(indexFile);
	console.log(
		`[postbuild-fix] .bak 清理 ${removedBak} 个 / 裸名 src 修复 ${fixedSrc} 处 / 断言通过（裸名 0）`
	);
	return { removedBak, fixedSrc };
}
