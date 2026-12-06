// 【临时诊断】事不过三 4 技能的真实注册状态探针（用完即删）
import { lib, game, get } from "noname";

const isDev = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
if (isDev) {
	const FILE = "_yomi_probe_shibuguosan.txt";
	const NAMES = [
		"yomi_caoshibingfa_shibuguosan_skill",
		"yomi_caoshibingfa_shibuguosan_prevent",
		"yomi_caoshibingfa_shibuguosan_lock",
		"yomi_caoshibingfa_shibuguosan_clear",
	];

	function snap() {
		const out = [];
		const glob = (lib.skill && lib.skill.global) || [];
		const hasGlob = w => (glob && typeof glob.has === "function" ? glob.has(w) : typeof glob.includes === "function" ? glob.includes(w) : false);
		const hk = (lib.hook && lib.hook.globalskill) || {};
		const hm = lib.hookmap || {};

		out.push("=== 本包是否被加载 ===");
		out.push("lib.card[yomi_caoshibingfa_shibuguosan] = " + !!(lib.card && lib.card.yomi_caoshibingfa_shibuguosan));
		out.push("lib.skill 总数 = " + Object.keys(lib.skill || {}).length);
		out.push("lib.skill.global = " + JSON.stringify(Array.from(glob)));

		out.push("\n=== 4 技能：定义 / 全局注册 / trigger ===");
		for (const w of NAMES) {
			const info = lib.skill && lib.skill[w];
			const trg = info && info.trigger ? Object.keys(info.trigger).map(r => r + ":" + [].concat(info.trigger[r]).join("/")).join(" ") : "(无 trigger)";
			const hook = info && typeof info.onChooseToRespond === "function" ? "有onChooseToRespond" : "无hook";
			out.push(`${w}\n   定义=${!!info} 在global=${hasGlob(w)} trigger=${trg} ${hook}`);
		}

		out.push("\n=== globalskill 中与本卡相关的键 ===");
		const keys = Object.keys(hk).filter(k => (hk[k] || []).some(s => String(s).includes("shibuguosan")));
		out.push(keys.length ? keys.map(k => `${k} -> ${JSON.stringify(hk[k])}`).join("\n") : "(无)");

		out.push("\n=== globalskill 全部键 (前 60) ===");
		out.push(Object.keys(hk).slice(0, 60).join(", ") || "(空)");

		out.push("\n=== hookmap 关键事件 ===");
		for (const e of ["damageBegin1", "recoverBegin", "phaseAfter", "chooseToRespond"]) out.push(`${e} = ${hm[e]}`);

		out.push("\n=== addGlobalSkill 实测 ===");
		for (const w of NAMES) {
			if (!(lib.skill && lib.skill[w])) { out.push(`${w} 未定义，跳过`); continue; }
			const before = hasGlob(w);
			let r;
			try { r = typeof game.addGlobalSkill === "function" ? game.addGlobalSkill(w) : "无API"; } catch (e) { r = "异常:" + e; }
			out.push(`${w}: before=${before} ret=${r} after=${hasGlob(w)}`);
		}
		out.push("实测后相关键: " + JSON.stringify(Object.keys(hk).filter(k => JSON.stringify(hk[k] || []).includes("shibuguosan"))));

		out.push("\n=== 场上 ===");
		out.push("game.__yomiShibuguosan = " + JSON.stringify(game.__yomiShibuguosan || null));
		try {
			const ps = (game.players || []).concat(game.dead || []);
			out.push("players = " + ps.map(p => get.translation(p.name)).join(", "));
			for (const p of ps) {
				const eq = (p.getCards ? p.getCards("e") : []).map(c => c.name);
				out.push(`  ${get.translation(p.name)} equip=[${eq.join(",")}]`);
			}
		} catch (e) { out.push("读场上失败: " + e); }

		return out.join("\n");
	}

	async function report(tag) {
		let text;
		try { text = snap(); } catch (e) { text = "snap 失败: " + e + "\n" + (e && e.stack); }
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
		return text;
	}

	window.__yomiProbeSg = () => report("手动");
	[2000, 12000, 30000].forEach(t => setTimeout(() => report("auto+" + t + "ms"), t));
}
