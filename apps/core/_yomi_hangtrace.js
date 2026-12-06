/* ============================================================================
 * 一次性诊断脚手架（2026-11-05 lead）——抓「页面被同步阻塞」前的最后执行轨迹
 * ============================================================================
 * 为什么不用现成的 _yomi_probe.js：它落盘走 fs 后端（读改写 + 异步缓冲），
 *   同步死循环期间**一行都写不出去**（实测：冻结现场的 probe 日志是空的）。
 * 本模块把标记**同步写进 localStorage**（setItem 是同步 API），
 *   因此页面被卡死后，仍可从**同源的新页面**把最后一段轨迹读回来。
 *
 * 产物：localStorage["_yomi_hang_trace"] = {at, seq, round, guid, tail:[{s,t,k,n,x}]}
 *   读法（在 8081 页面控制台或本工具里）：
 *     JSON.parse(localStorage.getItem("_yomi_hang_trace"))
 *
 * 判读：
 *   · tail 末尾停在某个 `trig-in` / `sk` ⇒ 那一拍进去就再没出来 = 卡死点
 *   · `burst-*` = 同一标记 1 秒内 >BURST 次，`x` 里带 `Error().stack` 前三帧（死循环/递归的直接证据）
 *   · `blocked-gap` = **visible 时段**的大 gap ⇒ 主线程被同步阻塞（真卡死证据）
 *   · `throttle-gap` = **hidden 时段**的大 gap ⇒ 浏览器后台节流/冻结，**假阳性**别当卡死
 *                 每条标记都带 `v`（visibilityState），事后可复核；`vis` 标记记录可见性切换
 *   · `trig-out` / `use-out` = 出口标记（2026-11-05 补）：**成对出现=正常返回**；
 *                 tail 末尾停在 `trig:`/`use:` 而没有对应 `-out` ⇒ 就卡在那一层里
 *
 * ⚠️ 用完即拆：删本文件 + index.html 里引入它的那一行（脚手架不留在仓库里）。
 * ========================================================================== */
import { lib, game } from "noname";

const KEY = "_yomi_hang_trace";
const MAX = 400;
const FLUSH_MS = 200;
const BURST = 400;
// 【2026-11-05 补】文件名带「本页启动时刻」：批次每局都会整页重载，若沿用同一个文件名，
//   上一局卡死时的轨迹会被下一局覆盖掉（实测 09:49 那局 242s 卡死的证据就是这么丢的）。
const BOOT = (() => {
	const d = new Date();
	const p = n => String(n).padStart(2, "0");
	return p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
})();
// 【2026-11-05 修】单 key 会被后开的页面覆盖（实测：从页把领导页的冻结轨迹踩掉了）。
//   改为按标签页分区：每个页只写自己那一格，最多留 6 格，旧格自动淘汰。
const TABID = (() => {
	try {
		const k = "sessionStorage" in window ? sessionStorage.getItem("_yomi_hang_tab") : null;
		if (k) return k;
		const v = "t" + Math.random().toString(36).slice(2, 8);
		sessionStorage.setItem("_yomi_hang_tab", v);
		return v;
	} catch (e) {
		return "t" + Math.random().toString(36).slice(2, 8);
	}
})();

const ring = [];
const bursts = new Map();
const installed = new Set();
let seq = 0;
let lastFlush = 0;
let lastFileWrite = 0;

function stack3() {
	try {
		return String(new Error().stack || "").split("\n").slice(2, 5).join(" | ").slice(0, 160);
	} catch (e) {
		return "";
	}
}

function flush(force) {
	const now = Date.now();
	if (!force && now - lastFlush < FLUSH_MS) return;
	lastFlush = now;
	try {
		let all = {};
		try {
			all = JSON.parse(localStorage.getItem(KEY) || "{}") || {};
		} catch (e) {
			all = {};
		}
		all[TABID] = {
				at: now,
				seq: seq,
				round: game && typeof game.round === "number" ? game.round : -1,
				guid: (() => {
					try {
						return (window.__yomiProbeState && window.__yomiProbeState()) || "";
					} catch (e) {
						return "";
					}
				})(),
			tail: ring.slice(-100),
		};
		const keys = Object.keys(all);
		if (keys.length > 6) {
			keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0));
			for (const k of keys.slice(0, keys.length - 6)) delete all[k];
		}
		localStorage.setItem(KEY, JSON.stringify(all));
	} catch (e) {}
	// 【2026-11-05 追加】同时落一份到文件：冻结可能发生在**创作者自己的 Edge**（我读不到那边 localStorage），
	//   所以轨迹必须能落盘。写盘走 fs 后端（异步），节流 1s —— 冻结时最后成功的写入最多旧 1s，够定位。
	const now2 = Date.now();
	if (now2 - lastFileWrite >= 1000) {
		lastFileWrite = now2;
		try {
			fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: "_yomi_test_logs/hang-trace-" + TABID + "-" + BOOT + ".txt", data: Array.from(new TextEncoder().encode(JSON.stringify({ at: now2, seq: seq, tab: TABID, tail: ring.slice(-60) }))) }),
			}).catch(() => {});
		} catch (e) {}
	}
}

