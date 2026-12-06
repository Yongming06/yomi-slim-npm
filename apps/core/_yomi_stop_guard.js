/* ============================================================================
 * 停止守卫（BUG-002 修复）—— 页面侧「停止」运行时模块
 * ============================================================================
 * 为什么是独立文件：`_yomi_devtools.js` 是**封版区**（写入工具硬拒；RES-noname-0030 §二-2
 *   裁定）。本模块照 `_yomi_probe.js` / `_yomi_roster_tuning.js` 先例，**零改动挂具**：
 *   只拦挂具依赖的两条外部接口 —— sessionStorage（批次状态）与 window.__yomiAutoStop。
 *
 * ── BUG-002 根因（file:line，已由审核席复核）──
 *   ① 续跑分支只看 sessionStorage 有没有批次状态：`_yomi_devtools.js:1842`
 *      `else if (existing && existing.total) { … runAsLeader(true) }`
 *      ⇒ 页面一打开就开跑，不需要任何 URL 参数；
 *   ② 续跑链开托管：`enableAuto()` `:519-539` → `ui.click.auto()`；而 `runCurrentMatch`
 *      的 while 循环 `:874` **每轮都再调 enableAuto()** ⇒ 手动点「取消托管」1 秒内被重开
 *      （这就是创作者说的「无法取消」）；
 *   ③ `__yomiAutoStop()` `:951-956` 只 `clearState()`，不清 `running`；而 `ensureIngame()`
 *      `:792` 紧接着 `saveState(st)` ⇒ 状态**删了又写**（报告实证：`===== 用户中止 =====`
 *      之后紧跟 `[下一局] 开局…`）；
 *   ④ 挂具全文件**从不读** `_yomi_stop.flag`（grep 0 命中）⇒ runner 早停了，页面不知道。
 *
 * ── 本模块做三件事（全部可逆，不碰引擎本体）──
 *   A. **启动就拦，不等文件读完**：
 *      ★ 2026-11-12 实机纠正：**TLA 并不阻塞后续模块脚本**（19:51 证据：挂具已把
 *        `?yomiAuto` 从地址栏抹掉并写出 START 行，本模块的 boot 日志才落）⇒ 真正抢在挂具
 *        续跑分支（devtools:1842）之前的是**同步段**：installStorageGuard() + pill 的同步 apply()。
 *      TLA 只用于「尽快知道旗存不存在」（≤1200ms），拿到后 engage/留痕。
 *      ⇒ 不再「一打开就自动托管」；首次部署无 pill 时，退化为 ≤2s 的轮询 engage（仍有界）。
 *   B. **停止态拦截 sessionStorage 的 `_yomi_auto_batch`**：
 *      写=saveState 失效（状态复活不了）／读=null ⇒ 挂具 `batchMainInner`
 *      `:1230` 每轮开头 `const st = loadState(); if (!st || !st.total) return;`
 *      拿不到状态就自然退出。**这就是「硬停」的落地形态**——利用挂具自己每轮读状态
 *      这个既定事实，不需要它配合改一行。`removeItem` 不拦（清理永远允许）。
 *   C. **包装 `window.__yomiAutoStop`**（getter/setter 拦截 devtools 的赋值）：
 *      置停止旗 → 调原实现（恢复游戏速度 + 清状态 + 报告留痕）→ 再清一次状态 →
 *      解除托管（引擎取消分支 `noname/ui/click/index.js:4499-4503`）→ 留痕。
 *      停止态下同时拦住 `ui.click.auto`，否则挂具 `enableAuto()` 又会把托管打开。
 *
 * ── 谁解除停止态 ──
 *   · 页面以 `?yomiAuto=<n>` 打开（runner 发车固定带此参数，runner.ps1:334）⇒ 发车优先，直接放行；
 *   · 运行中 `window.__yomiAutoMatch()` 被调用（命令通道 `run N` 也走它，`:1796`）
 *     且旗文件已不存在 ⇒ 放行；
 *   · `_yomi_stop.flag` 被删除（runner `-Start` 会清，runner.ps1:683）⇒ 下一次 poll（≤2s）自动解除。
 *
 * ── 只读护栏 ──
 *   · 读文件失败一律**不动作**（沿用 roster G14：读失败不能当停止信号，否则误停）；
 *   · 唯一被写的引擎对象是 `_status.auto` 与 `ui.click.auto`，且**只在停止态**生效；
 *   · 探针自身异常全部吞掉，绝不影响对局。
 *   · 自检：控制台 `__yomiStopGuard.status()`；
 *     强制停/放：`__yomiStopGuard.stop("调试")` / `__yomiStopGuard.release("调试")`。
 * ==========================================================================*/
import { ui, _status } from "noname";

