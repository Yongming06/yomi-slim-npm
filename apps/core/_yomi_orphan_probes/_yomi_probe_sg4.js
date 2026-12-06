// 【临时诊断 4】把模块的 export default 喂给 game.import，实测注册结果（用完即删）
import { lib, game } from "noname";

const isDev = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
if (isDev) {
	const FILE = "_yomi_probe_shibuguosan.txt";
	const NAMES = [
		"yomi_caoshibingfa_shibuguosan_skill",
		"yomi_caoshibingfa_shibuguosan_prevent",
		"yomi_caoshibingfa_shibuguosan_lock",
		"yomi_caoshibingfa_shibuguosan_clear",
	];

	async function report(tag, text) {
		try {
			const r = await fetch("/readFileAsText?fileName=" + FILE);
			const j = await r.json();
			const old = j && j.success && typeof j.data === "string" ? j.data : "";
			const line = "\n===== " + tag + " @ " + new Date().toISOString() + " =====\n" + text + "\n";
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: FILE, data: Array.from(new TextEncoder().encode(old + line)) }),
			});
		} catch (e) {}
	}

	(async () => {
		const out = [];
		const m = await import("/card/yomi_pack_sanguo.js");
		const cfg = m.default;

		out.push("=== 手动走一遍 loadCard 的 skill 分支逻辑 ===");
		out.push("lib.config.cards 包含本包 = " + (lib.config.cards || []).includes("yomi_pack_sanguo"));
		out.push("lib.config.mode = " + lib.config.mode);

		out.push("\n=== 手动把 skill 定义挂进 lib.skill，再测 addGlobalSkill ===");
		for (const [name, item] of Object.entries(cfg.skill || {})) {
			if (name.startsWith("yomi_caoshibingfa_shibuguosan")) {
				const exists = lib.skill[name] != null;
				if (!exists) {
					try {
						Object.defineProperty(lib.skill, name, Object.getOwnPropertyDescriptor(cfg.skill, name));
						out.push("  挂载 " + name + " 成功");
					} catch (e) {
						out.push("  挂载 " + name + " 失败: " + e);
					}
				} else {
					out.push("  " + name + " 已存在");
				}
			}
		}

		out.push("\n=== 现在逐一 addGlobalSkill ===");
		const glob = lib.skill.global;
		const hasGlob = w => (glob && typeof glob.has === "function" ? glob.has(w) : typeof glob.includes === "function" ? glob.includes(w) : false);
		for (const w of NAMES) {
			if (!lib.skill[w]) { out.push(w + " 仍无定义"); continue; }
			let r;
			try { r = game.addGlobalSkill(w); } catch (e) { r = "异常 " + e; }
			out.push(w + ": ret=" + r + " inGlobal=" + hasGlob(w));
		}
		const hk = lib.hook.globalskill || {};
		const keys = Object.keys(hk).filter(k => JSON.stringify(hk[k] || []).includes("shibuguosan"));
		out.push("\n产生的 globalskill 键: " + JSON.stringify(keys));
		for (const k of keys) out.push("  " + k + " -> " + JSON.stringify(hk[k]));
		out.push("hookmap: damageBegin1=" + lib.hookmap.damageBegin1 + " recoverBegin=" + lib.hookmap.recoverBegin + " phaseAfter=" + lib.hookmap.phaseAfter);

		await report("addGlobalSkill实测", out.join("\n"));
	})();
}
