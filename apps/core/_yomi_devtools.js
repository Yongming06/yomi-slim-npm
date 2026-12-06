/* ============================================================================
 * 【仅本地开发】自动对局回归测试 v6（无名杀 · 自制内容项目）
 *
 * ⚠️ 必须以 <script type="module"> 加载（要 import 引擎模块，见 index.html）
 *
 * 版本演进（每版都被实机数据打回来）：
 *   v1 点菜单文本 → Vue 菜单点不中 ✗
 *   v2 用引擎 API，但漏「重开=整页重载」+ URL 参数残留 → 反复重开批次 ✗
 *   v3 先等引擎就绪 = 死锁 ✗
 *   v4 改为先点模式按钮启动引擎（生效 ✓），但判断仍失败 ✗
 *   v5 改 ESM 模块 import 引擎 ✓、成功进对局（报告出现「[进局] 已在对局中，存活 8」✓），
 *      但对局**不自动推进** ✗ —— 真因：引擎自己的托管 `ui.click.auto()` 不只是置标志位，
 *      它还会在「正在等你操作」（_status.imchoosing && _status.paused）时
 *      `ui.confirm.close() / ui.control.hide() / event.redo() / **game.resume()**`；
 *      而 v5 只写 `_status.auto = true` ✗ → resume 分支从未执行 → 永远卡住 ✗
 *   v6（本版）改用**引擎自己的 ui.click.auto()**，并加「心跳日志」每 30 秒写一行现场
 *      （存活/auto/imchoosing/事件链）→ 一眼看出对局有没有在推进 ✓
 *
 * 其他已核实事实：
 *   · 开局：continue_name(自动选将) + localStorage[directstart]=true + game.reload()
 *   · 加速：game_speed="vvfast"、sync_speed=false、animation=false
 *     ⚠️ **只在测试期间加速**（2026-10-09 修）：以前 applySpeed() 把游戏速度改成
 *     vvfast 就**不恢复了**，而 saveConfig 是持久化的 → 普通对局也很快，
 *     用户没法观察局势 ✗。现在进测试前存备份、结束/中止时 restoreSpeed() 原样写回；
 *     若检测到「没测试却在 vvfast」＝旧版残留 → 启动时自愈为默认中速。
 *   · 引擎的「再来一局」game.reloadCurrent() 会**覆盖** continue_name → 想轮换武将就不能用它 ✗
 *
 * 用法：① http://127.0.0.1:8081/?yomiAuto=20  ② __yomiAutoMatch(20)
 *      ③ 诊断 __yomiSnapshot()  ④ 中止 __yomiAutoStop()  ⑤ 手动恢复速度 __yomiRestoreSpeed()
 * ==========================================================================*/
import { lib, game, ui, get, ai, _status } from "noname";

/* 【2026-10-30 修复】本文件的就绪判据读 `window.lib`（见 ready()），但 Vite/ESM 构建下
 * 引擎对象只在模块作用域里，`window.lib` 恒为 undefined ⇒ 永远「引擎未就绪」，批次卡在启动。
 * 这里把引擎对象挂到 window（仅本地开发、仅 127.0.0.1），让 ready() 能正常判定。 */
try {
	// ⚠️ 只做**赋值**、绝不能用 getter：引擎自己会往 window.get / window.lib 之类赋值，
	//   访问器没有 setter ⇒ 严格模式下赋值抛 TypeError ⇒ 整个启动挂掉（2026-10-30 踩过）。
	if (typeof window !== "undefined") {
		if (!window.lib) window.lib = lib;
		if (!window.game) window.game = game;
		if (!window.ui) window.ui = ui;
		if (!window.get) window.get = get;
		if (!window.ai) window.ai = ai;
		if (!window._status) window._status = _status;
	}
} catch (e) {}

