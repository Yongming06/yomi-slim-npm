/* ============================================================================
 * 跑批自愈模块（dev 专用，只读 + 只在批次进行中介入）—— 2026-10-26
 * ============================================================================
 * 为什么需要：
 *   2~3 小时的长批次会被「dev server / 引擎初始化的瞬时故障」打断，实测两种：
 *     ① TypeError: Failed to fetch dynamically imported module: /noname/init/polyfill.ts
 *     ② TypeError: game.checkFile is not a function   （引擎 init 早期就抛）
 *   两者都会让页面停在「引擎没起来」的状态，挂具的定时器还在跑但永远进不了局 → 批次卡死。
 *   以前只能人工发现后 `Start-Process` 重开标签页。**2026-11-02 起改为「默认只诊断、不重载」**：
 *   实战复盘证明自动重载是二次伤害源（把正在跑的对局一局局掐断、配额烧光后页面永久停摆），
 *   现在只在**批次领队页签**里记账 + 告警；真要自动重载得人工执行 `__yomiEnableSelfHealReload()`。
 *
 * 行为（严格受限，宁可不动也不误伤）：
 *   · 只在 `sessionStorage["_yomi_auto_batch"]` 存在**且未完成**（done < total）时工作；
 *   · 只有「引擎模块没起来」才算异常：判据 = lib.config + lib.skill + lib.card + game + _status + ui 全在
 *     （2026-11-03 修：`game.checkFile` / `game.getFileList` / `game.chooseToUse` 在引擎里**都不是成员**
 *     ⇒ 历次判据恒为 false，健康对局也一直记账刷屏。现与 `_yomi_devtools.js` 的 ready() 同一判据，
 *     主菜单与对局中均为 true，只有模块没加载完才 false）；
 *   · 页面加载后 45s 内一律不判（冷启动 Vite 现场转换实测 60s+）；
 *   · 连续异常 2 次才重载，退避 **2s / 6s / 15s**，**最多 3 次**；之后只告警不再重载（避免死循环刷屏）；
 *   · 引擎恢复就绪后立刻把计数清零；
 *   · 每次动作都往 console.error 打一行结构化日志（落盘 _yomi_errors.log），
 *     **同时追加一行到跳批报告 _yomi_auto_report.txt**（2026-11-02 加：否则事后只能靠探针安装记录反推）；
 *
 * §事故（2026-11-02）：Vite dev 侧 `noname/init/compatible.js` 动态导入失败 → 引擎半初始化 →
 *   旧判据把「主菜单」当成「引擎坏了」→ 30~40s 连刷 6 次 → 配额烧光后停止 → 页面停在人类回合等操作（看着=卡死）。
 *
 * ⚠️ 不改封版挂具 `_yomi_devtools.js`、不改游戏状态（不碰 _status / player.storage / lib.*）。
 * 由 index.html 在 `_yomi_probe.js` 之后引入。
 * ==========================================================================*/
// ⚠️ 必须 import：`window.lib` 只在 dev 态才挂（library/index.js:14968-14972），
//    与 _yomi_probe.js 同一个坑（见 _Docs/自动化测试基建交接.md §5.8）。
import { lib, game, _status, ui } from "noname";

