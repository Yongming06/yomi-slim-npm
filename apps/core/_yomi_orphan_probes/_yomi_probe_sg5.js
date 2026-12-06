// 【临时诊断 5】判定：注册函数到底有没有跑成功（用完即删）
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

	// 关键：强制把 sanguo 包按 loadCard 的方式加载一次，再看注册结果
	(async () => {
		const out = [];
		out.push("mode=" + lib.config.mode + " cards含本包=" + (lib.config.cards || []).includes("yomi_pack_sanguo"));
		out.push("arenaReady 存在=" + !!lib.arenaReady + " 有push=" + (lib.arenaReady && typeof lib.arenaReady.push === "function"));

		const m = await import("/card/yomi_pack_sanguo.js");
		out.push("import 成功, type=" + m.type);

		// 用引擎自己的 loadCard 走一遍（最接近真实加载路径）
		try {
			const loading: any = await import("/noname/init/loading.ts");
			loading.loadCard(m.default);
			out.push("loadCard(default) 调用成功");
		} catch (e) {
			out.push("loadCard 调用失败: " + e);
		}

		out.push("\n--- loadCard 之后 ---");
		for (const w of NAMES) out.push("  " + w + " 定义=" + !!lib.skill[w]);

		// 手动执行注册（复刻 registerSanguoGlobalSkills）
		out.push("\n--- 手动 addGlobalSkill ---");
		const glob = lib.skill.global;
		const hasGlob = w => (glob && typeof glob.has === "function" ? glob.has(w) : typeof glob.includes === "function" ? glob.includes(w) : false);
		for (const w of NAMES) {
			if (!lib.skill[w]) { out.push("  " + w + " 无定义，跳过"); continue; }
			let r;
			try { r = game.addGlobalSkill(w); } catch (e) { r = "异常:" + e; }
			out.push("  " + w + " ret=" + r + " inGlobal=" + hasGlob(w));
		}
		const hk = lib.hook.globalskill || {};
		const keys = Object.keys(hk).filter(k => JSON.stringify(hk[k] || []).includes("shibuguosan"));
		out.push("globalskill 键: " + JSON.stringify(keys));
		for (const k of keys) out.push("   " + k + " -> " + JSON.stringify(hk[k]));
		out.push("hookmap damageBegin1=" + lib.hookmap.damageBegin1 + " recoverBegin=" + lib.hookmap.recoverBegin + " phaseAfter=" + lib.hookmap.phaseAfter);

		await report("sg5-注册判定", out.join("\n"));
	})().catch(e => report("sg5-异常", String(e) + "\n" + (e && e.stack)));
}