(function () {
	if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) return;

	/* ---------- ① 接管 alert：原生 alert 会冻结全部 JS（报错弹窗后 harness 停摆 ✗） ---------- */
	let alertBox = null;
	function showAlertBox(msg) {
		try {
			if (!alertBox) {
				alertBox = document.createElement("div");
				alertBox.style.cssText =
					"position:fixed;left:8px;bottom:8px;max-width:46vw;max-height:34vh;overflow:auto;z-index:99999;" +
					"background:rgba(20,20,20,.92);color:#ffd479;font:12px/1.5 monospace;padding:8px 10px;" +
					"border:1px solid #a86;border-radius:6px;white-space:pre-wrap";
				document.body.appendChild(alertBox);
			}
			alertBox.textContent = String(msg).slice(0, 2000);
			alertBox.style.display = "block";
			clearTimeout(alertBox._t);
			alertBox._t = setTimeout(() => {
				if (alertBox) alertBox.style.display = "none";
			}, 8000);
		} catch (e) {}
	}
	if (typeof window.alert === "function" && !window.__yomiAlertPatched) {
		window.__yomiAlertPatched = true;
		window.alert = function (msg) {
			showAlertBox(msg);
			appendText(REPORT, "  【页面 alert（已改为非阻塞）】" + String(msg).split("\n").slice(0, 6).join(" | ") + "\n");
			console.error("[yomi] (alert) " + msg);
		};
	}
	// 【2026-11-05 补】自动化页签里 `confirm` 也会**阻塞渲染进程**（模态框期间连 CDP 求值都会挂住）。
	//   专用 profile（反节流浏览器）是全新存储，首次会弹「许可/更新」类确认 ⇒ 整页卡死。
	//   只在**自动化 URL**（带 yomiAuto/yomiBatch）下接管为「确定」，正常游戏不受影响。
	if (typeof window.confirm === "function" && !window.__yomiConfirmPatched && /[?&]yomi(?:Auto|Batch)=/.test(location.search)) {
		window.__yomiConfirmPatched = true;
		window.confirm = function (msg) {
			try {
				showAlertBox("【auto-confirm】" + msg);
			} catch (e) {}
			try {
				appendText(REPORT, "  【页面 confirm（自动化已接管为「确定」）】" + String(msg).split("\n").slice(0, 4).join(" | ") + "\n");
			} catch (e) {}
			console.error("[yomi] (confirm-accepted) " + msg);
			return true;
		};
	}

	const REPORT = "_yomi_auto_report.txt";
	const ERRLOG = "_yomi_errors.log";
	const KEY = "_yomi_auto_batch";
	const MODE_BTNS = ["身份", "国战", "对决", "挑战", "斗地主", "单挑", "战棋", "塔防", "炉石", "乱斗"];
	const OUR_PACKS = ["yomi_char_ba", "yomi_char_genshin", "yomi_char_test"];
	const sleep = ms => new Promise(r => setTimeout(r, ms));
	const now = () => new Date().toISOString();

	/* --------------- 批次 GUID（v0.19.3 观测基座 · G23 Tier 1）---------------
	 * 背景：`_yomi_auto_report.txt` 是所有标签页、所有批次共写的单文件，行内没有归属 ⇒
	 *   循环只能把「任何未 FINISHED 批次」当成自己的收编对象 ⇒ carryover 抢报告（G20 复验批次被吞）。
	 * 契约（**与 `_Scripts/card_hero_loop.ps1` 同步，改一边必须改另一边**）：
	 *   ① 每批一个 12 位十六进制 GUID；报告**每一行**前缀 `[G:<guid 前 8 位>] `；
	 *   ② START / FINISHED / [批次] 行额外带 `guid=<完整 12 位>`；
	 *   ③ 来源优先级：命令通道 `run N guid=…` > URL `?yomiBatch=…` > sessionStorage > 页面自生成（手动入口）；
	 *   ④ 循环只认自己 GUID 的行（认领 / 校验 total / 判 FINISHED 全按前缀过滤）。
	 * ⚠️ 前缀由 appendText() 唯一出口注入，40+ 处调用点不用改。
	 * ⚠️ 不在 `_yomi_errors.log` 里写批次分界行：那个文件的写入方是引擎 console.error 通道，
	 *   塞非报错行会污染 tools/yomi_loop_triage.py 的「===== 时间戳 =====」块切分，甚至伪造出 CODE 块（判读误报）。
	 *   ⇒ 批次归属 = 报告前缀 + 归档目录名 + 归档里的 batch.txt。
	 */
	const GUID_KEY = "_yomi_batch_guid";
	const GUID_RE = /^[0-9a-f]{8,12}$/i;
	let BATCH_GUID = "";
	function randomGuid() {
		let s = "";
		const hex = "0123456789abcdef";
		for (let i = 0; i < 12; i++) s += hex[Math.floor(Math.random() * 16)];
		return s;
	}
	function normalizeGuid(g) {
		const s = String(g || "").trim().toLowerCase();
		return GUID_RE.test(s) ? s : "";
	}
	function setBatchGuid(g) {
		const n = normalizeGuid(g);
		if (!n) return false;
		BATCH_GUID = n;
		try {
			sessionStorage.setItem(GUID_KEY, n);
		} catch (e) {}
		return true;
	}
	function ensureBatchGuid() {
		if (BATCH_GUID) return BATCH_GUID;
		let g = "";
		try {
			g = (/[?&]yomiBatch=([0-9a-zA-Z]+)/.exec(location.search) || [])[1] || "";
		} catch (e) {}
		if (g && setBatchGuid(g)) return BATCH_GUID;
		try {
			g = sessionStorage.getItem(GUID_KEY) || "";
		} catch (e) {}
		if (g && setBatchGuid(g)) return BATCH_GUID;
		setBatchGuid(randomGuid()); // 手动入口（auto_match_*.cmd / __yomiAutoMatch）自生成
		return BATCH_GUID;
	}
	let _guidSyncAt = 0;
	let _guidHealing = false;
	/**
	 * 【2026-11-05 修·#1】行前缀的**唯一可信来源**改成「批次状态优先」。
	 * 事故：`sessionStorage(_yomi_batch_guid)` **每标签页独立**，而批次状态 localStorage 是**全浏览器共享** ⇒
	 *   残留页刷新后拿到别人的批次状态，却用自己 sessionStorage 的旧 guid 打前缀，
	 *   报告里于是出现 `[G:旧guid] … guid=新guid`（2026-11-05 09:23 实录），新循环一行都认不到自己的行。
	 * 这里做一次 1 次/秒的软核对：漂了就按 state 纠正并留痕（`[自愈]` 行会被 triage 归入 PROBE，不干扰判读）。
	 */
	function effectiveGuid() {
		const now = Date.now();
		if (now - _guidSyncAt > 1000) {
			_guidSyncAt = now;
			try {
				const st = loadState();
				const sg = st && normalizeGuid(st.guid);
				if (sg && sg !== BATCH_GUID) {
					const old = BATCH_GUID;
					setBatchGuid(sg);
					if (!_guidHealing) {
						_guidHealing = true;
						try {
							void appendText(REPORT, "  [自愈] 前缀与批次状态不一致：旧 " + (old || "空") + " → 新 " + sg + "（sessionStorage 每页独立 / 状态全浏览器共享）\n");
						} finally {
							_guidHealing = false;
						}
					}
				}
			} catch (e) {}
		}
		return ensureBatchGuid();
	}
	/** 【2026-11-05 修·#3】按共享批次状态接管身份（拿锁 / 落选 / 自动续跑 三处都调它） */
	function adoptStateGuid(why) {
		try {
			const st = loadState();
			const sg = st && normalizeGuid(st.guid);
			if (sg && sg !== BATCH_GUID) {
				const old = BATCH_GUID;
				setBatchGuid(sg);
				void appendText(REPORT, "  [自愈] " + why + "：按批次状态接管身份 " + (old || "空") + " → " + sg + "\n");
				return true;
			}
		} catch (e) {}
		return false;
	}
	function guidTag() {
		return "[G:" + effectiveGuid().slice(0, 8) + "] ";
	}
	/** 报告每一行都打 GUID 前缀（空行保持空行；已有前缀不重复打） */
	function tagReport(text) {
		const p = guidTag();
		return String(text)
			.split("\n")
			.map(l => (l === "" || l.startsWith(p) ? l : p + l))
			.join("\n");
	}
	ensureBatchGuid(); // 模块加载即定身份：连「落选 / 就绪」这类批次之前的行也有归属

	/* --------------- 崩溃 / 未捕获异常落盘（v0.19.3 · G23 观测器）---------------
	 * 事故形态：挂具某处抛错或异步链断掉 ⇒ **报告从此一行不长**，外部只能判 stuck、不知断在哪
	 *   （2026-11-04 实机验证亲身踩到：续跑分支漏了一行 runAsLeader(true)，报告停在 [续跑]，外部零线索）。
	 * 现在：window.onerror / unhandledrejection 各写一行到 `_yomi_crash.txt`。
	 *   · 用**裸 fetch** + **独立文件**：不经过报告队列，避免和 appendText 的「读-改-写」互相覆盖；
	 *   · 不进 `_yomi_auto_report.txt`：那会被 tools/scan_auto_report.py 当成报错行统计（假红）；
	 *   · 不进 `_yomi_errors.log`：那会污染 tools/yomi_loop_triage.py 的块切分。
	 */
	function reportCrash(tag, msg) {
		try {
			const one = String(msg == null ? "" : msg).split("\n").slice(0, 4).join(" | ").slice(0, 600);
			const line = new Date().toISOString() + " [" + tag + "] " + one + "\n";
			const name = "_yomi_crash.txt";
			fetch("/readFileAsText?fileName=" + name)
				.then(r => r.json())
				.then(j => {
					const old = j && j.success && typeof j.data === "string" ? j.data : "";
					return fetch("/writeFile", {
						method: "POST",
						headers: { "Content-Type": "application/json" },
						body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(old + line)) }),
					});
				})
				.catch(() => {});
		} catch (e) {}
	}
	try {
		window.addEventListener("error", ev => {
			const where = (ev && ev.filename ? ev.filename : "") + ":" + (ev && ev.lineno ? ev.lineno : "?");
			reportCrash("error", (ev && ev.message ? ev.message : "unknown") + " @ " + where);
		});
		window.addEventListener("unhandledrejection", ev => {
			const r = ev && ev.reason;
			reportCrash("unhandledrejection", r && r.message ? r.message : String(r));
		});
	} catch (e) {}

	/* ---------- 加载失败取证（2026-11-19 接续席 · reload 链断点） ----------
	 * 现象：续跑→下一局开局 game.reload() → 新页 entry.ts 的 catch 弹
	 *   「《无名杀》加载内容失败 … 错误信息: [object Event]」⇒ 驱动链断，报告零增长。
	 * 盲点：entry.ts catch 只 console.error(e)（e=Event 无 stack）⇒ _yomi_errors.log 只留一行
	 *   「[object Event]」，看不出是哪个资源失败的。
	 * 本钩子只**记录**不干预：捕获阶段监听 error（含资源 error，不冒泡但可捕获），
	 *   把 tag/url/readyState/事件链/进度 落 _yomi_loadfail.txt，供归因。
	 */
	if (typeof window !== "undefined" && !window.__yomiLoadFailHook) {
		window.__yomiLoadFailHook = true;
		try {
			window.addEventListener(
				"error",
				function (ev) {
					try {
						const t = ev && ev.target;
						// 【2026-11-19 速度席·Tier A】只记"真需要归因"的资源：
						//   实测 26358 行里 AUDIO 25564 / IMG 794、SCRIPT/LINK **0 条** ⇒ 音画刷屏零信噪。
						//   保留 SCRIPT / LINK（模块加载失败 = 真正的 boot 断链源），以及非资源错误（res=no）。
						const isRes = t && t !== window && (t.tagName === "SCRIPT" || t.tagName === "LINK" || t.tagName === "IMG" || t.tagName === "AUDIO" || t.tagName === "VIDEO");
						const keep = isRes ? t.tagName === "SCRIPT" || t.tagName === "LINK" : true;
						if (!keep) return;
						// 【Tier A】同一 (tag|src) 只记第一次：反复命中的是"同一个文件被多次打断"，去重后信息不丢。
						if (!window.__yomiLfSeen) window.__yomiLfSeen = {};
						const key = (isRes ? t.tagName : "no") + "|" + (isRes ? t.src || t.href || "?" : String((ev && ev.message) || ""));
						if (window.__yomiLfSeen[key]) return;
						window.__yomiLfSeen[key] = 1;
						const st = (function () { try { return JSON.stringify(loadState() || {}); } catch (e) { return "(state读不到)"; } })();
						const line =
							new Date().toISOString() + " [loadfail] " +
							"res=" + (isRes ? t.tagName + " src=" + (t.src || t.href || "?") + " ready=" + t.readyState : "no") +
							" msg=" + String((ev && ev.message) || "(无)").slice(0, 200) +
							" | chain=" + (function () { try { return evtChain(); } catch (e) { return "?"; } })() +
							" | state=" + st + "\n";
						// ★ 2026-11-19 修：原实现「每事件一次 读全量→拼→写全量」，
						//   ① 并发错误事件互相覆盖；② 读失败时 old="" 会把既有证据整份冲掉
						//   （实测：103 行证据被一次 reload 后的新页覆盖成 6 行）。
						//   改为**内存队列 + 串行 drain**：只在队列非空时读一次，写回后继续；
						//   读失败绝不写（宁漏不覆盖）。
						// 【2026-11-19 速度席·Tier A】再降：① 攒批 flush（4s 一次，而不是 30ms 一次）；
						//   ② 文件 >5MB 轮转（旧文件保留为 .<时间戳>.bak）；③ 读全量的成本因此被压到每 4s 一次。
						const LF_NAME = "_yomi_loadfail.txt";
						const LF_ROTATE_BYTES = 5 * 1024 * 1024;
						const LF_FLUSH_MS = 4000;
						if (!window.__yomiLfQueue) { window.__yomiLfQueue = []; window.__yomiLfBusy = false; }
						window.__yomiLfQueue.push(line);
						const lfDrain = () => {
							if (window.__yomiLfBusy) return;
							window.__yomiLfBusy = true;
							const step = () => {
								if (!window.__yomiLfQueue.length) { window.__yomiLfBusy = false; return; }
								const batch = window.__yomiLfQueue.join("");
								window.__yomiLfQueue = [];
								fetch("/readFileAsText?fileName=" + LF_NAME)
									.then(r => r.json())
									.then(j => {
										// 只有服务端明确成功才写回，否则丢弃本批（绝不覆盖既有内容）
										if (!(j && j.success && typeof j.data === "string")) return;
										const old = j.data;
										const payload = old + batch;
										// 轮转：超阈就把旧内容写成 .bak（一次性，失败不阻塞），本文从空开始
										const rotate = old.length > LF_ROTATE_BYTES;
										if (rotate) {
											const bak = LF_NAME.replace(/\.txt$/, "") + "." + Date.now() + ".bak.txt";
											fetch("/writeFile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: bak, data: Array.from(new TextEncoder().encode(old)) }) }).catch(() => {});
										}
										const next = rotate ? batch : payload;
										return fetch("/writeFile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: LF_NAME, data: Array.from(new TextEncoder().encode(next)) }) });
									})
									.catch(() => {})
									.then(() => setTimeout(step, 30));
							};
							step();
						};
						// 攒批：4s 内所有新行合并成一次 读+写（原来是每个错误事件都做一次）
						if (!window.__yomiLfTimer) {
							window.__yomiLfTimer = setTimeout(() => { window.__yomiLfTimer = null; lfDrain(); }, LF_FLUSH_MS);
						}
					} catch (e) {}
				},
				true,
			);
			// 【Tier A·兜底】周期 flush：即使此后不再有任何错误事件，队列也会在 4s 内被写盘
			//   （否则最后一批行会滞留到"下一次报错"才写）
			window.__yomiLfLoop = setInterval(() => {
				try {
					if (window.__yomiLfQueue && window.__yomiLfQueue.length && !window.__yomiLfBusy) {
						const b = window.__yomiLfQueue.join("");
						window.__yomiLfQueue = [];
						window.__yomiLfBusy = true;
						fetch("/readFileAsText?fileName=_yomi_loadfail.txt")
							.then(r => r.json())
							.then(j => {
								if (!(j && j.success && typeof j.data === "string")) return;
								const old = j.data;
								const rotate = old.length > 5 * 1024 * 1024;
								const next = rotate ? b : old + b;
								return fetch("/writeFile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: "_yomi_loadfail.txt", data: Array.from(new TextEncoder().encode(next)) }) });
							})
							.catch(() => {})
							.then(() => { window.__yomiLfBusy = false; });
					}
				} catch (e) {}
			}, 4000);
		} catch (e) {}
	}

	/* ---------- 【2026-11-19 速度席·Tier C】judge 卡死 watchdog（lead L2 批准，5s，future 自动化批次默认 ON） ----------
	 * 锚点来自实测：G:999fcc53 第 4 局（152s）心跳链卡在
	 *   事件=judge:0<-yomi_shenxingtaibao_zhima_skill:0<-trigger:0<-arrang…
	 * 单次 judge 本体只有 ~67ms（content.ts:13036 delay(2) × delayx 0.2 × 500/3），
	 * 所以“卡 30s”必然是某个 judge 事件**没 settle**。本 watchdog 只做两件事：
	 *   ① 记一行可归因的报告（谁发起的、事件链、已等多少秒）；
	 *   ② 超时后 game.resume() 把链拉回去（否则整个局就挂死到 240s 截断）。
	 *
	 * ⚠️ 已知副作用（lead 已录 caveat）：强制 resume 可能**跳过本次判定** ⇒ 该局轨迹会变。
	 * ⇒ 只能与**同 harness** 的批次对比；不要与改前的旧批次混池。
	 */
	const JUDGE_WATCHDOG_MS = 5000;
	function installJudgeWatchdog() {
		try {
			if (window.__yomiJudgeWatchdog) return;
			if (typeof game === "undefined" || !game.playerMap) return;
			// 从任意一个玩家原型上拿 judge（所有 Player 共享同一原型）
			const sample = Object.values(game.playerMap || {})[0];
			if (!sample || !sample.constructor || !sample.constructor.prototype) return;
			const proto = sample.constructor.prototype;
			if (typeof proto.judge !== "function") return;
			window.__yomiJudgeWatchdog = true;
			const rawJudge = proto.judge;
			proto.judge = function () {
				const evt = rawJudge.apply(this, arguments);
				try {
					const who = this;
					let settled = false;
					// GameEvent 有 _triggered/next/resolve 等字段；用“事件是否已 finish”判定最稳。
					const markSettled = () => { settled = true; };
					if (evt && typeof evt.then === "function") {
						// 有些引擎版本给事件加了 then；有就直接拿
						try { evt.then(markSettled, markSettled); } catch (e) {}
					}
					const t0 = Date.now();
					const timer = setTimeout(() => {
						try {
							if (settled) return;
							if (evt && (evt.finished || evt._finished)) return;
							const el = Math.round((Date.now() - t0) / 1000);
							// 只报一次：用事件对象打标，防重复刷屏
							if (evt && evt.__yomiWdReported) return;
							if (evt) evt.__yomiWdReported = true;
							try {
								void appendText(REPORT, "    ⏱ [WD] judge 超时 " + el + "s 未结算 → 强制 resume｜发起者=" + (who && who.name ? get.translation(who.name) : "?") + " 事件链=" + evtChain() + "\n");
							} catch (e) {}
							try { game.resume(); } catch (e) {}
						} catch (e) {}
					}, JUDGE_WATCHDOG_MS);
					// 无论成功/失败/永不结算，timer 自己会清（一次性判定，不需手动 cancel）
					void timer;
				} catch (e) {}
				return evt;
			};
		} catch (e) {}
	}

	/* ---------- 文件 ---------- */
	/* 【2026-11-03 lead 补·真因之二】挂具自己的文件 I/O 必须带超时：
	 *   实测 vite 代理到 fs:8089 的 `/writeFile` 会 `connect ETIMEDOUT`（`.audit_tmp/vite8081.log` 07:06:04），
	 *   而裸 fetch **没有超时** ⇒ `await appendText()/readText()` 永不返回 ⇒ 挂具静默停住：
	 *   报告零增长、`_yomi_errors.log` 0 行，但页面活着（fs 直连轮询照常）⇒ 循环只能判 stuck、无法归因。
	 *   现在：每次 I/O 最多等 IO_TIMEOUT_MS；超时按失败处理（读=空串 / 写=丢弃），绝不阻塞批次。 */
	const IO_TIMEOUT_MS = 6000;
	async function fetchT(url, opts, ms) {
		const ctl = typeof AbortController === "function" ? new AbortController() : null;
		const timer = setTimeout(() => {
			try {
				if (ctl) ctl.abort();
			} catch (e) {}
		}, ms || IO_TIMEOUT_MS);
		try {
			return await fetch(url, Object.assign({}, opts || {}, ctl ? { signal: ctl.signal } : {}));
		} finally {
			clearTimeout(timer);
		}
	}
	/* ────────────────────────────────────────────────────────────────────────
	 * 【2026-11-03 G14】日志「读-改-写」的三条铁律
	 *
	 * 事故：`_yomi_event_log.txt` 4858 行 → 3861 行 → **37 行**（整段窗口消失三次）。
	 * 根因：append = `readText()` → `/writeFile` **整文件覆盖**；而旧 `readText` 的兜底是
	 *   `catch ⇒ ""`。文件涨到 600 KB 后读一次超过 IO_TIMEOUT_MS(6s) ⇒ old="" ⇒ 整个文件
	 *   被新 chunk 覆盖。`/writeFile` 只有覆盖语义（packages/fs/src/index.ts:122-133，无 append 端点）。
	 *
	 * ⇒ ① **读失败 ≠ 内容为空**：失败返回 `null`，调用方一个字都不写；
	 *     只有服务端**明确**说「文件不存在」（ENOENT）才当空串（否则新文件永远建不起来）。
	 *   ② 失败时把内容留在缓冲区**保序**重试，绝不丢弃、绝不覆盖。
	 *   ③ 超过 256 KB 先**归档**到 `_yomi_test_logs/` 再续写 ⇒ 读一次回到毫秒级（从源头不再超时），
	 *     顺带每阶段留一份永久原始证据。
	 * ──────────────────────────────────────────────────────────────────────── */
	async function readTextOrNull(name, ms, tries) {
		const n = tries || 3;
		for (let i = 0; i < n; i++) {
			try {
				const j = await (await fetchT("/readFileAsText?fileName=" + name, {}, ms || IO_TIMEOUT_MS)).json();
				if (j && j.success && typeof j.data === "string") {
					return j.data;
				}
				if (j && j.success === false) {
					const msg = String(j.errorMsg || "");
					// 文件还没建过 ⇒ 视为空（可以安全创建）；其它服务端错误 ⇒ null（不许写）
					if (/ENOENT|no such file|不存在/i.test(msg)) {
						return "";
					}
					return null;
				}
			} catch (e) {
				// 超时 / 网络错误 ⇒ 重试
			}
			if (i < n - 1) {
				await new Promise(r => setTimeout(r, 400 * (i + 1)));
			}
		}
		return null;
	}
	/** 只读用途的旧接口（errLines / 噪声白名单 / 命令文件等）：读不到就当空，**不写**任何文件。 */
	async function readText(name) {
		const t = await readTextOrNull(name);
		return t === null ? "" : t;
	}
	async function writeTextSafe(name, text, ms) {
		try {
			await fetchT("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(text)) }),
			}, ms || 30000);
			return true;
		} catch (e) {
			return false;
		}
	}
	/* ⚠️ 阈值单位是**字符**不是字节：`base.length` 数的是 UTF-16 code unit，
	 *   而日志是中文为主 ⇒ 1 字符 ≈ 3 字节。上一版写「256 KB」实际约 **500~700 KB**，
	 *   正好卡在「读一次超过 6 s」的失败点附近 ⇒ 轮转可能永远来不及触发（实测 472 KB / 240071 字符时仍未轮转）。
	 *   ⇒ 取 128K 字符（≈250~380 KB），给读超时留足余量。 */
	const LOG_ROTATE_CHARS = 128 * 1024;
	const LOG_BUF_MAX = 512 * 1024; // 长时间读失败时的内存上限（只保留尾部）
	function logStamp() {
		try {
			const d = new Date();
			const p = n => String(n).padStart(2, "0");
			return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
		} catch (e) {
			return String(Date.now());
		}
	}
	/** 安全追加：**任何一步失败都不破坏原文件**。返回 { ok, archived }。 */
	async function appendTextSafe(name, text, readMs) {
		const old = await readTextOrNull(name, readMs || IO_TIMEOUT_MS);
		if (old === null) {
			return { ok: false, archived: null }; // ★ 读不到 ⇒ 绝不写
		}
		let base = old;
		let archived = null;
		if (base.length > LOG_ROTATE_CHARS) {
			const arch = "_yomi_test_logs/" + name.replace(/^.*[\\/]/, "").replace(/\.txt$/i, "") + "." + logStamp() + ".txt";
			// 归档**成功**才清空；失败就继续往原文件追加（宁可文件大，也不能丢）
			if (await writeTextSafe(arch, base)) {
				archived = arch;
				base = "";
			}
		}
		const ok = await writeTextSafe(name, base + text);
		return { ok, archived };
	}
	/* 报告类追加：失败时**保序**留在队列里重试（丢一行是小事，毁掉整份报告是大事） */
	const pendAppend = [];
	let appendDraining = false;
	async function drainPendingAppend() {
		if (appendDraining || !pendAppend.length) {
			return;
		}
		appendDraining = true;
		try {
			while (pendAppend.length) {
				const item = pendAppend[0];
				const r = await appendTextSafe(item.name, item.text);
				if (!r.ok) {
					break; // 失败：留在队首，下次再试（**不写空**）
				}
				pendAppend.shift();
			}
		} finally {
			appendDraining = false;
		}
	}
	async function appendText(name, text) {
		// 防御：历史遗留的 `appendText("")`（命令通道回执处）不是有效写入，直接忽略
		if (!name || typeof text !== "string" || !text) {
			return;
		}
		// 【v0.19.3】报告的每一行都带批次 GUID 前缀（唯一注入点，别在调用点手写前缀）
		const body = name === REPORT ? tagReport(text) : text;
		pendAppend.push({ name, text: body });
		if (pendAppend.length > 2000) {
			pendAppend.splice(0, pendAppend.length - 2000);
		}
		await drainPendingAppend();
	}
	setInterval(drainPendingAppend, 15000); // 兜底重试：读/写恢复后自动补齐
	const errLines = async () => (await readText(ERRLOG)).split("\n").length;
	/** 已知的**本体噪音**：出现这些字样的报错不算「我们的 bug」，也不该让本局被跳过 ✓ */
	const KNOWN_NOISE = ["when parsing die audio", "Cannot find lidian"];
	/** 【2026-11-02】外部噪声白名单 `_yomi_noise.txt`（一行一条签名）：
	 *   由 tools/yomi_loop_triage.py 自动学习追加（die audio 类 / vite websocket 类），
	 *   每个批次开始时并入 KNOWN_NOISE ⇒ 这类"环境/本体噪音"不再把我方局标成 bug、不再触发 error-skip。 */
	const NOISE_FILE = "_yomi_noise.txt";
	async function loadExternalNoise() {
		try {
			const txt = await readText(NOISE_FILE);
			if (!txt) return 0;
			let n = 0;
			for (const line of txt.split("\n")) {
				const s = line.trim();
				if (!s || s.startsWith("#")) continue;
				if (!KNOWN_NOISE.includes(s)) {
					KNOWN_NOISE.push(s);
					n++;
				}
			}
			return n;
		} catch (e) {
			return 0;
		}
	}
	/** 我们自己用 console.error 打的**诊断日志**（不是报错）：命中前缀且无栈帧/无真错误类型的块，按「诊断」处理 ✓ */
	const KNOWN_DIAGNOSTIC = ["[姐头", "[自愈]", "[自动对局]", "[强制入场]"];
	/** 「这一行本身是不是错误特征行」：真错误类型，或栈帧行 ✓ */
	const LOOKS_LIKE_ERROR = /错误|TypeError|ReferenceError|SyntaxError|RangeError|Uncaught|Cannot|Error|is not a function/;
	const STACK_FRAME = /^[ \t]+at[ \t]/;
	const REAL_ERROR_TYPE = /TypeError|ReferenceError|SyntaxError|RangeError|Uncaught|is not a function|Cannot read|Cannot set/;
	/** 纯诊断块：命中诊断前缀，且**没有任何栈帧行**、也没有真错误类型 ✓（保守：栈帧/错误类型一律不放行） */
	function isDiagnosticOnly(text) {
		if (REAL_ERROR_TYPE.test(text)) return false;
		if (text.split("\n").some(l => STACK_FRAME.test(l))) return false;
		return KNOWN_DIAGNOSTIC.some(k => text.includes(k));
	}
	function isKnownNoise(text) {
		const lines = text.split("\n").filter(l => l.trim());
		if (!lines.length) return true;
		if (isDiagnosticOnly(text)) return true;
		// 整块都是已知本体噪音（含它自己的栈帧）→ 放行；但块里若另有一条**与噪音无关的真错误**，就不放行 ✓
		if (KNOWN_NOISE.some(k => text.includes(k))) {
			const foreign = lines.some(l => REAL_ERROR_TYPE.test(l) && !KNOWN_NOISE.some(k => l.includes(k)));
			if (!foreign) return true;
		}
		// 逐行判：只有「每个错误特征行都在白名单里」才算噪音。诊断行本身被豁免，
		// 但它**不能**把同一个块里别的行（尤其栈帧行）一起洗白 ✓
		let bad = 0;
		for (const l of lines) {
			if (!LOOKS_LIKE_ERROR.test(l) && !STACK_FRAME.test(l)) continue;
			if (KNOWN_NOISE.some(k => l.includes(k))) continue;
			// 诊断前缀**有条件**豁免：这一行必须同时**不含真错误类型**（否则会放过行内嵌着 Cannot read 的诊断行）✓
			if (KNOWN_DIAGNOSTIC.some(k => l.includes(k)) && !REAL_ERROR_TYPE.test(l)) continue;
			bad++;
		}
		return bad === 0;
	}

	/** 取错误日志从第 baseLine 行起的**新增原文**，并标注已知的上游噪音 */
	async function newErrText(baseLine) {
		const all = (await readText(ERRLOG)).split("\n");
		const fresh = all.slice(Math.max(0, baseLine)).join("\n").trim();
		if (!fresh) return "";
		const known = KNOWN_NOISE; // 与 isKnownNoise 共用同一份清单：lidian 音频等本体噪音也能拿到 ⚠️
		let tag;
		if (known.some(k => fresh.includes(k))) tag = "（⚠️本体已知噪音，非我方问题）";
		else if (isDiagnosticOnly(fresh)) tag = "（ℹ️我方诊断日志，非报错）";
		else tag = "（❗可能是我们的 bug）";
		return tag + "\n" + fresh.split("\n").slice(0, 40).join("\n");
	}

	/* ---------- 批次状态（跨整页重载存活） ---------- */
	const loadState = () => {
		try {
			return JSON.parse(sessionStorage.getItem(KEY) || "null");
		} catch (e) {
			return null;
		}
	};
	const saveState = st => {
		try {
			sessionStorage.setItem(KEY, JSON.stringify(st));
		} catch (e) {}
	};
	const clearState = () => {
		try {
			sessionStorage.removeItem(KEY);
		} catch (e) {}
	};

	/* ---------- 状态 ---------- */
	const ready = () => !!(lib && lib.config && game && _status && ui);
	const ingame = () => {
		try {
			return !!(game.me && game.players && game.players.length);
		} catch (e) {
			return false;
		}
	};
	const aliveCount = () => {
		try {
			return game.players.filter(p => p.isAlive()).length;
		} catch (e) {
			return -1;
		}
	};
	// ⚠️ v6 重写时误删了这个函数、v7 又引用了它 → 实机 ReferenceError「gameOver is not defined」✗
	const gameOver = () => {
		try {
			if (_status && _status.over) return true;
			if (ui && ui.continue_game) return true;
			return false;
		} catch (e) {
			return false;
		}
	};
	const evtChain = () => {
		try {
			const out = [];
			let cur = _status.event;
			// 【2026-11-03 lead】5 -> 9 层：官方【无懈可击】standard.js:4470 那次崩溃的父链只采到 6 段，
			//   看不到更下面的 useCard/phaseUse，等于把归因线索掐掉了。多采 4 层成本可忽略。
			for (let i = 0; i < 9 && cur; i++) {
				out.push((cur.name || "?") + ":" + (cur.step ?? "?"));
				cur = cur.getParent ? cur.getParent() : null;
			}
			return out.join("<-");
		} catch (e) {
			return "?";
		}
	};

	/* ---------- 托管：必须用引擎自己的函数（含 game.resume） ---------- */
	function enableAuto() {
		try {
			if (!ui || !ui.auto) return;
			// 引擎的 ui.click.auto() 是「切换」：已托管时再调会关掉它 ✗
			// 但若已托管却仍停在「等你操作」，需要重新走一遍开启分支（含 game.resume）
			if (_status.auto && _status.imchoosing && _status.paused) {
				_status.auto = false; // 让下面这次调用走「开启」分支
			}
			if (!_status.auto) {
				// 【A 2026-11-22】ui.click.auto() 在按钮 hidden 时静默 return（ui/click/index.js:4431）；传 "forced" 绕过 hidden 检查。
				// paused2 仍会 return（:4434）⇒ 复检仍为 false 时留痕，并 1.2s 后重试一次（覆盖瞬时 paused2）。
				ui.click.auto("forced");
				if (!_status.auto) {
					try {
						console.error("[yomi] enableAuto blocked: hidden=" + !!(ui.auto && ui.auto.classList.contains("hidden")) + " paused2=" + !!_status.paused2);
					} catch (e0) {}
					setTimeout(function () {
						try {
							if (!_status.auto) {
								ui.click.auto("forced");
								if (!_status.auto) console.error("[yomi] enableAuto retry still blocked: paused2=" + !!_status.paused2);
							}
						} catch (e1) {
							try { console.error("[yomi] enableAuto retry error:", e1 && e1.message || e1); } catch (e2) {}
						}
					}, 1200);
				}
			}
		} catch (e) {
			// 【v7】旧版是 catch (e) {} —— 内部抛错时 auto 静默停在 false（实测排查花了几小时）✗
			// 现在把异常写进 console，并在快照里可见。绝不能默默吞掉。
			try { console.error("[auto] enableAuto 抛错：", e && e.message || e); } catch (e2) {}
		}
	}

	/* ---------- 快照 ---------- */
	window.__yomiSnapshot = function () {
		const vis = [];
		for (const n of document.querySelectorAll("div,span,button")) {
			if (!n.isConnected) continue;
			const r = n.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) continue;
			const t = (n.textContent || "").trim();
			if (t && t.length <= 12 && n.children.length === 0 && !vis.includes(t)) vis.push(t);
			if (vis.length > 60) break;
		}
		return [
			"  [快照] url=" + location.href,
			"  [快照] 引擎就绪=" + ready(),
			"  [快照] mode=" + (lib && lib.config ? lib.config.mode : "?"),
			"  [快照] game.me=" + (game && game.me ? get.translation(game.me.name) : "null"),
			"  [快照] 存活=" + (game && game.players ? aliveCount() : "?"),
			"  [快照] auto=" + (_status ? _status.auto : "?") + " imchoosing=" + (_status ? _status.imchoosing : "?") + " paused=" + (_status ? _status.paused : "?"),
			"  [快照] 事件链=" + evtChain(),
			"  [快照] continue_name=" + JSON.stringify(lib && lib.config ? lib.config.continue_name : null),
			"  [快照] 批次=" + JSON.stringify(loadState()),
			"  [快照] 可见文本=" + vis.join(" | "),
		].join("\n");
	};

	/* ---------- 点击（精确优先） ---------- */
	function clickText(text, exactOnly) {
		const cand = [];
		for (const n of document.querySelectorAll("div,span,button,a")) {
			if (!n.isConnected) continue;
			const r = n.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) continue;
			const t = (n.textContent || "").trim();
			if (t === text) cand.push(n);
			else if (!exactOnly && t.startsWith(text) && t.length <= text.length + 6) cand.push(n);
		}
		if (!cand.length) return null;
		cand.sort((a, b) => a.children.length - b.children.length);
		try {
			cand[0].click();
			return text;
		} catch (e) {
			return null;
		}
	}

	/* ---------- 我们包里的武将（轮换用） ---------- */
	function ourPackKeys() {
		const keys = [];
		try {
			for (const k of Object.keys(lib.characterPack || {})) {
				if (/yomi/i.test(k)) keys.push(k);
			}
		} catch (e) {}
		return keys;
	}
	function ourHeroes() {
		const out = [];
		// ⚠️ 排除测试武将（yomi_char_test）：其技能不限次数是**给人工测试**用的，
		//    AI 会无限发动 → 回合永不结束（实机第 49/60 局卡 541 秒 ✗）
		const EXCLUDE_PACK = "yomi_char_test";
		try {
			// 先按固定包名，再扫描所有含 yomi 的包（实机反馈：固定包名曾一个都没命中）
			const keys = OUR_PACKS.concat(ourPackKeys().filter(k => !OUR_PACKS.includes(k)));
			for (const pack of keys) {
				if (pack === EXCLUDE_PACK) continue; // 跳过测试武将 ✓
				const p = lib.characterPack && lib.characterPack[pack];
				if (!p) continue;
				let list;
				if (p.character) list = Object.keys(p.character);
				else if (Array.isArray(p)) list = p;
				else list = Object.keys(p);
				for (const id of list) {
					if (lib.character && lib.character[id] && !out.includes(id)) out.push(id);
				}
			}
		} catch (e) {}
		return out;
	}
	// 【v7】新手向导弹窗：「欢迎来到无名杀，是否进入新手向导？」带「跳过向导」/「继续」
	// 旧版只看武将名 → 一旦卡在这个弹窗，开局永远不成立（实测 存活=8 auto=false 僵持 120s）。
	// 先把它点掉，再走正常的选将流程。
	function persistTutorialDone() {
		// 【A-fix · 2026-11-21】持久化「向导已完成」：library/index.js:5291 的「重置新手向导」写的就是 new_tutorial。
		try { if (!lib.config || lib.config.new_tutorial !== true) game.saveConfig("new_tutorial", true); } catch (e) {}
	}
	function dismissTutorial() {
		try {
			const dlgs = document.querySelectorAll(".dialog.popped, .dialog");
			for (const d of dlgs) {
				const t = d.textContent || "";
				if (t.indexOf("新手向导") < 0) continue;
				for (const c of d.querySelectorAll("div.control")) {
					if ((c.textContent || "").trim() === "跳过向导") {
						c.click();
						persistTutorialDone();
						return "跳过新手向导";
					}
				}
				// 没找到「跳过向导」时退而求其次：点「继续」也能过
				for (const c of d.querySelectorAll("div.control")) {
					if ((c.textContent || "").trim() === "继续") {
						c.click();
						persistTutorialDone();
						return "继续新手向导";
					}
				}
			}
			// 【A-fix · 2026-11-21】CDP 实测：控件在弹窗外控制条（inside:false）⇒ 全局按文本点「跳过向导」，
			//   点不到也先持久化 new_tutorial=true（下次加载不再弹）。
			for (const c of document.querySelectorAll("div.control, .control")) {
				if ((c.textContent || "").trim() === "跳过向导") {
					c.click();
					persistTutorialDone();
					return "跳过新手向导(全局)";
				}
			}
			persistTutorialDone();
		} catch (e) {}
		return null;
	}

	/* 【2026-11-02 加固】新手向导兜底自动点掉。
	 * 为什么：空白 localStorage 的标签页（新 profile / 无痕 / 浏览器另开的窗口）会停在
	 *   「欢迎来到无名杀，是否进入新手向导？」模态框上，**引擎初始化永远不完成**
	 *   ⇒ 跑批完全不动、命令不生效、自愈还以为引擎坏了（实测 13:05 那个页签就这么废掉的）。
	 * 只认「新手向导」这一个弹窗；批次进行中或页面加载后 90s 内才尝试。 */
	try {
		const t0 = Date.now();
		setInterval(() => {
			let active = false;
			try {
				const b = JSON.parse(sessionStorage.getItem("_yomi_auto_batch") || "null");
				active = !!(b && b.total);
			} catch (e) {}
			if (!active && Date.now() - t0 > 90000) return;
			const r = dismissTutorial();
			if (r) console.log("[自动对局] 弹窗兜底：" + r + " @" + new Date().toISOString().slice(11, 19));
		}, 3000);
	} catch (e) {}

	function driveStartMenu(hero) {
		const tut = dismissTutorial();
		if (tut) return tut;
		const names = [];
		try {
			if (hero) names.push(get.translation(hero));
			for (const id of ourHeroes()) names.push(get.translation(id));
		} catch (e) {}
		for (const n of names) if (n && clickText(n, true)) return "选中武将：" + n;
		return null;
	}