(function () {
	"use strict";

	const KEY_BATCH = "_yomi_auto_batch"; // 挂具写的批次状态 {total,done,t0}
	const KEY_HEAL = "_yomi_selfheal"; // 本模块自己的计数 {n, t}
	// 【2026-11-02 加固】6 → 3：实测旧值会"连烧 6 次"，把页面刷成半初始化状态还停不下来，
	//   期间每刷一次就掐掉一局正在跑的对局。配合 GRACE 宽限 + 2s/6s/15s 退避，宁可少救不乱救。
	const MAX_RELOAD = 3;
	const GRACE = 45000; // 页面加载后 45s 内一律不判「引擎坏了」（冷启动 Vite 现场转换实测要 60s+）
	const CHECK_EVERY = 5000; // 5s 看一次
	const MIN_GAP = 15000; // 同一轮最多 15s 计一次，避免把「加载慢」当成故障

	function batchActive() {
		try {
			const b = JSON.parse(sessionStorage.getItem(KEY_BATCH) || "null");
			return !!(b && b.total && (b.done || 0) < b.total);
		} catch (e) {
			return false;
		}
	}

	function engineReady() {
		try {
			// 【2026-11-03 lead 修·真因】旧判据 `typeof game.chooseToUse === "function"` 也是**恒假**的：
			//   引擎里没有 game.chooseToUse 这个成员（全库只有 `_status.event.name === "chooseToUse"` 的字符串
			//   比较，没有任何 `game.chooseToUse = fn`）⇒ 健康对局里每 15s 记一次「未就绪」，8 次后刷一条
			//   「连续 N 次仍未就绪，已停止自动重载」（实测 2026-11-02 23:57 一整轮、每局都中）。
			//   现改为与 `_yomi_devtools.js` 的 ready() **完全同一判据**（引擎模块 + 引擎状态 + UI 都在）：
			//   主菜单/对局中都为 true，只有「模块没加载完」才 false。
			return !!(lib && lib.config && lib.skill && lib.card && game && _status && ui);
		} catch (e) {
			return false;
		}
	}

	function loadState() {
		try {
			const s = JSON.parse(sessionStorage.getItem(KEY_HEAL) || "null");
			if (s && typeof s.n === "number") return s;
		} catch (e) {}
		return { n: 0, t: 0 };
	}

	function saveState(s) {
		try {
			sessionStorage.setItem(KEY_HEAL, JSON.stringify(s));
		} catch (e) {}
	}

	/* 观察类信息走 console.log（只在 UI，不进 _yomi_errors.log）；
	 * 真的要重载 / 放弃时才 console.error（挂具落盘，判卷能看到「这批为什么重载过」）。 */
	function note(msg) {
		try {
			console.log("[自愈] " + msg);
		} catch (e) {}
	}

	function noteErr(msg) {
		try {
			console.error("[自愈] " + msg);
		} catch (e) {}
	}

	/* 2026-11-02 加固：自愈的动作要写进跑批报告，否则事后只能靠 console 猜（这次就是靠探针日志里
	 * 6 条「安装」才反推出连刷 6 次）。只追加一行文本，不参与批次文件的 read-modify-write 竞争判断。 */
	const DIAG_FILE = "_yomi_probe_selfheal.log";
	const pageLoadAt = Date.now();
	async function healDiag(line) {
		// 2026-11-02：诊断行不再写进跑批报告 —— 报告里的「新增报错行」会把它们当游戏报错统计，
		//   实测出现「4 条报错但全是自愈诊断」的假红。改写到独立文件 _yomi_probe_selfheal.log。
		try {
			let old = "";
			try {
				const j = await (await fetch("/readFileAsText?fileName=" + DIAG_FILE)).json();
				if (j && j.success && typeof j.data === "string") old = j.data;
			} catch (e) {}
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: DIAG_FILE, data: Array.from(new TextEncoder().encode(old + line)) }),
			});
		} catch (e) {}
	}
	let reloading = false;
	/* 【2026-11-02 加固】只有「批次领队页签」才做自愈。
	 * 事故：非领队页签（没有对局在跑、引擎永远"未就绪"）会把「已停止自动重载」刷满跑到报告（实测刷到 16 条），
	 *   更早那次两页签互相重载，也有它一份。领队身份由 _yomi_devtools.js 挂在 window.__yomiRunnerId 上。 */
	let warned = false;
	function isLeader() {
		try {
			if (!window.__yomiRunnerId) return false;
			const j = JSON.parse(localStorage.getItem("yomi_auto_runner") || "null");
			return !!(j && j.id === window.__yomiRunnerId && typeof j.ts === "number" && Date.now() - j.ts < 20000);
		} catch (e) {
			return false;
		}
	}
	function tick() {
		if (reloading) return;
		if (!isLeader()) return; // 非领队页签：不做自愈、不写报告（2026-11-02 加固）
		if (!batchActive()) {
			const s = loadState();
			if (s.n) saveState({ n: 0, t: 0 }); // 批次结束/未开始：不留垃圾计数
			return;
		}
		if (engineReady()) {
			const s = loadState();
			if (s.n) {
				note("引擎已恢复就绪，计数清零（之前连续 " + s.n + " 次未就绪）");
				saveState({ n: 0, t: 0 });
			}
			return;
		}
		const now = Date.now();
		const s = loadState();
		if (now - pageLoadAt < GRACE) return; // 2026-11-02：刚加载 45s 内不判（冷启动很慢，别自伤）
		if (now - (s.t || 0) < MIN_GAP) return; // 加载中的正常窗口，先不判
		const n = (s.n || 0) + 1;
		saveState({ n, t: now });
		if (n < 2) {
			note("引擎未就绪（批次进行中）第 " + n + " 次 —— 先观察，暂不重载");
			return;
		}
		if (n > MAX_RELOAD) {
			if (warned) return; // 只报一次：旧版每 15s 复读一条，实测把报告刷了 16 行（2026-11-02）
			warned = true;
			noteErr("连续 " + n + " 次仍未就绪，已停止自动重载 —— 请手动看一眼标签页（可 Ctrl+F5 后 __yomiAutoMatch(剩余局数)）");
			void healDiag("  ❌ [自愈] 连续 " + n + " 次仍未就绪，已停止自动重载（页签多半卡在半初始化状态）→ 请 Ctrl+F5 后 __yomiAutoMatch(剩余局数)\n");
			return;
		}
		// 【2026-11-02 关键加固】自动重载**默认关闭**。
		//   复盘：这个模块本意是救「引擎起不来」，但实测它每次动手都是**二次伤害**——
		//   ① 12:37 那次把 6 次配额烧光，页面停在人类回合无人接管；
		//   ② 健康页面停在主菜单时被判「未就绪」，每 30s 刷一次，把正在跑的对局一局一局掐断。
		//   ⇒ 现在只做**诊断与记账**（写独立诊断文件 + console.log，**不进** _yomi_errors.log ⇒ 不会被算成游戏报错），
		//     重载必须由人显式打开：控制台执行 __yomiEnableSelfHealReload() 后本次页面才允许自动重载。
		if (window.__yomiSelfHealReload !== true) {
			if (warned) return;
			warned = true;
			note(
				"引擎未就绪 ×" + n + "，但**自动重载已默认关闭**（重载会掐断正在跑的对局）。" +
					"需要自愈时：控制台执行 __yomiEnableSelfHealReload()，再 Ctrl+F5 后 __yomiAutoMatch(剩余局数)"
			);
			void healDiag("  ⚠️ [自愈] 引擎未就绪 ×" + n + "，自动重载默认关闭（2026-11-02：它多次把正在跑的对局掐断）→ 需要时控制台 __yomiEnableSelfHealReload()\n");
			return;
		}
		// 2026-11-02：退避从 0.5s/1s/1.5s 改为 2s/6s/15s —— 旧退避太急，dev server 还在重启就被刷第二次
		const wait = n <= 1 ? 2000 : n === 2 ? 6000 : 15000;
		reloading = true;
		noteErr("引擎未就绪 ×" + n + " → " + wait + "ms 后重载页面（自愈已由人显式启用，最多 " + MAX_RELOAD + " 次）");
		void healDiag("  ⚠️ [自愈] 引擎未就绪 ×" + n + " → " + wait + "ms 后重载页面（人工启用的自愈，预算 " + MAX_RELOAD + " 次）\n");
		setTimeout(() => {
			try {
				location.reload();
			} catch (e) {
				reloading = false;
			}
		}, wait);
	}

	setInterval(tick, CHECK_EVERY);
	window.__yomiSelfHealState = () => ({ batch: batchActive(), ready: engineReady(), leader: isLeader(), reloadEnabled: window.__yomiSelfHealReload === true, ...loadState(), max: MAX_RELOAD });
	// 人工开关：本次页面才允许自动重载（默认关，见 tick 里的复盘注释）
	window.__yomiEnableSelfHealReload = () => {
		window.__yomiSelfHealReload = true;
		warned = false;
		console.log("[自愈] 自动重载已由人工启用（本次页面有效）");
	};
	console.log("[自愈] 模块已载入：只在「批次领队页签」诊断；**自动重载默认关闭**（需要时 __yomiEnableSelfHealReload()）；状态 __yomiSelfHealState()");
})();
