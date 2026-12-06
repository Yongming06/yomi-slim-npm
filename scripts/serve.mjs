/**
 * 静态服务器 + 同源只读文件后端（STATIC01）。
 *
 * 背景：游戏启动时会 `fs.stat("noname.js")` 探测文件后端（apps/core/noname/init/browser.js）；
 * 纯静态服务没有 /checkFile 等端点时，探测 404 → 控制台红字
 * 「文件读写函数初始化失败: IO_ERROR」。这里补一套**只读**后端：
 *
 *   读：/checkFile /readFile /readFileAsText /getFileList  → 从 dist/ 只读映射
 *   写：/writeFile /createDir /removeFile /removeDir        → 进程内内存覆盖层（会话级 no-op）
 *
 * 内存覆盖层让「保存」在本次会话内可读回（刷新即失），但**绝不写磁盘**；
 * 删除磁盘文件会明确返回只读错误（success:false），不会静默。
 *
 * 端口/监听地址可被环境变量覆盖：HOST=0.0.0.0 PORT=3000 SERVE_DIR=dist
 */
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.PORT || 3000);
const ROOT = path.resolve(process.env.SERVE_DIR || "dist");

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".ts": "text/plain; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mp4": "video/mp4",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
};

if (!fs.existsSync(path.join(ROOT, "index.html"))) {
    console.error(`[serve] 找不到 ${path.join(ROOT, "index.html")} —— 请先执行：npm run build（或 build:lean）`);
    process.exit(1);
}

/** 内存覆盖层：仅本进程生命周期内有效（静态模式没有持久化后端） */
const overlayFiles = new Map(); // 规范化相对路径 -> Uint8Array
const overlayDirs = new Set(); // 规范化相对路径

const norm = p => String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
const isSafe = rel => rel === "" || (!rel.split("/").includes("..") && !path.isAbsolute(rel));

function diskPath(rel) {
    const abs = path.resolve(ROOT, rel);
    const back = path.relative(ROOT, abs);
    if (back.startsWith("..") || path.isAbsolute(back)) return null;
    return abs;
}

async function statKind(rel) {
    if (overlayFiles.has(rel)) return "file";
    if (overlayDirs.has(rel)) return "directory";
    const abs = diskPath(rel);
    if (!abs) return null;
    try {
        const st = await fsp.stat(abs);
        return st.isFile() ? "file" : "directory";
    } catch {
        return null;
    }
}

async function readBuffer(rel) {
    if (overlayFiles.has(rel)) return Buffer.from(overlayFiles.get(rel));
    const abs = diskPath(rel);
    if (!abs) throw new Error("非法路径");
    return await fsp.readFile(abs);
}

async function listDir(rel) {
    const folders = new Set();
    const files = new Set();
    // 覆盖层
    const prefix = rel === "" ? "" : `${rel}/`;
    for (const p of overlayDirs) {
        if (!p.startsWith(prefix) || p === rel) continue;
        const rest = p.slice(prefix.length);
        if (rest && !rest.includes("/")) folders.add(rest);
    }
    for (const p of overlayFiles.keys()) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        if (rest && !rest.includes("/")) files.add(rest);
    }
    // 磁盘
    const abs = diskPath(rel);
    if (abs) {
        let entries = [];
        try {
            entries = await fsp.readdir(abs, { withFileTypes: true });
        } catch {}
        for (const ent of entries) {
            if (ent.name.startsWith(".") || ent.name.startsWith("_")) continue;
            if (ent.isDirectory()) folders.add(ent.name);
            else files.add(ent.name);
        }
    }
    return { folders: [...folders], files: [...files] };
}

const ok = (res, data) => json(res, 200, { success: true, code: 200, data });
const bad = (res, code, msg) => json(res, code, { success: false, code, errorMsg: msg });
function json(res, status, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(body);
}