/* ---------- 加速设置（仅测试期间生效，结束后**原样恢复**）---------- */
	// ⚠️ 关键教训（2026-10-09 用户反馈「人机出牌太快，没法观察局势」）：
	//   game.saveConfig 是**持久化**的 —— 之前 applySpeed() 把 game_speed 改成 vvfast
	//   就再也没恢复，于是**普通对局也一直很快** ✗。
	//   现在：① 进测试前把用户原值存进 state（跨刷新也不丢）；
	//         ② 测试结束/中止时 restoreSpeed() 原样写回。
	const SPEED_KEYS = ["game_speed", "sync_speed", "animation", "low_performance", "duration"];
	// 正常对局的基准值（用户明确要求：平时就按这个来，**不要再被动等自愈**）
	// duration=500 是引擎出厂值（init/index.ts:895 config.set("duration", 500)）——
	// 它直接乘进 game.delay（game/index.js:7325），改小会让全体作动变快。
	const NORMAL_SPEED = { game_speed: "mid", sync_speed: true, animation: true, low_performance: false, duration: 500 };
	function saveSpeedBackup(st) {
		try {
			if (!st.speedBackup) {
				const b = {};
				for (const k of SPEED_KEYS) b[k] = lib.config[k];
				st.speedBackup = b;
				saveState(st);
			}
		} catch (e) {}
	}

	function applySpeed(st) {
		try {
			if (st) saveSpeedBackup(st);
			if (lib.config.game_speed !== "vvfast") game.saveConfig("game_speed", "vvfast");
			if (lib.config.sync_speed) game.saveConfig("sync_speed", false);
			if (lib.config.animation) game.saveConfig("animation", false);
		} catch (e) {}
	}

	/**
	 * 把速度相关设置**强制**写回正常对局基准值。
	 *
	 * 与 restoreSpeed 的区别：restoreSpeed 依赖「之前存过备份」；
	 * 而用户的存量数据里根本没有备份（旧版就不存）→ 永远走不到。
	 * 所以这里不看备份，直接对比 + 写回，并把每一项的实际改动打到控制台。
	 *
	 * @returns {string[]} 实际被改写的项（空数组表示本来就是对的）
	 */
	function forceNormalSpeed(tag) {
		const changed = [];
		try {
			for (const k of SPEED_KEYS) {
				const want = NORMAL_SPEED[k];
				if (lib.config[k] === want) continue;
				changed.push(k + ": " + JSON.stringify(lib.config[k]) + " → " + JSON.stringify(want));
				game.saveConfig(k, want);
			}
		} catch (e) {
			changed.push("异常：" + e);
		}
		if (changed.length) {
			console.log("[自动对局] " + (tag || "") + "已把游戏速度强制改回默认：\n  " + changed.join("\n  "));
		} else {
			console.log("[自动对局] " + (tag || "") + "速度设置本来就是默认值（game_speed=" + lib.config.game_speed + "），无需改动。\n  若仍觉得快，请检查「游戏设置→游戏速度」或告诉我 lib.config 的完整快照。");
		}
		return changed;
	}

	function restoreSpeed(st) {
		// 优先按备份还原；无备份（存量数据）→ 直接强制回默认
		try {
			const b = st && st.speedBackup;
			if (b) {
				for (const k of SPEED_KEYS) {
					if (b[k] === undefined) continue;
					if (lib.config[k] !== b[k]) game.saveConfig(k, b[k]);
				}
				delete st.speedBackup;
				saveState(st);
				return "已恢复速度设置";
			}
		} catch (e) {}
		forceNormalSpeed("(无备份) ");
		return "无备份，已强制重置为默认速度";
	}

	/* 导出：随时手动恢复（控制台 __yomiRestoreSpeed()）*/
	window.__yomiRestoreSpeed = function () {
		const st = loadState();
		const msg = restoreSpeed(st || {});
		console.log("[自动对局] " + msg);
		return msg;
	};

	/* ---------- 阶段 A：点模式启动引擎 ---------- */
	async function bootEngine(st, label) {
		for (let i = 0; i < 90; i++) {
			if (ready() && ourHeroes().length) {
				// 【Tier C】引擎就绪后再装 judge watchdog（此时 game.playerMap 才可用）
				try { installJudgeWatchdog(); } catch (e) {}
				return true;
			}
			if (i % 6 === 0) {
				for (const t of MODE_BTNS) {
					if (clickText(t, true)) {
						await appendText(REPORT, "  [" + label + "] 点击模式：" + t + " @ " + now() + "\n");
						break;
					}
				}
			}
			if (i === 15 || i === 45) await appendText(REPORT, "  [" + label + "] 启动中 " + (i + 1) + "s：\n" + window.__yomiSnapshot() + "\n");
			await sleep(1000);
		}
		// 【2026-11-15 [v7-AUTH]】就绪闸补判据：武将库为空时绝不放行。
		// 否则会用「随机武将」开局 → guardFirstGame 判主视角不匹配
		// → forceRestart + game.reload() → 卸载钩子写 aborted 残行占掉 seq1。
		const heroesOk = ourHeroes().length > 0;
		if (!heroesOk) await appendText(REPORT, "  ❌ 武将库仍为 0，放弃\n");
		return ready() && heroesOk;
	}

	/* ---------- 阶段 B：开局（轮换武将 + continue_name + directstart） ---------- */
	async function ensureIngame(st, label) {
		// 报错后要强制重开（st.forceRestart）→ 跳过「已在局内」的短路
		const forced = !!st.forceRestart;
		if (forced) delete st.forceRestart;
		// ⚠️ 必须排除「本局已结束」：结束后 game.me/game.players 依然存在，
		//    否则会误判成「还在对局中」→ 直接 return → 停在「战斗失败/重新开始」界面不动 ✗
		// 【B-fix · 2026-11-21】只有「真正受控」才允许「已在局内」短路：
		//   · _status.auto===true：AI 托管已开，局是受控局；
		//   · 或本批已接管（st.done>0）：后续重载属正常续跑。
		// 否则是 directstart/旧存档自启的局：探针无 cur、残行写不出 ⇒ 必须强制重开。
		// 事故链：4f1bc0b3/8a3cee94 首局 game:2 空转 150s → stagnant → [残行] no-cur → 缺 mi=1。
		const autoOn = !!(typeof _status !== "undefined" && _status && _status.auto === true);
		const batchManaged = !!(st && Number(st.done) > 0);
		if (!forced && (autoOn || batchManaged) && ingame() && aliveCount() > 1 && !gameOver()) return true;
		if (!forced && !(autoOn || batchManaged) && ingame() && aliveCount() > 1 && !gameOver()) {
			await appendText(REPORT, "  ⚠ [B-fix] 已在局内但 auto!=true 且批次未接管（自启/残留局）⇒ 置 forceRestart 强制重开\n");
			st.forceRestart = true;
		}
		st.reloads = (st.reloads || 0) + 1;
		if (st.reloads > 5) {
			await appendText(REPORT, "  ❌ " + label + " 连续 " + (st.reloads - 1) + " 次未进对局，放弃。\n" + window.__yomiSnapshot() + "\n");
			return false;
		}
		saveState(st);
		try {
			applySpeed(st);
			const heroes = ourHeroes();
			if (heroes.length) {
				let hero = heroes[(st.done + st.reloads + (st.offset || 0)) % heroes.length];
				// 固定武将：_yomi_hero.txt 非空时优先（可写 id 或中文名；例如固定「莉音」让她当主视角）
				try {
					const fixed = (await readText("_yomi_hero.txt")).trim();
					if (fixed) {
						if (heroes.includes(fixed)) hero = fixed;
						else {
							const hit = heroes.find(
								id => lib.translate[id] === fixed || get.translation(id) === fixed,
							);
							if (hit) hero = hit;
						}
					}
				} catch (e) {}

				game.saveConfig("continue_name", [hero]);
				st.hero = hero;
				// 【ORD-20261122-1055-C6】hero 跨重载/跨标签页持久化（sessionStorage 换页会丢，实测 existing.hero 恒空）
				if (hero) { try { localStorage.setItem("_yomi_batch_hero", String(hero)); } catch (eH) {} }
			}
			// 【ORD-20261122-1633-NM-1·A】hero 必须落盘：saveState 要在 st.hero 赋值之后补一次
			//   根因：原 :1018 的 saveState 在赋值之前 ⇒ sessionStorage 的 st 永不含 hero ⇒ existing.hero 恒空。
			//   保留 :1018 那次（它负责 st.reloads 的持久化，重载死循环保护依赖它），此处只补一次。
			saveState(st);
			if (!lib.config.all.mode.includes(lib.config.mode)) game.saveConfig("mode", "identity");
			localStorage.setItem(lib.configprefix + "directstart", "true");
			await appendText(REPORT, "  [" + label + "] 开局 mode=" + lib.config.mode + " hero=" + (st.hero ? get.translation(st.hero) : "(随机)") + " 武将库=" + heroes.length + "\n");
			game.reload();
		} catch (e) {
			await appendText(REPORT, "  ❌ " + label + " 开局失败：" + e + "\n" + window.__yomiSnapshot() + "\n");
			return false;
		}
		return null;
	}

	/* ---------- 阶段 C：跑完这一局（含心跳） ---------- */
	async function runCurrentMatch(st, verbose) {
		st.errBase = st.errBase || (await errLines());
		saveState(st);
		const mt = Date.now();
		let why = "timeout";
		let lastBeat = 0;
		const perMatchMax = 4 * 60 * 1000; // ① 单局上限 4 分钟（原来 9 分钟，遇僵持纯浪费 ✗）
		let errCount = st.errBase;
		let lastErrCheck = 0;
		// ② 僵持检测（**2026-11-03 lead 改采样口径**）：旧签名只有「存活数 + 全体血量之和」，
		//   实测 8 人身份场里 AI 常常一两分钟没人掉血 ⇒ **每局都被判「僵持」、120s 就砍**（3/3 局 stagnant、
		//   8 人全存活）；而 `_yomi_damage_log.txt` 证明这些局一直在合法出牌/造成伤害 ⇒ 是**假僵持**，
		//   样本退化成「每局只看 2 分钟」，满死/死亡/胜负分支根本没机会被覆盖。
		//   新签名纳入「手牌总数 / 轮数(game.round) / 当前回合角色 / 当前事件」：真推进（抽牌、出牌、换人、
		//   换事件）任一变化都会刷新计时；只有**真的原地不动**（AI 重试死循环 / 界面卡住）才判僵持。
		const stagnantSig = () => {
			try {
				const ps = game.players || [];
				const alive = ps.filter(p => p && !(typeof p.isDead === "function" && p.isDead()));
				const hp = ps.reduce((a, p) => a + (p.hp || 0), 0);
				const hand = alive.reduce((a, p) => a + p.countCards("h"), 0);
				const round = typeof game.round === "number" ? game.round : 0;
				const cur = (_status && _status.currentPhase && _status.currentPhase.name) || "-";
				const ev = (_status && _status.event && _status.event.name) || "-";
				return alive.length + "/" + hp + "/" + hand + "/" + round + "/" + cur + "/" + ev;
			} catch (e) {
				return aliveCount() + "/" + (game.players || []).reduce((a, p) => a + (p.hp || 0), 0);
			}
		};
		let stagnantSince = Date.now();
		let lastSig = "";
		while (Date.now() - mt < perMatchMax) {
			enableAuto();
			try {
				const sig = stagnantSig();
				if (sig !== lastSig) {
					lastSig = sig;
					stagnantSince = Date.now();
				} else if (Date.now() - stagnantSince > 150000) {
					await appendText(REPORT, "    ⏸ 僵持 150 秒（存活/血量/手牌/轮数/回合角色/事件全无变化）→ 提前结束本局 ✓\n");
					why = "stagnant";
					break;
				}
			} catch (e) {}
			const nowSec = Math.round((Date.now() - mt) / 1000);
			if (nowSec - lastErrCheck >= 3) {
				lastErrCheck = nowSec;
				errCount = await errLines();
			}
			if (ui && ui.continue_game) {
				why = "ended";
				break;
			}
			if (_status && _status.over) {
				why = "over";
				break;
			}
			if (ingame() && aliveCount() <= 1) {
				why = "1-alive";
				break;
			}
			const el = Math.round((Date.now() - mt) / 1000);
			if (el - lastBeat >= 30) {
				lastBeat = el;
				const chainNow = evtChain();
				await appendText(REPORT, "    · 心跳 " + el + "s 存活=" + aliveCount() + " auto=" + (_status ? _status.auto : "?") + " over=" + !!(_status && _status.over) + " imchoosing=" + !!(_status && _status.imchoosing) + " 事件=" + chainNow + "\n");
				// 【Tier C·C2】长停留标记：同一事件链连续 ≥2 个心跳（即 ≥60s）完全不变 ⇒ 自动打一行，
				//   把“人工看心跳找锚点”变成“报告自己标出来”（纯观测，零干预）。
				try {
					if (!st.wdSig) st.wdSig = { sig: "", n: 0 };
					if (chainNow === st.wdSig.sig) {
						st.wdSig.n++;
					} else {
						st.wdSig.sig = chainNow;
						st.wdSig.n = 1;
					}
					if (st.wdSig.n >= 2) {
						await appendText(REPORT, "    ⚠ 【长停留】事件链已 " + st.wdSig.n * 30 + "s 未变：" + chainNow + "\n");
					}
				} catch (e) {}
			}
			// ③ 本局出现报错 → 跳过本局、强制重开（用户要求：出错也继续测其他问题 ✓）
			//    ⚠️ 但**已知本体噪音**（如李典 DieAudio）不算 → 不跳过，继续把本局跑完 ✓
			if (errCount > st.errBase + 1) {
				const fresh = await newErrText(st.errBase);
				if (isKnownNoise(fresh)) {
					if (!st.noiseNoted) {
						st.noiseNoted = true;
						saveState(st);
						await appendText(REPORT, "    （本局报错全是已知本体噪音，继续跑完本局 ✓）\n");
					}
				} else {
					await appendText(REPORT, "    ⚠️ 本局出现**我方**报错（非本体噪音），跳过本局并重开新局 ✓\n");
					why = "error-skip";
					break;
				}
			}
			if (!ingame()) {
				const hit = driveStartMenu(st.hero);
				if (hit) {
					await appendText(REPORT, "  [选将] " + hit + " → 点确定：" + (clickText("确定", true) || "没找到") + "\n");
				}
			}
			await sleep(1500);
		}
		const after = await errLines();
		let heroes = "?";
		try {
			heroes = game.players
				.filter(p => p.name && !String(p.name).startsWith("unknown"))
				.map(p => get.translation(p.name))
				.join(" / ");
		} catch (e) {}
		const idx = st.done + 1;
		const line =
			"第 " + idx + "/" + st.total + " 局：" + (why === "timeout" ? "⏱ 超时中止" : "✅ " + why) +
			" 用时 " + Math.round((Date.now() - mt) / 1000) + "s 新增报错行 " + Math.max(0, after - st.errBase) +
			" 存活 " + aliveCount() + " 武将：" + heroes + "\n";
		await appendText(REPORT, line);
		const errText = await newErrText(st.errBase);
		if (errText) await appendText(REPORT, "    └ 本局报错明细 " + errText + "\n");
		if (verbose) console.log("[自动对局] " + line.trim());
		st.done = idx;
		delete st.errBase;
		delete st.reloads;
		delete st.harnessErrors; // 正常跑完一局 → 清零异常计数
		saveState(st);
		return why;
	}

	/* ---------- 批次 ---------- */
	let running = false;
	window.__yomiAutoStop = function () {
		const st = loadState();
		const msg = restoreSpeed(st || {}); // ★ 中止时把用户的游戏速度原样恢复
		clearState();
		running = false;
		appendText(REPORT, "===== 用户中止 " + now() + " =====（" + msg + "）\n");
	};

	/* ---------- 强制入场（2026-11-02）：?yomiForceCard=<卡id>[,<卡id>…] ----------
	 * 用途：单卡验收。以前只能"抽到才算测到"，同一张牌 10 局常只出现 0~3 次 ⇒ 0 命中时无法下结论。
	 * 现在每局进局后（[进局] 之后、runCurrentMatch 之前）把指定卡直接塞进**本地玩家**手牌，
	 *   保证该卡的 content / 技能 / 对话框分支必然被执行到（跑 1 局就能验收）。
	 * 只作用于测试页签，不写 lib、不改 lib.config；不传参数时是空操作。
	 * 与 ?yomiTargetCards= 的分工：ForceCard = 造牌给牌（保证命中）；TargetCards = 只给探针统计打标。
	 */
	// ?yomiForceAi=1：把强制入场的牌塞给**一个 AI 座位**（而不是本地玩家）。
	//   动机（2026-11-02 实测）：本地座位可能在轮到自己之前就死了（采样里 phase=0），
	//   "等本地玩家出牌阶段"这条路永远不稳；塞给 AI 座位则 AI 一定会在自己回合把它打出来。
	const FORCE_AI = /[?&]yomiForceAi=1/.test(location.search);
	// ?yomiForceAll=1：**全员各发一张**。动机：单座位注入常被"持牌人先死/没轮到"浪费掉
	//   （实测：本地座位 phase=0 就死了、AI 座位也阵亡）。全员发牌 ⇒ 第一个进入出牌阶段的人就会打出来，
	//   从而保证 1 局内必然覆盖该卡的 content/技能/对话框分支。
	const FORCE_ALL = /[?&]yomiForceAll=1/.test(location.search);
	window.__yomiForceAll = FORCE_ALL;
	window.__yomiForceAi = FORCE_AI;
	const FORCED_CARDS = (function () {
		try {
			const m = /[?&]yomiForceCard=([^&]+)/.exec(location.search);
			return m
				? decodeURIComponent(m[1])
						.split(",")
						.map(s => s.trim())
						.filter(Boolean)
				: [];
		} catch (e) {
			return [];
		}
	})();
	// 【2026-11-02】"武装"语义（踩坑修正）：强制入场**只对由 URL 参数拉起的那个批次**生效。
	//   否则同一个页面后续用文件命令通道跑 `run N` 时，会被一路强制塞牌 —— 把基线跑批污染成单卡测试
	//   （实测：卡牌 100 局基线的第一局就被塞了【三军听令】）。
	//   规则：页面加载时 URL 里还有 `yomiAuto=` ⇒ 本次是 URL 拉起 ⇒ 武装；该批跑完（FINISHED）立即解除。
	//   ⚠️ 2026-11-02 二次踩坑：URL 拉起的批次会先把 `yomiAuto` 从地址栏抹掉（history.replaceState），
	//      若此后发生 HMR/整页重载（我改代码时必然发生），新页面读不到 yomiAuto ⇒ 误判"未武装" ⇒ 牌塞不进去。
	//      故再加一层 sessionStorage 武装标记（同标签页内跨重载有效），批次结束一并清除。
	let forceArmed = /[?&]yomiAuto=/.test(location.search);
	try {
		if (!forceArmed && FORCED_CARDS.length && sessionStorage.getItem("_yomiForceArmed") === "1") {
			forceArmed = true;
		}
	} catch (e) {}
	window.__yomiForceCards = FORCED_CARDS;
	window.__yomiForceArmed = () => forceArmed;
	/* 【2026-11-02】强制入场的第二环：光把牌塞进手牌不够 —— 本地座位是引擎 AI 代打，
	 *   ai.order 低 / 局面不合适时它会一直攥着不打（实测第 1 局：牌到手了但人先死了，0 命中）。
	 *   所以给盯防卡**临时**把 ai.order 顶到 99（只改内存里的 lib.card[name].ai.order，
	 *   不动卡文件、不写配置；原值存在 __yomiOrigOrder，可 window.__yomiRestoreForcedAi() 还原）。 */
	function bumpForcedCardAi(name) {
		try {
			const info = lib.card[name];
			if (!info) return "lib.card 无此卡";
			info.ai = info.ai || {};
			const notes = [];
			if (info.ai.__yomiOrigOrder === undefined) {
				info.ai.__yomiOrigOrder = info.ai.order === undefined ? null : info.ai.order;
				info.ai.order = () => 99;
				notes.push("order→99");
			}
			// 「只对自己使用」的牌常把 result.target 写成 -1（AI 视角"对自己用是坏事"）⇒ 再高的 order 也不会打。
			//   这里把 result.target 临时掰成 1，否则强制入场一辈子打不出去（实测：三军听令 order=99 仍 0 命中）。
			if (!info.ai.result) info.ai.result = {};
			if (info.ai.result.__yomiOrigTarget === undefined) {
				info.ai.result.__yomiOrigTarget = info.ai.result.target === undefined ? null : info.ai.result.target;
				info.ai.result.target = () => 1;
				notes.push("result.target→1");
			}
			if (info.enable === false) return "牌级 enable=false（只能被技能/视为途径使用）";
			return notes.join(" / ") || "已是 99/1";
		} catch (e) {
			return "bump 失败 " + e;
		}
	}
	window.__yomiRestoreForcedAi = function () {
		const out = [];
		for (const name of FORCED_CARDS) {
			try {
				const ai = lib.card[name] && lib.card[name].ai;
				if (ai && ai.__yomiOrigOrder !== undefined) {
					ai.order = ai.__yomiOrigOrder === null ? undefined : ai.__yomiOrigOrder;
					delete ai.__yomiOrigOrder;
					out.push(name + ":已还原");
				}
				if (ai && ai.result && ai.result.__yomiOrigTarget !== undefined) {
					ai.result.target = ai.result.__yomiOrigTarget === null ? undefined : ai.result.__yomiOrigTarget;
					delete ai.result.__yomiOrigTarget;
				}
			} catch (e) {}
		}
		console.log("[强制入场] " + out.join(" ｜ "));
		return out;
	};
	/* 【2026-11-03 lead 补】注入必须可超时 —— 实测 5/5 个「盯防卡」阶段卡死在 [进局] 之后：
	 *   后台页签里 `await owner.gain([card], "gain2")` 的动画/事件可能永不 resolve ⇒ injectForcedCards 永不返回
	 *   ⇒ runCurrentMatch 从未开始 ⇒ 连 30s 心跳都没有（报告零增长、错误日志 0 行）⇒ 循环只能判 stuck、无法归因。
	 *   现在：注入前打一行、每个角色注入最多等 INJECT_TIMEOUT_MS，超时记一行并跳过（本局照常跑，不再拖死批次）。
	 *   ⚠️ 同时这也是可观测性补丁：以后一眼能分清「注入超时」还是「引擎死循环」。 */
	const INJECT_TIMEOUT_MS = 8000;
	function withTimeout(p, ms, onTimeout) {
		return new Promise(resolve => {
			let done = false;
			const t = setTimeout(() => {
				if (done) return;
				done = true;
				try {
					onTimeout();
				} catch (e) {}
				resolve("timeout");
			}, ms);
			Promise.resolve(p).then(
				v => {
					if (!done) {
						done = true;
						clearTimeout(t);
						resolve(v);
					}
				},
				e => {
					if (!done) {
						done = true;
						clearTimeout(t);
						resolve(e);
					}
				},
			);
		});
	}
	async function injectForcedCards(tag) {
		if (!FORCED_CARDS.length) return;
		if (!forceArmed) {
			// 非 URL 拉起的批次（文件命令通道 run N / 后续批次）⇒ 不塞牌，保证基线干净
			await appendText(REPORT, "  [强制入场] 跳过（未武装）: cards=" + JSON.stringify(FORCED_CARDS) + " search=" + location.search + "\n");
			return;
		}
		const outs = [];
		for (const name of FORCED_CARDS) {
			try {
				if (!game.me) {
					outs.push(name + ":无本地玩家");
					continue;
				}
				if (!lib.card[name]) {
					outs.push(name + ":lib.card 里没有这张卡");
					continue;
				}
				const card = game.createCard(name);
				if (!card) {
					outs.push(name + ":createCard 失败");
					continue;
				}
				let owners = [game.me];
				if (FORCE_ALL) {
					try {
						owners = game.filterPlayer(p => p.isAlive());
					} catch (e) {}
				} else if (FORCE_AI) {
					try {
						const aiSeats = game.filterPlayer(p => p !== game.me && p.isAlive());
						if (aiSeats.length) owners = [aiSeats[Math.floor(Math.random() * aiSeats.length)]];
					} catch (e) {}
				}
				await appendText(REPORT, "  [强制入场] 注入开始 " + name + " → " + owners.length + " 名角色（单角色上限 " + INJECT_TIMEOUT_MS + "ms）\n");
				let injectTimeouts = 0;
				for (const owner of owners) {
					const c2 = owner === game.me ? card : game.createCard(name);
					const r = await withTimeout(owner.gain([c2], "gain2"), INJECT_TIMEOUT_MS, () => {
						// 动画版超时先不放弃：实测后台页签里 `gain2` 的动画可能永不 resolve，而静默 gain 能返回
						void appendText(REPORT, "    ⏱ [强制入场] " + name + " → " + get.translation(owner) + " 动画版 gain 超时 → 静默重试\n");
					});
					if (r === "timeout") {
						const r2 = await withTimeout(owner.gain([c2]), INJECT_TIMEOUT_MS, () => {
							injectTimeouts++;
							void appendText(REPORT, "    ⏱ [强制入场] " + name + " → " + get.translation(owner) + " 静默重试仍超时 " + INJECT_TIMEOUT_MS + "ms → 跳过该角色\n");
						});
						if (r2 === "timeout") continue;
					}
				}
				if (injectTimeouts) outs.push("⚠️注入超时×" + injectTimeouts);
				outs.push(
					get.translation(name) + "(" + name + ") → " + owners.map(o => get.translation(o)).join("/") + " 手牌" + (FORCE_ALL ? "（全员）" : FORCE_AI ? "（AI 座位）" : ""),
				);
				outs.push("[" + bumpForcedCardAi(name) + "]");
			} catch (e) {
				outs.push(name + ":ERR " + e);
			}
		}
		await appendText(REPORT, "  [强制入场] " + (tag || "") + " " + outs.join(" ｜ ") + "\n");
	}
	/* ---------- 强制打出（2026-11-02）：?yomiForcePlay=1 ----------
	 * 单卡验收的最后一环：`yomiForceCard` 只保证"牌到手 + AI 优先级高"，
	 *   但 AI 仍可能因为早死/没轮到/目标判定失败而不用（实测：手里有牌宁可弃掉）。
	 * 本开关在**本地玩家的出牌阶段、且当前事件就是 phaseUse（没有别的结算在进行）**时，
	 *   直接 `player.useCard(card, player)` 驱动这张牌打出 ⇒ 跑 1 局必命中。
	 * 只在 dev 页签 + 传参时生效，不改游戏规则、不写配置。
	 */
	const FORCE_PLAY = /[?&]yomiForcePlay=1/.test(location.search);
	window.__yomiForcePlay = FORCE_PLAY;
	let forcePlayBusy = false;
	let forcePlaySamples = 0;
	let forcePlayLastKey = "";
	if (FORCE_PLAY && FORCED_CARDS.length) {
		setInterval(async () => {
			if (forcePlayBusy || !forceArmed) return;
			const me = game && game.me;
			if (!me || (typeof me.isDead === "function" && me.isDead())) return;
			const card = me.getCards("h", c => c && FORCED_CARDS.includes(get.name(c)))[0];
			if (!card) return;
			const ev = _status && _status.event;
			const evName = ev && ev.name ? String(ev.name) : "(none)";
			const parentName = ev && ev.parent && ev.parent.name ? String(ev.parent.name) : "(none)";
			const using = typeof me.isPhaseUsing === "function" ? me.isPhaseUsing() : false;
			/* 采样诊断（每页最多 24 条，状态变化才记）：把出牌阶段真实的 _status.event.name 抓出来，
			 *   不要再凭猜测定条件（前两版条件都是猜的，所以一次都没触发）。 */
			const key = evName + "|" + parentName + "|" + using;
			if (forcePlaySamples < 24 && key !== forcePlayLastKey) {
				forcePlayLastKey = key;
				forcePlaySamples++;
				await appendText(REPORT, "  [强制打出·采样] event=" + evName + " parent=" + parentName + " using=" + using + " phase=" + me.phaseNumber + "\n");
			}
			// 触发条件：本地玩家出牌阶段（名字含 phaseUse 或 isPhaseUsing）
			const inPhase = using || evName.indexOf("phaseUse") === 0 || parentName.indexOf("phaseUse") === 0;
			if (!inPhase) return;
			forcePlayBusy = true;
			try {
				const nm = get.name(card);
				await appendText(REPORT, "  [强制打出] 直接驱动 " + get.translation(nm) + "（" + nm + "）\n");
				const ue = me.useCard(card, me);
				await ue;
			} catch (e) {
				await appendText(REPORT, "  [强制打出] 失败：" + e + "\n");
			}
			forcePlayBusy = false;
		}, 1200);
	}




	async function batchMain(verbose) {
		try {
			return await batchMainInner(verbose);
		} catch (e) {
			// ⚠️ harness 自己的异常必须落盘：否则又是一次「静默不动」✗（2026-10-08 踩过）
			const msg = (e && e.stack) || String(e);
			try {
				await appendText(REPORT, "  ❌ [harness 异常] " + msg + "\n" + window.__yomiSnapshot() + "\n");
			} catch (e2) {}
			console.error("[yomi 自动对局] harness 异常：", e);
			// ★ 不终止批次：写完后**继续跑下一局**（最多容忍 5 次，防死循环）
			const st2 = loadState();
			if (st2 && st2.total) {
				st2.harnessErrors = (st2.harnessErrors || 0) + 1;
				if (st2.harnessErrors <= 5) {
					st2.forceRestart = true;
					saveState(st2);
					running = false;
					await appendText(REPORT, "  ↻ harness 异常第 " + st2.harnessErrors + " 次，5 秒后继续下一局\n");
					setTimeout(() => batchMain(true), 5000);
					return null;
				}
				await appendText(REPORT, "  ❌ harness 异常累计 " + st2.harnessErrors + " 次，停止批次\n");
			}
			running = false;
			return null;
		}
	}
	let batchGen = 0;
	async function batchMainInner(verbose) {
		if (running) return;
		running = true;
		const myGen = ++batchGen;
		const st = loadState();
		if (!st || !st.total) {
			running = false;
			return;
		}
		// ③ 代际检查：任何 await 回来后若已有更新的批次启动，立刻退出（避免旧循环覆盖新 state ✗）
		const stale = () => myGen !== batchGen;
		await appendText(REPORT, "  [批次] total=" + st.total + " done=" + st.done + " guid=" + (st.guid || ensureBatchGuid()) + " 本页 " + now() + "\n");
		if (!ready() || !ourHeroes().length) {
			const ok = await bootEngine(st, "启动");
			if (!ok) {
				await appendText(REPORT, "❌ 引擎未就绪，放弃。\n" + window.__yomiSnapshot() + "\n");
				clearState();
				running = false;
				return;
			}
		}
		applySpeed(st || loadState() || {});
		installDamageAudit("批次开始");
		installEventAudit("批次开始");
		// 【2026-11-02】并入外部噪声白名单（_yomi_noise.txt，由 yomi_loop_triage.py 自动学习）
		const addedNoise = await loadExternalNoise();
		if (addedNoise) await appendText(REPORT, "  [噪声白名单] 外部加载 " + addedNoise + " 条（_yomi_noise.txt）\n");
		enableAuto();
		// 最多等 9 秒让它自己进局（选将界面就兜底点选）
		for (let i = 0; i < 6 && !(ingame() && aliveCount() > 1); i++) {
			await sleep(1500);
			enableAuto();
			const hit = driveStartMenu(st.hero);
			if (hit) clickText("确定", true);
		}
		if (!(ingame() && aliveCount() > 1)) {
			await ensureIngame(st, "批次");
			running = false;
			return;
		}
		await appendText(REPORT, "  [进局] 存活=" + aliveCount() + " auto=" + _status.auto + " 事件=" + evtChain() + "\n");
		// 【2026-11-02】强制入场：?yomiForceCard=… 时把指定卡塞进本地玩家手牌（单卡验收用）
		await injectForcedCards("第" + (st.done + 1) + "局");
		// ⚠️ 必须接收返回值：下面要用 why 判断「是否因报错/超时跳过本局」✗（曾漏掉 → why is not defined）
		const why = await runCurrentMatch(st, verbose);
		await sleep(2000);
		// 【2026-11-16「超时缺行」止血】timeout/stagnant 局必须先在签名链上落一条 aborted 残行，再重开。
		//   写入点故意放在 FINISHED 判断**之前**：本批最后一局超时时会直接走 FINISHED 分支，
		//   放在下面（原 forceRestart 那行旁）就会漏掉最后一局 ⇒ 16 局批次永远 15 行（实测 08:04 小批）。
		//   实证 B2194b92f97b5：第 5/16 局超时 241s，链上 15 行、matchIndex 缺 5 ⇒ seal 恒 incomplete。
		//   残行复用探针既有的 buildRecord+finalize 写行路径（window.__yomiEndgameProbeAbort），不绕 probe 直写。
		if (why === "timeout" || why === "stagnant") {
			let stubState = "absent";
			try {
				if (typeof window.__yomiEndgameProbeAbort === "function") stubState = await window.__yomiEndgameProbeAbort(why);
				else stubState = "no-api";
			} catch (e) {}
			const stubLabel =
				stubState === "written" ? "已写"
				: stubState === "exists" ? "链上已有该局（探针已按终局结算）"
				: stubState === "inflight" ? "探针并发写中（本局由探针落行）"
				: stubState === "no-cur" ? "❌未写（探针无 cur）"
				: stubState === "no-api" ? "❌未写（探针未提供 __yomiEndgameProbeAbort）"
				: "❌未写（签名链不可达）";
			await appendText(REPORT, "    [残行] 第" + st.done + "局 " + stubLabel + " reason=" + why + "\n");
		}
		if (st.done >= st.total) {
			const spd = restoreSpeed(st); // ★ 全部跑完 → 恢复用户的游戏速度
			await appendText(
				REPORT,
				"===== AUTO MATCH FINISHED " + now() + " done " + st.done + "/" + st.total + " guid=" + (st.guid || ensureBatchGuid()) + " =====（" + spd + "）\n",
			);
			clearState();
			running = false;
			// 【2026-11-02】本批是 URL 拉起的（强制入场武装中）⇒ 跑完就解除武装，
			//   之后同页用文件命令通道跑的批次不会被塞牌（保护基线跑批）。
			if (forceArmed) {
				forceArmed = false;
				try {
					sessionStorage.removeItem("_yomiForceArmed");
				} catch (e) {}
				await appendText(REPORT, "  [强制入场] 本批结束 → 已解除武装（后续批次不再塞牌）\n");
			}
			try {
				localStorage.removeItem(lib.configprefix + "directstart");
			} catch (e) {}
			console.log("[自动对局] 全部完成");
			return;
		}
		// 本局是「报错跳过」→ 下一局强制重开（不沿用当前对局状态）
		// 2026-11-02（lead 补）：僵持局（stagnant）也必须强制重开 —— 否则 ensureIngame 会把"仍然存活的僵持对局"
		//   当成还在跑、直接 return true ⇒ 批次静默停住（实测：本页 1/20 局之后 6 分钟零增长）。
		if (why === "error-skip" || why === "timeout" || why === "stagnant") st.forceRestart = true;
		// ⚠️ 不用 game.reloadCurrent()：它会把 continue_name 覆盖成「本局武将」，轮换就失效了
		await ensureIngame(st, "下一局");
		running = false;
	}

	/* ---------- 伤害审计：记录每次伤害的请求值/实际值/来源/事件链 ---------- */
	const DMGLOG = "_yomi_damage_log.txt";
	let dmgBuf = [];
	let dmgTimer = null;
	let dmgFlushing = false;
	async function flushDamageLog() {
		if (dmgFlushing || !dmgBuf.length) return;
		dmgFlushing = true;
		try {
			const chunk = dmgBuf.join("");
			const r = await appendTextSafe(DMGLOG, chunk, 30000); // 【G14】读失败绝不写
			if (r.ok) {
				dmgBuf = [];
			} else {
				const joined = dmgBuf.join("");
				if (joined.length > LOG_BUF_MAX) {
					dmgBuf = [joined.slice(-LOG_BUF_MAX / 2)];
				}
			}
		} finally {
			dmgFlushing = false;
		}
	}
	function logDamage(line) {
		dmgBuf.push(line);
		if (dmgBuf.length >= 20) {
			flushDamageLog();
		} else if (!dmgTimer) {
			dmgTimer = setTimeout(() => {
				dmgTimer = null;
				flushDamageLog();
			}, 5000);
		}
	}
	function installDamageAudit(label) {
		try {
			const P = lib && lib.element && lib.element.Player;
			if (!P || !P.prototype || typeof P.prototype.damage !== "function") return;
			if (P.prototype.__yomiDamageHooked) return;
			P.prototype.__yomiDamageHooked = true;
			const orig = P.prototype.damage;
			P.prototype.damage = function (params) {
				let num, nature, source;
				if (typeof params === "number") {
					num = params;
					source = arguments[1];
					nature = arguments[2];
				} else if (params && typeof params === "object") {
					num = params.num;
					source = params.source;
					nature = params.nature;
				}
				const before = this.hp;
				const chain = evtChain();
				const card = (() => {
					try {
						const e = _status && _status.event;
						return e && e.card ? get.translation(e.card) : "";
					} catch (err) {
						return "";
					}
				})();
				const ev = orig.apply(this, arguments);
				Promise.resolve(ev)
					.then(() => {
						const actual = before - this.hp;
						// ★ 从事件对象上读最终值（实参形态不可靠 ✗）
						const fnum = ev && ev.num !== undefined ? ev.num : num;
						const fsrc = (ev && ev.source) || source;
						const fnat = (ev && ev.nature) || nature;
						const tgt = (ev && ev.targets && ev.targets[0]) || this;
						// 目标状态：护甲 / 横置 / 防具（用于解释「结算 N 点」是否合理 ✓）
						const state = (() => {
							try {
								const hujia = tgt.hujia || 0;
								const linked = tgt.isLinked && tgt.isLinked() ? "横置" : "未横置";
								const equips = tgt.getCards("e").map(c => get.translation(c)).join("+") || "无装备";
								return "护甲" + hujia + "|" + linked + "|" + equips;
							} catch (e) {
								return "状态未知";
							}
						})();
						logDamage(
							new Date().toISOString().slice(11, 19) + " | " +
								(fsrc ? get.translation(fsrc.name) : "无来源") + "→" + get.translation(tgt.name) +
								" | 结算" + fnum + " | 实际" + actual +
								" | " + (fnat || "无属性") +
								" | " + state +
								" | 牌[" + card + "] | 链[" + chain + "]\n"
						);
					})
					.catch(() => {});
				return ev;
			};
			console.log("[伤害审计] 已挂钩 Player.prototype.damage ✓（" + label + "）");
		} catch (e) {
			console.error("[伤害审计] 挂钩失败：", e);
		}
	}

	/* ---------- 事件审计：game.log 级的「谁用了哪张牌 / 哪个技能触发」----------
	 * 目的：`_yomi_damage_log.txt` 只记「伤害结算」事件，锦囊不造成伤害就不留行，
	 * 导致本批 11 张锦囊/非装备卡在日志里天然无痕（采样盲区）。本通道补上：
	 *   ① 本批 18 个自制卡 id 的每次「用牌」（含目标数与事件链）；
	 *   ② `game.log` 里带我们 token（yomi_* / 本批卡中文名）的历史记录行原文；
	 *   ③ 每 60s 一次的「变化才记」探针：本批全局观察者到底挂上没有 + 有没有 yomi/耐 标记。
	 * 全部 try/catch 包裹，失败只影响日志、不影响对局 ✓ */
	const EVTLOG = "_yomi_event_log.txt";
	const OUR_IDS = [
		// 【2026-11-03 G10】5 张盯防卡补进 [用牌] 观测白名单：
		//   原来只有 18 个 id，换马风波不在其中 ⇒ 审计里没有 [用牌] 行，只能按"逐目标"日志估比例，
		//   而全场牌（selectTarget:-1）的 content 是逐目标跑的 ⇒ 8 个空目标会把空打率撑成假高（实测 87%）。
		"yomi_huanma_fengbo",
		"yomi_liema_fengbao",
		"yomi_zheshe",
		"yomi_kongjuzhanma",
		"yomi_huogong3",
		"yomi_mingsha_xianjing",
		"yomi_caoshibingfa_zhanwubusheng",
		"yomi_caoshibingfa_shibuguosan",
		"yomi_jiezhe_zouyue",
		"yomi_sanjun_tingling",
		"yomi_gezhugong_daoxi",
		"yomi_aixinnuosi_bilei",
		"yomi_kongjuzhanma",
		"yomi_shijiezhishu_nenzhi",
		"yomi_shouhuzhe_liliang",
		// 2026-10-17：`yomi_shengtu_zeruila` / `yomi_jinghua_suipian` 已从 crossover 包删除，
		//   故不再列入「本批 id」白名单（下方 `OUR_NAMES` 里保留中文名，仅用于过滤历史日志残留）。
		"yomi_xianyi_suoniao",
		"yomi_huiliuli_zhixiao",
		"yomi_luanshi_haileni",
		"yomi_xiaomianhu",
		"yomi_reshen",
		"yomi_buqiguaile",
		"yomi_zheshe",
	];
	const OUR_NAMES = [
		"战无不胜",
		"事不过三",
		"接着奏乐接着舞",
		"自刎归天",
		"给主公道喜",
		"埃辛诺斯壁垒",
		"恐惧战马",
		"世界之树的嫩枝",
		"守护者的力量",
		"圣徒泽瑞拉",
		"净化的碎片",
		"限一锁鸟",
		"灰流丽之笑",
		"乱世害了你",
		"笑面虎",
		"热身",
		"这就不奇怪了",
		"折射",
	];
	const OUR_TOKENS = OUR_IDS.concat(OUR_NAMES);
	// 【2026-11-03 G1】白名单加统一效果前缀：G1 给 5 张盯防卡补的日志即使只写"分支名"没写卡名，
	//   也必须落进审计文件（否则"效果有没有发生"又看不到了）。
	// 【2026-11-03 G12】补第 6 个前缀【被取消】：任意自制卡被【无懈可击】/其它无效效果取消时，
	//   由机制内核的全局观测器 `yomi_wuxie_cancel_watch` 打一行（这是"零效果"与"被取消"的唯一分界）。
	const OUR_EFFECT_TAGS = ["【已生效】", "【已结算】", "【未生效】", "【排队】", "【结算·", "【被取消】"];
	const isOurTrace = text => {
		try {
			return /yomi_/.test(text) || OUR_TOKENS.some(k => text.includes(k)) || OUR_EFFECT_TAGS.some(k => text.includes(k));
		} catch (e) {
			return false;
		}
	};
	let evtBuf = [];
	let evtTimer = null;
	let evtFlushing = false;
	async function flushEventLog() {
		if (evtFlushing || !evtBuf.length) return;
		evtFlushing = true;
		try {
			const chunk = evtBuf.join("");
			// 【G14】读失败 ⇒ appendTextSafe 返回 ok:false 且**一个字都没写** ⇒ 缓冲区原样保留重试；
			//        读/写成功才清空（旧实现在 await 之前就 `evtBuf = []`，失败即丢且已覆盖文件）。
			const r = await appendTextSafe(EVTLOG, chunk, 30000);
			if (r.ok) {
				evtBuf = [];
				if (r.archived) {
					game.print("【日志轮转】" + EVTLOG + " 已归档到 " + r.archived);
				}
			} else {
				const joined = evtBuf.join("");
				if (joined.length > LOG_BUF_MAX) {
					evtBuf = [joined.slice(-LOG_BUF_MAX / 2)]; // 极端情况只留尾部，避免吃爆内存
				}
			}
		} finally {
			evtFlushing = false;
		}
	}
	function logEvent(line) {
		evtBuf.push(line);
		if (evtBuf.length >= 20) {
			flushEventLog();
		} else if (!evtTimer) {
			evtTimer = setTimeout(() => {
				evtTimer = null;
				flushEventLog();
			}, 5000);
		}
	}
	const evtStamp = () => {
		try {
			return new Date().toISOString().slice(11, 19);
		} catch (e) {
			return "?";
		}
	};
	// 探针：关心的全局观察者注册状态 + 场上的 yomi / 耐 标记；只有内容变化才落盘 ✓
	let lastProbe = "";
	function probeOurSkills() {
		try {
			const watchers = [
				// 【2026-11-03 G12】机制内核的「被取消」观测器：必须确认它**真的注册进了全局表**，
				//   否则「日志里没有【被取消】」就无法区分「没人用无懈」和「观察者没挂上」。
				"yomi_wuxie_cancel_watch",
				"yomi_jiezhe_zouyue_watch",
				"yomi_gezhugong_daoxi_skill",
				"yomi_buqiguaile_watch",
				"yomi_reshen_watch",
				"yomi_xiaomianhu_watch",
				"yomi_aixinnuosi_bilei_skill",
				"yomi_shijiezhishu_nenzhi_skill",
				// 【v7】事不过三：真正的计数逻辑在 **_skill** 上（卡片 L88 通过 skills:[] 挂载），
				// yomi_caoshibingfa_shibuguosan 是无技能的**卡片 id** ——
				// 探针必须查 _skill/_lock，否则永远读到「定义无」。
				"yomi_caoshibingfa_shibuguosan_skill",
				"yomi_caoshibingfa_shibuguosan_lock",
				"yomi_caoshibingfa_shibuguosan_prevent",
				"yomi_caoshibingfa_shibuguosan_clear",
			];
			const glob = (lib.skill && lib.skill.global) || [];
			const info = watchers.map(w => {
				const defined = !!(lib.skill && lib.skill[w]);
				// 兼容 Set / Array 两种实现（引擎里 lib.skill.global 可能是 Set：.add/.remove）✓
				const inGlobal = glob && typeof glob.has === "function" ? glob.has(w) : typeof glob.includes === "function" ? glob.includes(w) : false;
				// 展示该技能**声明**了哪些触发点；不再按「技能 id」去查 globalskill ——
				// 那个表的键是 `<role>_<事件名>`（game/index.js:6339-6342），传技能 id 恒查不到 ✓
				let trig = "无trigger";
				try {
					const t = lib.skill[w] && lib.skill[w].trigger;
					trig = t ? Object.keys(t).map(r => r + ":" + [].concat(t[r]).join("/")).join(" ") : "无trigger";
				} catch (e) {}
				return `${w}[定义${defined ? "有" : "无"},全局${inGlobal ? "是" : "否"},${trig}]`;
			});
			const marks = [];
			for (const p of game.players || []) {
				try {
					for (const k of Object.keys(p.marks || {})) {
						if (/yomi/i.test(k) || /耐/.test(k)) {
							marks.push(get.translation(p.name) + "." + k + "=" + (p.storage ? p.storage[k] : "?"));
						}
					}
				} catch (e) {}
			}
			const hits = (() => {
				try {
					const b = game.__yomiObserverHits || {};
					const ks = Object.keys(b);
					if (!ks.length) return "无";
					return ks.map(k => k + "×" + b[k].n + "(首" + b[k].first + "/末" + b[k].last + "/" + b[k].via + ")").join(" ");
				} catch (e) {
					return "?";
				}
			})();
			// 【v7】事不过三共享盒：count/lock/asked 是否在动，是判定「饥饿」vs「代码没跑」的关键证据
			let box = "无";
			try {
				const b = game.__yomiShibuguosan;
				if (b) box = "count=" + JSON.stringify(b.count) + " lock=" + JSON.stringify(b.lock) + " asked=" + JSON.stringify(b.asked);
			} catch (e) {}
			const digest = info.join("|") + "||" + marks.join(",") + "||观察者命中:" + hits + "||事不过三盒:" + box;
			if (digest !== lastProbe) {
				lastProbe = digest;
				logEvent(evtStamp() + " | [探针] " + info.join(" ") + (marks.length ? " ｜标记: " + marks.join(",") : " ｜无 yomi/耐 标记") + " ｜观察者命中: " + hits + " ｜事不过三盒: " + box + "\n");
			}
		} catch (e) {}
	}
	function installEventAudit(label) {
		try {
			const P = lib && lib.element && lib.element.Player;
			// ① 用牌：只记本批 18 个自制卡 id 的每次使用 ✓
			if (P && P.prototype && typeof P.prototype.useCard === "function" && !P.prototype.__yomiUseHooked) {
				P.prototype.__yomiUseHooked = true;
				const origUse = P.prototype.useCard;
				P.prototype.useCard = function (card, targets) {
					try {
						// 引擎的 useCard 有两种形态：useCard(card, targets, …) 与 useCard({card, targets, …}) ✓
						const a0 = arguments[0];
						const objForm = a0 && typeof a0 === "object" && a0.card != null;
						const realCard = objForm ? a0.card : card;
						const rawTargets = objForm ? a0.targets : targets;
						const nm = typeof realCard === "string" ? realCard : get.name(realCard);
						if (nm && OUR_IDS.includes(nm)) {
							const tg = rawTargets == null ? [] : Array.isArray(rawTargets) ? rawTargets : [rawTargets];
							const tgText = tg.map(t => (t && t.name ? get.translation(t.name) : String(t))).join("+") || "无";
							logEvent(evtStamp() + " | [用牌] " + get.translation(this.name) + " 使用 " + get.translation(nm) + " | 目标=" + tgText + " | 链[" + evtChain() + "]\n");
						}
					} catch (e) {}
					return origUse.apply(this, arguments);
				};
			}
			// ② game.log：带我们 token 的历史记录行原样落盘（不动原行为，返回值照旧）✓
			if (typeof game.log === "function" && !game.__yomiLogHooked) {
				game.__yomiLogHooked = true;
				const origLog = game.log;
				game.log = function () {
					try {
						const txt = Array.prototype.map
							.call(arguments, a => {
								try {
									return a && typeof a === "object" && a.name ? get.translation(a.name) : String(a);
								} catch (e) {
									return "?";
								}
							})
							.join(" ");
						if (isOurTrace(txt)) logEvent(evtStamp() + " | [game.log] " + txt + "\n");
					} catch (e) {}
					return origLog.apply(this, arguments);
				};
			}
			probeOurSkills();
			if (!window.__yomiEvtProbeTimer) {
				window.__yomiEvtProbeTimer = setInterval(probeOurSkills, 60000);
			}
			console.log("[事件审计] 已挂钩 useCard / game.log ✓（" + label + "）");
		} catch (e) {
			console.error("[事件审计] 挂钩失败：", e);
		}
	}

	/* ---------- 文件命令通道：助手可远程发起/停止测试 ---------- */
	const CMD_FILE = "_yomi_auto_cmd.txt";
	const CMD_KEY = "_yomi_auto_lastcmd";
	let lastCmd = "";
	try {
		lastCmd = sessionStorage.getItem(CMD_KEY) || "";
	} catch (e) {}
	async function pollCommand() {
		try {
			const raw = (await readText(CMD_FILE)).trim();
			if (!raw) return;
			// 【2026-11-03 lead 补】重复命令只在「已有批次在跑」时才忽略：
			//   lastCmd 存在 sessionStorage 里、跨页重载有效 ⇒ 上一阶段跑的也是 `run 20` 时，
			//   本阶段写同样内容会被无条件跳过，只能等 120s 命令通道超时再回退 URL 页签
			//   （循环日志里那一堆 `cmd channel idle -> url tab` 就是这么来的，每阶段白丢 2 分钟）。
			if (raw === lastCmd && loadState()) return;
			lastCmd = raw;
			// ⚠️ 立刻把命令文件清空并把已消费内容记到 sessionStorage：
			//    否则页面每次热重载都会重置 lastCmd → 同一条命令被反复执行（批次不停重启 ✗）
			try {
				sessionStorage.setItem(CMD_KEY, raw);
			} catch (e) {}
			await appendText("");
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: CMD_FILE, data: [] }),
			});
			const line = raw.split("\n").pop().trim();
			if (/^stop/i.test(line)) {
				window.__yomiAutoStop();
				await appendText(REPORT, "  [命令] 收到 stop → 已停止批次\n");
				return;
			}
			// 【v0.19.3】命令语法：`run <n> [guid=<8~12hex>] [offset=<k>]`；兼容旧写法 `run <n> <offset>`
			const m = /^run\s*(\d+)?(.*)$/i.exec(line);
			if (m) {
				const want = parseInt(m[1] || "20");
				const tail = String(m[2] || "").trim();
				let offset = 0;
				let batchGuid = "";
				const gm = /(?:^|\s)guid=([0-9a-zA-Z]+)/i.exec(tail);
				if (gm) batchGuid = gm[1];
				const om = /(?:^|\s)offset=(\d+)/i.exec(tail);
				if (om) offset = parseInt(om[1]);
				if (!gm && !om && /^\d+$/.test(tail)) offset = parseInt(tail);
				clearState();
				// 【2026-11-05 修·#2】命令里的 guid 非法时**不能静默沿用旧身份**（否则前缀又漂）
				if (batchGuid) {
					if (!setBatchGuid(batchGuid)) {
						void appendText(REPORT, "  [自愈] 命令里的 guid=" + batchGuid + " 不合法（要求 8~12 位 hex），已忽略并生成新 guid\n");
						ensureBatchGuid();
					}
				} else ensureBatchGuid();
				await appendText(REPORT, "  [命令] 收到 run " + want + " guid=" + ensureBatchGuid() + " → 启动新批次\n");
				window.__yomiAutoMatch(want, batchGuid ? { guid: batchGuid } : undefined);
				try {
					const st2 = loadState();
					if (st2) {
						st2.offset = offset;
						saveState(st2);
					}
				} catch (e) {}
			}
		} catch (e) {}
	}
	setInterval(pollCommand, 10000);
	console.log("[自动对局 v12] 文件命令通道已开启：写 _yomi_auto_cmd.txt 内容为 'run 60' 或 'stop' 即可");

	/* ---------- 批次互斥锁（2026-11-01）----------
	 * 多个标签页共享 localStorage 的 `_yomi_auto_batch`，旧行为是「每个标签页都 batchMain」
	 * ⇒ 同一批次被 3 个页签同时推进，两个结果文件又是 read-modify-write，会互相覆盖丢数据
	 * （实测：done=29 被别的页签覆盖回 done=5）。
	 * 现在改为「领导者选举」：只有拿到锁的页签跑对局，其它页签只打印状态、不碰文件。
	 */
	const RUNNER_KEY = "yomi_auto_runner";
	/* 【2026-11-05 修·runner 自锁】runner 锁的持有者 id 必须**跨页面重载稳定**：
	 *   事故：某局吃满 240s 上限被中止 → `game.reload()` → 新页在 1~2 秒内加载，
	 *   读到的是**自己上一页**留下的锁（ts < 20s 判活窗口）⇒ 认成「另一标签页在跑」⇒ 落选
	 *   ⇒ 批次从此没人驱动、也不会重试（2026-11-05 09:55 实录：`[续跑]` 紧跟 `[落选]`）。
	 *   用 sessionStorage 存页 id（同标签页重载保留、关页即清）：自己认自己，直接接管。
	 */
	const PAGE_ID_KEY = "_yomi_page_id";
	function myPageId() {
		try {
			let v = sessionStorage.getItem(PAGE_ID_KEY);
			if (!v) {
				v = "p" + Math.random().toString(36).slice(2, 10);
				sessionStorage.setItem(PAGE_ID_KEY, v);
			}
			return v;
		} catch (e) {
			return "p" + Math.random().toString(36).slice(2, 10);
		}
	}
	function runnerAlive() {
		try {
			const j = JSON.parse(localStorage.getItem(RUNNER_KEY) || "null");
			return j && typeof j.ts === "number" && Date.now() - j.ts < 20000 ? j : null;
		} catch (e) {
			return null;
		}
	}
	function runnerClaim() {
		const me = myPageId(); // 【2026-11-05 修·自锁】跨重载稳定 ⇒ 自己的残影不会把自己挡在门外
		const cur = runnerAlive();
		if (cur && cur.id !== me) return null;
		if (cur && cur.id === me) {
			// 自己的残影（上一页重载前留下的）⇒ 直接接管；只打 console，避免每局刷报告
			try {
				console.log("[自动对局] 接管自身残留的 runner 锁（重载竞态，已修）");
				window.__yomiRunnerTakeover = true;
			} catch (e) {}
		}
		const beat = () => {
			try {
				localStorage.setItem(RUNNER_KEY, JSON.stringify({ id: me, ts: Date.now() }));
			} catch (e) {}
		};
		beat();
		// 【2026-11-02】把「本页是不是领队」暴露出去：_yomi_selfheal.js 只在领队页签做自愈，
		//   否则非领队页签（没有对局、引擎一直"未就绪"）会把自愈日志刷满报告并乱刷页面。
		try {
			window.__yomiRunnerId = me;
		} catch (e) {}
		const timer = setInterval(beat, 5000);
		return { stop: () => {
			clearInterval(timer);
			try {
				delete window.__yomiRunnerId;
			} catch (e) {}
			try {
				localStorage.removeItem(RUNNER_KEY);
			} catch (e) {}
		} };
	}
	async function runAsLeader(verbose) {
		const lead = runnerClaim();
		if (!lead) {
			console.log("[自动对局] 另一个标签页正在跑批次，本页不启动（避免并发覆盖报告文件）");
			adoptStateGuid("落选前");
			// 2026-11-02：落选也要在报告里留痕 —— 否则「两个页签」这种事故只能靠猜（这次就是）
			void appendText(REPORT, "  [落选] 另一标签页持锁在跑批次，本页只观察、不驱动（若长时无进展：关掉多余页签后重发 run N）\n");
			return null;
		}
		adoptStateGuid("拿到锁");
		try {
			return await batchMain(verbose !== false);
		} finally {
			lead.stop();
		}
	}
	/* ---------- 入口 ---------- */
	window.__yomiAutoMatch = async function (count, opts) {
		opts = opts || {};
		count = Math.max(1, parseInt(count) || 5);
		const existing = loadState();
		if (existing && existing.total) {
			// 续跑：GUID 以批次状态为准（状态里没记的老批次补记一次）
			if (existing.guid) setBatchGuid(existing.guid);
			else {
				existing.guid = ensureBatchGuid();
				saveState(existing);
			}
			console.log("[自动对局] 已有批次，继续 guid=" + existing.guid);
			return runAsLeader(opts.verbose !== false);
		}
		if (opts.guid) setBatchGuid(opts.guid);
		const guid = ensureBatchGuid();
		const qs = new URLSearchParams(location.search);
		const st = { total: count,
			done: Math.max(0, parseInt(qs.get("yomiDone") || "0", 10) || 0),
			t0: parseInt(qs.get("yomiT0") || "0", 10) || Date.now(), guid: guid };
		saveState(st);
		await appendText(REPORT, "\n===== AUTO MATCH START " + now() + " target " + count + " matches guid=" + guid + " =====\n");
		let packKeys = "?";
		try {
			packKeys = Object.keys(lib.characterPack || {}).join(",");
		} catch (e) {}
		await appendText(
			REPORT,
			"  [环境] url=" + location.href + " 引擎就绪=" + ready() + " 武将库=" + ourHeroes().length +
				" 含yomi的包=" + ourPackKeys().join(",") + "\n  [环境] characterPack 全部键=" + packKeys + "\n",
		);
		return runAsLeader(opts.verbose !== false);
	};

	if (/[?&]yomiWarm=1/.test(location.search)) return; // REF-0039 w1: warm page preheats only, never creates a batch
	const m = /[?&]yomiAuto=(\d+)/.exec(location.search);
	const existing = loadState();
	if (m && !(existing && existing.total)) {
		const n = m[1];
		try {
			const url = new URL(location.href);
			url.searchParams.delete("yomiAuto");
			url.searchParams.delete("yomiDone");
			url.searchParams.delete("yomiT0");
			history.replaceState(null, "", url.toString());
		} catch (e) {}
		console.log("[自动对局 v6] yomiAuto=" + n + "，参数已移除");
		// URL 拉起 ⇒ 记住"武装"状态（跨重载有效；批次结束清除），否则重载后强制入场会失效
		try {
			if (FORCED_CARDS.length) sessionStorage.setItem("_yomiForceArmed", "1");
		} catch (e) {}
		window.__yomiAutoMatch(n);
	} else if (existing && existing.total) {
		console.log("[自动对局 v6] 续跑批次 done=" + existing.done + "/" + existing.total);
		adoptStateGuid("自动续跑");   // 【2026-11-05 修·#3】续跑前先对齐身份，否则前缀会用本页 sessionStorage 的旧 guid
		// 【ORD-20261122-1050-C5·修复】续跑重臂：continue_name 被引擎一次性消费（mode/identity.js:1849-1850），
		// 页面重载后的续跑必须重写，否则自动选将随机补位（实测 idx14 目标将缺席）。
		// ⚠️ 时序：本 IIFE 在模块加载期执行，此刻 lib.config 尚未赋值
		//    （noname/init/index.ts:788 `lib.config = await lib.init.promises.json(...)`）。
		//    旧实现直接读 lib.config ⇒ 每页抛 "Cannot read properties of undefined"（批2 实测 16/16 抛、重臂从未生效）。
		//    现改为「等 lib.config 就绪 → 再重臂」（轮询 50ms、上限 10s），全程 fail-soft，三态留痕：成功/跳过/失败。
		try {
		  const rearmDone = { v: false };
		  const readContinueBefore = () => {
		    if (lib && lib.config) return JSON.stringify(lib.config.continue_name);
		    // 兜底只读：continue_name 不是独立键，整块配置存于 localStorage[<前缀>config]（util/config.js 的 load/save）
		    const ks = Object.keys(localStorage).filter((k) => /config$/.test(k));
		    const ck = ks.find((k) => k.indexOf("noname") === 0) || ks[0];
		    if (!ck) return "(不可读: 无 config 键)";
		    const blob = JSON.parse(localStorage.getItem(ck) || "{}");
		    return JSON.stringify(blob && blob.continue_name) + "@" + ck;
		  };
		  const rearmOnce = (stage) => {
		    if (rearmDone.v) return;
		    rearmDone.v = true;
		    let before = "(不可读)";
		    try { before = readContinueBefore(); } catch (e0) { before = "(读失败:" + ((e0 && e0.message) || e0) + ")"; }
		    // 【ORD-20261122-1055-C6】hero 取值链：st.hero → localStorage(_yomi_batch_hero) → lib.config.continue_name[0]
		    let heroStored = "";
		    try { heroStored = localStorage.getItem("_yomi_batch_hero") || ""; } catch (eS) {}
		    let heroCfg = "";
		    try { const cc = lib && lib.config && lib.config.continue_name; if (cc && cc[0]) heroCfg = String(cc[0]); } catch (eC) {}
		    const h0 = (existing && existing.hero) || heroStored || heroCfg || "";
		    const heroSrc = (existing && existing.hero) ? "st.hero" : (heroStored ? "localStorage" : (heroCfg ? "continue_name" : "none"));
		    if (!h0) {
		      void appendText(REPORT, "  [选将·续跑重臂] 跳过: 无可用 hero(三路全空) stage=" + stage + " continue_name_before=" + before + " hero_src=" + heroSrc + "\n");
		      return;
		    }
		    if (!(lib && lib.config)) {
		      void appendText(REPORT, "  [选将·续跑重臂] 跳过: lib.config 未就绪 stage=" + stage + " continue_name_before=" + before + "\n");
		      return;
		    }
		    try {
		      game.saveConfig("continue_name", [h0]);
		      localStorage.setItem(lib.configprefix + "directstart", "true");
		      const after = JSON.stringify(lib.config.continue_name);
		      if (after !== JSON.stringify([h0])) {
		        void appendText(REPORT, "  [选将·续跑重臂] 失败: saveConfig 未生效(_status.reloading?) stage=" + stage + " before=" + before + " after=" + after + "\n");
		        try { console.error("[选将·续跑重臂] 失败: saveConfig 未生效 after=" + after); } catch (e2) {}
		        return;
		      }
		      const stateTag = (before === after && before && before !== "undefined") ? "已就绪" : "成功";
		      void appendText(REPORT, "  [选将·续跑重臂] " + stateTag + " hero=" + get.translation(h0) + " stage=" + stage + " hero_src=" + heroSrc + " continue_name_before=" + before + " after=" + after + " directstart=" + localStorage.getItem(lib.configprefix + "directstart") + "\n");
		    } catch (e1) {
		      void appendText(REPORT, "  [选将·续跑重臂] 失败: " + ((e1 && e1.message) || e1) + " stage=" + stage + " continue_name_before=" + before + "\n");
		      try { console.error("[选将·续跑重臂] 失败:", (e1 && e1.message) || e1); } catch (e2) {}
		    }
		  };
		  if (lib && lib.config) rearmOnce("ready-now");
		  else {
		    let waited = 0;
		    const timer = setInterval(() => {
		      waited += 50;
		      if (lib && lib.config) { clearInterval(timer); rearmOnce("ready+" + waited + "ms"); }
		      else if (waited >= 10000) { clearInterval(timer); rearmOnce("timeout-10s"); }
		    }, 50);
		  }
		} catch (e) {
		  // fail-soft：重臂任何异常都不许打断 IIFE（批2 教训：保护机制不能变成故障源）
		  try { console.error("[选将·续跑重臂] 失败:", (e && e.message) || e); } catch (e2) {}
		}
		// 2026-11-02：续跑步也要在报告里留痕（一眼看出「这批是谁在接着跑」）
		void appendText(REPORT, "  [续跑] 页面重载后接着跑 done=" + (existing.done || 0) + "/" + existing.total + " guid=" + (existing.guid || ensureBatchGuid()) + "\n");
		runAsLeader(true);
	} else {
		console.log("[自动对局 v6] 就绪：__yomiAutoMatch(20)；诊断 __yomiSnapshot()；中止 __yomiAutoStop()");
	}
})();

