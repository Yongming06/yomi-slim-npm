#!/usr/bin/env node
/**
 * fetch-assets：从 vc40 slim Release 拉取资源包（APK），解出
 *   assets/public/{image,audio,font,extension,theme}/**  →  apps/core/{image,audio,font,extension,theme}/
 *
 * 设计要点（对应工单 ORD-20261206-1625-NPMSINGLE-FETCH01）：
 * 1. 零额外 npm 依赖：手写 ZIP 中央目录解析 + node:zlib 解压（Linux/Windows、Node >= 20 通用）；
 * 2. 强校验：下载完成后先比字节数 245,683,375，再比 sha256，不符立即停（exit 1），绝不解包；
 * 3. 编码坑：APK 内 0 条 zip 条目带 UTF-8 flag（bit 11），按规范应视为 cp437；
 *    但打包工具实际写的是 UTF-8 字节 ⇒ 直接按 UTF-8 解码即可还原中文名
 *    （等价于 Python 的 name.encode("cp437").decode("utf-8")）。解码出替换符时才回退 latin1；
 * 4. 幂等：.cache/assets-manifest.json 记录 sha 与计数；命中且目录非空则跳过，--force 强制重解；
 * 5. 资源不进 git：只写 apps/core/{image,audio,font,extension,theme}/。前四棵在 apps/core/.gitignore 里被忽略；
 *    theme 例外——它已经以 104 个文件完整入库（与 APK 内 assets/public/theme/** 逐字节一致），
 *    解包只是同一份字节的原位覆盖，故不写忽略规则（写忽略反而会掩盖未来新增文件）。
 *
 * 用法：
 *   node scripts/fetch-assets.mjs            # 缺什么补什么（已就绪则跳过）
 *   node scripts/fetch-assets.mjs --force    # 强制重新解包（仍复用已校验的 APK 缓存）
 *   node scripts/fetch-assets.mjs --apk <p>  # 用本地 APK（仍做字节数与 sha256 校验）
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const CORE = path.join(ROOT, "apps", "core");
const CACHE = path.join(ROOT, ".cache");

const APK_URL =
    "https://github.com/Yongming06/yomi-slim-vc40/releases/download/slim-vc40/yomi-release-1.0.29-slim-test1-lite-vc40-20261206-0350.apk";
const APK_NAME = "yomi-release-1.0.29-slim-test1-lite-vc40-20261206-0350.apk";
const EXPECT_SIZE = 245683375;
const EXPECT_SHA256 = "e35feec9e3732bd8060ac84daafecce909a47b159bce9e834b79ed3e8088c63a";

/** 只解这些子树（theme 已在 git 里，解包是逐字节相同的原位刷新） */
const TOP_DIRS = ["image", "audio", "font", "extension", "theme"];
const PUBLIC_PREFIX = "assets/public/";

const argv = process.argv.slice(2);
const FORCE = argv.includes("--force");
const apkArgIndex = argv.indexOf("--apk");
const apkOverride = apkArgIndex >= 0 ? argv[apkArgIndex + 1] : null;

const log = (...a) => console.log("[fetch-assets]", ...a);
const fail = msg => {
    console.error(`[fetch-assets] 失败：${msg}`);
    process.exit(1);
};

/* ------------------------------------------------------------------ */
/* 1. 下载 + 校验                                                      */
/* ------------------------------------------------------------------ */

async function sha256File(file) {
    const hash = crypto.createHash("sha256");
    await pipeline(fs.createReadStream(file), hash);
    return hash.digest("hex");
}

async function verify(file) {
    const st = await fsp.stat(file);
    if (st.size !== EXPECT_SIZE) return { ok: false, reason: `字节数 ${st.size} != ${EXPECT_SIZE}` };
    const sha = await sha256File(file);
    if (sha !== EXPECT_SHA256) return { ok: false, reason: `sha256 ${sha} != ${EXPECT_SHA256}` };
    return { ok: true, sha };
}

async function download(url, dest) {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    const part = `${dest}.part`;
    log(`下载 ${url}`);
    log(`  -> ${dest}`);
    let res;
    try {
        res = await fetch(url, { redirect: "follow" });
    } catch (e) {
        const code = e?.cause?.code || e?.code || "";
        if (String(code).includes("CERT") || String(code).includes("UNABLE_TO_VERIFY")) {
            fail(
                `TLS 证书校验失败（${code}）。本机可能在公司/校园代理后面（HTTPS 被中间人重签）。\n` +
                    "  Node >= 22.15 / 24 可用系统证书重试：\n" +
                    "    NODE_OPTIONS=--use-system-ca npm run fetch-assets\n" +
                    "  （资产 sha256 会强校验，TLS 仅用于传输层）"
            );
        }
        fail(`下载失败：${e?.message || e}`);
    }
    if (!res.ok || !res.body) fail(`下载 HTTP ${res.status} ${res.statusText}`);
    const total = Number(res.headers.get("content-length") || 0);
    let got = 0;
    let lastMark = 0;
    const body = Readable.fromWeb(res.body);
    body.on("data", chunk => {
        got += chunk.length;
        if (got - lastMark >= 25 * 1024 * 1024) {
            lastMark = got;
            const pct = total ? ` (${((got / total) * 100).toFixed(1)}%)` : "";
            log(`  已下载 ${(got / 1024 / 1024).toFixed(1)} MB${pct}`);
        }
    });
    await pipeline(body, fs.createWriteStream(part));
    await fsp.rename(part, dest);
    log(`  下载完成：${(got / 1024 / 1024).toFixed(1)} MB`);
}

