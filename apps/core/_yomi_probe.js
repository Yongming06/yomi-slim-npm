/* ============================================================================
 * 探针通道（只读）—— 自动跑局 + AI 判卷的证据流
 * ============================================================================
 * 产物：_yomi_test_logs/run-<批次t0>.log   每批一份，永不覆盖
 *       _yomi_test_logs/run.log           最近一批的副本（过滤脚本固定入口）
 * 过滤：node _Scripts/yomi_filter_log.mjs
 * 判卷：_Docs/AI判卷提示词.md
 *
 * ── 为什么是独立文件，而不是写进 _yomi_devtools.js ──
 *   文件写工具对该挂具是硬拒（封版区），本模块因此**零改动**挂具：
 *   批次身份直接读挂具写下的 sessionStorage["_yomi_auto_batch"] = {total,done,t0}
 *   （写入点 _yomi_devtools.js:1047），不需要在挂具里加任何调用点。
 *
 * ── 设计依据（全部实测，改前请先读）──
 *   · /writeFile 是**整文件覆盖**且自动建目录（packages/fs/src/index.ts:120-131、:127）；
 *     「追加」全靠页面侧读改写，queue 只在本页串行、跨标签页无锁
 *     → 每批新文件名 + 只开一个标签页 + 缓冲合并写（逐行写会退化成 O(n²)）
 *   · .cmd 的 `> "%ERRLOG%" echo.` 不可靠（旧标签页把全量写回）→ 本通道不依赖任何截断
 *   · GameEvent.prototype.trigger(name) 同步返回（gameEvent.ts:462），三态：
 *       _status.video → undefined（:463-465）；无候选 → null（:655-657）；
 *       有候选 → arrangeTrigger，带 .triggername / .doingList（:632-643）
 *     包装器必须原样透传三态，绝不能假定非空。
 *   · doingList 只是**候选队列**，还要过 lib.filter.filterTrigger（content.ts:4026）才执行；
 *     「真触发」的唯一锚点是 game.createTrigger（定义 game/index.js:5996，调用点 content.ts:4067）。
 *   · damageBegin1-4 / damageEnd 的派发点：content.ts:12047-12059（`this` 即 damage 事件）。
 *   · Player.prototype.useSkill 同步返回 useSkill 事件，事件上有 .skill（player.js:7781-7791）。
 *
 * ── 只读护栏（硬约束）──
 *   不改 _status.* / player.storage / lib.* / trigger.num / player.hp；
 *   不 await 任何事件；hook 原样 return 原值；探针自身异常一律吞掉，绝不影响对局。
 * ==========================================================================*/
// ⚠️ 必须走 import：library/index.js:14968-14972 只在 lib.config.dev 为真时才挂 window.lib，
// 所以 `window.lib` 在正常环境里是 undefined（实机踩过：booted 恒为 false）。
// 与 _yomi_devtools.js:3 同款取法（import map 别名 "noname"）。
import { lib, game, get, ui } from "noname";