/* ============================================================================
 * ★ 启动时强制把游戏速度改回正常（放在 IIFE 之外·无条件执行，2026-10-09）
 *
 * 为什么独立在 IIFE 之外：
 *   ① 写在 IIFE 里会被 `else if (existing.total)` 分支跳过（有旧批次状态时）✗
 *   ② 之前用 `if (config.game_speed === "vvfast")` 做条件 → 用户机器上**条件不成立**
 *      所以什么都没发生、也没日志 ✗（实测：控制台里根本看不到那行 log）
 *
 * 现在改为 **不设条件**：只要处于「没有批次在跑」的平时状态，就把 4 项速度设置
 * 直接对齐到 NORMAL_SPEED，并把**实际改动了什么**打到控制台（没改动也打一行，
 * 便于区分「代码没跑」和「跑了但值本来就对」）。
 *
 * 待验证（关键）：若日志显示“本来就是默认值”但手感依旧偏快，
 * 则说明快感来自别处（如引擎的 ui.click.auto 接管、或 duration 被改小），
 * 需看 lib.config 完整快照 —— NORMAL_SPEED 的 duration 也可在此固定。
 * ==========================================================================*/
function yomiForceNormalSpeedOnBoot() {
	try {
		if (!window.lib || !window.lib.config || !window.game) return false;
		// 有批次在跑 → 加速是「故意的」，不动它
		try {
			const st = JSON.parse(sessionStorage.getItem("_yomi_auto_batch") || "null");
			if (st && st.total) {
				console.log("[自动对局] 检测到正在跑的批次，保持加速状态。");
				return false;
			}
		} catch (e) {}

		const SPEED_KEYS = ["game_speed", "sync_speed", "animation", "low_performance", "duration"];
		const NORMAL_SPEED = { game_speed: "mid", sync_speed: true, animation: true, low_performance: false, duration: 500 };
		const changed = [];
		for (const k of SPEED_KEYS) {
			const want = NORMAL_SPEED[k];
			if (lib.config[k] === want) continue;
			changed.push(k + ": " + JSON.stringify(lib.config[k]) + " → " + JSON.stringify(want));
			game.saveConfig(k, want);
		}
		if (changed.length) {
			console.log("[自动对局·启动] 已把游戏速度强制改回默认：\n  " + changed.join("\n  "));
		} else {
			console.log(
				"[自动对局·启动] 速度设置本来就是默认（game_speed=" + lib.config.game_speed +
				", duration=" + lib.config.duration +
				"）——若仍觉偏快，请把这条 log 发我，说明原因在别处。",
			);
		}
		return true;
	} catch (e) {
		console.log("[自动对局·启动] 强制改速失败：" + e);
		return false;
	}
}

