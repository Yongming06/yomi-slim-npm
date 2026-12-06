/**
 * 静态服务器：把构建产物 dist/ 以 HTTP 形式提供。
 *
 * 单包 npm 工程不再依赖 @noname/fs（fastify）提供生产态静态服务，因为生产态只需要「读文件」；
 * 这里用 Node 内置 http 实现，零额外依赖，端口/监听地址可被环境变量覆盖：
 *   HOST=0.0.0.0 PORT=3000 npm run start
 *
 * 说明：不带 /writeFile 等开发用文件接口（那是 packages/fs 的 dev 后端，
 * 由 `npm run dev` 单独启动在 8089）。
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
    console.error(`[serve] 找不到 ${path.join(ROOT, "index.html")} —— 请先执行：npm run build`);
    process.exit(1);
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
});

server.listen(PORT, HOST, () => {
    console.log(`[serve] 无名杀静态服务已启动：http://${HOST}:${PORT}/  (root: ${ROOT})`);
});
