// 【临时诊断 2】直接 import 目标模块，看它是否抛错 / 导出什么（用完即删）
const isDev = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
if (isDev) {
	const FILE = "_yomi_probe_shibuguosan.txt";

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
		out.push("=== 直接 import /card/yomi_pack_sanguo.js ===");
		try {
			const m = await import("/card/yomi_pack_sanguo.js");
			out.push("import 成功");
			out.push("导出键: " + Object.keys(m).join(", "));
			out.push("m.type = " + JSON.stringify(m.type));
			const d = m.default;
			out.push("default 存在 = " + !!d);
			if (d) {
				out.push("default.name = " + d.name);
				out.push("default.skill 里的 key 数 = " + Object.keys(d.skill || {}).length);
				for (const n of ["yomi_caoshibingfa_shibuguosan_skill", "yomi_caoshibingfa_shibuguosan_prevent", "yomi_caoshibingfa_shibuguosan_lock", "yomi_caoshibingfa_shibuguosan_clear"]) {
					out.push("  " + n + " -> " + !!(d.skill && d.skill[n]));
				}
			}
		} catch (e) {
			out.push("import 抛错: " + (e && e.message));
			out.push("栈: " + (e && e.stack));
		}
		await report("import测试", out.join("\n"));
	})();
}
