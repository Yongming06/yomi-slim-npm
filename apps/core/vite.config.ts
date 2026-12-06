import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// 端口/监听地址允许环境变量覆盖（AI Studio / 容器里 8081 可能被占用或需 0.0.0.0）。
// YOMI_DEV_PORT  : vite dev server 端口（默认 8081）
// YOMI_DEV_HOST  : vite dev server 监听地址（默认 127.0.0.1）
// YOMI_FS_PORT   : dev 文件后端端口（默认 8089）
// YOMI_SIGNER_PORT: 签名方端口（默认 8791）
const envPort = (name, fallback) => {
	const raw = process.env[name];
	if (raw === undefined || raw === "") return fallback;
	const n = Number(raw);
	if (!Number.isInteger(n) || n < 1 || n > 65535) {
		throw new Error(`${name} 必须是 1-65535 的整数，收到：${JSON.stringify(raw)}`);
	}
	return n;
};

const port = {
	client: envPort("YOMI_DEV_PORT", 8081),
	server: envPort("YOMI_FS_PORT", 8089),
	signer: envPort("YOMI_SIGNER_PORT", 8791),
};
const devHost = process.env.YOMI_DEV_HOST || "127.0.0.1";

export default defineConfig({
	appType: "mpa",
	root: ".",
	base: "./",
	resolve: {
		alias: {
			"@": "/noname",
			noname: "/noname.js",
		},
	},
	plugins: [vue()],
	server: {
		host: devHost,
		port: port.client,
		// 忽略「临时目录 + 原子替换」式写入产生的中间文件。
		// 某些编辑器/工具（如 DSH 的 write）会先在源文件旁建
		//   .<文件名>.<pid>.<uuid>.tmpdir/<文件名>.tmp
		// 再整体替换。Vite 的 fs watcher 若去 watch 这些 .tmp 文件，
		// 在 Windows 上会抛 EBUSY（文件被锁定）并导致 Vite 进程直接崩溃。
		watch: {
			ignored: [/\.tmpdir([\\/]|$)/, /\.tmp$/],
		},
		fs: {
			allow: ["../.."],
		},
		proxy: {
			"/checkFile": "http://127.0.0.1:" + port.server,
			"/checkDir": "http://127.0.0.1:" + port.server,
			"/readFile": "http://127.0.0.1:" + port.server,
			"/readFileAsText": "http://127.0.0.1:" + port.server,
			"/writeFile": "http://127.0.0.1:" + port.server,
			"/removeFile": "http://127.0.0.1:" + port.server,
			"/getFileList": "http://127.0.0.1:" + port.server,
			"/createDir": "http://127.0.0.1:" + port.server,
			"/removeDir": "http://127.0.0.1:" + port.server,
			// v7.1 S3：签名方同源代理（页面 → 8081/signer/* → 127.0.0.1:8791/*）
			// 目的：页面与 signer 不同端口，直接 fetch 会触发 CORS 预检；走同源代理即无此问题。
			"/signer": {
				target: `http://127.0.0.1:${port.signer}`,
				rewrite: p => p.replace(/^\/signer/, ""),
				changeOrigin: false,
			},
		},
	},
});