/* ------------------------------------------------------------------ */
/* 2. ZIP 解析（中央目录；支持 store/deflate 与 zip64 计数字段）        */
/* ------------------------------------------------------------------ */

function findEOCD(buf) {
    // EOCD 最小 22 字节，注释最长 65535；从尾部向前找签名
    const min = Math.max(0, buf.length - 22 - 65535);
    for (let i = buf.length - 22; i >= min; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) return i;
    }
    return -1;
}

/** 读取中央目录；返回 [{name, flags, method, compSize, uncompSize, localOffset}] */
async function readCentralDirectory(fh, fileSize) {
    const tailLen = Math.min(fileSize, 22 + 65535);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, fileSize - tailLen);
    const eocdRel = findEOCD(tail);
    if (eocdRel < 0) fail("找不到 ZIP End of Central Directory（文件不是有效 zip/apk？）");
    const eocd = fileSize - tailLen + eocdRel;

    let count = tail.readUInt16LE(eocdRel + 10);
    let cdSize = tail.readUInt32LE(eocdRel + 12);
    let cdOffset = tail.readUInt32LE(eocdRel + 16);

    // zip64：计数/偏移溢出时，EOCD 前有 zip64 locator（20 字节）
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        const locRel = eocdRel - 20;
        if (locRel >= 0 && tail.readUInt32LE(locRel) === 0x07064b50) {
            const z64Offset = Number(tail.readBigUInt64LE(locRel + 8));
            const z64 = Buffer.alloc(56);
            await fh.read(z64, 0, 56, z64Offset);
            if (z64.readUInt32LE(0) !== 0x06064b50) fail("zip64 EOCD 签名不符");
            count = Number(z64.readBigUInt64LE(32));
            cdSize = Number(z64.readBigUInt64LE(40));
            cdOffset = Number(z64.readBigUInt64LE(48));
        } else {
            fail("ZIP 计数超出 16 位但没有 zip64 locator");
        }
    }

    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOffset);

    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
        if (cd.readUInt32LE(p) !== 0x02014b50) fail(`中央目录第 ${i} 条签名不符（offset ${p}）`);
        const flags = cd.readUInt16LE(p + 8);
        const method = cd.readUInt16LE(p + 10);
        const compSize = cd.readUInt32LE(p + 20);
        const uncompSize = cd.readUInt32LE(p + 24);
        const nameLen = cd.readUInt16LE(p + 28);
        const extraLen = cd.readUInt16LE(p + 30);
        const commentLen = cd.readUInt16LE(p + 32);
        const localOffset = cd.readUInt32LE(p + 42);
        const rawName = cd.subarray(p + 46, p + 46 + nameLen);
        if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
            fail(`条目使用了 zip64 扩展字段，本脚本未覆盖：${rawName.toString("latin1")}`);
        }
        entries.push({ rawName, flags, method, compSize, uncompSize, localOffset });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

/** 按规范无 UTF-8 flag 应视为 cp437；但本 APK 实际写入的是 UTF-8 字节 ⇒ 直接 UTF-8 解码 */
function decodeName(rawName, flags) {
    if (flags & 0x800) return rawName.toString("utf8");
    const utf8 = rawName.toString("utf8");
    if (!utf8.includes("\uFFFD")) return utf8; // 就是 UTF-8 字节（本 APK 的全部中文名）
    return rawName.toString("latin1"); // 兜底：非 UTF-8 的 8bit 名
}

/** 只保留 assets/public/{image,audio,font,extension,theme}/**；返回 {top, rel} 或 null */
function pickEntry(name) {
    if (!name.startsWith(PUBLIC_PREFIX)) return null;
    const rest = name.slice(PUBLIC_PREFIX.length);
    if (!rest || rest.endsWith("/")) return null; // 目录条目
    const segs = rest.split("/");
    if (!TOP_DIRS.includes(segs[0])) return null;
    if (segs.some(s => s === ".." || s === "" || s === ".")) return null; // 防穿越
    return { top: segs[0], rel: segs.slice(1).join("/") };
}

