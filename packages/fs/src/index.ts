import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import cors from "@fastify/cors";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { cwd } from "process";
import { execFile } from "child_process";

interface JsonResult<T = any> {
	success: boolean;
	code: number;
	errorMsg?: string;
	data?: T;
}

const successfulJson = <T = any>(data?: T): JsonResult<T> => ({
	success: true,
	code: 200,
	data,
});
const failedJson = <T = any>(code: number, message?: string): JsonResult<T> => ({
	success: false,
	code,
	errorMsg: message,
});

export const defaultConfig = {
	server: false,
	port: 8089,
	debug: false,
	dirname: cwd(),
	// 监听地址：默认只绑回环（开发态不变）；容器里用 `--host 0.0.0.0`，
	// 由 compose 把端口只发布到宿主的 127.0.0.1，避免把这个带写文件接口的服务暴露到局域网。
	host: "127.0.0.1",
};

function createFsHandler(dirname: string) {
	const join = (url: string) => path.join(dirname, url);
	// ★ 2026-11-15 异构复核：原 `startsWith(dirname)` 无尾分隔符 ⇒ `../coreX/...` 归一后
	//   前缀仍命中（core 是 coreX 的前缀），可删项目外的兄弟目录。改为「相等或带分隔符前缀」。
	const isInProject = (url: string) => {
		const p = path.normalize(join(url));
		const d = dirname.replace(/[\\/]+$/, "");
		return p.toLowerCase() === d.toLowerCase() || p.toLowerCase().startsWith((d + path.sep).toLowerCase());
	};

	// ★ 2026-11-15 异构复核实测打通的 P0 活洞：NTFS ADS（备用数据流）语法 `file::$DATA`。
	//   join/normalize 后后缀比对失配 ⇒ 护栏放行，但 fs.writeFile 会**覆写整个原文件**、
	//   fs.rm 会**删除整个文件**（本机实测：SENTINEL → POISON，文件被覆写）。
	//   修复：路径中除盘符位（索引 1）外一律禁止冒号 ⇒ 同时封死 ADS 与「目录名:流」变体。
	const rejectAds = (full: string) => {
		// NTFS ADS 形如 `C:\a\b.txt::$DATA` / `C:\a\b.txt:stream`；盘符冒号只会出现在索引 1。
		if (full.indexOf(":", 2) !== -1) {
			throw new Error("v7.1: 路径含 NTFS ADS 冒号语法，已拒绝（" + full + "）");
		}
		return full;
	};
	const ensureSafe = (url: string) => {
		if (!isInProject(url)) throw new Error(`只能访问 ${dirname} 下的资源`);
		return rejectAds(join(url));
	};

	// ---- v7.1 PROTECTED_WRITE（S3 第 7 步）：切断页面直写证据管道 ----
	// 目的：endgame.jsonl 是判定/复算的唯一输入，页面侧不得再直接改写它。
	// 唯一合法写入口 = signer 服务 /v1/append（HMAC 签名 + 链式 prev + 缺行封条）。
	// 读（readFile / readFileAsText）不受限：判定器与 probe 仍需读。
	// ★ 2026-11-14 事故修正：原先用正则 [\/] 只匹配正斜杠，Windows 反斜杠路径全部漏网，
	//   导致 /writeFile 与 /removeFile 的护栏形同虚设（真实 endgame.jsonl 被测试误删）。
	//   现改为**字符串后缀匹配**（先 normalize + 统一分隔符 + 小写），彻底避开正则转义。
	// ★ 2026-11-14 异构复核（GLM）指出：原实现只保护单个 endgame.jsonl，且 /removeDir 完全没挂闸，
	//   删 `_yomi_test_logs` 目录即可递归删掉证据文件 —— 等于 P0 事故可从另一个端点原样复现。
	//   现改为：文件白名单（写/删）+ 目录黑名单（只用于 removeDir 递归删）。
	const normalizeTarget = (full: string) => {
		// Windows 会把尾随空格/点归一化掉 ⇒ 先剥尾随再比对，防 `endgame.jsonl ` 绕过。
		const trimEnd = (s: string) => s.replace(/[\s.]+$/g, "");
		return trimEnd(path.normalize(full).replace(/\//g, "\\").toLowerCase());
	};
	const PROTECTED_FILES = [
		"\\_yomi_test_logs\\endgame.jsonl",
		"\\_evidence\\seals.jsonl",       // 封条：被改写即可伪造 complete（完整性投毒）
		"\\_evidence\\batch_meta.jsonl",   // pin 台账：被改写即可伪造/删除 pin 记录
	];
	const PROTECTED_DIRS = ["\\_yomi_test_logs", "\\_evidence"];
	const assertWritable = (full: string) => {
		// ★ 2026-11-15 异构复核（GLM-C1/C2）：以 realpath 展开后再比对，封 8.3 短名/符号链接/junction。
		//   C1 fail-closed：解析失败不得「保持原样放行」；C2：目标不存在时对**父目录**做 realpath，
		//   否则「父目录是 junction 指向受保护目录 + 新文件名=endgame.jsonl」可绕过。
		const hit = (s: string) => {
			for (const f of PROTECTED_FILES) {
				if (s.endsWith(f) || s.endsWith(f + ".tmp")) return true;
			}
			return false;
		};
		let p = normalizeTarget(full);
		try {
			p = normalizeTarget(fsSync.realpathSync(full));
		} catch (e) {
			try {
				const realDir = fsSync.realpathSync(path.dirname(full));
				p = normalizeTarget(path.join(realDir, path.basename(full)));
			} catch (e2) {
				// 父目录也解析不了 ⇒ fail-closed（C1）：字面路径命中即拒，否则一律拒
				if (hit(p)) throw new Error("v7.1: 禁止直写受保护证据文件（" + p + "）");
				throw new Error("v7.1: 目标路径无法解析，拒绝写入（fail-closed）：" + p);
			}
		}
		for (const s of PROTECTED_FILES) {
			if (p.endsWith(s) || p.endsWith(s + ".tmp")) {
				throw new Error("v7.1: 禁止直写受保护证据文件（" + p + "）。请改走 signer /v1/append（已签名、可验链）");
			}
		}
	};
	// ★ ANCESTOR GUARD（2026-11-14 实测发现）：`removeDir?dir=_yomi_test_logs/..` 归一化成 core 根，
	//   不在黑名单里 ⇒ 会真的对 core 根调 fs.rm(recursive)。实测那次只因 core 被杀毒/vite 占用返回 EBUSY
	//   才没删成 —— 是运气不是防护。故必须同时判定「目标是受保护目录的祖先」。
	const assertDirRemovable = (full: string) => {
		const p = normalizeTarget(full);
		const pRoot = p.replace(/\\+$/, "");
		for (const d of PROTECTED_DIRS) {
			// ① 目标本身在受保护目录内 / 就是它
			if (p.endsWith(d) || p.includes(d + "\\")) {
				throw new Error("v7.1: 禁止删除受保护证据目录（" + p + "）。递归删会连带删掉签名证据，请人工处理");
			}
			// ② 目标是受保护目录的祖先（含相等）：删它会连带删掉受保护目录
			const absProtected = normalizeTarget(path.join(dirname, d));
			if (absProtected === pRoot || absProtected.startsWith(pRoot + "\\")) {
				throw new Error("v7.1: 拒绝删除包含受保护证据目录的上层目录（" + p + "）；递归删会连带删掉签名证据");
			}
		}
	};

	const wrap = <Q, R>(fn: (query: Q) => Promise<R>) => {
		return async (req: any) => {
			try {
				return successfulJson(await fn(req.method == "POST" ? req.body : req.query));
			} catch (e: any) {
				return failedJson(400, String(e));
			}
		};
	};

	return { join, ensureSafe, wrap, assertWritable, assertDirRemovable };
}

export default function createApp(config: Partial<typeof defaultConfig> = {}) {
	const cfg = { ...defaultConfig, ...config };
	// ★2026-11-25（ORD-20261125-0203-NM-04，N-06）：port 强制整数校验后才允许拼进 exec(`start http://localhost:${cfg.port}/`)。
	//   来源：defaultConfig(8089) 或 CLI --port（minimist 可传任意字符串）⇒ 非整数/越界一律拒绝报错，
	//   合法数字字符串（如 "8089"）归一为整数；同时保护 app.listen。其余逻辑不变。
	const portNum = Number(cfg.port);
	if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
		throw new Error(`invalid port: ${JSON.stringify(cfg.port)} (must be an integer 1-65535)`);
	}
	cfg.port = portNum;
	cfg.dirname = path.resolve(cfg.dirname);
	if (cfg.debug) console.log(cfg);
	const app = Fastify({
		logger: cfg.debug,
	});

	const { ensureSafe, wrap, assertWritable, assertDirRemovable } = createFsHandler(cfg.dirname);

	// ★ 2026-11-15 异构复核：origin:"*" 让任意网页可驱动本回环服务（GET 型 removeFile/removeDir
	//   无预检即可发起）⇒ 收紧到游戏前端同源；非浏览器直连（无 Origin 头）不受影响。
	app.register(cors, {
		origin: ["http://127.0.0.1:8081", "http://localhost:8081"],
		methods: ["GET", "POST", "OPTIONS"],
	});

	app.register(fastifyStatic, {
		root: cfg.dirname,
		prefix: "/",
		dotfiles: "allow",
		maxAge: 0,
	});

	// index.html
	app.get("/", async (req, reply) => reply.redirect("/index.html"));

	app.get(
		"/createDir",
		wrap(async ({ dir }: { dir: string }) => {
			const full = ensureSafe(dir);
			await fs.mkdir(full, { recursive: true });
			return true;
		})
	);

	app.get(
		"/removeDir",
		wrap(async ({ dir }: { dir: string }) => {
			const full = ensureSafe(dir);
			assertDirRemovable(full); // v7.1 P2：受保护证据目录拒绝递归删除
			const stat = await fs.stat(full);
			if (!stat.isDirectory()) throw new Error(`${full} 不是文件夹`);
			await fs.rm(full, { recursive: true, force: true });
			return true;
		})
	);

	app.get(
		"/readFile",
		wrap(async ({ fileName }: { fileName: string }) => {
			const full = ensureSafe(fileName);
			const data = await fs.readFile(full);
			return [...new Uint8Array(data)];
		})
	);

	app.get(
		"/readFileAsText",
		wrap(async ({ fileName }: { fileName: string }) => {
			const full = ensureSafe(fileName);
			return await fs.readFile(full, "utf-8");
		})
	);

	app.post(
		"/writeFile",
		{
			bodyLimit: 10 * 1024 * 1024 * 1024,
		},
		wrap(async ({ path: p, data }: { path: string; data: number[] }) => {
			const full = ensureSafe(p);
			assertWritable(full); // v7.1：受保护证据文件拒绝直写
			await fs.mkdir(path.dirname(full), { recursive: true });
			await fs.writeFile(full, Buffer.from(data));
			return true;
		})
	);

	app.get(
		"/removeFile",
		wrap(async ({ fileName }: { fileName: string }) => {
			const full = ensureSafe(fileName);
			assertWritable(full); // v7.1：受保护证据文件拒绝删除（防删后重建绕过）
			const stat = await fs.stat(full);
			if (stat.isDirectory()) throw new Error("不能删除文件夹");
			await fs.unlink(full);
			return true;
		})
	);

	app.get(
		"/getFileList",
		wrap(async ({ dir }: { dir: string }) => {
			const full = ensureSafe(dir);
			const stat = await fs.stat(full);
			if (stat.isFile()) throw new Error("路径不是文件夹");

			const entries = await fs.readdir(full);
			const files: string[] = [];
			const folders: string[] = [];

			await Promise.all(
				entries.map(async entry => {
					if (entry.startsWith(".") || entry.startsWith("_")) return;
					const s = await fs.stat(path.join(full, entry));
					s.isDirectory() ? folders.push(entry) : files.push(entry);
				})
			);

			return { folders, files };
		})
	);

	app.get(
		"/checkFile",
		wrap(async ({ fileName }: { fileName: string }) => {
			const full = ensureSafe(fileName);
			try {
				const stat = await fs.stat(full);
				if (stat.isFile()) return "file";
				else return "directory";
			} catch {
				return {};
			}
		})
	);

	app.get(
		"/checkDir",
		wrap(async ({ dir }: { dir: string }) => {
			const full = ensureSafe(dir);
			try {
				const stat = await fs.stat(full);
				if (stat.isFile()) return "file";
				else return "directory";
			} catch {
				return {};
			}
		})
	);

	app.setNotFoundHandler((req, reply) => {
		reply.code(404).send("Sorry can't find that!");
	});

	app.setErrorHandler((err, req, reply) => {
		reply.send(failedJson(400, String(err)));
	});

	const callback = () => {
		console.log(`Server listening on port ${cfg.port}`);
		// N-06（ORD-20261125-0203-NM-04）：cfg.port 已在 createApp 入口强制整数校验（1-65535），此处拼接不再可注入。
		// ★2026-11-25（ORD-20261125-0234-NM-07，E-NM⑤）：唯一 exec 点改 execFile 数组参数（cmd /c start 作独立参数，
		//   不经 shell 字符串解析）；叠加 N-06 整数校验双重防护。全码审计：本文件仅此 1 处 shell 调用，无其他注入面。
		if (!cfg.server && !cfg.debug) execFile("cmd.exe", ["/c", "start", `http://localhost:${cfg.port}/`]);
	};

	// if (config.https) {
	// 	const SSLOptions = {
	// 		key: fs.readFileSync(path.join(config.dirname, "localhost.decrypted.key")),
	// 		cert: fs.readFileSync(path.join(config.dirname, "localhost.crt")),
	// 	};
	// 	const httpsServer = https.createServer(SSLOptions, app);
	// 	// 会提示NET::ERR_CERT_AUTHORITY_INVALID
	// 	// 但浏览器还是可以访问的
	// 	// todo: 解决sw注册问题
	// 	httpsServer.listen(config.port, callback);
	// } else {
	// 	app.listen(config.port, callback);
	// }
	app.listen({ port: cfg.port, host: cfg.host }, callback);

	return app;
}