async function readBody(req, limit = 32 * 1024 * 1024) {
    return await new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on("data", c => {
            size += c.length;
            if (size > limit) {
                reject(new Error("请求体过大"));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on("end", () => resolve(Buffer.concat(chunks)));
        req.on("error", reject);
    });
}

/** 处理游戏文件后端请求；返回 true 表示已处理 */
async function handleBackend(req, res, url) {
    const route = url.pathname;
    const q = url.searchParams;
    const rel = norm(q.get("fileName") ?? q.get("dir") ?? "");

    if (!isSafe(rel)) {
        bad(res, 400, "非法路径");
        return true;
    }

    switch (route) {
        case "/checkFile": {
            const kind = await statKind(rel);
            ok(res, kind ?? {}); // 与 dev 后端一致：不存在返回 {}（falsy）
            return true;
        }
        case "/readFile": {
            try {
                const buf = await readBuffer(rel);
                ok(res, Array.from(buf));
            } catch {
                bad(res, 404, `文件不存在：${rel}`);
            }
            return true;
        }
        case "/readFileAsText": {
            try {
                ok(res, (await readBuffer(rel)).toString("utf8"));
            } catch {
                bad(res, 404, `文件不存在：${rel}`);
            }
            return true;
        }
        case "/getFileList": {
            try {
                ok(res, await listDir(rel));
            } catch (e) {
                bad(res, 500, String(e.message || e));
            }
            return true;
        }
        case "/writeFile": {
            // 只写内存覆盖层（会话级），不落盘
            try {
                const body = JSON.parse((await readBody(req)).toString("utf8"));
                const p = norm(body.path);
                if (!isSafe(p) || p === "") {
                    bad(res, 400, "非法路径");
                    return true;
                }
                overlayFiles.set(p, Uint8Array.from(body.data || []));
                ok(res, null);
            } catch (e) {
                bad(res, 400, `写入失败：${e.message || e}`);
            }
            return true;
        }
        case "/createDir": {
            if (rel === "") {
                bad(res, 400, "非法路径");
                return true;
            }
            overlayDirs.add(rel);
            ok(res, null);
            return true;
        }
        case "/removeFile": {
            if (overlayFiles.delete(rel)) {
                ok(res, null);
            } else {
                bad(res, 501, "只读模式：静态服务不能删除磁盘文件");
            }
            return true;
        }
        case "/removeDir": {
            if (overlayDirs.delete(rel)) {
                ok(res, null);
            } else {
                bad(res, 501, "只读模式：静态服务不能删除磁盘目录");
            }
            return true;
        }
        default:
            return false;
    }
}

function resolveTarget(urlPath) {
    let pathname;
    try {
        pathname = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
    } catch {
        return null;
    }
    if (pathname.includes("\0")) return null;
    const abs = path.resolve(ROOT, "." + pathname);
    const rel = path.relative(ROOT, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return abs;
}

const server = http.createServer(async (req, res) => {
    let url;
    try {
        url = new URL(req.url || "/", "http://localhost");
    } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("400 Bad Request");
        return;
    }

    try {
        if (await handleBackend(req, res, url)) return;

        const target = resolveTarget(req.url || "/");
        if (!target) {
            res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("400 Bad Request");
            return;
        }
        let file = target;
        try {
            const st = await fsp.stat(file);
            if (st.isDirectory()) file = path.join(file, "index.html");
        } catch {
            // 未命中：交给下面的读文件分支统一 404
        }
        try {
            const st = await fsp.stat(file);
            if (!st.isFile()) throw new Error("not a file");
            const type = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
            res.writeHead(200, {
                "Content-Type": type,
                "Content-Length": st.size,
                "Cache-Control": "no-cache",
            });
            if (req.method === "HEAD") {
                res.end();
                return;
            }
            fs.createReadStream(file).pipe(res);
        } catch {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end(`404 Not Found: ${req.url}`);
        }
    } catch (e) {
        if (!res.headersSent) bad(res, 500, String(e?.message || e));
        else res.destroy();
    }
});

server.listen(PORT, HOST, () => {
    console.log(`[serve] 无名杀静态服务已启动：http://${HOST}:${PORT}/  (root: ${ROOT})`);
    console.log("[serve] 文件后端：只读（/checkFile /readFile /readFileAsText /getFileList）；写操作仅进程内内存");
});