function visNow() {
	try {
		return (typeof document !== "undefined" && document.visibilityState) || "?";
	} catch (e) {
		return "?";
	}
}
function mark(kind, name, extra, force) {
	seq++;
	ring.push({ s: seq, t: Date.now(), k: kind, n: String(name == null ? "" : name).slice(0, 48), x: String(extra == null ? "" : extra).slice(0, 170), v: visNow() });
	if (ring.length > MAX) ring.splice(0, MAX >> 1);
	flush(!!force);
}

// 爆发（疑似死循环）检测：同一 kind+name 在 1s 窗口内超过 BURST 次 ⇒ 记一次带栈的标记
const win = new Map();
function burstCheck(kind, name) {
	const key = kind + "|" + name;
	const now = Date.now();
	let s = win.get(key);
	if (!s || now - s.t > 1000) {
		s = { t: now, n: 0 };
		win.set(key, s);
	}
	s.n++;
	if (s.n === BURST) {
		mark("burst-" + kind, name, "n=" + s.n + "/s | " + stack3(), true);
		if (s.n === BURST) bursts.set(key, s.n);
	}
}

// 主线程阻塞的「事后」证据：正常每 1s 一拍，间隔被拉长说明上一拍期间主线程被同步占死
let lastTick = Date.now();
let lastVis = visNow();
try {
	if (typeof document !== "undefined" && document.addEventListener) {
		document.addEventListener("visibilitychange", () => {
			const v = visNow();
			mark("vis", v, "可见性变化（hidden = 浏览器后台，定时器会被降到 1 次/分）", true);
			lastVis = v;
			lastTick = Date.now(); // 切换本身不算「阻塞」，重置基线
		});
	}
} catch (e) {}
setInterval(() => {
	const now = Date.now();
	const gap = now - lastTick;
	lastTick = now;
	const v = visNow();
	if (gap > 4000) {
		// 【2026-11-05 改】判据从「按 gap 猜档位」改成**按可见性判**：
		//   页面处于 hidden 时段的大 gap = 浏览器后台节流/冻结（假阳性）；
		//   页面 visible 时段的大 gap 才是**主线程被同步阻塞**（真卡死证据）。
		//   旧判据（50~75s 当节流）会漏掉 42s / 47s 这类真实阻塞（实测都出现过）。
		if (v === "hidden" || lastVis === "hidden") {
			mark("throttle-gap", gap + "ms", "页面处于 hidden（后台节流/冻结）——**不是**死循环（vis=" + v + "）", true);
		} else {
			mark("blocked-gap", gap + "ms", "主线程被同步阻塞（当时 visible，这才是真卡死证据）", true);
		}
	}
	lastVis = v;
	flush(true);
}, 1000);

function wrap(obj, key, id, kind, nameOf, outKind) {
	if (!obj || typeof obj[key] !== "function") return false;
	if (installed.has(id)) return true;
	const orig = obj[key];
	obj[key] = function () {
		let nm = "";
		try {
			nm = nameOf ? nameOf.apply(this, arguments) : "";
			mark(kind, nm, "", false);
			burstCheck(kind, nm);
		} catch (e) {}
		if (!outKind) return orig.apply(this, arguments);
		// 【2026-11-05 补】出口标记：进入后**没有对应出口**就是卡在里面的直接证据。
		//   只对**同步**函数加（经源码核实：GameEvent.prototype.trigger 同步返回 gameEvent.ts:462；
		//   Player.prototype.useSkill 同步返回 player.js:7781-7791）；draw/gain 返回 Promise，加了会误报，故不加。
		try {
			return orig.apply(this, arguments);
		} finally {
			try {
				mark(outKind, nm, "", false);
			} catch (e) {}
		}
	};
	installed.add(id);
	return true;
}

function hookAll() {
	try {
		if (!lib || !lib.element || !game) return;
		// ① 事件链入口（谁在被处理）
		const GE = lib.element.GameEvent && lib.element.GameEvent.prototype;
		wrap(GE, "trigger", "GE.trigger", "trig", function () {
			return (this && this.name) || "?";
		}, "trig-out");
		// ② 真触发（skill × event）——「谁注册了触发器」
		wrap(game, "createTrigger", "game.createTrigger", "sk", function (name, skill, player, evt) {
			return String(skill || "?") + "@" + String((evt && evt.name) || "?");
		});
		// ③ 主动/视为使用
		const PP = lib.element.Player && lib.element.Player.prototype;
		wrap(PP, "useSkill", "PP.useSkill", "use", function (params) {
			const sk = (params && (params.skill || (params[0] && params[0].skill))) || "";
			return String(sk || "?");
		}, "use-out");
		// ④ 摸牌 / 得牌（冻结链的顶端常是 gain<-draw）
		wrap(PP, "draw", "PP.draw", "draw", function () {
			return String(this && this.name);
		});
		wrap(PP, "gain", "PP.gain", "gain", function () {
			return String(this && this.name);
		});
	} catch (e) {}
}

setInterval(hookAll, 1500);
hookAll();
mark("boot", location.search ? location.search.slice(0, 40) : "(no-query)", "页面加载，脚手架已挂", true);
console.log("[hangtrace] 已挂：localStorage['" + KEY + "']");
