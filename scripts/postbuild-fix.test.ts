// [BUILD01] postbuild-fix 单测：用现成产物做真实样本，不重建、不碰生产
// 运行：cd noname && pnpm exec tsx scripts/postbuild-fix.test.ts
//
// 事实更正（2026-11-30 1208 实测）：`dist.new-perf02/index.html` **裸名已为 0**
//   —— 它的 35402 B 是「PERF02 部署后处理修复过」的大小，不是"含 4 处裸名"的大小。
//   ⇒ 样本 2 改为**由已修复产物合成回裸名**（把 4 处相对路径 src 换回 `src="vue"`），
//     这样才是对 fixIndexHtml 的真实测试，而不是依赖一个不成立的前提。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fixIndexHtml, assertNoBareSrc, cleanBakFiles, readVueRelTarget } from "./postbuild-fix.ts";

const BARE = /src="([^"./][^"]*)"/g;
const countBare = (s: string) => [...s.matchAll(BARE)].length;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
	console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " | " + extra : ""}`);
	if (!cond) fail++;
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "postbuild-fix-test-"));

// ── 样本 1：当前生产 dist/index.html（已修复 → 期望 0 裸名、0 修复、字节不变）
const s1 = path.join(tmp, "prod.html");
fs.copyFileSync("dist/index.html", s1);
const b1 = fs.statSync(s1).size;
const h1 = fs.readFileSync(s1, "utf8");
ok("样本1 改前裸名=0", countBare(h1) === 0, `bare=${countBare(h1)} bytes=${b1}`);
const fixed1 = fixIndexHtml(s1);
const b1b = fs.statSync(s1).size;
ok("样本1 修复处数=0", fixed1 === 0, `fixed=${fixed1}`);
ok("样本1 字节不变", b1 === b1b, `${b1} -> ${b1b}`);
try {
	assertNoBareSrc(s1);
	ok("样本1 断言通过", true);
} catch (e: any) {
	ok("样本1 断言通过", false, e.message);
}

// ── 样本 2：合成 4 处裸名（复现构建缺陷），验证 fixer 能修回 importmap 相对路径
const s2 = path.join(tmp, "synthetic-bare.html");
const real = fs.readFileSync("dist/index.html", "utf8");
const vueRel = readVueRelTarget(real);
const withRel = real.split(`src="${vueRel}"`).length - 1;
ok("样本2 前置：已修复产物中相对路径出现≥4", withRel >= 4, `occurrences=${withRel}`);
const synthetic = real.split(`src="${vueRel}"`).slice(0, 5).join('src="vue"'); // 前 4 处换回裸名
fs.writeFileSync(s2, synthetic);
const before = countBare(synthetic);
ok("样本2 改前裸名=4", before === 4, `bare=${before}`);
const fixed2 = fixIndexHtml(s2);
const h2b = fs.readFileSync(s2, "utf8");
ok("样本2 修复处数=4", fixed2 === 4, `fixed=${fixed2}`);
ok("样本2 修复后裸名=0", countBare(h2b) === 0, `bare=${countBare(h2b)}`);
ok("样本2 出现相对路径", h2b.includes(`src="${vueRel}"`), `vueRel=${vueRel}`);
ok("样本2 vueRel 以 ./ 开头", vueRel.startsWith("./"), vueRel);
try {
	assertNoBareSrc(s2);
	ok("样本2 断言通过", true);
} catch (e: any) {
	ok("样本2 断言通过", false, e.message);
}

// ── 样本 3：.bak-* 清理（递归、只删 .bak-*、保留正常文件）
const dir3 = path.join(tmp, "bak");
fs.mkdirSync(path.join(dir3, "sub"), { recursive: true });
fs.writeFileSync(path.join(dir3, "a.js"), "x");
fs.writeFileSync(path.join(dir3, "a.js.bak-20260101-000000"), "x");
fs.writeFileSync(path.join(dir3, "sub", "b.js.bak-repack-20261029-220630.js"), "x");
fs.writeFileSync(path.join(dir3, "sub", "keep.js"), "x");
const removed = cleanBakFiles(dir3);
ok("样本3 删除 .bak=2", removed === 2, `removed=${removed}`);
ok(
	"样本3 保留正常文件",
	fs.existsSync(path.join(dir3, "a.js")) && fs.existsSync(path.join(dir3, "sub", "keep.js")),
	"a.js/keep.js 仍在"
);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fail === 0 ? "TOTAL: PASS" : `TOTAL: FAIL ${fail}`);
process.exit(fail === 0 ? 0 : 1);