// 引擎就绪需要用轮询等（固定 3s 可能太早，那时 lib.config 还没装配完）
(function yomiBootSpeedWatch() {
	let tries = 0;
	const timer = setInterval(() => {
		tries++;
		if (yomiForceNormalSpeedOnBoot()) {
			clearInterval(timer);
			return;
		}
		if (tries > 40) clearInterval(timer); // 最多等 20 秒
	}, 500);
})();


/* ============================================================================
 * 【探针 · 2026-11-01】自制卡牌 AI 通路验证（只读观测，不改任何游戏行为）
 * 目的：确认 51 张自制牌的 ai.order / value / useful / equipValue 是否真被 AI 采纳。
 * 输出：apps/core/_yomi_probe_cardai.log，每行一条 `[探针-卡牌AI-*]` JSON
 *       （配合 _Scripts/yomi_filter_log.mjs 的 [探针- 规则可直接过滤）
 * 原理：包一层 lib.element.player.prototype.useCard，记录「**非本地人类**使用自制牌」时的
 *       get.order / get.value / get.useful 实际回读值；原函数原样转发。
 * ==========================================================================*/
(function yomiCardAIProbe() {
	const FILE = "_yomi_probe_cardai.log";
	const buf = [];
	const stat = new Map();
	// 【2026-11-02 · 方案 1】探针版本化 + 重点卡打标
	//   ① 每次页面加载都写一条 `[探针-卡牌AI-安装] {version, targets}` ⇒ 清日志后也能看出"探针版本/盯防对象"；
	//   ② 命中「盯防卡」（?yomiTargetCards= 或 ?yomiForceCard= 里列出的）时**额外**发一条
	//      `[探针-重点卡-命中]` ⇒ aggregate.py 的「重点卡命中榜」有数、不用再手算。
	const VERSION = "cardai-v3"; // 2026-11-02：加版本号 / targets / 重点卡命中 tag
	const TARGETS = (function () {
		const out = [];
		for (const key of ["yomiTargetCards", "yomiForceCard"]) {
			try {
				const m = new RegExp("[?&]" + key + "=([^&]+)").exec(location.search);
				if (!m) continue;
				out.push(
					...decodeURIComponent(m[1])
						.split(",")
						.map(s => s.trim())
						.filter(Boolean),
				);
			} catch (e) {}
		}
		return [...new Set(out)];
	})();
	let installed = false;
	const push = s => buf.push(s);
	/* 【2026-11-03 lead 修】本文件是「多个 IIFE」结构：主 IIFE 的 fetchT 在子 IIFE 作用域里**不存在**
	 *   ⇒ 之前把这里的 fetch 换成 fetchT 会让 readText 抛 ReferenceError（被 try/catch 吞掉）
	 *   ⇒ 探针 buffer 永远不落盘（实测：卡牌 AI 探针在 07:31 之后 0 条）。所以每个子 IIFE 自带一份超时读取。 */
	async function readText(name) {
		try {
			const ctl = typeof AbortController === "function" ? new AbortController() : null;
			const timer = ctl
				? setTimeout(() => {
						try {
							ctl.abort();
						} catch (e) {}
					}, 6000)
				: null;
			const res = await fetch("/readFileAsText?fileName=" + name, ctl ? { signal: ctl.signal } : undefined);
			if (timer) clearTimeout(timer);
			const j = await res.json();
			return j && j.success && typeof j.data === "string" ? j.data : "";
		} catch (e) {
			return "";
		}
	}
	async function flush() {
		if (!buf.length) return;
		const text = buf.join("\n") + "\n";
		buf.length = 0;
		try {
			const old = await readText(FILE);
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: FILE, data: Array.from(new TextEncoder().encode(old + text)) }),
			});
		} catch (e) {}
	}
	setInterval(flush, 8000);
	const isOurs = name => typeof name === "string" && name.startsWith("yomi_");
	function install() {
		try {
		if (installed) return true;
		if (!lib || !lib.element || !lib.element.Player || !lib.element.Player.prototype || !lib.element.Player.prototype.useCard) return false;
		installed = true;
		const proto = lib.element.Player.prototype;
		const raw = proto.useCard;
		proto.useCard = function (card) {
			try {
				const name = card && (get.name(card) || card.name);
				// 只记「AI（非本地人类）使用自制牌」；
				// 【2026-11-02 方案 1】但**盯防卡**（?yomiTargetCards= / ?yomiForceCard=）本地玩家用也算 ——
				//   否则强制入场把牌塞进 game.me（本地座位）后，探针会把它当成"人类操作"全部漏掉。
				const isSelf = !!(this && (this === game.me || this === window.game?.me));
				const isTarget = TARGETS.includes(name);
				if (this && isOurs(name) && (!isSelf || isTarget)) {
					const info = (lib.card[name] && lib.card[name].ai) || {};
					stat.set(name, (stat.get(name) || 0) + 1);
					const payload = {
						who: this.name,
						self: isSelf,
						card: name,
						zh: get.translation(name),
						order: get.order(card, this),
						value: get.value(card, this),
						useful: get.useful(card, this),
						equipValue: get.equipValue(card, this),
						hasAi: !!(lib.card[name] && lib.card[name].ai),
						// 应对 / 奥秘：虚拟卡上挂了真卡引用 ⇒ 记下"到底暗置了哪张"（探针 v2）
						real: card && card._yomiReal ? get.name(card._yomiReal) : undefined,
						realZh: card && card._yomiReal ? get.translation(card._yomiReal) : undefined,
						tags: ["damage", "respond", "gain"].filter(t => get.tag(card, t)),
						z: info && info.order !== undefined ? "order-ok" : "order-missing",
					};
					push("[探针-卡牌AI-使用] " + JSON.stringify(payload));
					// 盯防卡的专属 tag：aggregate.py 的「重点卡命中榜」直接读这一行
					if (isTarget) {
						push("[探针-重点卡-命中] " + JSON.stringify({ version: VERSION, ...payload }));
					}
				}
			} catch (e) {}
			return raw.apply(this, arguments);
		};
		push("[探针-卡牌AI-安装] " + JSON.stringify({ ok: true, version: VERSION, targets: TARGETS, ts: new Date().toISOString() }));
		// 批次跑完（报告出现 FINISHED）落一份汇总
		const timer = setInterval(async () => {
			const rep = await readText("_yomi_auto_report.txt");
			if (rep.includes("AUTO MATCH FINISHED")) {
				const cards = {};
				for (const [k, v] of stat) cards[k] = v;
				push("[探针-卡牌AI-汇总] " + JSON.stringify({ version: VERSION, targets: TARGETS, cards, ts: new Date().toISOString() }));
				await flush();
				clearInterval(timer);
			}
		}, 10000);
		return true;
		} catch (e) {
			return false;
		}
	}
	const boot = setInterval(() => {
		if (install()) clearInterval(boot);
	}, 500);
})();