(function () {
	"use strict";

	const KEY_BATCH = "_yomi_auto_batch"; // 挂具批次状态（devtools:99 定义、:475-478 写）
	const KEY_PILL = "_yomi_stop_pill"; // 本页同步镜像（sessionStorage = 每标签页独立，刷新存活）
	const STOP_FLAG = "_yomi_stop.flag"; // runner -Stop 写 (:720) / -Start 删 (:683)
	const LOG = "_yomi_test_logs/stop_guard.log";
	const REPORT = "_yomi_auto_report.txt";
	const POLL_MS = 2000;
	const BOOT_READ_MS = 1200;
	const URL_START_RE = /[?&]yomiAuto=\d+/; // runner 发车固定带此参数（runner.ps1:334）

	/** 停止态三态：①旗文件（runner） ②人工/命令（__yomiAutoStop） ③（暂无可信来源） */
	let flagStopped = false;
	let manualStopped = false;
	let stopped = false; // = flagStopped || manualStopped（消费点只看这个）

	let stopOrig = null; // 挂具原 __yomiAutoStop
	let stopWrapped = null;
	let matchOrig = null; // 挂具原 __yomiAutoMatch
	let matchWrapped = null;

	let lastFlag = null; // 最近一次旗读数：true / false / null=读不到
	let blockNoteAt = 0;
	let blockCount = 0;
	let logQueue = Promise.resolve();
	/* ---------------- 小工具 ---------------- */
	const sleep = ms => new Promise(r => setTimeout(r, ms));
	const stamp = () => {
		try {
			return new Date().toISOString();
		} catch (e) {
			return "?";
		}
	};
	const tabTag = () => {
		// 本页标识（只用于日志可读性）
		try {
			return "tab=" + (sessionStorage.getItem("_yomi_page_id") || "-");
		} catch (e) {
			return "tab=?";
		}
	};

	/* ---------------- 落盘（只写自己的日志，避免与挂具抢报告文件） ---------------- */
	async function readTextOrNull(name) {
		try {
			const res = await fetch("/readFileAsText?fileName=" + encodeURIComponent(name));
			const j = await res.json();
			if (!j) return null;
			if (!j.success) return ""; // 服务端明确 ENOENT
			return typeof j.data === "string" ? j.data : "";
		} catch (e) {
			return null; // 请求层失败：**不动作**
		}
	}
	async function putText(name, text) {
		try {
			const res = await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(text)) }),
			});
			return !!res;
		} catch (e) {
			return false;
		}
	}
	function appendLog(line) {
		logQueue = logQueue.then(async () => {
			try {
				const raw = await readTextOrNull(LOG);
				if (raw === null) return; // 读失败 ⇒ 一个字都不写（G14）
				const next = (raw || "") + line + "\n";
				// 超过 256K 字符先截断前半，防无限膨胀（本文件只记录事件，不需要全量历史）
				await putText(LOG, next.length > 262144 ? next.slice(-131072) : next);
			} catch (e) {}
		});
		return logQueue;
	}
	function note(msg) {
		const line = "[" + stamp() + "] " + msg;
		try {
			console.warn("[stop-guard] " + msg);
		} catch (e) {}
		void appendLog(line);
	}
	/** 只在真正拦下写入/读到停止旗时写报告（页面空转不刷报告） */
	function noteReport(msg) {
		logQueue = logQueue.then(async () => {
			try {
				const raw = await readTextOrNull(REPORT);
				if (raw === null) return;
				await putText(REPORT, (raw || "") + "[stop-guard] " + msg + "  " + stamp() + "\n");
			} catch (e) {}
		});
	}

	/* ---------------- A. 读旗 ---------------- */
	/** 返回 true=旗在 / false=旗不在 / null=读不到（不动作） */
	async function readFlag(timeoutMs) {
		const work = (async () => {
			const raw = await readTextOrNull(STOP_FLAG);
			if (raw === null) return null;
			return String(raw).trim() !== "";
		})();
		if (!timeoutMs) return work;
		const timer = sleep(timeoutMs).then(() => "timeout");
		const r = await Promise.race([work, timer]);
		return r === "timeout" ? null : r;
	}

	/* ---------------- 停止态开关 ---------------- */
	function writePill(on) {
		try {
			if (on) sessionStorage.setItem(KEY_PILL, "1");
			else sessionStorage.removeItem(KEY_PILL);
		} catch (e) {}
	}
	/** 解除托管：引擎「取消托管」分支（noname/ui/click/index.js:4499-4503） */
	function releaseAuto(why) {
		try {
			if (!_status || !_status.auto) return false;
			_status.auto = false; // :4500
			if (ui) {
				if (ui.control) ui.control.show(); // :4499
				if (ui.auto && ui.auto.classList) ui.auto.classList.remove("glow"); // :4501
				if (ui.arena && ui.arena.classList) ui.arena.classList.remove("auto"); // :4502
			}
			note("已解除托管（" + why + "）");
			return true;
		} catch (e) {
			return false;
		}
	}
	/** 停止态下拦 ui.click.auto（挂具 enableAuto() :519-539 每次 while 轮都会调） */
	function patchAutoClick() {
		try {
			if (!ui || !ui.click || typeof ui.click.auto !== "function") return;
			if (ui.click.__yomiStopGuardPatched) return;
			const o = ui.click.auto;
			ui.click.auto = function () {
				if (stopped) {
					patchBlocked("ui.click.auto()");
					return;
				}
				return o.apply(this, arguments);
			};
			ui.click.__yomiStopGuardPatched = true;
			note("已挂 ui.click.auto 守卫（仅停止态生效）");
		} catch (e) {}
	}
	function apply() {
		const next = flagStopped || manualStopped;
		if (next === stopped) return;
		stopped = next;
		writePill(stopped);
		if (stopped) {
			// ⚠️ 顺序铁律：先做副作用（解托管 + 挂守卫），再写日志。
			//   2026-11-12 实机踩过：日志里引用了已改名的 sha() ⇒ apply() 抛错，
			//   后面的 releaseAuto/patchAutoClick 被整段跳过（停止态一半生效）✗
			releaseAuto("进入停止态");
			patchAutoClick();
			note("进入停止态：" + (flagStopped ? "_yomi_stop.flag 存在" : "人工/命令中止") + "  " + tabTag());
		} else {
			note("解除停止态：无旗且无人工中止  " + tabTag());
		}
	}

	/* ---------------- C. __yomiAutoStop / __yomiAutoMatch 包装 ---------------- */
	function hardStop(reason) {
		manualStopped = true;
		apply();
		let ret = null;
		try {
			if (stopOrig) ret = stopOrig(); // 原实现：恢复游戏速度 + clearState + 报告「用户中止」
		} catch (e) {
			note("原 __yomiAutoStop 抛错：" + (e && e.message ? e.message : e));
		}
		try {
			// 原实现之后可能又有 saveState 插进来（ensureIngame :792）—— 这里再清一次；
			// 之后所有写入都被 setItem 拦截，状态不会再复活。
			window.sessionStorage.removeItem(KEY_BATCH);
		} catch (e) {}
		releaseAuto("硬停");
		note("硬停完成：" + reason + " —— 批次状态已清、写被拦、托管已解除");
		noteReport("硬停：" + reason);
		return ret;
	}
	function installAccessors() {
		try {
			Object.defineProperty(window, "__yomiAutoStop", {
				configurable: true,
				enumerable: false,
				get() {
					return stopWrapped;
				},
				set(fn) {
					// devtools :951 的赋值被这里捕获：保留原实现，对外仍是包装版
					stopOrig = typeof fn === "function" ? fn : null;
				},
			});
			stopWrapped = function () {
				return hardStop("__yomiAutoStop()");
			};
		} catch (e) {
			note("包装 __yomiAutoStop 失败：" + (e && e.message ? e.message : e));
		}
		try {
			Object.defineProperty(window, "__yomiAutoMatch", {
				configurable: true,
				enumerable: false,
				get() {
					return matchWrapped;
				},
				set(fn) {
					matchOrig = typeof fn === "function" ? fn : null;
				},
			});
			matchWrapped = function () {
				// 发车优先：旗文件确实不存在 ⇒ 放行（命令通道 run N 也走这里，devtools:1796）
				if (stopped && lastFlag === false) {
					manualStopped = false;
					apply();
					note("__yomiAutoMatch() 发车 ⇒ 解除停止态");
				} else if (stopped) {
					note("__yomiAutoMatch() 被调用，但旗仍在（lastFlag=" + lastFlag + "）⇒ 仍拦写");
				}
				if (!matchOrig) return undefined;
				return matchOrig.apply(this, arguments);
			};
		} catch (e) {
			note("包装 __yomiAutoMatch 失败：" + (e && e.message ? e.message : e));
		}
	}

	/* ---------------- B. sessionStorage 拦截 ---------------- */
	function isOurSession(self) {
		try {
			return self === window.sessionStorage;
		} catch (e) {
			return false;
		}
	}
	function patchBlocked(what) {
		blockCount++;
		const now = Date.now();
		if (now - blockNoteAt < 60000) return; // 拦一次就够，60s 内不刷屏
		blockNoteAt = now;
		note("停止态拦截 " + what + "（累计 " + blockCount + " 次）");
	}
	function installStorageGuard() {
		try {
			const proto = Object.getPrototypeOf(window.sessionStorage) || Storage.prototype;
			if (proto.__yomiStopGuardPatched) return;
			const natGet = proto.getItem;
			const natSet = proto.setItem;
			proto.getItem = function (k) {
				try {
					if (stopped && isOurSession(this) && String(k) === KEY_BATCH) {
						patchBlocked("getItem(" + k + ")");
						return null; // ⇒ 挂具 loadState() = null ⇒ 每轮退出
					}
				} catch (e) {}
				return natGet.call(this, k);
			};
			proto.setItem = function (k, v) {
				try {
					if (stopped && isOurSession(this) && String(k) === KEY_BATCH) {
						patchBlocked("setItem(" + k + ")");
						return; // ⇒ saveState 失效 ⇒ 状态不复活
					}
				} catch (e) {}
				return natSet.call(this, k, v);
			};
			proto.__yomiStopGuardPatched = true;
			note("已挂 sessionStorage 守卫（仅停止态生效，只认 " + KEY_BATCH + "）");
		} catch (e) {
			note("挂 sessionStorage 守卫失败：" + (e && e.message ? e.message : e));
		}
	}

	/* ---------------- 轮询 ---------------- */
	async function poll() {
		try {
			const v = await readFlag(800);
			if (v === null) {
				patchAutoClick();
				return; // 读失败：不动作
			}
			if (v !== lastFlag) {
				note("旗状态 " + (lastFlag === null ? "未知" : String(lastFlag)) + " → " + String(v));
				lastFlag = v;
			}
			if (v !== flagStopped) {
				flagStopped = v;
				apply();
			}
			patchAutoClick();
		} catch (e) {}
	}

	/* ---------------- 自检 API ---------------- */
	window.__yomiStopGuard = {
		status() {
			return {
				stopped,
				flagStopped,
				manualStopped,
				lastFlag,
				blocks: blockCount,
				hasOrigStop: !!stopOrig,
				hasOrigMatch: !!matchOrig,
				pill: (() => {
					try {
						return sessionStorage.getItem(KEY_PILL);
					} catch (e) {
						return "err";
					}
				})(),
				batch: (() => {
					try {
						return sessionStorage.getItem(KEY_BATCH);
					} catch (e) {
						return "err";
					}
				})(),
			};
		},
		stop(why) {
			hardStop(why || "调试");
			return this.status();
		},
		release(why) {
			manualStopped = false;
			flagStopped = false;
			apply();
			note("人工解除停止态（" + (why || "调试") + "）");
			return this.status();
		},
	};

	/* ---------------- 启动 ---------------- */
	(async function boot() {
		installAccessors();
		installStorageGuard();
		// 发车页（URL 带 ?yomiAuto=N，runner.ps1:334 固定携带）优先：
		//   同步判定——挂具 IIFE 会把 yomiAuto 从地址栏抹掉（devtools:1835 history.replaceState），
		//   等 await 回来再测 location.search 已经晚了。
		const urlStart = URL_START_RE.test(location.search);
		// pill：同标签页跨刷新存活的同步镜像（sessionStorage 每标签页独立，不会跨页误停）
		let pill = false;
		try {
			pill = sessionStorage.getItem(KEY_PILL) === "1";
		} catch (e) {}
		if (pill && !urlStart) {
			// 上次停止未解除 ⇒ **同步**进入停止态（赶在挂具 IIFE 的续跑分支之前）
			manualStopped = true;
			apply();
		}

		let flag = null;
		try {
			flag = await readFlag(BOOT_READ_MS);
		} catch (e) {
			flag = null;
		}
		lastFlag = flag;
		if (flag === true) flagStopped = true;

		if (urlStart) {
			// 发车页 ⇒ 一律放行，避免把发车自己拦死
			if (stopped || manualStopped) {
				manualStopped = false;
				flagStopped = false;
				stopped = false;
				writePill(false);
			}
			note("发车页（URL 带 yomiAuto=）⇒ 不启用停止态" + (flag === true ? "（注意：旗文件仍在）" : ""));
		} else {
			apply();
			if (stopped) {
				note("页面加载即进入停止态 ⇒ 挂具续跑分支（devtools:1842）拿不到批次状态，不会再自动托管");
				noteReport("页面加载按 _yomi_stop.flag 进入停止态（未续跑）");
			}
		}
		installStorageGuard(); // 幂等：确保守卫在位
		patchAutoClick();
		setInterval(poll, POLL_MS);
		void poll();
		note("已就绪  stopped=" + stopped + " flag=" + flag + " url=" + (URL_START_RE.test(location.search) ? "发车" : "普通") + "  " + tabTag());
	})();
})();
