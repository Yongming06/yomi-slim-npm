/* ============================================================================
 * P1 · 对手将池加权 + 主视角守卫（**只在跑批态生效**）
 * ============================================================================
 * 为什么是独立文件而不是改 _yomi_devtools.js：
 *   挂具是封版区（写入工具硬拒），所以照 _yomi_probe.js 的先例另开运行时模块，
 *   由 index.html 加一行 <script type="module"> 引入，**零改动**挂具。
 *
 * 做两件事：
 *   ① 将池加权 —— 用引擎自己的 `lib.config.forbidai`（AI 池过滤器）抽样禁用一部分
 *      **非自制包**武将，让自制包（yomi_char_ba / yomi_char_genshin）的相对出场率上升；
 *      官方包**仍然保留**一部分（默认保留 35%），保证仍能测「自制 vs 官方」交互。
 *   ② 主视角钉死 —— 批次进行中每 tick 校验 `lib.config.continue_name` 并写回 `_yomi_hero.txt`
 *      指定的武将（挂具 :461 的 readText 失败会静默回落轮换，只靠它不保险）。
 *   ③ 主视角守卫 —— 开批次时若页面正躺在活残局里（浏览器恢复/上批没退干净），挂具的
 *      ensureIngame 会短路把这盘残局当「第 1 局」跑（实测出现过 hero=xuzhu），主视角就不
 *      再是 _yomi_hero.txt 指定的那个。这里复用它自己的 `st.forceRestart` 旗标让第 1 局重开，
 *      并在每局核对一次主视角，不符就打醒目告警（该局判卷要剔除）。
 *
 * 机制依据（全部引擎源码核过，改前请先读）：
 *   · game/index.js:160  initCharacterList(filter) → Object.keys(lib.character)
 *                         .filter(!characterDisabled2 && !characterDisabled)   ← AI 候选池
 *   · library/index.js:11236 characterDisabled → `lib.config.forbidai.includes(name)` ⇒ 官方开关
 *   · init/loading.ts:279-280 forbidai_user_<pack> 是**整包**级，太粗（会连官方包一起灭）→ 不用
 *   · _yomi_devtools.js:443-447 ensureIngame 的短路条件与 forceRestart 旗标语义
 *   · _yomi_devtools.js:1047 批次状态 {total,done,t0} 写进 sessionStorage["_yomi_auto_batch"]
 *
 * 安全护栏（硬约束，别松）：
 *   · 非跑批态 = 全程 no-op（不读不写 forbidai、不包装任何函数）；
 *   · 自制包武将、主视角武将、yomi_char_test、白名单 —— **永不进禁用名单**；
 *   · 原始 forbidai 先备份，批次一结束就恢复（并且只合并用户期间新增的项，绝不吞掉用户设置）；
 *   · 任何异常一律吞掉，绝不影响对局；模块自身只写 _yomi_test_logs/ 下的两个文件。
 * ==========================================================================*/
import { lib, game, get, ui } from "noname";