/* ============================================================================
 * 【探针 · 2026-11-02】卡牌机制命中镜像（只读观测）
 * 目的：把「我们关心的机制是否真的跑起来」变成可统计的行，覆盖：
 *   热身窗口/翻倍、欢愉乘区、减半（应对）、无来源伤害、指定者伪装、
 *   笑面虎额外结算、神行太保判定。
 * 做法：包一层 game.log，只把命中关键字的日志行镜像成 [探针-卡牌机制-命中] JSON。
 * 副作用：无（原 game.log 原样调用）。
 * ==========================================================================*/
(function yomiMechProbe() {
	const FILE = "_yomi_probe_mech.log";
	const KEYS = [
		["热身窗口", "可以使用【热身】"],
		["热身翻倍", "的伤害因"],
		["欢愉乘区", "进入欢愉乘区"],
		["应对减半", "应对"],
		["无来源伤害", "视为无来源伤害"],
		["指定者伪装", "视为由"],
		["笑面虎额外", "额外结算"],
		["神行太保判定", "神行太保"],
		["休整", "休整"],
	];
	const buf = [];
	const hit = Object.create(null);
	let installed = false;
	/* 【2026-11-03 lead 修】本文件是「多个 IIFE」结构：主 IIFE 的 fetchT 在子 IIFE 作用域里**不存在**
	 *   ⇒ 之前把这里的 fetch 换成 fetchT 会让 readText 抛 ReferenceError（被 try/catch 吞掉）
	 *   ⇒ 探针 buffer 永远不落盘（实测：卡牌 AI 探针在 07:31 之后 0 条）。所以每个子 IIFE 自带一份超时读取。 */
	async function readText(name) {
		try {
			const ctl = typeof AbortController === "function" ? new AbortController() : null;
			const timer = ctl
				? setTimeout(() => {
						try {
							ctl.abort();
						} catch (e) {}
					}, 6000)
				: null;
			const res = await fetch("/readFileAsText?fileName=" + name, ctl ? { signal: ctl.signal } : undefined);
			if (timer) clearTimeout(timer);
			const j = await res.json();
			return j && j.success && typeof j.data === "string" ? j.data : "";
		} catch (e) { return ""; }
	}
	async function flush() {
		if (!buf.length) return;
		const text = buf.join("\n") + "\n"; buf.length = 0;
		try {
			const old = await readText(FILE);
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: FILE, data: Array.from(new TextEncoder().encode(old + text)) }),
			});
		} catch (e) {}
	}
	setInterval(flush, 8000);
	function install() {
		try {
			if (installed || !game || !game.log) return !!installed;
			const raw = game.log;
			let inProbe = false;
			game.log = function () {
				// 【2026-11-02 修栈溢出】旧实现调了 get.translation，而它内部又可能写日志 ⇒ game.log 无限递归
				//   （实机 Maximum call stack size exceeded）。改为：递归守卫 + 只取 name 原始字符串。
				if (inProbe) return raw.apply(this, arguments);
				try {
					inProbe = true;
					let s = "";
					for (const a of arguments) {
						if (typeof a === "string") s += a + " ";
						else if (a && typeof a === "object" && typeof a.name === "string") s += a.name + " ";
					}
					for (const [tag, key] of KEYS) {
						if (s.indexOf(key) >= 0) {
							hit[tag] = (hit[tag] || 0) + 1;
							buf.push("[探针-卡牌机制-命中] " + JSON.stringify({ tag, key, sample: s.slice(0, 120) }));
							break;
						}
					}
				} catch (e) {}
				try { return raw.apply(this, arguments); } finally { inProbe = false; }
			};
			installed = true;
			buf.push("[探针-卡牌机制-安装] " + JSON.stringify({ ok: true, ts: new Date().toISOString() }));
			const done = setInterval(async () => {
				const rep = await readText("_yomi_auto_report.txt");
				if (rep.includes("AUTO MATCH FINISHED")) {
					buf.push("[探针-卡牌机制-汇总] " + JSON.stringify({ hit, ts: new Date().toISOString() }));
					await flush();
					clearInterval(done);
				}
			}, 10000);
			return true;
		} catch (e) { return false; }
	}
	// 【2026-11-02 停用】机制探针包装 game.log，实机跑批出现 Maximum call stack size exceeded（game/index.js 内），
	//   虽已加 inProbe 守卫仍未根除 ⇒ 先停用该探针（仅诊断用途，与游戏无关），改由报告里的 game.log 文本直接统计。
	const boot = setInterval(() => { /* 停用机制探针 */ clearInterval(boot); }, 500);
})();