async function extract(apkPath) {
    const fh = await fsp.open(apkPath, "r");
    try {
        const st = await fh.stat();
        const entries = await readCentralDirectory(fh, st.size);
        log(`ZIP 中央目录：${entries.length} 个条目`);

        const counts = Object.fromEntries(TOP_DIRS.map(d => [d, 0]));
        const bytes = Object.fromEntries(TOP_DIRS.map(d => [d, 0]));
        let skipped = 0;
        let total = 0;

        for (const e of entries) {
            const name = decodeName(e.rawName, e.flags);
            const picked = pickEntry(name);
            if (!picked) {
                skipped++;
                continue;
            }

            // 读本地文件头，取数据起始偏移
            const lh = Buffer.alloc(30);
            await fh.read(lh, 0, 30, e.localOffset);
            if (lh.readUInt32LE(0) !== 0x04034b50) fail(`本地文件头签名不符：${name}`);
            const lNameLen = lh.readUInt16LE(26);
            const lExtraLen = lh.readUInt16LE(28);
            const dataStart = e.localOffset + 30 + lNameLen + lExtraLen;

            const comp = Buffer.alloc(e.compSize);
            if (e.compSize > 0) await fh.read(comp, 0, e.compSize, dataStart);

            let out;
            if (e.method === 0) out = comp;
            else if (e.method === 8) out = zlib.inflateRawSync(comp);
            else fail(`不支持的压缩算法 method=${e.method}：${name}`);

            if (e.uncompSize && out.length !== e.uncompSize) {
                fail(`解压长度不符（${out.length} != ${e.uncompSize}）：${name}`);
            }

            const dest = path.join(CORE, picked.top, picked.rel);
            const rel = path.relative(CORE, dest);
            if (rel.startsWith("..") || path.isAbsolute(rel)) fail(`非法路径：${name}`);
            await fsp.mkdir(path.dirname(dest), { recursive: true });
            await fsp.writeFile(dest, out);

            counts[picked.top]++;
            bytes[picked.top] += out.length;
            total++;
        }

        return { counts, bytes, total, skipped };
    } finally {
        await fh.close();
    }
}

/* ------------------------------------------------------------------ */
/* 3. 主流程                                                           */
/* ------------------------------------------------------------------ */

async function dirFileCount(dir) {
    let n = 0;
    const walk = async d => {
        let ents;
        try {
            ents = await fsp.readdir(d, { withFileTypes: true });
        } catch {
            return;
        }
        for (const ent of ents) {
            if (ent.isDirectory()) await walk(path.join(d, ent.name));
            else if (ent.name !== ".gitkeep") n++;
        }
    };
    await walk(dir);
    return n;
}

async function main() {
    const manifestPath = path.join(CACHE, "assets-manifest.json");
    let manifest = null;
    try {
        manifest = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
    } catch {
        manifest = null;
    }

    if (!FORCE && manifest && manifest.apkSha256 === EXPECT_SHA256) {
        const now = {};
        let ok = true;
        for (const d of TOP_DIRS) {
            now[d] = await dirFileCount(path.join(CORE, d));
            if (now[d] !== manifest.counts?.[d]) ok = false;
        }
        if (ok) {
            log("资源已就绪（manifest 命中，文件数一致），跳过。--force 可强制重解。");
            log(`  文件数：${TOP_DIRS.map(d => `${d}=${now[d]}`).join(" / ")}`);
            return;
        }
        log("manifest 命中但文件数不一致，重新解包。");
    }

    await fsp.mkdir(CACHE, { recursive: true });
    const apkPath = apkOverride ? path.resolve(apkOverride) : path.join(CACHE, APK_NAME);

    let valid = false;
    if (await fsp.stat(apkPath).then(() => true).catch(() => false)) {
        log(`发现缓存 APK：${apkPath}，校验中…`);
        const v = await verify(apkPath);
        if (v.ok) {
            log(`校验通过（${EXPECT_SIZE} B，sha256 ${EXPECT_SHA256.slice(0, 12)}…）`);
            valid = true;
        } else {
            log(`缓存校验失败（${v.reason}），重新下载。`);
        }
    }
    if (!valid) {
        await download(APK_URL, apkPath);
        const v = await verify(apkPath);
        if (!v.ok) fail(`下载校验失败：${v.reason}`);
        log(`校验通过（${EXPECT_SIZE} B，sha256 ${EXPECT_SHA256.slice(0, 12)}…）`);
    }

    log(`开始解包（只取 assets/public/{${TOP_DIRS.join(",")}}/**）…`);
    const { counts, bytes, total, skipped } = await extract(apkPath);
    const mb = n => `${(n / 1024 / 1024).toFixed(1)} MB`;
    log("解包完成：");
    for (const d of TOP_DIRS) log(`  apps/core/${d}/  ${counts[d]} 个文件 / ${mb(bytes[d])}`);
    log(`  合计 ${total} 个文件 / ${mb(Object.values(bytes).reduce((a, b) => a + b, 0))}；跳过非目标条目 ${skipped} 个`);

    await fsp.writeFile(
        manifestPath,
        `${JSON.stringify(
            {
                apk: APK_NAME,
                apkSize: EXPECT_SIZE,
                apkSha256: EXPECT_SHA256,
                extractedAt: new Date().toISOString(),
                counts,
                bytes,
                total,
            },
            null,
            2
        )}\n`
    );
    log(`manifest 已写：${manifestPath}`);
}

await main();
