/* ============================================================================
 * 终局探针（MVP 幕一 · 自动博弈 AI-Tune）—— 只读采集，零改动挂具与引擎
 * ============================================================================
 * 依据：《_Docs/方案文档/需求确认单-自动博弈MVP.md》§2-C（2026-11-10 创作者已确认）。
 * 前例：与 _yomi_probe.js / _yomi_roster_tuning.js 同款——独立运行时模块 +
 *       index.html 一行 <script type="module"> 引入；非跑批态全程 no-op。
 *
 * 产出：_yomi_test_logs/endgame.jsonl      每局一条结构化记录（确认单 §2-C 字段）
 *       _yomi_test_logs/endgame_probe.log  本模块运行流水（启动/挂接/写入证据）
 *
 * 采集口径（全部实测核对，不猜）：
 *   · matchIndex = 挂具批次状态 st.done + 1（devtools 用同一口径写报告，devtools:932）
 *   · 批次状态来自 sessionStorage["_yomi_auto_batch"]（devtools:1047 写入）；
 *     done 在**本局结算之后**才自增（devtools:941），故在 gameStart 时读 done+1 无竞态。
 *   · 轮数用 game.roundNumber：每轮开始（含第 1 轮）先自增再触发 roundStart
 *     （noname/library/element/content.ts:4694-4706）；死亡时刻取值即为该玩家的"阵亡轮"。
 *   · 伤害在 damage 事件的 damageEnd 触发点累计（content.ts:12047-12059 派发，数值已定稿），
 *     source → damage_dealt / player → damage_taken；source 缺失不猜归属，记入 nulls。
 *
 * 只读护栏（硬约束）：
 *   · 不改 _status.* / player.storage / lib.* / trigger.num / hp；
 *   · 包装一律原样透传返回值；自身异常全部吞掉，绝不影响对局；
 *   · 非跑批态（无 ?yomiAuto= / 无批次状态）不写任何文件。
 * ==========================================================================*/
import { lib, game, get, ui, _status } from "noname";