(function () {
	"use strict";

	const TLOGDIR = "_yomi_test_logs/";
	const KEY_BATCH = "_yomi_auto_batch"; // 挂具的批次状态（devtools:1047 写入）
	const KEY_RUN = "_yomi_probe_run"; // 本页的 run 归属（跨整页重载存活）

	/** 关注清单：首批覆盖静态检查存疑的技能（BA） */
	const FOCUS = [
		"yomi_ba_xingzhui",
		"yomi_ba_xingzhui2",
		"yomi_ba_xingzhui2_power",
		"yomi_ba_huanxing2",
		"yomi_ba_dadiao",
		"yomi_ba_dadiao_buff",
	];
	/** 数值时机白名单（见文件头：content.ts:12047-12059） */
	const HOOKS = { damageBegin1: 1, damageBegin2: 1, damageBegin3: 1, damageEnd: 1 };
	/* 2026-10-26 AI 值校准探针：回合末看「手里还有哪些被关注的牌没打出去」。
	 * 目的：order 偏低的牌会出现「明明有、整回合没用」；这条只记录现状，不参与任何判定。 */
	const HAND_WATCH = [
		"yomi_huanhunxianyao", "yomi_tanlan", "yomi_zheshe", "yomi_taoyuanjieyi2", "yomi_shoupai_mosha",
		"yomi_huanyu_xiaodian", "yomi_huixing", "yomi_kuangzhanshizhihun", "yomi_fengyin", "yomi_bianfu",
		"yomi_mingsha_xianjing", "yomi_huoyunche", "yomi_dangtou_banghe", "yomi_huogong3", "yomi_monengbao",
		"yomi_shouhuzhe_liliang",
	];
	const HAND_CAP = 240;
	let handLogged = 0;

	let runName = null;
	let buf = [];
	let timer = null;
	let wide = false;
	let errCount = 0;
	let booted = false;
	let lastWhy = ""; // 挂钩失败时记下是哪一环没就绪（对应 __yomiProbeState().why）

	/* ---------- 开关 ---------- */
	function enabled() {
		try {
			const q = location.search;
			if (/[?&]yomiProbe=1\b/.test(q)) return true;
			if (/[?&]yomiAuto=/.test(q)) return true;
			if (localStorage.getItem("_yomi_probe_force") === "1") return true;
			if (sessionStorage.getItem(KEY_BATCH)) return true;
		} catch (e) {}
		return false;
	}
	/* ---------- 动态关注：主视角武将的全部技能（换武将不用改代码）----------
	 * 教训：FOCUS 写死时，固定主视角为莉音 + FOCUS 全是未花技能 ⇒ 永远 0 命中；
	 * 而建文件是懒创建 ⇒ 连日志文件都不出现（静默失效）。两头都修。
	 */
	/* P2：多人待测名单（由 _yomi_roster_tuning.js 写进 sessionStorage）。
	 *  只关注**在场**的名单成员 —— 未上场的成员关注了也只会把日志撑大。 */
	let partyCache = { t: 0, list: [] };
	function partyIds() {
		const now = Date.now();
		if (now - partyCache.t < 2000) return partyCache.list;
		const out = [];
		try {
			const cur = JSON.parse(sessionStorage.getItem("_yomi_party_current") || "null");
			if (cur && Array.isArray(cur.list)) out.push(...cur.list);
			const ros = JSON.parse(sessionStorage.getItem("_yomi_party_roster") || "null");
			if (ros && Array.isArray(ros.list)) for (const id of ros.list) if (!out.includes(id)) out.push(id);
		} catch (e) {}
		partyCache = { t: now, list: out };
		return out;
	}

	let dynCache = { t: 0, key: null, set: [] };
	function dynamicFocus() {
		try {
			const me = typeof game !== "undefined" && game && game.me ? game.me : null;
			// ⚠️ 主键必须用**固定主视角**（continue_name），不能用活的 game.me：
			//   【姐头】会 game.swapPlayer 切操作权，game.me 随之变成别人
			//   （实机 20 局里因此采到了别人的 yomi_mingku_watch 66 次）。
			const conf = (lib && lib.config && (lib.config.continue_name || [])[0]) || null;
			const cid = conf || (me ? me.name : null);
			const now = Date.now();
			// 缓存键要含「在场武将」，否则 2 秒内会拿旧关注面判 wanted()
			let liveKey = "";
			try {
				liveKey = (game.players || []).map(p => (p && p.name) || "?").join(",");
			} catch (e) {}
			if (dynCache.key === cid + "|" + liveKey && now - dynCache.t < 2000) return dynCache.set;
			const set = [];
			if (me && Array.isArray(me.skills)) set.push(...me.skills);
			if (cid) {
				try {
					for (const pk of Object.keys(lib.characterPack || {})) {
						const c = lib.characterPack[pk] && lib.characterPack[pk].character && lib.characterPack[pk].character[cid];
						if (c && Array.isArray(c.skills)) {
							set.push(...c.skills);
							break;
						}
					}
				} catch (e) {}
			}
			// P2：把「在场且属于本批名单」的武将技能并入关注面（多人待测）
			try {
				const party = partyIds();
				if (party.length) {
					for (const p of game.players || []) {
						if (!p) continue;
						const names = [p.name, p.name1, p.name2].filter(Boolean);
						if (!names.some(x => party.includes(x))) continue;
						if (Array.isArray(p.skills)) set.push(...p.skills);
						for (const x of names) {
							const arr = lib && lib.character ? lib.character[x] : null;
							if (arr && Array.isArray(arr[3])) set.push(...arr[3]);
						}
					}
				}
			} catch (e) {}
			dynCache = { t: now, key: cid + "|" + liveKey, set };
			return set;
		} catch (e) {
			return [];
		}
	}
	/* ⚠️ 2026-10-25 盲区修复：运行时壳技能（【姐头】复制来的 `xxx_yomiJietou` / `xxx_yomiJietou_entry`）
	 *  id 前缀是**被复制技能的 id**（如 rende_yomiJietou_entry），既不以 yomi_ 开头、也不在开局快照里
	 *  ⇒ 旧 wanted() 永远采不到 ⇒「复制技 0 命中」被误当成「没发动」。壳 id 一律以 _yomiJietou 结尾。 */
	const isShim = skill => typeof skill === "string" && /_yomiJietou(_entry|_cost)?$/.test(skill);
	const wanted = skill => (skill ? FOCUS.includes(skill) || isShim(skill) || (wide && /^yomi_/.test(skill)) || dynamicFocus().includes(skill) : false);
	/** 伤害行是否与关注的技能相关（看父链里有没有关注技能的 id） */
	const chainHit = ch => (wide ? true : FOCUS.some(s => ch.indexOf(s) >= 0) || ch.indexOf("_yomiJietou") >= 0 || dynamicFocus().some(s => ch.indexOf(s) >= 0));
	/** 本次派发的候选里有没有关注技能。
	 *  伤害修正类技能（【支援】【碎甲】）**不会出现在伤害事件的父链上**（它们只是对伤害做出反应），
	 *  只会出现在 doingList —— 所以伤害行必须同时看这两处，否则 ±1 永远采不到（实机 20 局伤害行 = 0）。
	 */
	const doingHas = ret => {
		try {
			if (!ret || !ret.doingList) return false;
			for (const g of ret.doingList) {
				const list = g && g.todoList;
				if (!list) continue;
				for (const it of list) if (it && wanted(it.skill)) return true;
			}
		} catch (e) {}
		return false;
	};

	/* ---------- 批次一开始就建档（不等命中）----------
	 * 无命中也必须留下“确实跑过”的证据；否则 0 条 = 分辨不出“没装”还是“没触发”。
	 */
	let headerDone = false;
	function startHeaderWatch() {
		setInterval(() => {
			try {
				if (headerDone || !booted || !enabled()) return;
				headerDone = true;
				ensureRun();
				log({
					t: Date.now(),
					tag: "[探针-会话-开始]",
					party: (() => {
						try {
							const cur = JSON.parse(sessionStorage.getItem("_yomi_party_current") || "null");
							return cur ? { done: cur.done, list: cur.list, forced: cur.forced, seated: cur.seated } : null;
						} catch (e) {
							return null;
						}
					})(),
					file: runName,
					hero: (() => {
						try {
							return game && game.me ? game.me.name : null;
						} catch (e) {
							return null;
						}
					})(),
					focus: FOCUS.slice(),
					dyn: dynamicFocus().slice(0, 12),
				});
				flush();
			} catch (e) {}
		}, 3000);
	}

	/* ---------- 小工具 ---------- */
	const stamp = ms => {
		const d = ms ? new Date(ms) : new Date();
		const p = n => String(n).padStart(2, "0");
		return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
	};
	const iso = () => new Date().toISOString();
	const st = () => {
		try {
			return JSON.parse(sessionStorage.getItem(KEY_RUN) || "null");
		} catch (e) {
			return null;
		}
	};
	const save = v => {
		try {
			if (v) sessionStorage.setItem(KEY_RUN, JSON.stringify(v));
			else sessionStorage.removeItem(KEY_RUN);
		} catch (e) {}
	};
	async function readText(name) {
		// ⚠️ 失败返回 null（区别于「文件本来就是空的 ""」）：
		//   调用方据此决定「跳过这次写入」，否则 read 失败会把整份历史写没（实测过）
		try {
			const res = await fetch("/readFileAsText?fileName=" + name);
			const j = await res.json(); // 抛错 = 请求层失败（如 HTTP 500 text/plain）
			if (!j) return null;
			if (!j.success) return ""; // 服务端说没有这个文件 = 空内容（第一次写）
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
	async function appendText(name, text) {
		const old = await readText(name);
		if (old === null) return false; // 读失败：跳过（下个 flush 再补），绝不覆盖
		return putText(name, old + text);
	}
	/** 从**指定事件**向上取父链（比从 _status.event 起更准：伤害事件自带 parent） */
	function chainOf(evt, max) {
		try {
			const out = [];
			let cur = evt;
			for (let i = 0; i < (max || 10) && cur; i++) {
				out.push(String(cur.name || "?") + (cur.step != null ? ":" + cur.step : ""));
				cur = cur.getParent ? cur.getParent() : null;
			}
			return out.join("<-");
		} catch (e) {
			return "?";
		}
	}

	/* ---------- run 文件归属（不依赖挂具调用点） ---------- */
	function ensureRun() {
		if (runName) return runName;
		const cur = st();
		let batch = null;
		try {
			batch = JSON.parse(sessionStorage.getItem(KEY_BATCH) || "null");
		} catch (e) {}
		const t0 = batch && batch.t0 ? batch.t0 : 0;
		if (cur && cur.t0 === t0 && cur.file) {
			runName = cur.file;
			return runName;
		}
		// 新批次（或手动强制开启）：换新文件名，历史永不覆盖
		runName = TLOGDIR + (t0 ? "run-" + stamp(t0) : "run-manual-" + stamp()) + ".log";
		save({ t0, file: runName, seeded: false });
		return runName;
	}

	/* ---------- 落盘 ---------- */
	/* ---------- 主动技诊断：为什么某个主动技 AI 从不用 ---------- */
	const SKILL_WATCH = (() => {
		try {
			const raw = localStorage.getItem("_yomi_probe_skills");
			if (raw) return raw.split(",").map(x => x.trim()).filter(Boolean);
		} catch (e) {}
		return ["yomi_ba_guangjian", "yomi_jintang"];
	})();
	const watching = id => typeof id === "string" && SKILL_WATCH.includes(id);
	/* 观察「某武将用了几张牌」（默认摩拉克斯：验收囤牌 AI 是否真生效） */
	const PLAYER_WATCH = (() => {
		try {
			const raw = localStorage.getItem("_yomi_probe_players");
			if (raw) return raw.split(",").map(x => x.trim()).filter(Boolean);
		} catch (e) {}
		return ["yomi_morax"];
	})();
	const watchingPlayer = p => !!(p && typeof p.name === "string" && PLAYER_WATCH.includes(p.name));

	let flushLock = Promise.resolve();
	let flushSeq = 0; // flush 次数（用于降低 run.log 镜像频率）
	/* 出牌计划评分探针：武将包可能晚于 ready() 注册技能 ⇒ 在 log() 里按时间片重试安装 */
	let aliceProbeInstall = null;
	let aliceProbeDone = false;
	let aliceProbeLast = 0;
	let mirrorPending = ""; // 尚未镜像进 run.log 的行
	/** run.log 只是「最近一批」的便捷入口 ⇒ 不必每次 flush 都整份重写 */
	async function mirrorRun(force) {
		if (!mirrorPending) return;
		const cur0 = st();
		const needSeed = !(cur0 && cur0.seeded); // 本批第一次必须写，否则 run.log 建不起来
		if (!force && !needSeed && flushSeq % 10 !== 0) return;
		const chunk = mirrorPending;
		mirrorPending = "";
		const cur = st();
		if (cur && !cur.seeded) {
			await putText(TLOGDIR + "run.log", chunk); // 新批次：从本批重新开始（覆盖，不追加历史）
			cur.seeded = true;
			save(cur);
		} else {
			await appendText(TLOGDIR + "run.log", chunk);
		}
	}
	/** 串行化包裱：并发 flush 会互相覆盖（实测 run.log 出现 41 条重复行），必须排队 */
	function flush() {
		flushLock = flushLock.then(doFlush).catch(() => {});
		return flushLock;
	}
	async function doFlush() {
		if (!buf.length) return;
		// 注意：批次结束时挂具会 clearState()（_yomi_devtools.js:672）→ enabled() 变 false。
		// 只要本页已归属某个 run（runName 已确定），就必须把尾巴写完，否则最后几局的探针会静默丢失。
		if (!runName && !enabled()) {
			buf = [];
			return;
		}
		const name = ensureRun();
		const chunk = buf.join("\n") + "\n";
		const old = await readText(name);
		if (old === null) return; // 读失败：保留 buf，下个 flush 重试（防止截断历史）
		const ok = await putText(name, old + chunk);
		if (!ok) {
			if (buf.length > 2000) buf = buf.slice(-1000); // 极端情况丢老行，绝不让内存/请求无限涨
			return;
		}
		buf = [];
		flushSeq++;
		mirrorPending += chunk;
		await mirrorRun(false);
	}
	/** 单行 JSON；前缀固定 [探针-<模块>-<用途>]；自身绝不抛 */
	function log(obj) {
		try {
			if (!enabled()) return;
			if (!aliceProbeDone && aliceProbeInstall) {
				const now = Date.now();
				if (now - aliceProbeLast > 500) {
					aliceProbeLast = now;
					aliceProbeDone = !!aliceProbeInstall();
				}
			}
			buf.push(JSON.stringify(obj));
			if (buf.length >= 40) flush();
			else if (!timer) {
				timer = setTimeout(() => {
					timer = null;
					flush();
				}, 4000);
			}
		} catch (e) {}
	}

	/* ---------- Hook 安装 ---------- */
	function install() {
		if (booted) return true;
		// 用模块导入的 lib/game（见文件头）；window.* 只作最后兑底。
		if (!lib || !lib.element || !lib.element.GameEvent || !game) {
			// 把每一环单独报出来（不要只报“没就绪”）；下一轮一看 why 就知道该查哪一环
			lastWhy = JSON.stringify({
				lib: !!lib,
				element: !!(lib && lib.element),
				GameEvent: !!(lib && lib.element && lib.element.GameEvent),
				game: !!game,
			});
			return false;
		}
		booted = true;
		startHeaderWatch(); // 批次一开始就建档，不等命中

		try {
			// ① trigger：数值时机 + 候选时机
			const GE = lib.element.GameEvent;
			if (typeof GE.prototype.trigger === "function" && !GE.prototype.__yomiProbeT) {
				GE.prototype.__yomiProbeT = true;
				const origT = GE.prototype.trigger;
				GE.prototype.trigger = function (name) {
					const ret = origT.call(this, name); // 三态原样透传（undefined / null / arrangeTrigger）
					try {
						if (HOOKS[name] && this && this.name === "damage") {
							const ch = chainOf(this, 10);
							if (chainHit(ch) || doingHas(ret)) {
								log({
									t: Date.now(),
									tag: "[探针-伤害-数值]",
									evt: name,
									src: this.name,
									num: typeof this.num === "number" ? this.num : null,
									nat: this.nature || null,
									hp: this.player && typeof this.player.hp === "number" ? this.player.hp : null,
									pid: this.player && this.player.name,
									sid: this.source && this.source.name,
									card: (() => {
										try {
											return this.card ? get.translation(this.card) : null;
										} catch (e) {
											return null;
										}
									})(),
									chain: ch,
								});
							}
						} else if (ret && ret.doingList && ret.triggername) {
							const cand = [];
							for (const grp of ret.doingList) {
								const list = grp && grp.todoList;
								if (!list) continue;
								for (const it of list) if (it && wanted(it.skill)) cand.push(it.skill);
							}
							if (cand.length) {
								log({
									t: Date.now(),
									tag: "[探针-候选-技能]",
									evt: ret.triggername,
									src: this.name,
									cand: cand.slice(0, 12),
									chain: chainOf(this, 8),
								});
							}
						}
					} catch (e) {}
					// —— 2026-10-26 AI 值校准：回合末「牌还在手里」快照（只读，上限 HAND_CAP 行）——
					try {
						if ((name === "phaseJieshuEnd" || name === "phaseUseEnd") && this && this.player && handLogged < HAND_CAP) {
							const who = this.player;
							const held = [];
							for (const cid of HAND_WATCH) {
								if (who.countCards("h", cid) > 0) held.push(cid);
							}
							if (held.length) {
								handLogged++;
								log({ tag: "[探针-手牌]", evt: name, who: who.name, hand: who.countCards("h"), held: held });
							}
						}
					} catch (e) {}
					return ret;
				};
			}

			// ② createTrigger：真触发（过滤器之后）
			if (typeof game.createTrigger === "function" && !game.__yomiProbeCT) {
				game.__yomiProbeCT = true;
				const origCT = game.createTrigger;
				game.createTrigger = function (name, skill, player, evt, indexedData) {
					const ret = origCT.apply(this, arguments);
					try {
						if (wanted(skill)) {
							log({
								t: Date.now(),
								tag: "[探针-触发-技能]",
								evt: "createTrigger",
								hook: name,
								skill: skill,
								pid: player && player.name,
								chain: chainOf(evt, 8),
							});
						}
					} catch (e) {}
					return ret;
				};
			}

			// ③ useSkill：主动 / 视为使用
			const PP = lib.element.Player && lib.element.Player.prototype;
			if (PP && typeof PP.useSkill === "function" && !PP.__yomiProbeUS) {
				PP.__yomiProbeUS = true;
				const origUS = PP.useSkill;
				PP.useSkill = function (params) {
					const ret = origUS.apply(this, arguments);
					try {
						const sk = ret && ret.skill;
						if (wanted(sk)) {
							log({
								t: Date.now(),
								tag: "[探针-用牌-技能]",
								evt: "useSkill",
								skill: sk,
								pid: this.name,
								ntarget: ret.targets ? ret.targets.length : 0,
								chain: chainOf(ret, 8),
							});
						}
					} catch (e) {}
					return ret;
				};
			}

			// ④ 错误镜像（只镜像进探针文件，不改 console 行为）
			if (!window.__yomiProbeCE) {
				window.__yomiProbeCE = true;
				const origCE = console.error;
				console.error = function (...args) {
					try {
						if (errCount < 400) {
							errCount++;
							log({
								t: Date.now(),
								tag: "[探针-错误-console]",
								msg: args.map(a => (a && a.stack ? a.stack : String(a))).join(" ").slice(0, 1500),
							});
						}
					} catch (e) {}
					return origCE.apply(console, args);
				};
			}

			// —— 主动技诊断 hook（只读；失败一律吞掉，绝不影响对局）——
			try {
				if (typeof get.order === "function") {
					const origOrder = get.order;
					get.order = function (item, player) {
						const ret = origOrder.apply(this, arguments);
						try {
							if (watching(item)) log({ tag: "[探针-主动技]", evt: "order", skill: item, num: ret, pid: player && player.name });
						} catch (e) {}
						return ret;
					};
				}
			} catch (e) {}
			// —— 观察武将「用了几张牌」（只读）——
			try {
				const proto = (lib.element && lib.element.Player && lib.element.Player.prototype) || (lib.element && lib.element.player);
				if (proto && typeof proto.useCard === "function") {
					const origUseCard = proto.useCard;
					proto.useCard = function (card, targets) {
						try {
							if (watchingPlayer(this)) {
								log({
									tag: "[探针-用牌-玩家]",
									who: this.name,
									card: card && (card.name || (card.cards && card.cards[0] && card.cards[0].name)) || "?",
									ntarget: Array.isArray(targets) ? targets.length : targets ? 1 : 0,
									hujia: this.hujia,
									wushen: !!this.storage.yomi_wushen,
								});
							}
						} catch (e) {}
						return origUseCard.apply(this, arguments);
					};
				}
			} catch (e) {}

			// —— 出牌计划评分观测（光剑 / 新星 / 金汤；每页最多 30 行）——
			//   ⚠️ 一次性包装会漏：武将包可能在 ready() 之后才注册技能 ⇒ 这里延迟重试。
			const ALICE_WATCH = ["yomi_ba_guangjian", "yomi_ba_xinxing", "yomi_jintang"];
			let aliceLogged = 0;
			const installAliceProbe = () => {
				let installed = 0;
				for (const sid of ALICE_WATCH) {
					const info = lib.skill && lib.skill[sid];
					const fn = info && info.ai && info.ai.result && info.ai.result.player;
					if (typeof fn !== "function") continue;
					if (fn.__yomiProbed) {
						installed++;
						continue;
					}
					const wrapped = function (player) {
						const ret = fn.apply(this, arguments);
						try {
							if (aliceLogged < 30) {
								aliceLogged++;
								const ai = player && player.storage && player.storage.yomi_alice_ai;
								log({ tag: "[探针-爱丽丝AI]", skill: sid, score: ret, st: (ai && ai.st) || null });
							}
						} catch (e) {}
						return ret;
					};
					wrapped.__yomiProbed = true;
					info.ai.result.player = wrapped;
					installed++;
				}
				// 金汤 filter 观测（每页最多 20 行）：确认"没进候选"还是"进了没被选"
				try {
					const jt = lib.skill && lib.skill.yomi_jintang;
					if (jt && typeof jt.filter === "function" && !jt.filter.__yomiProbed) {
						const origFilter = jt.filter;
						let jtLogged = 0;
						const wrappedFilter = function (event, player) {
							let ret = false;
							try {
								ret = origFilter.apply(this, arguments);
							} catch (e) {
								ret = false;
							}
							try {
								if (jtLogged < 20) {
									jtLogged++;
									log({
										tag: "[探针-金汤]",
										ret: !!ret,
										H: player && player.countCards("he"),
										hujia: player && player.hujia,
									});
								}
							} catch (e) {}
							return ret;
						};
						wrappedFilter.__yomiProbed = true;
						jt.filter = wrappedFilter;
					}
				} catch (e) {}
				return installed >= ALICE_WATCH.length;
			};
			try {
				aliceProbeInstall = installAliceProbe;
				aliceProbeDone = !!installAliceProbe();
			} catch (e) {}

			try {
				if (ui && ui.click && typeof ui.click.skill === "function") {
					const origClick = ui.click.skill;
					ui.click.skill = function (skill) {
						try {
							if (watching(skill)) {
								log({ tag: "[探针-主动技]", evt: "click", skill: skill, pid: _status.currentPhase && _status.currentPhase.name });
							}
						} catch (e) {}
						return origClick.apply(this, arguments);
					};
				}
			} catch (e) {}

			const flushAll = () => {
				flush();
				// 卸载/隐藏：把还没镜像的尾巴补进 run.log（失败也无所谓，run-<t0>.log 才是权威）
				try {
					mirrorRun(true);
				} catch (e) {}
			};
			window.addEventListener("pagehide", flushAll);
			window.addEventListener("beforeunload", flushAll);
			document.addEventListener("visibilitychange", () => {
				if (document.visibilityState === "hidden") flushAll();
			});
		} catch (e) {
			try {
				console.error("[探针] 挂钩失败：", e);
			} catch (e2) {}
		}
		return true;
	}

	/* 等引擎就绪再挂（entry.ts 与本模块同为 module，但 lib 可能还没成形） */
	let tries = 0;
	(function boot() {
		if (install() || ++tries > 240) return; // 240×500ms = 2 分钟：等完引擎启动
		setTimeout(boot, 500);
	})();

	/* ---------- 控制接口 ---------- */
	window.__yomiProbeState = () => ({
		file: runName,
		buffered: buf.length,
		focus: FOCUS.slice(),
		wide,
		errors: errCount,
		enabled: enabled(),
		booted,
		tries,
		why: lastWhy,
		dyn: dynamicFocus().slice(0, 12),
	});
	window.__yomiProbeFlush = () => flush();
	window.__yomiProbeWide = on => {
		wide = !!on;
		return wide;
	};
	/** 手动局也想采集时：__yomiProbeForce(true) 后重载页面 */
	window.__yomiProbeForce = on => {
		try {
			if (on) localStorage.setItem("_yomi_probe_force", "1");
			else localStorage.removeItem("_yomi_probe_force");
		} catch (e) {}
		return enabled();
	};
	/** 收尾：最后一次落盘（跑完批可手动敲一次） */
	window.__yomiProbeFinalize = async () => {
		await flush();
		return window.__yomiProbeState();
	};
	console.log("[探针] 模块已载入（" + (booted ? "已挂钩" : "等待引擎就绪") + "）；状态 __yomiProbeState()");
})();