(function () {
	"use strict";

	const KEY_BATCH = "_yomi_auto_batch"; // 挂具的批次状态（devtools:1047 写入）
	const KEY_SAMPLE = "_yomi_roster_sample"; // 本批抽样结果（跨整页重载回放，保证同批不重抽）
	const KEY_BACKUP = "_yomi_forbidai_backup"; // 原始 forbidai（恢复用）
	const KEY_P = "_yomi_roster_p"; // 官方保留比例，默认 0.35
	const KEY_KEEP = "_yomi_roster_keep"; // 白名单：武将 id 或包名，逗号分隔
	const KEY_OFF = "_yomi_roster_off"; // ="1" 时整批关闭加权
	const KEY_PIN = "_yomi_roster_pin"; // _yomi_hero.txt 读不到时的兜底主视角
	const KEY_RELOAD = "_yomi_roster_reload"; // 首局残局强制重开的计数（防重开死循环）
	const PARTY_FILE = "_yomi_party.txt"; // 待测名单（一行一个 id）
	const KEY_PARTY = "_yomi_party_roster"; // 本批名单（跨整页重载）
	const KEY_PARTY_GAME = "_yomi_party_current"; // 本局上场 4 名 + 已入座记录
	const KEY_PARTY_SEEN = "_yomi_party_counts"; // 本批出场次数（保底轮转的依据）
	const PARTY_SEATS = 4; // 每局上场名额（1 主视角 + 3 入座）
	const KEY_OWNER = "_yomi_roster_owner"; // 当前「批次属主」标签页（localStorage，跨标签页可见）
	const PARTY_LAG = 3; // 落后「倒数第二少」几局就保底上场
	const PARTY_NEED = 3; // P1-B 覆盖硬指标：每名名单武将每批至少出场 N 局（确认单 §1-B：17 将 ×3 = 51 ≤ 80 席）

	// 【2026-10-27 创作者要求退休】=true ⇒ 本模块整块 no-op（见 boot() 顶部注释）。
	// 【2026-11-10 自动博弈 MVP 重启】按《需求确认单-自动博弈MVP.md》恢复三件套：
	//   B 组官方保留 35%（默认值）+ 主视角 pin + 4+4 保底轮转入座；代码零改动，仅开关回 false。
	const RETIRED = false;

	const OUR_PACKS = ["yomi_char_ba", "yomi_char_genshin"]; // 自制包（要抬高的那些）
	const TEST_PACK = "yomi_char_test"; // 人工测试包：不参与、不禁用、不统计
	const HERO_FILE = "_yomi_hero.txt"; // 主视角钉死文件（挂具 :461 同款读法）
	const STOP_FLAG = "_yomi_stop.flag"; // P1-D：runner 的页面停止旗（fs 服务根 = apps/core 内）
	const KEY_PARTY_HISTORY = "_yomi_party_history"; // P1-A：本批逐局名单（结算时补记缺失局号用）
	const TLOG = "_yomi_test_logs/";
	const SUMMARY = TLOG + "roster.log"; // 一行式摘要（人看）
	const DEFAULT_P = 0.35;
	// BUG-001 基线上限：引擎健康 forbidai ≈ 2 项（loading.ts:165-180 自动补的 boss/测试标签将）。
	// 超过 ⇒ 是 applyPlan 经 saveConfig 固化下来的污染值，绝不可当「原始值」。
	const MAX_BASELINE = 50;
	const TICK_MS = 1000;

	const state = {
		booted: false,
		lastWhy: "",
		applied: null,
		restored: 0,
		cnLogged: null,
		waitLogged: null,
		restorePage: false,
		partyAt: null,
		sawActive: false,
		stale: false,
		seatSkipLogged: false,
		pinWritten: null,
		hero: null,
		warnings: [],
	};
	let pinCache = null;
	let pinTried = false;
	let packCache = null;
	let heroChecked = null; // 已核对主视角的局序号
	let planLogged = null; // 已打过日志的批次 t0（避免每次整页重载重复刷）
	let partyCache = null; // 名单缓存（本页）
	let partyQueue = []; // 待入座的武将（每局重建，由选将钩子消费）
	const TAB_ID = "tab-" + Math.random().toString(36).slice(2) + "-" + Date.now().toString(36);

	/* ---------------------------------------------------------------- 基础 */
	function sleep(ms) {
		return new Promise(r => setTimeout(r, ms));
	}
	function log() {
		try {
			console.log.apply(console, arguments);
		} catch (e) {}
	}
	function readLS(k) {
		try {
			return localStorage.getItem(k);
		} catch (e) {
			return null;
		}
	}
	function writeLS(k, v) {
		try {
			if (v == null) localStorage.removeItem(k);
			else localStorage.setItem(k, v);
		} catch (e) {}
	}
	function readJSON(k) {
		try {
			const s = readLS(k);
			return s ? JSON.parse(s) : null;
		} catch (e) {
			return null;
		}
	}
	function writeJSON(k, v) {
		writeLS(k, v == null ? null : JSON.stringify(v));
	}
	/** 名单/上场状态一律走 sessionStorage：与挂具的批次状态同域（同标签页、跨整页重载存活）；
	 *  探针 `_yomi_probe.js` 也是从 sessionStorage 读本局名单，两边必须同一个存储。 */
	function readSS(k) {
		try {
			return sessionStorage.getItem(k);
		} catch (e) {
			return null;
		}
	}
	function writeSS(k, v) {
		try {
			if (v == null) sessionStorage.removeItem(k);
			else sessionStorage.setItem(k, v);
		} catch (e) {}
	}
	function readSSJSON(k) {
		try {
			const v = readSS(k);
			return v ? JSON.parse(v) : null;
		} catch (e) {
			return null;
		}
	}
	function writeSSJSON(k, v) {
		writeSS(k, v == null ? null : JSON.stringify(v));
	}

	function batch() {
		try {
			const s = sessionStorage.getItem(KEY_BATCH);
			return s ? JSON.parse(s) : null;
		} catch (e) {
			return null;
		}
	}
	function batchActive() {
		const st = batch();
		return !!(st && st.total && (st.done || 0) < st.total);
	}
	function liveGame() {
		try {
			return !!(game && game.me && game.players && game.players.filter(p => !p.isDead()).length > 1);
		} catch (e) {
			return false;
		}
	}
	async function readText(name) {
		try {
			const j = await (await fetch("/readFileAsText?fileName=" + name)).json();
			return j && j.success && typeof j.data === "string" ? j.data : "";
		} catch (e) {
			return "";
		}
	}
	/* ---------- roster.log：单写手 append-only（幕二 P1-A / 延续 G14） ----------
	 * 原缺陷：读-改-写 + readText 失败回落 "" ⇒ 并发或读失败时整份历史被新行覆盖（丢行）。
	 * 修法四件：① 读失败返回 null，**一个字都不写**；② 同页所有写走同一条串行队列（单写手）；
	 *   ③ 超 128K 字符先归档 `roster-<时间戳>.log`，**归档成功才清空**；④ 幂等（尾部已是该批则不重复写）。
	 * 仍无 append 端点（packages/fs/src/index.ts:122-129 只有整文件覆盖）⇒ 读改写不可避免，只能收紧并发与失败边界。
	 */
	const SUMMARY_ARCHIVE_CHARS = 128 * 1024; // G14 口径：字符不是字节（中文 1 字符≈3 字节）
	let summaryLock = Promise.resolve();
	let summaryPending = []; // 写失败/未落盘的待补行（保序）
	let summarySeq = 0; // 成功落盘次数（诊断用）
	let summaryDropped = 0; // 极端积压时丢掉的旧行数（绝不静默）

	/** 读文本：**失败返回 null**（区别于「文件本来就是空的 ""」）——G14 教训 */
	async function readTextOrNull(name, tries) {
		const n = tries || 3;
		for (let i = 0; i < n; i++) {
			try {
				const res = await fetch("/readFileAsText?fileName=" + name);
				const j = await res.json(); // 抛错 = 请求层失败（如 HTTP 500 text/plain）
				if (!j) throw new Error("empty json");
				if (!j.success) return ""; // 服务端明确 ENOENT = 真的没有这个文件（首次写）
				const data = typeof j.data === "string" ? j.data : "";
				if (data !== "") return data;
				// ★ 2026-11-10 实测事故：覆盖写窗口里 reader 会拿到 success=true + data=""，
				//   若此时当「空文件」处理，base="" 会把整份历史冲掉（roster.log 88→5 行）。
				//   ⇒ 空内容一律短睡重读，连续 n 次都空才采信。
				if (i < n - 1) await sleep(200 * (i + 1));
			} catch (e) {
				if (i === n - 1) return null;
				await sleep(150 * (i + 1));
			}
		}
		return ""; // 重试后仍为空 ⇒ 采信为空文件
	}
	async function putText(name, text) {
		try {
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(text)) }),
			});
			return true;
		} catch (e) {
			return false;
		}
	}
	function summaryStamp(ms) {
		const d = new Date(ms || Date.now());
		const p = n => String(n).padStart(2, "0");
		return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
	}
	/** 归档成功才允许清空主文件 */
	async function archiveSummary(text) {
		return putText(TLOG + "roster-" + summaryStamp() + ".log", text);
	}
	/** 单写手 append：调用方全部 await 这条同一串行链 */
	function appendSummary(line) {
		summaryPending.push(String(line));
		if (summaryPending.length > 2000) {
			// 极端积压（长时间读失败）：丢最老的、**显式记账**，绝不让内存/请求无限涨
			const drop = summaryPending.length - 1000;
			summaryPending = summaryPending.slice(-1000);
			summaryDropped += drop;
			console.warn("[将池] roster.log 积压丢弃 " + drop + " 行（累计 " + summaryDropped + "）");
		}
		summaryLock = summaryLock.then(drainSummary).catch(() => {});
		return summaryLock;
	}
	async function drainSummary() {
		if (!summaryPending.length) return;
		const batch = summaryPending.join("\n") + "\n";
		const old = await readTextOrNull(SUMMARY);
		if (old === null) {
			// 读失败：**一个字都不写**，保留 pending 下轮补（G14）
			console.warn("[将池] roster.log 读取失败，本轮跳过写入（保留 " + summaryPending.length + " 行待补）");
			setTimeout(() => {
				summaryLock = summaryLock.then(drainSummary).catch(() => {});
			}, 5000);
			return;
		}
		if (old.endsWith(batch)) {
			// 幂等：尾部已经是这一批（上次写成功但回调没跑到）⇒ 不重复写
			summaryPending = [];
			return;
		}
		let base = old;
		if (base.length > SUMMARY_ARCHIVE_CHARS) {
			if (!(await archiveSummary(base))) {
				// 归档失败：继续追加原文件，**绝不清空**
				console.warn("[将池] roster.log 归档失败，继续追加原文件（不清空）");
			} else {
				base = "";
			}
		}
		const payload = base + batch;
		let ok = await putText(SUMMARY, payload);
		if (ok) {
			// ★ 写后校验：并发写手可能把内容截短（覆盖语义）⇒ 以磁盘现状为 base 补写一次
			const v = await readTextOrNull(SUMMARY, 1);
			if (v !== null && v.length < payload.length) {
				console.warn("[将池] roster.log 写后被截短（" + v.length + " < " + payload.length + "）⇒ 补写一次");
				ok = await putText(SUMMARY, v + batch);
			}
		}
		if (!ok) {
			console.warn("[将池] roster.log 写盘失败，保留 " + summaryPending.length + " 行待补");
			setTimeout(() => {
				summaryLock = summaryLock.then(drainSummary).catch(() => {});
			}, 5000);
			return;
		}
		summaryPending = [];
		summarySeq++;
	}
	async function writePlanFile(plan) {
		try {
			const name = TLOG + "roster-" + plan.t0 + ".json";
			await fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(JSON.stringify(plan, null, 2))) }),
			});
		} catch (e) {}
	}

	/* -------------------------------------------------------- 参数（可覆盖） */
	function pValue() {
		let p = parseFloat(readLS(KEY_P));
		if (!isFinite(p) || p < 0) p = DEFAULT_P;
		if (p > 1) p = 1;
		return p;
	}
	function offSwitch() {
		return readLS(KEY_OFF) === "1";
	}
	function keepSets() {
		const ids = new Set();
		const packs = new Set();
		for (const raw of (readLS(KEY_KEEP) || "").split(",")) {
			const k = raw.trim();
			if (!k) continue;
			let isChar = false;
			try {
				isChar = !!(lib.character && lib.character[k]);
			} catch (e) {}
			if (isChar) ids.add(k);
			else packs.add(k);
		}
		return { ids, packs };
	}

	/* ------------------------------------------------------------ 包归属 */
	function packMap() {
		if (packCache) return packCache;
		const map = {};
		try {
			for (const key of Object.keys(lib.characterPack || {})) {
				const p = lib.characterPack[key];
				if (!p) continue;
				let list;
				if (p.character) list = Object.keys(p.character);
				else if (Array.isArray(p)) list = p;
				else list = Object.keys(p);
				for (const id of list) if (!map[id]) map[id] = key;
			}
		} catch (e) {}
		packCache = map;
		return map;
	}

	/* ---------------------------------------------------------- 主视角来源 */
	/** AB-001 Phase B：计划表 target（localStorage 优先，退回页面目录 _yomi_ab_plan.json）；无计划表 ⇒ null */
	async function abPlanTarget() {
		try {
			let raw = null;
			try {
				raw = window.localStorage.getItem("_yomi_ab_plan");
			} catch (e) {}
			if (!raw) raw = await readText("_yomi_ab_plan.json");
			if (!raw) return null;
			const o = JSON.parse(raw);
			if (o && o.kind === "ab_plan" && o.target) return o.target;
		} catch (e) {}
		return null;
	}

	async function pinnedHero() {
		// AB-001 Phase B：A/B 臂存在计划表时，主视角钉死**必须**等于计划 target ——
		//   identity_pin 按 `game.me` 找目标座位，主视角钉错人 = 钉错将（A/B 直接作废）。
		const abT = await abPlanTarget();
		if (abT) {
			pinTried = true;
			pinCache = abT;
			return pinCache;
		}
		if (pinTried) return pinCache;
		pinTried = true;
		try {
			const t = (await readText(HERO_FILE)).trim();
			if (t) pinCache = t;
		} catch (e) {}
		if (!pinCache) {
			// 兜底 1：__yomiPinHero() 写下的值（文件读不到时才用，`_yomi_hero.txt` 始终是权威）
			const ls = (readLS(KEY_PIN) || "").trim();
			if (ls) pinCache = ls;
		}
		if (!pinCache) {
			try {
				pinCache = (lib.config && lib.config.continue_name && lib.config.continue_name[0]) || null;
			} catch (e) {}
		}
		return pinCache;
	}

	/* ------------------------------------------------------------- 抽签 */
	function seedFrom(t0) {
		const s = String(t0 || 0);
		let h = 2166136261;
		for (let i = 0; i < s.length; i++) {
			h ^= s.charCodeAt(i);
			h = Math.imul(h, 16777619);
		}
		return h >>> 0;
	}
	function mulberry32(a) {
		return function () {
			a = (a + 0x6d2b79f5) >>> 0;
			let t = a;
			t = Math.imul(t ^ (t >>> 15), t | 1);
			t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	/* --------------------------------------------------- forbidai 备份/恢复 */
	function originalForbidai() {
		const b = readJSON(KEY_BACKUP);
		if (b && Array.isArray(b.list)) {
			// 备份本身超过健康基线上限 ⇒ 历史固化的污染值，拒用（BUG-001）
			if (b.list.length > MAX_BASELINE) return null;
			return b.list.slice(0);
		}
		// ★ BUG-001 修复：无备份时**绝不再**把「当前 lib.config.forbidai」当原始值——
		//   旧写法把上批 applyPlan 固化的污染值当成"引擎基线"，逐批棘轮到 348。
		//   只有当前值本身像健康基线（≤ MAX_BASELINE）时才采信（保留首启自举能力）。
		try {
			const cur = (lib.config.forbidai || []).slice(0);
			return cur.length > MAX_BASELINE ? null : cur;
		} catch (e) {
			return null;
		}
	}
	/** 当前可用武将池的大小（0 = 武将库还没填好，绝不能在此刻抽样） */
	function poolSize() {
		try {
			const l = game.initCharacterList(false);
			return Array.isArray(l) ? l.length : 0;
		} catch (e) {
			return 0;
		}
	}
	/** 恢复只在本页做一次：否则旧 tick 与新 tick 会互相踩出「每秒恢复一次」（本轮实测 145 次） */
	function maybeRestore(reason) {
		if (state.restorePage) return false;
		if (state.stale) return false; // 另一个标签页接管了批次：别去动它正在用的 forbidai
		const b = readJSON(KEY_BACKUP);
		if (!b) return false;
		// ⚠️ 多标签页保护：本次页面从没见过「活批次」时，只允许恢复**陈旧备份**（>2 分钟）。
		//   否则一个没在跑批的旧页面会把局长正在用的 forbidai 恢复掉，本页再重抽 → 两边互相踩
		//   （实测：09:53:00 出现过一次「批次结束/中止」的恢复，而批次其实还在跑）。
		const young = b.t && Date.now() - b.t < 120000;
		if (!state.sawActive && young) return false;
		state.restorePage = true;
		return restore(reason);
	}
	/** 恢复：以「备份」为准，只并入用户在批次期间**手工新增**的项（不吞掉用户设置） */
	function restore(reason) {
		const b = readJSON(KEY_BACKUP);
		if (!b || !Array.isArray(b.list)) return false;
		// ★ BUG-001 痊愈：备份本身是历史固化的污染值 → 拒绝按它恢复，直接复位为空基线
		if (b.list.length > MAX_BASELINE) {
			dumpForbidaiSnapshot(b, "restore"); // 复查加固：被清原值留档
			writeJSON(KEY_BACKUP, null);
			writeJSON(KEY_SAMPLE, null);
			try {
				lib.config.forbidai = [];
			} catch (e) {}
			try {
				game.saveConfig("forbidai", []);
			} catch (e) {}
			const msg0 =
				"[将池] ⚠ BUG-001 痊愈：备份即污染值（" + b.list.length + " 项 > 基线上限 " + MAX_BASELINE +
				"）→ 拒绝恢复，已复位为空基线（引擎加载会自动补回 boss/测试标签将）原因：" + reason;
			log(msg0);
			appendSummary(msg0 + "  t=" + new Date().toISOString());
			state.warnings.push(msg0);
			state.restored++;
			return true;
		}
		// ★ 先摘备份再干活：后面任何一步抛错都不会让它变成「每秒重试一次」的死循环
		writeJSON(KEY_BACKUP, null);
		let cur = [];
		try {
			cur = (lib.config.forbidai || []).slice(0);
		} catch (e) {}
		// 能识别「本轮我们自己加的」就只并入用户新增项；抽样记录缺失（localStorage 被清/换浏览器）时
		// 无法区分，**按备份精确恢复** —— 宁可少恢复一次用户手改，也不能把我们那几百项禁用永久留在配置里。
		const plan = readJSON(KEY_SAMPLE);
		// ★ BUG-001 防放大：只有当 KEY_SAMPLE 确实对应**本页实际应用过的批次**时才并入"用户新增"，
		//   否则旧批次的抽样记录会把上批的 banOthers 全部并进"原始值"（棘轮放大器）。
		const known = !!(
			plan && Array.isArray(plan.banned) && state.applied &&
			String(state.applied.t0) === String(plan.t0)
		);
		const ourBans = new Set(known ? plan.banned : []);
		const extra = known ? cur.filter(x => !ourBans.has(x)) : [];
		const merged = Array.from(new Set(b.list.concat(extra))).sort();
		try {
			lib.config.forbidai = merged.slice(0);
		} catch (e) {}
		try {
			game.saveConfig("forbidai", merged.slice(0));
		} catch (e) {}
		writeJSON(KEY_SAMPLE, null);
		planLogged = null;
		state.restored++;
		const msg =
			"[将池] 已恢复 forbidai（原 " + b.list.length + " 项；" +
			(known ? "并入用户新增 " + extra.length + " 项" : "抽样记录缺失 → 按备份精确恢复") +
			"）原因：" + reason;
		log(msg);
		appendSummary(msg + "  t=" + new Date().toISOString());
		return true;
	}

	/** BUG-001 复查加固（中危②）：痊愈/拒恢复前，把被清除的 forbidai 原值全量落盘留档（可还原取证）。
	 *  尽力而为：失败不影响痊愈主流程。 */
	function dumpForbidaiSnapshot(b, tag) {
		try {
			let cur = [];
			try {
				cur = (lib.config.forbidai || []).slice(0);
			} catch (e) {}
			const payload = {
				t: new Date().toISOString(),
				tag: tag,
				curLen: cur.length,
				cur: cur,
				backupLen: b && Array.isArray(b.list) ? b.list.length : 0,
				backup: b && Array.isArray(b.list) ? b.list : [],
			};
			const name =
				TLOG + "forbidai_polluted-" + tag + "-" +
				new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19) + ".json";
			fetch("/writeFile", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ path: name, data: Array.from(new TextEncoder().encode(JSON.stringify(payload))) }),
			}).catch(() => {});
			return name;
		} catch (e) {
			return null;
		}
	}

	/** BUG-001 痊愈：把被固化循环污染的 forbidai（含备份）复位为空基线。
	 *  只在「武将库已装载 + 非跑批态」时判一次；复位后引擎加载会自动补回 boss/测试标签将（loading.ts:165-180）。 */
	function healIfNeeded() {
		if (state.healed) return;
		let chars = 0;
		try {
			chars = Object.keys(lib.character || {}).length;
		} catch (e) {}
		if (!chars) return; // 引擎还没装载完，此刻的 forbidai 不可信，下个 tick 再判
		state.healed = true;
		let cur = [];
		try {
			cur = (lib.config.forbidai || []).slice(0);
		} catch (e) {
			return;
		}
		const b = readJSON(KEY_BACKUP);
		const curPolluted = Array.isArray(cur) && cur.length > MAX_BASELINE;
		const backupPolluted = !!(b && Array.isArray(b.list) && b.list.length > MAX_BASELINE);
		if (!curPolluted && !backupPolluted) return;
		dumpForbidaiSnapshot(b, "heal"); // 复查加固：被清原值留档
		writeJSON(KEY_BACKUP, null);
		writeJSON(KEY_SAMPLE, null);
		try {
			lib.config.forbidai = [];
		} catch (e) {}
		try {
			game.saveConfig("forbidai", []);
		} catch (e) {}
		const msg1 =
			"[将池] ⚠ BUG-001 痊愈：forbidai 已被固化（当前 " + cur.length + " 项 / 备份 " +
			(b && b.list ? b.list.length : 0) + " 项，上限 " + MAX_BASELINE + "）→ 复位为空基线并清备份";
		log(msg1);
		appendSummary(msg1 + "  t=" + new Date().toISOString());
		state.warnings.push(msg1);
	}

	/* ------------------------------------------------------------- 抽样 */
	async function computePlan(original) {
		const st = batch() || {};
		const t0 = st.t0 || Date.now();
		const pin = await pinnedHero();
		const map = packMap();
		const keep = keepSets();
		original = Array.isArray(original) ? original.slice(0) : originalForbidai();

		// 以「原始 forbidai」为准求可用池（否则会把上一批的禁用当成本底的禁用，越滚越小）
		let saved = [];
		try {
			saved = (lib.config.forbidai || []).slice(0);
			lib.config.forbidai = original.slice(0);
		} catch (e) {}
		let all = [];
		try {
			all = game.initCharacterList(false) || [];
		} catch (e) {
			all = [];
		}
		try {
			lib.config.forbidai = saved;
		} catch (e) {}

		const protectedIds = [];
		const ours = [];
		const others = [];
		for (const id of all) {
			const pk = map[id] || "";
			if (pk === TEST_PACK) continue;
			if (keep.ids.has(id) || keep.packs.has(pk)) {
				protectedIds.push(id);
				continue;
			}
			if (pin && id === pin) {
				protectedIds.push(id); // 主视角永不禁用（哪怕它是官方武将）
				continue;
			}
			if (partyCache && partyCache.includes(id)) {
				protectedIds.push(id); // 待测名单成员永不禁用（它们本来就要上场）
				continue;
			}
			if (OUR_PACKS.includes(pk)) ours.push(id);
			else others.push(id);
		}

		const p = pValue();
		const rnd = mulberry32(seedFrom(t0));
		const shuffled = others.slice(0);
		for (let i = shuffled.length - 1; i > 0; i--) {
			const j = Math.floor(rnd() * (i + 1));
			const t = shuffled[i];
			shuffled[i] = shuffled[j];
			shuffled[j] = t;
		}
		// 至少留 1 个官方武将（p=0 也留 1 个：保证「官方交互」样本非空）
		const keepOthers = others.length ? Math.max(1, Math.round(p * others.length)) : 0;
		const banOthers = shuffled.slice(keepOthers);
		const banned = Array.from(new Set(original.concat(banOthers))).sort();

		return {
			t0,
			at: new Date().toISOString(),
			seed: seedFrom(t0),
			p,
			pin: pin || null,
			ourPacks: OUR_PACKS.slice(0),
			counts: {
				all: all.length,
				ours: ours.length,
				others: others.length,
				keepOthers,
				banOthers: banOthers.length,
				protected: protectedIds.length,
				banned: banned.length,
				original: original.length,
			},
			ours,
			keepOthersIds: shuffled.slice(0, keepOthers),
			banOthers,
			protected: protectedIds,
			banned,
		};
	}

	function applyPlan(plan) {
		const before = (() => {
			try {
				return (lib.config.forbidai || []).slice(0);
			} catch (e) {
				return [];
			}
		})();
		let rebuilt = false;
		try {
			lib.config.forbidai = plan.banned.slice(0);
		} catch (e) {}
		try {
			game.saveConfig("forbidai", plan.banned.slice(0));
		} catch (e) {}
		// 池子缓存（_status.characterlist）若已建过就重建；**只在还没开局时**做，避免把已用掉的武将又放回池子
		try {
			let started = 0;
			try {
				started = (game.players || []).length;
			} catch (e) {}
			if (!started && typeof game.initCharacterList === "function") {
				game.initCharacterList();
				rebuilt = true;
			}
		} catch (e) {}
		state.applied = { t0: plan.t0, at: Date.now(), rebuilt, before: before.length, after: plan.banned.length };
		return state.applied;
	}

	function sameList(a, b) {
		if (!Array.isArray(a) || !Array.isArray(b)) return false;
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
		return true;
	}

	async function applyIfNeeded() {
		const st = batch();
		if (!st) return false;
		const t0 = st.t0;
		let plan = readJSON(KEY_SAMPLE);
		const usable = !!(plan && String(plan.t0) === String(t0) && plan.counts && plan.counts.all > 0);
		if (!usable) {
			if (offSwitch()) {
				if (planLogged !== t0) {
					planLogged = t0;
					log("[将池] 已按 _yomi_roster_off=1 关闭加权（本批不改 forbidai）");
				}
				return false;
			}
			// ★ 就绪门（本轮实测教训）：本模块由 index.html 加载，比武将库填充**早** ——
			//   第一版就在这里抽了一份「兵池=0」的空签并落盘 ⇒ 整批等于没加权。
			if (poolSize() <= 0) {
				if (state.waitLogged !== t0) {
					state.waitLogged = t0;
					log("[将池] 武将池尚未加载（可用=0）→ 本 tick 不抽样，稍后自动重试");
				}
				return false;
			}
			const original = originalForbidai();
			if (!Array.isArray(original)) {
				// ★ BUG-001 修复：无基线（无备份/备份污染/当前值超限）→ 本批跳过加权，
				//   绝不落备份、绝不把污染值当原始值（宁可无加权也不固化）
				if (state.noBaseLogged !== t0) {
					state.noBaseLogged = t0;
					const msg2 = "[将池] 无 forbidai 基线（备份缺失或已污染）→ 本批跳过加权（防固化循环）";
					log(msg2);
					appendSummary(msg2 + "  t=" + new Date().toISOString());
				}
				return false;
			}
			plan = await computePlan(original);
			if (!plan.counts.all) return false; // 兜底：空计划绝不落盘
			// ★ 备份只在此刻建：此刻的 forbidai 才是「引擎自己的基线」
			//   （早建会把「还没填充的空数组」当成基线，恢复时反过来抹掉引擎自己的禁将表）
			writeJSON(KEY_BACKUP, { list: original.slice(0), t: Date.now(), t0: t0 });
			writeJSON(KEY_SAMPLE, plan);
			await writePlanFile(plan);
			if (planLogged !== plan.t0) {
				planLogged = plan.t0;
				const c = plan.counts;
				const line =
					"[将池] seed=" + plan.seed + " t0=" + plan.t0 + " p=" + plan.p +
					" 兵池=" + c.all + " 自制=" + c.ours + " 其它=" + c.others +
					" 保留其它=" + c.keepOthers + " 禁用其它=" + c.banOthers +
					" 保护=" + c.protected + " forbidai总=" + c.banned +
					"（原 " + c.original + "）主视角=" + (plan.pin || "?");
				log(line);
				await appendSummary(line + "  t=" + plan.at);
			}
		}
		const cur = (() => {
			try {
				return (lib.config.forbidai || []).slice(0);
			} catch (e) {
				return [];
			}
		})();
		if (!sameList(cur, plan.banned)) {
			const r = applyPlan(plan);
			if (planLogged === plan.t0) {
				log("[将池] 已应用（重建池=" + r.rebuilt + "）：", plan.banned.length, "项");
			}
		}
		state.applied = state.applied || { t0: plan.t0, at: Date.now(), rebuilt: false, before: -1, after: plan.banned.length };
		return true;
	}

	/* ============================ 多人待测（P2） ============================ */
	/** 读名单文件：一行一个 id，`#` 注释，逗号/空白分隔也认；不存在的 id 自动丢弃 */
	async function loadParty() {
		if (partyCache) return partyCache;
		const out = [];
		try {
			const raw = await readText(PARTY_FILE);
			// 武将库可能还没加载完：此时**先信任文件里的 id**（引擎 init 找不到角色会自动早退），
			// 否则首局名单会被过滤成空 → 一个都不入座（实测 2026-10-25 17:52 批）
			let ready = false;
			try {
				ready = !!(lib.character && Object.keys(lib.character).length > 0);
			} catch (e) {}
			for (const line of String(raw).split(/\r?\n/)) {
				const seg = line.split("#")[0].trim();
				if (!seg) continue;
				for (const part of seg.split(/[,，\s]+/)) {
					const id = part.trim();
					if (!id || out.includes(id)) continue;
					if (ready && (!lib.character || !lib.character[id])) continue;
					out.push(id);
				}
			}
		} catch (e) {}
		if (out.length) partyCache = out;
		return out;
	}
	/** 本局/本批上场名单与本批计数（跨整页重载持久） */
	function partyCounts(t0, list) {
		let rec = readSSJSON(KEY_PARTY_SEEN);
		if (!rec || String(rec.t0) !== String(t0)) rec = { t0: t0, counts: {}, addedFor: null };
		rec.counts = rec.counts || {};
		for (const id of list) if (!(id in rec.counts)) rec.counts[id] = 0;
		return rec;
	}
	function shuffleWith(seed, arr) {
		const rnd = mulberry32(seedFrom(seed));
		const a = arr.slice(0);
		for (let i = a.length - 1; i > 0; i--) {
			const j = Math.floor(rnd() * (i + 1));
			const t = a[i];
			a[i] = a[j];
			a[j] = t;
		}
		return a;
	}
	/** 保底轮转选座（幕二 P1-B：**行为零变更**，仅新增覆盖诊断）：
	 *  ① 【原有且保留】s2 = 「倒数第二少」的**不同**出场次数；count ≤ s2 − PARTY_LAG 的武将是保底候补。
	 *  ② 【原有且保留】余下座位按 `rest.sort(出场次数升序, 随机)` 补齐 —— **真正的保底来自这一步**，
	 *     它在任何批次长度下都把最少出场的将顶上来；s2 只是加速器（要「倒数第二少 ≥3」才触发）。
	 *  ③ 【本轮实证】`tools/ai_opt_coverage_sim.mjs` 用与运行时逐字相同的确定性算法离线模拟 20 局 ×200 批：
	 *     **旧规则已 100% 达标**（每将 4~5 次，最小 4），故按确认单 §1-B「能自然覆盖则不新增逻辑」
	 *     **不加配速/改 pin**；仅把 pace / coverageGap / feasible 作为**只读诊断**带出去（不参与选人）。
	 *     MVP 里 azusa_swim 连跑 4 批才中，根因是**每批只有 2 局**（8 席 / 17 将）且 counts 每批重置，
	 *     不是选座规则坏。
	 *  ④ feasible=false ⇒ 欠账总数已超剩余席位，本批无法达标（显式告警，不静默）。 */
	function pickSeats(list, counts, seed, k, opts) {
		const c = id => counts[id] || 0;
		const need = (opts && opts.need) || 0;
		const done = (opts && opts.done) || 0;
		const total = (opts && opts.total) || 0;
		// 原有 s2 保底（一字未改；种子串必须保持 "|forced" 以维持可复盘性）
		const vals = Array.from(new Set(list.map(c))).sort((a, b) => a - b);
		const s2 = vals.length > 1 ? vals[1] : null;
		const s2Forced = s2 === null ? [] : list.filter(id => c(id) <= s2 - PARTY_LAG);
		const forcedOrdered = shuffleWith(seed + "|forced", s2Forced);
		const picked = forcedOrdered.slice(0, k);
		const rest = shuffleWith(seed + "|rest", list.filter(id => !picked.includes(id)));
		rest.sort((a, b) => c(a) - c(b)); // 稳定排序：同次数保持随机序（真·保底）
		while (picked.length < k && rest.length) picked.push(rest.shift());
		// 只读诊断：不参与选人
		const pace = need > 0 && total > 0 ? Math.floor((need * (done + 1)) / total) : null;
		let gap = 0;
		if (need > 0) for (const id of list) gap += Math.max(0, need - c(id));
		const remain = total > 0 ? Math.max(0, total - done) : 0;
		const feasible = need > 0 && total > 0 ? gap <= remain * k : true;
		return {
			picked: picked,
			forced: picked.filter(id => s2Forced.includes(id)),
			forcedAll: forcedOrdered,
			s2: s2,
			vals: vals,
			pace: pace,
			coverageGap: gap,
			feasible: feasible,
		};
	}
	/** 把主视角钉到本局名单第 1 名（写文件 + continue_name + 兜底 key，三处同步） */
	async function applyPartyPin(id) {
		// AB-001 Phase B：A/B 臂期间，名单第 1 名让位给计划 target ——
		//   否则四人轮转会把它写成 _yomi_hero.txt（实测：这一层把主视角改成 mika ⇒ 每局「目标将缺席」）。
		try {
			const abT = await abPlanTarget();
			if (abT) id = abT;
		} catch (e) {}
		if (!id) return false;
		if (state.pinWritten !== id) {
			state.pinWritten = id;
			try {
				await fetch("/writeFile", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ path: HERO_FILE, data: Array.from(new TextEncoder().encode(id)) }),
				});
			} catch (e) {}
		}
		pinCache = id;
		pinTried = true;
		writeLS(KEY_PIN, id);
		try {
			lib.config.continue_name = [id];
		} catch (e) {}
		try {
			game.saveConfig("continue_name", [id]);
		} catch (e) {}
		return true;
	}
	/** 决定本局上场名单（每局只决定一次；跨整页重载按 done 幂等回放） */
	async function prepareParty() {
		const st = batch();
		if (!st) return null;
		const t0 = st.t0;
		const done = st.done || 0;
		let cur = readSSJSON(KEY_PARTY_GAME);
		if (cur && String(cur.t0) === String(t0) && cur.done === done && Array.isArray(cur.list) && cur.list.length) {
			partyQueue = cur.list.slice(1);
			await applyPartyPin(cur.list[0]);
			state.partyAt = cur;
			return cur;
		}
		const list = await loadParty();
		if (!list.length) return null;
		// 注意：这里**不能**用 poolSize()>0 当门 —— 首局往往在武将库填好之前就要定名单，
		// 名单来自我们自己的文件，不必等库；引擎 init 找不到角色会自己早退。
		const rec = partyCounts(t0, list);
		const seed = seedFrom(String(t0) + "|" + done);
		const r = pickSeats(list, rec.counts, seed, PARTY_SEATS, { need: PARTY_NEED, done: done, total: st.total });
		if (!r.picked.length) return null;
		cur = {
			t0: t0,
			done: done,
			list: r.picked,
			forced: r.forced,
			s2: r.s2,
			pace: r.pace, // P1-B：本局配速阈值
			coverageGap: r.coverageGap, // P1-B：欠账总数（未达 PARTY_NEED 的缺口）
			feasible: r.feasible, // P1-B：false = 欠账已超剩余席位（本批无法达标）
			seated: [],
			at: new Date().toISOString(),
		};
		writeSSJSON(KEY_PARTY_GAME, cur);
		writeSSJSON(KEY_PARTY, { t0: t0, list: list, at: cur.at });
		// 计数按「局」幂等：同一 done 无论重载多少次只 +1
		if (rec.addedFor !== done) {
			for (const id of r.picked) rec.counts[id] = (rec.counts[id] || 0) + 1;
			rec.addedFor = done;
			writeSSJSON(KEY_PARTY_SEEN, rec);
		}
		// P1-A：把本局名单记进历史（结算时据此补记缺失局号，防重载竞态丢行）
		try {
			let h = readSSJSON(KEY_PARTY_HISTORY);
			if (!h || String(h.t0) !== String(t0)) h = { t0: t0, rounds: [], flushed: false };
			h.rounds = (h.rounds || []).filter(x => x && x.round !== done + 1);
			h.rounds.push({ round: done + 1, list: r.picked.slice(0) });
			h.rounds.sort((a, b) => a.round - b.round);
			writeSSJSON(KEY_PARTY_HISTORY, h);
		} catch (e) {}
		partyQueue = r.picked.slice(1);
		await applyPartyPin(r.picked[0]);
		state.partyAt = cur;
		const line =
			"[多将] 第 " + (done + 1) + " 局上场：" + r.picked.join(", ") +
			(r.forced.length ? "（保底：" + r.forced.join(", ") + "）" : "") +
			" 累计=" + r.picked.map(id => id.replace("yomi_ba_", "") + ":" + (rec.counts[id] || 0)).join(" ") +
			" 配速=" + r.pace + " 欠账=" + r.coverageGap + "/" + ((st.total - done) * PARTY_SEATS) +
			(r.feasible ? "" : " ⚠️本批覆盖不可达");
		if (!r.feasible) {
			// 静默失效最可怕：欠账已超剩余席位 ⇒ 醒目的玩家可见告警 + 落 roster.log
			const warn =
				"[多将] ⚠️ 覆盖告警：欠账 " + r.coverageGap + " 次 > 剩余席位 " + ((st.total - done) * PARTY_SEATS) +
				" 次 ⇒ 本批无法让每将都达 " + PARTY_NEED + " 局（第 " + (done + 1) + " 局）";
			appendSummary(warn + "  t=" + new Date().toISOString());
			try {
				console.error(warn);
			} catch (e) {}
		}
		log(line);
		// 同时走 console.error：探针只镜像 console.error ⇒ 上场名单会进 run.log，
		// 判定脚本才能统计「每名武将上场多少局」（roster.log 的读改写并发会丢行）
		try {
			console.error(line);
		} catch (e) {}
		appendSummary(line + "  t=" + cur.at);
		return cur;
	}
	/** 只在「选将阶段」允许改人：沿 _status.event 链找 chooseCharacter */
	function inChooseCharacter() {
		try {
			let e = typeof _status !== "undefined" && _status ? _status.event : null;
			for (let i = 0; i < 8 && e; i++) {
				if (e.name === "chooseCharacter") return true;
				e = e.parent || (typeof e.getParent === "function" ? e.getParent() : null);
			}
		} catch (e) {}
		return false;
	}
	/** 强制入座：包一层 Player.prototype.init（门禁：批次态 + 选将阶段 + 非主视角 + 队列有货） */
	function installSeatHook() {
		try {
			const protos = [];
			if (lib.element && lib.element.player && typeof lib.element.player.init === "function") protos.push(lib.element.player);
			if (lib.element && lib.element.Player && lib.element.Player.prototype && typeof lib.element.Player.prototype.init === "function") protos.push(lib.element.Player.prototype);
			for (const proto of protos) {
				if (proto.__yomiPartyHook) continue;
				const orig = proto.init;
				proto.init = function (character, character2) {
					try {
						// 判据不再要求「能沿事件链找到 chooseCharacter」（实测拿不到，钩子因此全程空转），
						// 改用**座位状态**：还没定将（name 为空/unknown）+ 批次在跑 + 队列有货 + 不是主视角。
						const fresh =
							!this.name ||
							/^unknown/i.test(String(this.name)) ||
							this.name === character; // 尚未 $init 过（name 仍是占位）
						// 主公座位**设计上跳过**（`game.rZhu.init` 之后还会 hp+1，换人会打乱身份场数值）——
						// 我们只需要 3 个入座名额，主视角占第 4 个，够用。
						const isZhuSeat = this === game.zhu || this === game.rZhu || this === game.bZhu;
						const ok = partyQueue.length && fresh && this !== game.me && !isZhuSeat && batchActive();
						if (!ok && partyQueue.length && fresh && !isZhuSeat && this !== game.me && !batchActive()) {
							// 只有「本该能塞、却因为批次不在跑而被拒」才值得说一句
							if (state.seatSkipLogged !== true) {
								state.seatSkipLogged = true;
								log("[多将] 入座钩子被拒：批次不在跑（batch=" + batchActive() + "）");
							}
						}
						if (ok) {
							const cur = readSSJSON(KEY_PARTY_GAME);
							let forced = null;
							while (partyQueue.length) {
								const cand = partyQueue.shift();
								if (!cand || !lib.character || !lib.character[cand]) continue;
								let dup = false;
								try {
									dup = (game.players || []).some(p => p && p !== this && (p.name === cand || p.name1 === cand || p.name2 === cand));
								} catch (e) {}
								if (dup) continue;
								forced = cand;
								break;
							}
							if (forced) {
								character = forced;
								character2 = undefined;
								if (cur) {
									cur.seated = cur.seated || [];
									if (!cur.seated.includes(forced)) cur.seated.push(forced);
									writeSSJSON(KEY_PARTY_GAME, cur);
									state.partyAt = cur;
								}
								log("[多将入座] 座位 ← " + forced);
							}
						}
					} catch (e) {}
					return orig.call(this, character, character2);
				};
				proto.__yomiPartyHook = true;
			}
		} catch (e) {}
	}
	/** 换组：把 _yomi_party_b.txt 与 _yomi_party.txt 内容互换（下一批生效） */
	async function swapParty() {
		try {
			const a = await readText(PARTY_FILE);
			const b = await readText("_yomi_party_b.txt");
			if (!b.trim()) return { ok: false, why: "b empty" };
			for (const [path, data] of [[PARTY_FILE, b], ["_yomi_party_b.txt", a]]) {
				await fetch("/writeFile", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ path: path, data: Array.from(new TextEncoder().encode(data)) }),
				});
			}
			partyCache = null;
			log("[多将] 已互换 _yomi_party.txt ↔ _yomi_party_b.txt（下一批生效）");
			return { ok: true };
		} catch (e) {
			return { ok: false, why: String((e && e.message) || e) };
		}
	}

	/* --------------------------------------------------- 主视角守卫（S3） */
	function wrapAutoMatch() {
		try {
			const orig = window.__yomiAutoMatch;
			if (typeof orig !== "function") return false;
			if (orig.__yomiRosterWrapped) return true;
			const wrapped = function () {
				try {
					preflightHero(arguments[0]);
				} catch (e) {}
				return orig.apply(this, arguments);
			};
			wrapped.__yomiRosterWrapped = true;
			window.__yomiAutoMatch = wrapped;
			return true;
		} catch (e) {
			return false;
		}
	}
		/** 主视角钉死：批次进行中把 continue_name 写回 `_yomi_hero.txt` 指定的那个武将。
	 *  为什么不能只靠挂具：挂具 :461 的 readText 一旦失败就**静默回落**到轮换，
	 *  而轮换表 `ourHeroes()` 里全是自制武将 ⇒ 主视角就会漂。这里每 tick 校一次、认为不对就写回。 */
	function ensureContinueName(pin) {
		if (!pin) return false;
		let cur = null;
		try {
			cur = (lib.config.continue_name || [])[0] || null;
		} catch (e) {}
		if (cur === pin) return false;
		try {
			lib.config.continue_name = [pin];
		} catch (e) {}
		try {
			game.saveConfig("continue_name", [pin]);
		} catch (e) {}
		if (state.cnLogged !== pin) {
			state.cnLogged = pin;
			const msg = "[主视角] continue_name 已钉死 = " + pin + "（原 " + (cur || "无") + "）";
			log(msg);
			appendSummary(msg + "  t=" + new Date().toISOString());
		}
		return true;
	}

	/** 首局是残局（页面上本来就有一盘活局，挂具 ensureIngame 会短路把它当第 1 局）
	 *  → 照挂具自己的做法重开：continue_name + directstart + forceRestart + reload。
	 *  只在 done===0、且没在【姐头】切权过程中判断，且本批最多重开 2 次（防死循环）。 */
	function guardFirstGame(pin) {
		const st = batch();
		if (!st || !pin) return false;
		let players = [];
		try {
			players = game.players || [];
		} catch (e) {}
		if (!players.length) return false;
		try {
			if (_status && _status.yomiJietouSwapFrom) return false; // 姐头正在切操作权 → game.me 不可信
		} catch (e) {}
		let hero = null;
		try {
			hero = (game.me && game.me.name) || null;
		} catch (e) {}
		if (!hero || hero === pin) return false;

		// 每局最多重开 1 次（历史上首局需要 2 次，这里按「局」分别计数）
		let rec = readJSON(KEY_RELOAD);
		if (!rec || String(rec.t0) !== String(st.t0)) rec = { t0: st.t0, byDone: {} };
		rec.byDone = rec.byDone || {};
		const gkey = String(st.done || 0);
		rec.n = rec.byDone[gkey] || 0;
		if (rec.n >= 1) {
			if (!rec.gaveUp) {
				rec.gaveUp = true;
				writeJSON(KEY_RELOAD, rec);
				const msg = "[主视角守卫] ⚠️ 本局已重开 " + rec.n + " 次，主视角仍是 " + hero + "（期望 " + pin + "）→ 放弃，请手动回主界面后重开批次";
				log(msg);
				state.warnings.push(msg);
				appendSummary(msg + "  t=" + new Date().toISOString());
			}
			return false;
		}
		rec.n++;
		rec.byDone[gkey] = rec.n;
		writeJSON(KEY_RELOAD, rec);

		try {
			sessionStorage.setItem(KEY_BATCH, JSON.stringify(Object.assign({}, st, { forceRestart: true })));
		} catch (e) {}
		ensureContinueName(pin);
		try {
			localStorage.setItem((lib.configprefix || "") + "directstart", "true");
		} catch (e) {}
		const msg =
			"[主视角守卫] 第 " + ((st.done || 0) + 1) + " 局主视角=" + hero + "（期望 " + pin + "）→ 强制重开（本局第 " + rec.n + " 次）";
		log(msg);
		state.warnings.push(msg);
		appendSummary(msg + "  t=" + new Date().toISOString());
		// 【2026-11-15 [v7-AUTH-F2]】守卫主动重开是「已知重开」，不是丢局：写旗让探针跳过 aborted 残行，
		// 否则残行会占掉 seq=1（probe 的 seq=matchIndex 撞 E_SEQ_CONFLICT 被当幂等跳过），真实首局永不入链。
		try {
			sessionStorage.setItem("_yomi_skip_abort_stub", "1");
		} catch (e) {}
		try {
			game.reload();
		} catch (e) {}
		return true;
	}