(function () {
	"use strict";

	const KEY_BATCH = "_yomi_auto_batch";
	const TLOG = "_yomi_test_logs/";
	// ★ v7.1 SIGNER（S3 第 6/7 步）：endgame.jsonl 只读；唯一写入口 = signer /v1/append。
	//   页面侧已无直写权限（packages/fs 的 /writeFile、/removeFile 均拒绝）。
	const OUT = TLOG + "endgame.jsonl"; // 仅用于日志/诊断，本模块不再写它
	const OPS = TLOG + "endgame_probe.log";
	const SIGNER = "/signer"; // vite 同源代理 → 127.0.0.1:8791（无 CORS）
	const KEY_PIN = "_yomi_signer_pin";

	let booted = false;
	let lastWhy = "";
	let written = 0;
	let nullNoteLogged = 0;

	/* ---------- 开关：与 _yomi_probe.js 同款 ---------- */
	function batch() {
		try {
			const s = sessionStorage.getItem(KEY_BATCH);
			return s ? JSON.parse(s) : null;
		} catch (e) {
			return null;
		}
	}
	function enabled() {
		try {
			const q = location.search;
			if (/[?&]yomiAuto=/.test(q)) return true;
			if (/[?&]yomiEndgameProbe=1\b/.test(q)) return true;
			if (sessionStorage.getItem(KEY_BATCH)) return true;
		} catch (e) {}
		return false;
	}

	/* ---------- IO：/writeFile 读改写兜底（_yomi_probe.js 同款先例）---------- */
	async function readText(name) {
		try {
			const res = await fetch("/readFileAsText?fileName=" + name);
			const j = await res.json();
			if (!j) return null;
			if (!j.success) return ""; // 服务端说没有该文件 = 空内容（首写）
			return typeof j.data === "string" ? j.data : "";
		} catch (e) {
			return null;
		}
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
	async function appendLine(name, line) {
		const old = await readText(name);
		if (old === null) return false; // 读失败绝不覆盖整份文件
		return putText(name, old + line + "\n");
	}
	async function opLog(msg) {
		const line = new Date().toISOString() + " " + msg;
		try {
			if (nullNoteLogged < 100) void appendLine(OPS, line);
		} catch (e) {}
	}

	/* ---------- 本局状态 ---------- */
	let cur = null; // { matchIndex, t0, guid, deaths:Map(player->round), dealt:Map, taken:Map, nulls:Set, startedAt }
	let writtenKeys = null; // Set("t0:matchIndex")，防重复写
	let seenDamageEnd = null; // WeakSet(damage 事件实例)，按实例去重

	/** 局终判据：`_status.over` 之外还要认 ui.continue_game（超时/僵持局 over 可能从未置真） */
	function isOver() {
		try {
			return !!(_status && _status.over) || !!(ui && ui.continue_game);
		} catch (e) {
			return false;
		}
	}

	/* ---------- v7.1 SIGNER：pin 签发 + 签名追加（唯一写入口） ---------- */
	function pinCache() {
		try { return JSON.parse(localStorage.getItem(KEY_PIN) || "null"); } catch (e) { return null; }
	}
	function savePin(o) {
		try { localStorage.setItem(KEY_PIN, JSON.stringify(o)); } catch (e) {}
	}
	async function postJson(path, body) {
		try {
			const res = await fetch(SIGNER + path, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			});
			const j = await res.json();
			return j || { ok: false, code: "E_PARSE" };
		} catch (e) {
			return { ok: false, code: "E_NET", msg: String((e && e.message) || e) };
		}
	}
	/** 取本批 pin（guid+t0 绑定；临近过期则重签）。签发失败返回 null，绝不降级直写。 */
	async function ensurePin(ctx) {
		const c = pinCache();
		const g = ctx && ctx.guid, z = ctx && ctx.t0;
		if (c && c.pin && c.guid === g && c.t0 === z && Date.parse(c.pin.expires_at) > Date.now() + 60000) return c.pin;
		const st = batch() || {};
		const expected = Number(st.total) > 0 ? Number(st.total) : 16;
		const j = await postJson("/v1/pin", {
			batch_id: "B" + (g || "noguid") + "-" + (z || 0),
			guid: g,
			t0: z,
			arm: st.arm || "B",
			// signer 要求非空字符串；非 A/B 批次（不带 -ABPlan）没有这两项，用 "n/a" 占位。
			// ★ 2026-11-14 修：原先传空串 ⇒ signer 报 E_BAD_REQUEST 缺少字段：target ⇒ 整批写不进。
			target: st.target || "n/a",
			plan_sha1: st.plan_sha1 || "n/a",
			expected_rows: expected,
			ttl_sec: 7200,
		});
		if (j && j.ok && j.pin) {
			savePin({ guid: g, t0: z, pin: j.pin });
			return j.pin;
		}
		void opLog("pin 签发失败 " + (j && (j.code + " " + j.msg)));
		return null;
	}
	/* ---------- C/A（2026-11-15 创作者批准）：seq 与 matchIndex 解耦 ----------
	 * 口径：seq =「批次内成功写入签名链的序号」，只用于链完整性；
	 *       matchIndex =「局序号」，继续写进 row，供判定/去重/配对使用。
	 * 基线来源：GET /v1/verify 的 batches[].rows（新语义下恒等于 max(seq)）⇒ 基数 = rows + 1。
	 * 只读护栏：probe 只许 /v1/pin、/v1/append、GET /v1/verify；严禁读写 signed 文件。 */
	const seqBase = new Map(); // batch_id -> 下一个可用 seq（本地计数，避免每次打 verify）
	const seqOwner = new Map(); // "batch#seq" -> { mi, t0 }：本实例亲手写过的行（判「冲突是不是本局」用）
	const seqAttempts = new Map(); // ★ R4：幂等键(guid:t0:matchIndex) -> 上次尝试写入的 seq（判「响应丢失是否已落链」）
	const inflightAt = new Map(); // ★ R5：幂等键 -> 最近一次进入 append 的时刻（并发闩，防同一局被两个 finalize 各写一行）
	/** 待写/已写记录的键：**guid:t0:matchIndex**（对齐 pool_core.mjs:119 的 dedupe 键）。
	 *  只靠 t0:matchIndex 在 t0 缺失（=0）时会把跨批同号局合并 ⇒ 丢局（GLM 中危）。 */
	function pendKey(r) {
		if (!r.t0) void opLog("台账记录缺 t0，键退化为 guid:0:matchIndex（第" + r.matchIndex + "局）");
		return (r.guid || "") + ":" + (r.t0 || 0) + ":" + r.matchIndex;
	}
	const KEY_WRITTEN = "_yomi_endgame_written"; // 跨 reload 的已写台账（键 = guid:t0:matchIndex），防 flush 重复写第二行
	function writtenSet() {
		try { return new Set(JSON.parse(localStorage.getItem(KEY_WRITTEN) || "[]")); } catch (e) { return new Set(); }
	}
	function markWritten(rec) {
		try {
			const arr = JSON.parse(localStorage.getItem(KEY_WRITTEN) || "[]");
			const k = pendKey(rec);
			if (!arr.includes(k)) arr.push(k);
			localStorage.setItem(KEY_WRITTEN, JSON.stringify(arr.slice(-40)));
		} catch (e) {}
	}
	/** 冲突裁判：该 seq 是否就是本局写的。
	 *  内存台账在 reload 后为空 ⇒ 一律按「非本局」处理（安全侧：宁可重写一条也不报成功丢局）。 */
	function isSameGame(batchId, seq, rec) {
		const o = seqOwner.get(batchId + "#" + seq);
		return !!o && o.mi === rec.matchIndex && o.t0 === rec.t0;
	}

	async function getJson(path) {
		try {
			const res = await fetch(SIGNER + path);
			const j = await res.json();
			return j || { ok: false, code: "E_PARSE" };
		} catch (e) {
			return { ok: false, code: "E_NET", msg: String((e && e.message) || e) };
		}
	}
	/** 该批已成功写入的行数；signer 不可达返回 null（不猜，绝不降级直写） */
	async function fetchBatchRows(batchId) {
		const j = await getJson("/v1/verify?batch_id=" + encodeURIComponent(batchId));
		if (!j || !j.ok || !Array.isArray(j.batches)) return null;
		const b = j.batches.find(x => x && x.batch_id === batchId);
		return b ? Number(b.rows) || 0 : 0; // 文件里没有该批行 ⇒ 新签发的批，已写 0 行
	}
	/** 下一个 seq：优先本地计数，无缓存则向 signer 取 rows + 1 */
	async function nextSeq(batchId) {
		if (seqBase.has(batchId)) return seqBase.get(batchId);
		const rows = await fetchBatchRows(batchId);
		if (rows === null) return null;
		seqBase.set(batchId, rows + 1);
		return rows + 1;
	}
	/** A（兜底）：以 signer 的 rows 为权威重置 seq，取不到返回 null */
	async function resyncSeq(batchId, matchIndex, code) {
		const rows = await fetchBatchRows(batchId);
		if (rows === null) {
			void opLog("seq 重同步失败（verify 不可达）第" + matchIndex + "局 " + code);
			return null;
		}
		const next = rows + 1;
		seqBase.set(batchId, next);
		void opLog("seq 重同步：第" + matchIndex + "局 " + code + " ⇒ rows=" + rows + " 下一 seq=" + next);
		return next;
	}
	/** 追加一局：POST /v1/append（seq 由批次已写行数派生，与 matchIndex 解耦） */
	async function appendRecord(rec) {
		const pin = await ensurePin({ guid: rec && rec.guid, t0: rec && rec.t0 });
		if (!pin) return false;
		const batchId = pin.batch_id || "B" + rec.guid + "-" + rec.t0;
		// ★ 2026-11-15 外派 R4 修（同局多行）：seq 与 matchIndex 解耦后「每次重试 seq 都递增」，
		//   响应丢失的重试会被当成新行再写一遍 ⇒ 同一局多行、distinct 虚低。入口先查幂等。
		const wkey = pendKey(rec);
		if (writtenSet().has(wkey)) {
			void opLog("第" + rec.matchIndex + "局 台账命中（已写），跳过 append 幂等");
			return true;
		}
		// ★ 2026-11-15 外派 R5 修：台账只记成功之后，拦不住「在飞」的第二次调用（实测相隔 1–2s）
		const inAt = inflightAt.get(wkey) || 0;
		if (Date.now() - inAt < 8000) {
			void opLog("第" + rec.matchIndex + "局 8s 内已在写（并发闩），跳过重复 append");
			return false;
		}
		inflightAt.set(wkey, Date.now());
		const prevAttempt = seqAttempts.get(wkey);
		if (prevAttempt) {
			const rowsNow = await fetchBatchRows(batchId);
			if (rowsNow !== null && rowsNow >= prevAttempt) {
				void opLog("第" + rec.matchIndex + "局 上次尝试 seq=" + prevAttempt + " 已落链（rows=" + rowsNow + "），判成功不重写");
				markWritten(rec);
				seqAttempts.delete(wkey);
				return true;
			}
		}
		let seq = await nextSeq(batchId);
		if (seq === null) {
			void opLog("seq 基线不可得（verify 不可达），第" + rec.matchIndex + "局转 pending");
			return false;
		}
		for (let attempt = 0; attempt < 2; attempt++) {
			seqAttempts.set(wkey, seq); // ★ R4：先记账再发，响应丢失也能从 rows 反推是否已写
			const j = await postJson("/v1/append", { pin: pin, seq: seq, row: rec });
			if (j && j.ok) {
				const rows = Number(j.counters && j.counters.rows);
				seqBase.set(batchId, (Number.isFinite(rows) ? rows : seq) + 1);
				seqOwner.set(batchId + "#" + seq, { mi: rec.matchIndex, t0: rec.t0 });
				seqAttempts.delete(wkey); // ★ R4：这次真的成功了，清掉尝试账
				markWritten(rec);
				return true;
			}
			const code = (j && j.code) || "E_UNKNOWN";
			if (code === "E_SEQ_CONFLICT") {
				// ★ R4：响应丢失最常见形态 —— 上次用同一 seq 写成功但没收到 ok。
				//   单写者批次内，rows >= 本记录上次尝试的 seq ⇒ 那一行就是我们写的，判成功、绝不重写。
				if (prevAttempt && seq === seqAttempts.get(wkey)) {
					const rowsLost = await fetchBatchRows(batchId);
					if (rowsLost !== null && rowsLost >= seq) {
						void opLog("第" + rec.matchIndex + "局 seq=" + seq + " 冲突且为本记录上次尝试（rows=" + rowsLost + "）⇒ 判已落链，不重写");
						seqOwner.set(batchId + "#" + seq, { mi: rec.matchIndex, t0: rec.t0 });
						seqAttempts.delete(wkey);
						markWritten(rec);
						return true;
					}
				}
				// ★ seq 已写 ≠ 同局已写（GLM 中危）：必须确认占位者是不是本局，否则不得报成功
				if (isSameGame(batchId, seq, rec)) {
					void opLog("第" + rec.matchIndex + "局 seq=" + seq + " 已由本局写入（幂等跳过）");
					return true;
				}
				if (attempt > 0) {
					void opLog("第" + rec.matchIndex + "局 seq=" + seq + " 仍冲突且非本局，转 pending（不报成功）");
					return false;
				}
				const next = await resyncSeq(batchId, rec.matchIndex, code);
				if (next === null) return false;
				seq = next;
				continue;
			}
			if (attempt === 0 && code === "E_SEQ_GAP") {
				const next = await resyncSeq(batchId, rec.matchIndex, code);
				if (next === null) return false;
				seq = next;
				continue;
			}
			void opLog("append 失败 第" + rec.matchIndex + "局 " + (j && (j.code + " " + j.msg)));
			return false;
		}
		return false;
	}
	/* ---------- 卸载暂存（localStorage）----------
	 * 为什么不用 sendBeacon：/writeFile 是**整文件覆盖**，本文件已 100KB+，
	 * 而 beacon 负载上限约 64KB ⇒ 载不动；回落 fetch 在卸载瞬间必被取消。
	 * 所以卸载时**同步**写 localStorage（无大小限制、跨 reload 存活），
	 * 下次页面加载（gameStart / boot）时按 t0:matchIndex 去重补写。 */
	const KEY_PENDING = "_yomi_endgame_pending";
	function pushPending(rec) {
		try {
			const arr = JSON.parse(localStorage.getItem(KEY_PENDING) || "[]");
			arr.push(rec);
			localStorage.setItem(KEY_PENDING, JSON.stringify(arr.slice(-20)));
			return true;
		} catch (e) {
			return false;
		}
	}
	function takePending() {
		try {
			const s = localStorage.getItem(KEY_PENDING);
			if (!s) return [];
			localStorage.removeItem(KEY_PENDING);
			const arr = JSON.parse(s);
			return Array.isArray(arr) ? arr : [];
		} catch (e) {
			return [];
		}
	}
	function restorePending(arr) {
		try {
			const cur = JSON.parse(localStorage.getItem(KEY_PENDING) || "[]");
			localStorage.setItem(KEY_PENDING, JSON.stringify(arr.concat(cur).slice(-20)));
		} catch (e) {}
	}
	/** 补写前去重：同一局（t0:matchIndex）可能被多次 push（今日实盘见 4 局 → 8 份）
	 *  ⇒ 不去重会让新 seq 逻辑把同一局写成多行（链上 seq 连续但 distinct 局数 < expected_rows）。
	 *  口径同 pool_core.dedupe：完成局优先；同类取后出现者。 */
	function dedupePending(arr) {
		const byKey = new Map();
		const keep = []; // 缺 matchIndex / 形状不对的记录：**不许静默丢**（GLM 低危）⇒ 原样保留 + 日志
		for (const r of arr) {
			if (!r || r.matchIndex === undefined) {
				if (r) {
					keep.push(r);
					void opLog("pending 记录缺 matchIndex，原样保留待人工核查");
				}
				continue;
			}
			const k = pendKey(r);
			const prev = byKey.get(k);
			if (!prev) byKey.set(k, r);
			else if (prev.aborted === true && r.aborted !== true) byKey.set(k, r);
			else if ((prev.aborted === true) === (r.aborted === true)) byKey.set(k, r);
		}
		return [...byKey.values(), ...keep];
	}
	/** 补写暂存记录：逐条走 signer append（seq 冲突即幂等）；失败原样放回下局再试 */
	async function flushPending() {
		const done = writtenSet();
		const arr = dedupePending(takePending()).filter(r => {
			const k = pendKey(r);
			if (done.has(k)) {
				void opLog("pending 第" + r.matchIndex + "局已在签名链内（跨 reload 台账命中，跳过）");
				return false;
			}
			return true;
		});
		if (!arr.length) return;
		let okN = 0;
		const failed = [];
		for (const r of arr) {
			// ★ 2026-11-15 外派 R3 修：matchIndex 缺失的记录**不进链**。
			//   进链 = 一条无 matchIndex 的签名行 ⇒ 该批 distinct < expected ⇒ seal 恒判 incomplete、整批连坐。
			//   口径与 dedupePending 一致（r.matchIndex === undefined）；留在 pending 等人工核查。
			if (!r || r.matchIndex === undefined) {
				failed.push(r);
				void opLog("pending 缺 matchIndex 的记录跳过 append（留待人工核查，t0=" + ((r && r.t0) || 0) + "）");
				continue;
			}
			const ok = await appendRecord(r);
			if (ok) okN++;
			else failed.push(r);
		}
		if (failed.length) restorePending(failed);
		void opLog("pending 补写 " + okN + " 条" + (failed.length ? "，失败保留 " + failed.length + " 条" : "（全部幂等）"));
	}

	/** P2 触发率：载体技判定（只认 nopop/sub/charlotte；**不碰 silent** ——
	 *  项目护栏会给 yomi_ + trigger + forced 自动补 silent，用 silent 过滤会误杀真技能） */
	function isCarrierSkill(sid) {
		try {
			const info = lib && lib.skill ? lib.skill[sid] : null;
			if (!info) return false;
			return !!(info.nopop || info.sub || info.charlotte);
		} catch (e) {
			return false;
		}
	}
	/** P2 尾批：该武将是否具备主动技（运行时读 lib.skill[*].enable）
	 *  返回 true/false；读不到信息返回 null（C2：不猜） */
	function hasActiveSkillOf(p) {
		try {
			const list = (p && Array.isArray(p.skills)) ? p.skills : null;
			if (!list || !list.length) return null;
			const lib_skill = lib && lib.skill ? lib.skill : null;
			if (!lib_skill) return null;
			for (const sid of list) {
				const info = lib_skill[sid];
				if (info && info.enable) return true;
			}
			return false;
		} catch (e) {
			return null;
		}
	}
	function countSkill(pid, sid) {
		if (!cur || !pid || !sid) return;
		let m = cur.skillUse.get(pid);
		if (!m) {
			m = new Map();
			cur.skillUse.set(pid, m);
		}
		m.set(sid, (m.get(sid) || 0) + 1);
	}
	function matchKey(c) {
		return String(c.t0) + ":" + String(c.matchIndex);
	}

	/* ---------- Hook ---------- */
	function install() {
		if (booted) return true;
		if (!lib || !lib.element || !lib.element.GameEvent || !game) {
			lastWhy = JSON.stringify({
				lib: !!lib,
				GameEvent: !!(lib && lib.element && lib.element.GameEvent),
				game: !!game,
			});
			return false;
		}
		booted = true;

		try {
			const GE = lib.element.GameEvent;
			if (typeof GE.prototype.trigger === "function" && !GE.prototype.__yomiEndProbeT) {
				GE.prototype.__yomiEndProbeT = true;
				const origT = GE.prototype.trigger;
				GE.prototype.trigger = function (name) {
					const ret = origT.call(this, name); // 三态原样透传，绝不吞
					try {
						if (name === "gameStart") snapStart(this);
						else if (name === "damageEnd" && cur && this && this.name === "damage") snapDamage(this);
						else if ((name === "dieAfter" || name === "die") && cur && this && this.player) snapDeath(this.player);
					} catch (e) {}
					return ret;
				};
			}
			// P2 触发率：技能使用计数（照 _yomi_probe.js 的 useSkill 范式；只用返回值，不改行为）
			try {
				const PP = lib.element && lib.element.Player && lib.element.Player.prototype;
				if (PP && typeof PP.useSkill === "function" && !PP.__yomiEndProbeUS) {
					PP.__yomiEndProbeUS = true;
					const origUS = PP.useSkill;
					PP.useSkill = function () {
						const ret = origUS.apply(this, arguments);
						try {
							const sid = ret && ret.skill;
							if (sid) countSkill(this.name, String(sid));
						} catch (e) {}
						return ret;
					};
				}
			} catch (e) {}
		} catch (e) {
			lastWhy = "hook-trigger:" + String((e && e.message) || e);
			booted = false;
			return false;
		}

		// 每秒检查终局：_status.over 置真即快照写盘（确认单 §2-C）
		setInterval(() => {
			try {
				if (cur && isOver()) void finalize();
			} catch (e) {}
		}, 300);

		// 页面收尾：over 已置但还没写成 → 立刻暂存，防丢末局
		// 未 over 就被卸载（超时/僵持/手动关页）→ 记一条 aborted，绝不静默丢局
		const flushAll = allowAborted => {
			try {
				if (!cur) return;
				const key = matchKey(cur);
				if (writtenKeys && writtenKeys.has(key)) return;
				const over = isOver();
				if (!over && !allowAborted) return;
				// 【2026-11-15 [v7-AUTH-F2]】守卫主动重开 ⇒ 已知重开，跳过 aborted 残行（否则占掉 seq=1）
				if (!over) {
					try {
						if (sessionStorage.getItem("_yomi_skip_abort_stub") === "1") {
							sessionStorage.removeItem("_yomi_skip_abort_stub");
							void opLog("守卫重开：按 _yomi_skip_abort_stub 跳过 aborted 残行（第" + cur.matchIndex + "局）");
							return;
						}
					} catch (e) {}
				}
				const rec = buildRecord({ aborted: !over });
				if (!rec) return;
				// 卸载时 fetch 必被取消；beacon 又载不动整文件覆盖负载 ⇒ 同步写 localStorage，下次加载补写
				if (pushPending(rec)) {
					void opLog("pending 暂存 第" + rec.matchIndex + "局 aborted=" + rec.aborted + "（卸载兜底，下次加载补写）");
					return;
				}
				void finalize(rec); // localStorage 不可用时的最后兜底
			} catch (e) {}
		};
		// pagehide 不可取消 ⇒ 允许 aborted；beforeunload 可被用户取消 ⇒ 只救 over 局
		window.addEventListener("pagehide", () => flushAll(true));
		window.addEventListener("beforeunload", () => flushAll(false));
		// 上一局卸载时暂存的记录：本页一挂上就补写（幂等去重）
		// ★ REF-0039 ④(2026-11-14)：脱 enabled() 门控 —— 停止态下 stop_guard 把读拦成 null 会让
		//   上一局 pagehide 暂存的记录永不补写（挂起即丢失）。flushPending 只 read + append
		//   endgame.jsonl，不建 cur、不开局，故无条件补写安全（有真实暂存才动作）。
		if (localStorage.getItem(KEY_PENDING)) void flushPending();
		// 【2026-11-15 [v7-AUTH-F2]】清陈旧跳过旗：旧页若没跑 pagehide（崩溃/强杀）旗会残留，
		// 残留会误吞下一次真 aborted ⇒ 丢局。重开已经发生，旗到此使命结束。
		try {
			sessionStorage.removeItem("_yomi_skip_abort_stub");
		} catch (e) {}
		return true;
	}

	/* gameStart：锚定本局 matchIndex（= st.done + 1，done 本局结算后才自增 ⇒ 无竞态） */
	function snapStart() {
		if (!enabled()) return;
		const st = batch();
		if (!st) return; // 非跑批态：手动对局不采集（确认单：非跑批态全程 no-op）
		if (!cur) seenDamageEnd = new WeakSet();
		cur = {
			matchIndex: (st.done || 0) + 1,
			t0: st.t0 || null,
			guid: st.guid || null,
			deaths: new Map(),
			dealt: new Map(),
			taken: new Map(),
			skillUse: new Map(), // P2 触发率：pid → Map(skillId → n)（含载体，输出时分流）
			nulls: new Set(),
			startedAt: Date.now(),
			// 开局完整 roster：终局时 game.players 已移除阵亡者，行数据从这份快照合并补齐
			roster: (game.players || []).map(p => ({ p: p })),
		};
		// 先补写上一局卸载时暂存的记录，再预读 endgame.jsonl（预读让 over 时只需一次写）
		void flushPending(); // v7.1：无整文件预读（写入口已换成 signer）
		if (!cur.roster.length) cur.nulls.add("roster_empty_at_start");
		void opLog(
			"gameStart 第" + cur.matchIndex + "局 人数=" + cur.roster.length + " t0=" + cur.t0 + " guid=" + (cur.guid || "-")
		);
	}

	function snapDamage(evt) {
		try {
			if (seenDamageEnd && seenDamageEnd.has(evt)) return; // per-实例去重
			if (seenDamageEnd) seenDamageEnd.add(evt);
			const num = typeof evt.num === "number" && isFinite(evt.num) ? Math.max(0, evt.num) : null;
			if (num == null) cur.nulls.add("damage_num_null");
			const dst = evt.player && evt.player.name;
			const srcs = Array.isArray(evt.source) ? evt.source : evt.source ? [evt.source] : [];
			if (dst) cur.taken.set(dst, (cur.taken.get(dst) || 0) + (num || 0));
			for (const s of srcs) {
				if (s && s.name) cur.dealt.set(s.name, (cur.dealt.get(s.name) || 0) + (num || 0));
			}
			if (!srcs.length) cur.nulls.add("damage_source_null");
		} catch (e) {}
	}

	function snapDeath(p) {
		try {
			if (!cur.deaths.has(p)) {
				const r = typeof game.roundNumber === "number" && game.roundNumber > 0 ? game.roundNumber : null;
				if (r == null) cur.nulls.add("death_round_unknown");
				cur.deaths.set(p, r);
			}
		} catch (e) {}
	}

	/* 从 cur 构建终局记录（构建失败返回 null 并在 nulls 标注；不写盘） */
	function buildRecord(opts) {
		if (!cur) return null;
		const aborted = !!(opts && opts.aborted);
		try {
			let round = null;
			try {
				round = typeof game.roundNumber === "number" && game.roundNumber > 0 ? game.roundNumber : 1;
			} catch (e) {}
			const entries = cur.roster && cur.roster.length
				? cur.roster
				: (game.players || []).map(p => ({ p: p }));
			const players = entries.map(e => {
				const p = e.p;
				let alive = true;
				try {
					alive = typeof p.isDead === "function" ? !p.isDead() : p.hp > 0;
				} catch (e) {}
				let aliveRound = null;
				if (alive) aliveRound = round;
				else {
					aliveRound = cur.deaths.has(p) ? cur.deaths.get(p) : null;
					if (aliveRound == null) cur.nulls.add("alive_round_null");
				}
				let dealt = cur.dealt.has(p.name) ? cur.dealt.get(p.name) : 0;
				let taken = cur.taken.has(p.name) ? cur.taken.get(p.name) : 0;
				const heroes = [...new Set([p.name1, p.name2, p.name].filter(Boolean))];
				let identity = null;
				try {
					identity = p.identity || null;
				} catch (e) {}
				if (!heroes.length) cur.nulls.add("heroes_null");
				return {
					id: p.name || null,
					alive: alive,
					alive_round: aliveRound,
					damage_dealt: dealt,
					damage_taken: taken,
					heroes: heroes,
					identity: identity,
					// P2 尾批：该将是否具备主动技（board 据此把纯被动武将直接判「非bug（纯被动）」）
					has_active_skill: hasActiveSkillOf(p),
				};
			});
			// 未 over 的局（超时/僵持/关页）不认胜方：全活 ≠ 赢，绝不用 alive 冒充 winnerSide
			const winnerSide = aborted ? [] : players.filter(x => x.alive);
			if (!winnerSide.length) cur.nulls.add("winner_side_empty");
			if (aborted) cur.nulls.add("aborted_not_over");
			// P2 触发率：按玩家分组；raw 全量，filtered 剔载体（nopop/sub/charlotte）
			const skillCounts = {};
			const skillCountsRaw = {};
			try {
				for (const e of entries) {
					const pid = e.p && e.p.name;
					if (!pid) continue;
					const m = cur.skillUse.get(pid);
					if (!m || !m.size) continue;
					const raw = {};
					const filt = {};
					for (const [sid, cnt] of m) {
						raw[sid] = cnt;
						if (!isCarrierSkill(sid)) filt[sid] = cnt;
					}
					if (Object.keys(raw).length) skillCountsRaw[pid] = raw;
					if (Object.keys(filt).length) skillCounts[pid] = filt;
				}
				if (!Object.keys(skillCountsRaw).length) cur.nulls.add("skill_use_counts_null");
			} catch (e) {
				cur.nulls.add("skill_counts_failed:" + String((e && e.message) || e));
			}
			const nulls = Array.from(cur.nulls);
			return {
				t: Date.now(),
				t0: cur.t0,
				matchIndex: cur.matchIndex,
				guid: cur.guid,
				// C3（幕二 P1）：「已有 guid 就保持」，另加 batchGuid 别名，便于 runner 按 guid 收批
				batchGuid: cur.guid,
				mode: (lib.config && lib.config.mode) || null,
				round: round,
				// 未 over 就被卸载（超时/僵持/手动关页）：如实标记，绝不静默丢局
				aborted: aborted,
				winnerSide: winnerSide.map(x => ({ id: x.id, identity: x.identity, heroes: x.heroes })),
				players: players,
				// C2：拿不到的字段显式 null + 原因清单（nulls 为 MVP 既有字段名；
				//      battle_stats 的 fieldGap 由 ai_opt_stats.mjs:143 从 nulls 派生，此处不设同义双名）
				// P2 尾批：具备主动技的武将名单（便于 board/stats 直接取用）
				active_skill_heroes: (() => {
					const out = [];
					for (const pl of players) if (pl && pl.id && pl.has_active_skill === true) out.push(pl.id);
					return out;
				})(),
				skill_use_counts: skillCounts,
				skill_use_counts_raw: skillCountsRaw,
				nulls: nulls,
			};
		} catch (e) {
			cur.nulls.add("record_build_failed:" + String((e && e.message) || e));
			return null;
		}
	}

	/* 快照终局记录并追加到 endgame.jsonl（走预读缓存：over 时只需一次写，重载窗口更短） */
	async function finalize(prebuilt) {
		if (!cur) return;
		const key = matchKey(cur);
		if (writtenKeys && writtenKeys.has(key)) return;
		writtenKeys = writtenKeys || new Set();
		const rec = prebuilt || buildRecord();
		const ok = rec ? await appendRecord(rec) : false; // v7.1：rec 原样进签名行
		if (rec && ok) {
			writtenKeys.add(key);
			written++;
			void opLog(
				"endgame 第" + rec.matchIndex + "局 round=" + rec.round + " 胜方存活=" + rec.winnerSide.map(x => x.id).join(",") +
				" nulls=" + (rec.nulls.length ? rec.nulls.join("|") : "无")
			);
		} else if (rec) {
			// 写失败保留 cur 下轮重试（writtenKeys 未记 ⇒ 不丢）
			void opLog("endgame 写盘失败，下秒重试 第" + rec.matchIndex + "局");
		} else {
			void opLog("endgame 记录构建失败（nulls 已标注）");
			cur = null; // 构建失败不无限重试
		}
	}
	/* 控制接口 */
	try {
		window.__yomiEndgameProbeState = () => ({
			booted: booted,
			why: lastWhy,
			cur: cur
				? { matchIndex: cur.matchIndex, t0: cur.t0, guid: cur.guid, nulls: Array.from(cur.nulls) }
				: null,
			written: written,
			enabled: enabled(),
		});
		window.__yomiEndgameProbeFinalize = finalize;
		/* ★ 2026-11-16「超时缺行」止血：devtools 判定 timeout/stagnant 时，先经这里落一条 aborted 残行
		 * 再重开下一局。复用的就是 flushAll 的同一写行路径（buildRecord({aborted:true}) + finalize
		 * ⇒ signer /v1/append），不新造写通道、不绕 probe、不直写文件。
		 * 返回 true=已进签名链（或台账命中）；false=无 cur / 构建失败 / 链不可达（调用方必须打日志）。 */
		window.__yomiEndgameProbeAbort = async function (reason) {
			try {
				if (!cur) return "no-cur";
				const key = matchKey(cur);
				// 已有行（探针 300ms 周期已按「终局」结算，如 ui.continue_game 出现）⇒ 不重复写，
				// 但必须回一个「已存在」状态：那种行的 aborted 可能是 false，不能谎报成我们写的残行。
				const had = !!(writtenKeys && writtenKeys.has(key));
				const rec = buildRecord({ aborted: true });
				if (!rec) return "failed";
				rec.abortedReason = String(reason || "timeout");
				if (had) {
					void opLog("abort 残行 第" + rec.matchIndex + "局：链上已有该局（探针已按终局结算）⇒ 不重复写");
					return "exists";
				}
				await finalize(rec);
				if (writtenKeys && writtenKeys.has(key)) {
					void opLog("abort 残行 第" + rec.matchIndex + "局 reason=" + rec.abortedReason + " 写盘=成功");
					return "written";
				}
				// 并发：探针 300ms 周期的 finalize 可能正在写同一局（appendRecord 有 8s 并发阀）——
				// 那不是「链不可达」，必须单独报，不谎报成失败。
				const inAt = inflightAt.get(pendKey(rec)) || 0;
				if (Date.now() - inAt < 8000) {
					void opLog("abort 残行 第" + rec.matchIndex + "局：探针并发写中（8s 阀内）⇒ 本局由探针落行");
					return "inflight";
				}
				void opLog("abort 残行 第" + rec.matchIndex + "局 reason=" + rec.abortedReason + " 写盘=失败");
				return "failed";
			} catch (e) {
				lastWhy = "abort-stub:" + String((e && e.message) || e);
				return "failed";
			}
		};
	} catch (e) {}

	/* 等引擎就绪再挂（_yomi_probe.js 同款节奏） */
	let tries = 0;
	(function boot() {
		if (install()) {
			// 挂钩结果必须落文件：否则「没装上 / 没触发 / 没写」三态无法区分
			if (enabled()) void opLog("probe boot hooked=1 tries=" + tries);
			return;
		}
		if (++tries > 240) {
			if (enabled()) void opLog("probe boot FAILED tries=" + tries + " why=" + lastWhy);
			return;
		}
		setTimeout(boot, 500);
	})();
	console.log("[终局探针] 模块已载入；状态 __yomiEndgameProbeState()");
})();
