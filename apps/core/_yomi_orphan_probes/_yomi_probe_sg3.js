// 【临时诊断 3】在对局中实测：技能是否注册 / 触发是否发生（用完即删）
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

	function snapshot(tag) {
		const out = ["--- " + tag + " ---"];
		try {
			const glob = (lib.skill && lib.skill.global) || [];
			const hasGlob = w => (glob && typeof glob.has === "function" ? glob.has(w) : typeof glob.includes === "function" ? glob.includes(w) : false);
			const hk = (lib.hook && lib.hook.globalskill) || {};
			out.push("lib.card 里本卡存在 = " + !!(lib.card && lib.card.yomi_caoshibingfa_shibuguosan));
			out.push("lib.skill.global = " + JSON.stringify(Array.from(glob)));
			out.push("bak: lib.card 定义数 = " + Object.keys(lib.card || {}).length + "  lib.skill 数 = " + Object.keys(lib.skill || {}).length);
			for (const w of NAMES) {
				const info = lib.skill && lib.skill[w];
				const trg = info && info.trigger ? Object.keys(info.trigger).map(r => r + ":" + [].concat(info.trigger[r]).join("/")).join(" ") : "(无)";
				out.push(`  ${w}: 定义=${!!info} global=${hasGlob(w)} trigger=${trg}`);
			}
			const keys = Object.keys(hk).filter(k => JSON.stringify(hk[k] || []).includes("shibuguosan"));
			out.push("globalskill 相关键 = " + JSON.stringify(keys));
			for (const k of keys) out.push("   " + k + " -> " + JSON.stringify(hk[k]));
			out.push("hookmap: damageBegin1=" + lib.hookmap.damageBegin1 + " recoverBegin=" + lib.hookmap.recoverBegin + " phaseAfter=" + lib.hookmap.phaseAfter);
			out.push("盒子 = " + JSON.stringify(game.__yomiShibuguosan || null));
			const ps = (game.players || []).concat(game.dead || []);
			out.push("players = " + ps.map(p => get.translation(p.name)).join(","));
			for (const p of ps) {
				const eq = (p.getCards ? p.getCards("e") : []).map(c => c.name);
				const has = eq.some(n => String(n).includes("shibuguosan"));
				out.push(`   ${get.translation(p.name)} 装备=[${eq.join(",")}]${has ? " ★持有本卡" : ""}`);
			}
		} catch (e) {
			out.push("snapshot 异常: " + e + "\n" + (e && e.stack));
		}
		return out.join("\n");
	}

	// 每 5 秒记一次，持续 3 分钟，看进入对局后状态如何变化
	let n = 0;
	const timer = setInterval(() => {
		n++;
		const txt = snapshot("tick " + n);
		// 只在「技能已定义」或「有玩家」时落盘，避免噪声
		const interesting = /定义=true|★持有本卡|players = [^,\s]/.test(txt);
		if (interesting || n % 12 === 0) report("tick" + n, txt);
		if (n >= 36) clearInterval(timer);
	}, 5000);

	window.__yomiProbeSg2 = () => report("手动", snapshot("手动"));
}