/** 开批次时若躺在活残局里 → 预置挂具自己的 forceRestart（ensureIngame:443-444 消费） */
	function preflightHero(count) {
		if (sessionStorage.getItem(KEY_BATCH)) return false; // 已有批次 → 交回挂具续跑
		if (!liveGame()) return false;
		const n = Math.max(1, parseInt(count) || 5);
		const hero = (game.me && game.me.name) || "?";
		try {
			sessionStorage.setItem(KEY_BATCH, JSON.stringify({ total: n, done: 0, t0: Date.now(), forceRestart: true }));
		} catch (e) {
			return false;
		}
		const msg = "[主视角守卫] 开批次时页面在活残局里（主视角=" + hero + "）→ 已置 forceRestart：第 1 局按 " + HERO_FILE + " 重开，不接残局";
		log(msg);
		state.warnings.push(msg);
		appendSummary(msg + "  t=" + new Date().toISOString());
		return true;
	}
	async function checkHero() {
		const st = batch();
		if (!st) return;
		const idx = (st.done || 0) + 1;
		if (heroChecked === idx) return;
		let players = [];
		try {
			players = game.players || [];
		} catch (e) {}
		if (!players.length) return;
		const pin = await pinnedHero();
		if (!pin) return;
		heroChecked = idx;
		let hero = null;
		try {
			hero = (lib.config.continue_name || [])[0] || (game.me && game.me.name) || null;
		} catch (e) {}
		state.hero = { idx, hero, pin };
		// 入座核对：本局名单有 4 名，主视角 1 名 ⇒ 应该还有 3 名在场
		try {
			const cur = readSSJSON(KEY_PARTY_GAME);
			if (cur && Array.isArray(cur.list) && cur.list.length > 1 && String(cur.t0) === String(st.t0) && cur.done === st.done) {
				const want = cur.list.length - 1;
				const seated = (cur.seated || []).length;
				if (seated < want) {
					const msg =
						"[多将] ⚠️ 第 " + idx + " 局只入座 " + seated + "/" + want +
						"（名单 " + cur.list.join(",") + "）—— 选将发生在模块就绪之前？";
					log(msg);
					state.warnings.push(msg);
					appendSummary(msg + "  t=" + new Date().toISOString());
				}
			}
		} catch (e) {}
		if (hero && hero !== pin) {
			const msg = "[主视角守卫] ⚠️ 第 " + idx + " 局主视角=" + hero + "（期望 " + pin + "）—— 本局探针关注面会跟错，判卷请剔除";
			log(msg);
			state.warnings.push(msg);
			appendSummary(msg + "  t=" + new Date().toISOString());
		}
	}

	/* --------------------------------------------------------------- 主循环 */
	let ticking = false;
	/** P1-D 页面侧安全停止：runner 写 `_yomi_stop.flag` ⇒ **只在局间**调 __yomiAutoStop()。
	 *  — 绝不打断当前局（确认单 §1-D）；必须先见过一局真实对局（stopArmed）才允许停，
	 *    避免页面重载的瞬间被误判成「局间」而误停。
	 *  — 读失败（null）一律不动作（G14 教训）。 */
	let stopFlagAt = 0;
	let stopArmed = false;
	async function checkStopFlag() {
		const now = Date.now();
		if (now - stopFlagAt < 3000) return; // 已读，3 秒内不重复读
		stopFlagAt = now;
		const t = await readTextOrNull(STOP_FLAG, 1);
		if (t === null) return; // 读失败：不动作
		if (!String(t).trim()) { stopArmed = false; return; } // 空 = 未请求
		let over = false;
		try {
			over = !!(typeof _status !== "undefined" && _status && _status.over) || !!(ui && ui.continue_game);
		} catch (e) {}
		if (!over || !liveGame()) {
			stopArmed = true; // 对局进行中：记下「曾在对局」，等局间再停
			return;
		}
		if (!stopArmed) return; // 本页还没跑过任何一局 ⇒ 不停
		try {
			if (typeof window.__yomiAutoStop === "function") {
				window.__yomiAutoStop();
				const msg = "[runner] 已按 _yomi_stop.flag 在局间安全停止批次（未打断对局）";
				log(msg);
				console.error(msg); // 镜像进 run.log，判卷可见
				await appendSummary(msg + "  t=" + new Date().toISOString());
			}
		} catch (e) {}
	}
	/** P1-A 结算补记：批次结束后（无并发写手）把 roster.log 缺失的局号补上。
	 *  实时行可能因重载竞态丢失，这一步保证**最终账本完整**；对账按局号去重。 */
	async function flushLedger() {
		const h = readSSJSON(KEY_PARTY_HISTORY);
		if (!h || !Array.isArray(h.rounds) || !h.rounds.length) return;
		if (h.flushed) return; // 已补记过（幂等）
		const raw = await readTextOrNull(SUMMARY);
		if (raw === null) return; // 读不到就一个字不写
		const have = new Set();
		for (const line of String(raw).split(/\r?\n/)) {
			const m = /\[多将\](?:\[补记\])?\s*第\s*(\d+)\s*局上场/.exec(line);
			if (m) have.add(parseInt(m[1], 10));
		}
		const miss = h.rounds.filter(r => r && !have.has(r.round));
		if (!miss.length) {
			h.flushed = true;
			writeSSJSON(KEY_PARTY_HISTORY, h);
			return;
		}
		const stamp = new Date().toISOString();
		for (const r of miss) {
			await appendSummary("[多将][补记] 第 " + r.round + " 局上场：" + r.list.join(", ") + "  t=" + stamp);
		}
		h.flushed = true;
		writeSSJSON(KEY_PARTY_HISTORY, h);
		if (miss.length) console.warn("[将池] 结算补记 " + miss.length + " 个缺失局号 → roster.log");
	}
	async function tick() {
		// ★ 单飞：tick 里有 await（fetch/读写），重入会让「批次已结束时的旧 tick」又去建备份，
		//   与 restore 互相踩 —— 本轮实测刷出 145 条「已恢复」并反复 saveConfig。
		if (ticking) return;
		ticking = true;
		try {
			const st0 = batch();
			const t0 = st0 && st0.t0;
			const active = !!(st0 && st0.total && (st0.done || 0) < st0.total);
			// ★ 单批次守卫：另一个标签页开了更新的批次 ⇒ 本页停手（否则两个批次互相踩、报告还会被清空）
			if (active && t0) {
				const own = readJSON(KEY_OWNER);
				if (own && own.tab !== TAB_ID && Number(own.t0) > Number(t0)) {
					if (!state.stale) {
						state.stale = true;
						const msg =
							"[单批守卫] 另一个标签页在跑更新的批次（t0=" + own.t0 + " > 本页 " + t0 +
							"）→ 本页自动停止，避免双批次互相踩（报告/错误日志也会被清空）。请只留一个标签页。";
						log(msg);
						state.warnings.push(msg);
						appendSummary(msg + "  t=" + new Date().toISOString());
						try {
							if (typeof window.__yomiAutoStop === "function") window.__yomiAutoStop();
						} catch (e) {}
					}
					return;
				}
				state.stale = false;
				writeJSON(KEY_OWNER, { t0: t0, tab: TAB_ID, at: Date.now() });
			}
			if (active) state.sawActive = true;
			if (active) await checkStopFlag(); // P1-D：局间响应 runner 的停止旗
			if (!active) {
				await flushLedger(); // P1-A：批次结束后补记缺失局号（无并发窗口）
				maybeRestore("批次结束/中止");
				healIfNeeded(); // BUG-001：非跑批态下发现固化污染 → 痊愈复位
				return;
			}
			await applyIfNeeded();
			const st1 = batch();
			if (!st1 || String(st1.t0) !== String(t0)) return; // 期间批次换了/停了 → 钉死与守卫都不做
			installSeatHook();
			const cur = await prepareParty(); // ① 决定本局 4 名（保底轮转）
			const st2 = batch();
			if (!st2 || String(st2.t0) !== String(t0)) return;
			const pin = (cur && cur.list && cur.list[0]) || (await pinnedHero());
			ensureContinueName(pin); // ② 主视角钉死（本局名单第 1 名）
			if (guardFirstGame(pin)) return; // ③ 残局/串台 → 重开
			await checkHero();
		} catch (e) {
			state.lastWhy = String((e && e.message) || e);
		} finally {
			ticking = false;
		}
	}

	async function boot() {
		// 【2026-10-27 创作者要求退休】批次 04 验收完成，本模块的三件事
		//   ① AI 池加权（改 forbidai）② 主视角钉死（_yomi_hero.txt）③ 待测四人轮转（_yomi_party.txt）
		//   **都不再需要** ⇒ 整模块 no-op（代码全部保留，将来要恢复只把 RETIRED 改回 false，
		//   并往 `_yomi_hero.txt` / `_yomi_party.txt` 填回目标即可）。
		//   注意：主视角的「钉死」还有一条独立路径 —— 挂具 `_yomi_devtools.js` 自己会读
		//   `_yomi_hero.txt`；那边是封版区不能动，故同时把该文件清空（空内容 ⇒ 挂具回落轮换）。
		if (RETIRED) {
			// ★ 退休前**必须**先恢复一次：本模块上一批可能把「加权后的 forbidai」写进了用户配置，
			//   不恢复就会让「AI 池只剩几十人」永久留在 `noname.config.txt` 里。
			//   maybeRestore 自带保护：无备份 / 备份 <2 分钟 / 别的标签页正在跑批 ⇒ 直接跳过。
			try {
				if (!batchActive()) maybeRestore("模块退休前的最后一次 forbidai 恢复");
			} catch (e) {
				console.warn("[将池] 退休前的恢复失败（不影响对局）", e);
			}
			console.log("[将池] 已退休（RETIRED=true）：不加权 / 不钉主视角 / 不轮转待测名单");
			// 留一个手动口子：万一历史加权仍残留在 `lib.config.forbidai`（备份已被消费的情形），
			// 控制台 `__yomiRosterRestore()` 仍能强制按「空限制」复原一次。
			try {
				window.__yomiRosterRestore = reason => restore(reason || "手动恢复（模块已退休）");
			} catch (e) {}
			return;
		}
		state.booted = true;
		// 立刻装入座钩子：选将可能发生在第一次 tick 之前
		try {
			installSeatHook();
		} catch (e) {}
		// ① 开机即恢复：覆盖「跑完就关机/关标签页」，此时批次状态已消失
		try {
			if (!batchActive()) maybeRestore("开机发现上批未恢复");
		} catch (e) {}
		// ② 主视角守卫：挂具在解析期就定义了 __yomiAutoMatch，尽早包装
		try {
			let n = 0;
			while (!wrapAutoMatch() && n++ < 100) await sleep(100);
		} catch (e) {}
		// ③ 立刻尝试应用一次（抢在选将之前），之后按 TICK_MS 维护
		await tick();
		try {
			setInterval(tick, TICK_MS);
		} catch (e) {}
		log("[将池] 模块已载入：状态 __yomiRosterState()；手动复原 __yomiRosterRestore()");
	}

	/* ------------------------------------------------------------- 对外接口 */
	try {
		window.__yomiRosterState = function () {
			return {
				booted: state.booted,
				active: batchActive(),
				lastWhy: state.lastWhy,
				applied: state.applied,
				restored: state.restored,
				hero: state.hero,
				warnings: state.warnings.slice(0),
				p: pValue(),
				off: offSwitch(),
				keep: readLS(KEY_KEEP) || "",
				stale: state.stale,
				tab: TAB_ID,
				clientPacks: OUR_PACKS.slice(0),
				forbidai: (() => {
					try {
						return (lib.config.forbidai || []).length;
					} catch (e) {
						return -1;
					}
				})(),
			};
		};
		window.__yomiRosterTick = tick;
		/** 一行命令切换「当前要测的武将」：写 _yomi_hero.txt + localStorage 兜底 + continue_name。
		 *  用法：`await __yomiPinHero("yomi_ba_shiroko_terror")` —— 下一批生效。 */
		window.__yomiPinHero = async function (id) {
			const v = String(id || "").trim();
			if (!v) return { ok: false, why: "empty" };
			writeLS(KEY_PIN, v);
			pinCache = v;
			pinTried = true;
			try {
				lib.config.continue_name = [v];
			} catch (e) {}
			try {
				game.saveConfig("continue_name", [v]);
			} catch (e) {}
			let wrote = false;
			try {
				await fetch("/writeFile", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ path: HERO_FILE, data: Array.from(new TextEncoder().encode(v)) }),
				});
				wrote = true;
			} catch (e) {}
			const msg = "[主视角] 已钉死 = " + v + "（写文件=" + wrote + "，continue_name 已同步；下一批生效）";
			log(msg);
			await appendSummary(msg + "  t=" + new Date().toISOString());
			return { ok: true, id: v, wrote };
		};
		window.__yomiRosterRestore = function () {
			return restore("手动");
		};
		window.__yomiPartySwap = swapParty;
		window.__yomiPartyReload = function () {
			partyCache = null;
			return loadParty();
		};
		window.__yomiPartyState = function () {
			return {
				roster: readSSJSON(KEY_PARTY),
				current: readSSJSON(KEY_PARTY_GAME),
				counts: readSSJSON(KEY_PARTY_SEEN),
				queue: partyQueue.slice(0),
				// P1-A 诊断：roster.log 落盘次数 / 待补行数 / 积压丢弃数（对账用）
				summarySeq: summarySeq,
				summaryPending: summaryPending.length,
				summaryDropped: summaryDropped,
			};
		};
		window.__yomiRosterInternals = { computePlan, applyIfNeeded, applyPlan, preflightHero, checkHero, packMap, pinnedHero, loadParty, pickSeats, prepareParty };
	} catch (e) {}

	boot();
})();