/* ============================================================================
 * 【探针 · 2026-11-02】引擎就绪信标（只读，零副作用，不改任何游戏状态）
 * 为什么需要：跑批若在引擎初始化完成**之前**下发（报告里 `[环境] 武将库=0`），
 *   第一局会空转到 90s+（选将框里没有武将可选），看着像"卡死"，实际只是起跑太早。
 *   有了信标就能在跑批前确认「武将库 N 张已加载完」，不再靠猜。
 * 输出：apps/core/_yomi_probe_ready.log，每行 `[探针-就绪] {json}`；**状态变化才写**，
 *   引擎真正就绪（lib.skill 在 且 character 非空）后自动停表。
 * ==========================================================================*/
(function yomiReadyBeacon() {
	const FILE = "_yomi_probe_ready.log";
	let lastKey = "";
	let stopped = false;
	async function appendLine(line) {
		try {
			let old = "";
			try {
				const res = await fetch("/readFileAsText?fileName=" + FILE);
				const j = await res.json();
				if (j && j.success && typeof j.data === "string") {
					old = j.data;
				}
			} catch (e) {}
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: FILE, data: Array.from(new TextEncoder().encode(old + line + "\n")) }),
			});
		} catch (e) {}
	}
	const timer = setInterval(async () => {
		if (stopped) {
			return;
		}
		let info;
		try {
			const chars = lib && lib.character ? Object.keys(lib.character).length : 0;
			const players = game && game.players ? game.players.length : 0;
			const engine = !!(lib && lib.skill && lib.card && game);
			info = { engine, chars, players, ts: new Date().toISOString() };
			const key = engine + "|" + chars + "|" + players;
			if (key === lastKey) {
				return;
			}
			lastKey = key;
		} catch (e) {
			return;
		}
		await appendLine("[探针-就绪] " + JSON.stringify(info));
		if (info.engine && info.chars > 0) {
			// 引擎已真正就绪 ⇒ 停表（不再产生任何日志）
			stopped = true;
			clearInterval(timer);
		}
	}, 2000);
	// 60s 兜底：无论如何不长期占用定时器
	setTimeout(() => {
		stopped = true;
		clearInterval(timer);
	}, 180000);
})();
