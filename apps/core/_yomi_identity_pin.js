/* ============================================================================
 * 身份钉死（AB-001 Phase A · 单将靶向 A/B 的「身份对齐」运行时模块）
 * ============================================================================
 * 为什么是独立文件：`_yomi_devtools.js` 是**封版区**（写入工具硬拒）。本模块照
 *   `_yomi_probe.js` / `_yomi_roster_tuning.js` / `_yomi_stop_guard.js` 先例另开运行时模块，
 *   由 index.html 加一行 <script type="module"> 引入（**接线属 Phase B，本单只交文件**）。
 *
 * ── 它做什么（只有一件事）──
 *   读计划表 `localStorage["_yomi_ab_plan"]`（JSON：`{seed, target?, games:[{idx, identity},…16 行]}`），
 *   在身份赋值窗口内把**目标将**（默认主视角 = 被测将）的身份**对调**成计划值：
 *   座次不动、**本局 8 人**身份多值集（主1/忠2/反4/内1）恒等，只换「谁拿哪个身份」。
 *   两臂（A/B）共用同一份计划表 ⇒ 目标将的 16 局身份序列逐位一致，这是 A/B 的前提。
 *   ★ AB-001 Phase B · Q1 裁定（审核席 2026-11-13）：`target` 字段三处语义必须一致 ——
 *     `gen_ab_plan.mjs` 生成 → `identity_pin`（本模块）消费 → `ab_verify.mjs` 断言；
 *     `target` = **必须入局且被钉身份的目标将**，且跑批时它必须是**主视角**（对齐窗口取 `game.me`）。
 *     缺 `target` 时本模块不做缺席判定（兼容旧计划表）。
 *
 * ── 为什么钩 `setIdentity` 而不是钩 `chooseCharacter` ──
 *   身份赋值发生在 `mode/identity.js` **step 0** 的同步 for 循环里，逐座两行：
 *     · `:2118` `currentPlayer.identity = currentIdentity;`   ← 值落位
 *     · `:2119` `currentPlayer.setIdentity("cai");`           ← 立刻刷显示（nature="cai"）
 *   `setIdentity` 是 `Player.prototype` 上的**纯显示方法**（`player.js:5728`，只写
 *   `node.identity.firstChild.innerHTML` 与 `dataset.color`）⇒ 包它不改变结算语义，
 *   且第 8 次调用的那一刻，8 个座位的 `identity` 值恰好全部就位 —— 这就是可对调的安全点。
 *
 * ── 对调之后必须自己修正的三样（引擎不会替我们修）──
 *   ① `game.zhu`：`:2127` 是在循环**内部**按抽中的 `currentIdentity` 逐座赋值的
 *      （`else if (currentIdentity === "zhu") game.zhu = currentPlayer;`，中军模式在 `:2122` 走 zhu2）
 *      ⇒ 对调后可能指错人，必须在循环内、引擎后处理之前就地改正；
 *   ② `isZhu`：`player.js:389` 字段；引擎只在后处理里给 `game.zhu` 置真（`:2164`
 *      `game.zhu.isZhu = game.zhu.identity === "zhu";`），被降级的那位不会自动清旗 ⇒ 双向改旗；
 *   ③ 显示：引擎后处理 `:2159-2168` 会 `game.zhu.setIdentity(); … game.me.setIdentity();`
 *      重刷主公/主视角两座；另两座（被对调的非主公/非主视角）没人刷 ⇒ 本模块自己再调一次
 *      `setIdentity("cai")`（与 `:2119` 同参数，维持"身份未公开"的猜身份外观）。
 *
 * ── 时序证据（为什么"现在改"是对的）──
 *   · 身份赋值在 step 0；`mode/identity.js:2484-2489`（step 1）才 `game.me.init(...)` 并给
 *     主公 `game.me.hp++/maxHp++`（条件是 `game.me === game.zhu`）⇒ 本模块在 step 0 末尾
 *     改好 `game.zhu` 后，**主公体力上限/主公技/贼首大将军师（`:2133-2153`）全部按对调后的
 *     身份结算**，不是"只改显示不改数值"；
 *   · 反过来，若把对调推迟到 step 1 之后（异步），主公加成与特殊身份就已按旧身份发完了。
 *   ⇒ 因此对调必须**同步发生在第 8 次 setIdentity 之内**，明细日志/武将名才延后到有名字时写。
 *
 * ── 安全护栏（硬约束，别松）──
 *   · **键缺失 ⇒ 零动作直通**（正常夜跑/手动对局完全不受影响）；模块只**读**该键，从不写；
 *   · 只认 `identity` 值 ∈ {zhu, zhong, fan, nei} 的窗口调用；主公/明忠等自定义身份不参与；
 *   · 防重入：本模块自己触发的 `setIdentity("cai")` 用 `correcting` 旗标挡住，不计数；
 *   · 本局抽签多值集 ≠ 主1/忠2/反4/内1（有人改了 ban_identity / 自定义身份表）⇒ 判无效，不猜着对调；
 *   · 防御门一律"炸响不降级"：日志 + `game.log` + throw，**绝不静默回落成随机身份**
 *     （静默降级会让 A/B 对照失效且从数据上看不出来）。
 *   · 自检：控制台 `__yomiIdentityPin.status()`；`__yomiIdentityPin.window()` 看当前窗口。
 * ==========================================================================*/
import { lib, game, get } from "noname";

(function () {
	"use strict";

	const KEY_PLAN = "_yomi_ab_plan"; // 计划表（Phase B 写；本模块只读）
	const KEY_BATCH = "_yomi_auto_batch"; // 挂具批次状态（devtools saveState；只读取 done 算局号）
	const LOG = "_yomi_test_logs/identity_pin.log";
	const SEATS = 8;
	const GAMES = 16;
	const IDS = ["zhu", "zhong", "fan", "nei"];
	/** **计划表**口径：16 局合计 主2 / 忠4 / 反8 / 内2（AB-001 原文，用于校验计划表） */
	const MIX = { zhu: 2, zhong: 4, fan: 8, nei: 2 };
	/**
	 * **单局 8 人**身份多值集：主1 / 忠2 / 反4 / 内1。
	 * 取证：`_yomi_test_logs/endgame.jsonl` 全库 2010 条 identity 记录中 2008 条恰为
	 * `zhu=1,zhong=2,fan=4,nei=1`（另外 2 条是残缺/中止局）；
	 * 与`get.identityList(8)`（`noname/get/index.js:515-552`）返回的表同源。
	 */
	const SEAT_MIX = { zhu: 1, zhong: 2, fan: 4, nei: 1 };
	/** 身份赋值窗口的显示态（identity.js:2119 传 "cai"；:1059/:1280 传 "cai2"） */
	const WINDOW_NATURES = ["cai", "cai2"];

	const st = {
		hooked: 0, // 已包装的 proto 个数
		hookedOn: "", // 用于自检打印
		planRaw: null, // 计划表原始串（缓存签名）
		plan: null, // {ok, plan, why}
		win: null, // {entries:[{player,drawn}], closed}
		correcting: false, // 自我纠偏重入保护
		localGame: 0, // 无批次状态时的兜底局号（窗口关闭即 +1）
		logged: [], // 已写审计行的 gameIdx（防重复刷屏）
		invalid: 0, // 无效局计数（防御门命中次数）
	};

	/* ---------------------------------------------------------------- IO */
	async function readText(name) {
		try {
			const res = await fetch("/readFileAsText?fileName=" + name);
			const j = await res.json();
			if (!j) return null;
			if (!j.success) return ""; // 服务端说没有 = 空内容（首写）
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
	function stamp(line) {
		return new Date().toISOString() + " " + line;
	}
	function audit(line) {
		try {
			void appendLine(LOG, stamp(line));
		} catch (e) {}
	}

	/* ------------------------------------------------------------ 计划表 */
	function readPlan() {
		let raw = null;
		try {
			raw = window.localStorage.getItem(KEY_PLAN);
		} catch (e) {
			raw = null;
		}
		if (!raw) {
			st.planRaw = null;
			st.plan = null;
			return null;
		}
		if (raw === st.planRaw && st.plan) return st.plan;
		st.planRaw = raw;

		let obj = null;
		let why = "";
		try {
			obj = JSON.parse(raw);
		} catch (e) {
			why = "JSON 解析失败：" + ((e && e.message) || e);
		}
		if (!why && obj) {
			if (!obj.games || !Array.isArray(obj.games)) why = "缺少 games 数组";
			else if (obj.games.length !== GAMES) why = "games 行数 " + obj.games.length + " ≠ " + GAMES;
			else {
				const cnt = {};
				for (let i = 0; i < GAMES; i++) {
					const row = obj.games[i] || {};
					if (row.idx !== i + 1) {
						why = "games[" + i + "].idx=" + row.idx + "，要求 1.." + GAMES + " 逐行递增";
						break;
					}
					if (!IDS.includes(row.identity)) {
						why = "games[" + i + "].identity=" + row.identity + " 非法（只认 " + IDS.join("/") + "）";
						break;
					}
					cnt[row.identity] = (cnt[row.identity] || 0) + 1;
				}
				if (!why) {
					for (const id of IDS) {
						if ((cnt[id] || 0) !== MIX[id]) {
							why = "多值集不等：期望 " + id + "=" + MIX[id] + "，实际 " + (cnt[id] || 0);
							break;
						}
					}
				}
			}
		}
		st.plan = { ok: !why, plan: obj, why };
		return st.plan;
	}

	/* ------------------------------------------------------- 座位/局号工具 */
	function heroOf(p) {
		try {
			if (!p) return null;
			return p.name || p.name1 || null;
		} catch (e) {
			return null;
		}
	}
	function heroName(p) {
		try {
			const h = heroOf(p);
			return h ? get.translation(h) : "?";
		} catch (e) {
			return "?";
		}
	}
	/** 局号：优先挂具批次状态 `done+1`（devtools `st.done = idx` 在每局跑完后写），
	 *  无状态（Phase B 未接管/手动局）时用本页窗口计数兜底。 */
	function resolveGameIdx() {
		try {
			const raw = window.sessionStorage.getItem(KEY_BATCH);
			if (raw) {
				const s = JSON.parse(raw);
				if (s && typeof s.done === "number") return { idx: s.done + 1, src: "batch" };
			}
		} catch (e) {}
		return { idx: st.localGame + 1, src: "local" };
	}
	function countBy(list) {
		const c = {};
		for (const x of list) c[x] = (c[x] || 0) + 1;
		return c;
	}

	/* ------------------------------------------------------------- 防御门 */
	/** 故意失败：日志 + 玩家可见 game.log + throw（绝不静默降级） */
	function fail(msg) {
		st.invalid++;
		const line = "INVALID " + msg;
		console.error("[identity_pin] " + line);
		audit(line);
		try {
			game.log("【identity_pin】" + line);
		} catch (e) {}
		const err = new Error("[identity_pin] " + msg);
		err.__yomiPinFail = true;
		throw err;
	}

	/* ------------------------------------------------------------- 对调 */
	/** 只换 identity 值 + 重刷这两座的显示（座次、体力、手牌一律不动） */
	function swapIdentity(a, b) {
		const ai = a.identity;
		const bi = b.identity;
		a.identity = bi;
		b.identity = ai;
		st.correcting = true;
		try {
			a.setIdentity("cai"); // 与 identity.js:2119 同参，保持"身份未公开"
		} catch (e) {}
		try {
			b.setIdentity("cai");
		} catch (e) {}
		st.correcting = false;
	}

	/** 修正 game.zhu 与全场 isZhu 旗标（对调/未对调都跑一遍，幂等） */
	function fixZhu(w) {
		let zhu = null;
		try {
			zhu = (game.players || []).find(p => p && p.identity === "zhu") || null;
		} catch (e) {}
		if (!zhu) return fail("对调后找不到主公座位（无人 identity=zhu）");
		try {
			game.zhu = zhu;
		} catch (e) {}
		for (const e of w.entries) {
			try {
				e.player.isZhu = e.player === zhu; // player.js:389 字段；引擎 :2164 只置真不置假
			} catch (err) {}
		}
		return zhu;
	}

	/* --------------------------------------------------- 延迟校验（有武将名之后） */
	function scheduleVerify(ctx) {
		const delays = [0, 80, 400, 1500];
		let done = false;
		const once = () => {
			if (done) return;
			const meHero = heroOf(game.me);
			if (!meHero) return; // identity.js step 1 之前 game.me 还没 init，名字为空 ⇒ 等下一跳
			done = true;
			if (st.logged.includes(ctx.idx)) return; // 同号只记一行（重试局不刷屏）
			st.logged.push(ctx.idx);
			const target = (st.plan && st.plan.plan && st.plan.plan.target) || null;
			let verdict = "";
			if (target && meHero !== target) {
				verdict = " INVALID=目标将缺席(主视角=" + meHero + " 期望=" + target + ")";
				st.invalid++;
				try {
					game.log("【identity_pin】目标将缺席：主视角=" + meHero + "，计划要求=" + target);
				} catch (e) {}
			}
			const line =
				"gameIdx=" +
				ctx.idx +
				" 计划=" +
				ctx.planId +
				" 实装=" +
				((game.me && game.me.identity) || "?") +
				" 对调对象=" +
				(ctx.swap ? heroName(ctx.swap.player) : "无(本就匹配)") +
				" game.zhu=" +
				(heroOf(game.zhu) ? get.translation(heroOf(game.zhu)) : "?") +
				" me=" +
				heroName(game.me) +
				" src=" +
				ctx.src +
				verdict;
			audit(line);
			if (verdict) console.error("[identity_pin] " + line);
			else console.log("[identity_pin] " + line);
		};
		for (const d of delays) setTimeout(once, d);
	}

	/* --------------------------------------------------------- 窗口结算 */
	function settle(w) {
		st.localGame++;
		const p = readPlan();
		// 防御门 ① 计划表非法（行数/身份/多值集）⇒ 炸响
		if (!p || !p.ok) fail("计划表非法：" + ((p && p.why) || "未知"));
		const { idx, src } = resolveGameIdx();
		if (idx < 1 || idx > GAMES) fail("gameIdx=" + idx + " 超出计划表 " + GAMES + " 行（src=" + src + "）");
		const row = p.plan.games[idx - 1];
		const planId = row && row.identity;
		if (!IDS.includes(planId)) fail("计划表第 " + idx + " 行 identity 非法：" + planId);

		// 防御门 ② 本局抽签多值集必须等于 主1/忠2/反4/内1（即 8 人局整套身份），否则「对调」无解。
		//  ⚠ 不能用 MIX（2/4/8/2 是 16 局合计口径）——二者逐字不同，曾因此把每局都判成异常。
		const cnt = countBy(w.entries.map(e => e.drawn));
		for (const id of IDS) {
			if ((cnt[id] || 0) !== SEAT_MIX[id]) {
				fail(
					"本局抽签多值集异常：期望 " + IDS.map(x => x + "=" + SEAT_MIX[x]).join("/") + "，实际 " + IDS.map(x => x + "=" + (cnt[x] || 0)).join("/")
					+ "，请先查 ban_identity / 自定义身份表是否改动了本局身份表"
				);
			}
		}

		// 防御门 ③ 主视角必须在座，且（若配置了 continue_name）必须就是计划目标将
		const me = w.entries.find(e => e.player === game.me);
		if (!me) fail("主视角不在 8 个座位内");
		const target = p.plan.target || null;
		let pinnedName = null;
		try {
			pinnedName = (lib.config && lib.config.continue_name && lib.config.continue_name[0]) || null;
		} catch (e) {}
		if (target && pinnedName && pinnedName !== target) {
			fail("主视角未钉在计划目标将：continue_name=" + pinnedName + "，计划 target=" + target);
		}

		let swap = null;
		if (me.drawn !== planId) {
			swap = w.entries.find(e => e.player !== me.player && e.drawn === planId) || null;
			if (!swap) fail("没有玩家抽到计划身份 " + planId + "（对调无解）");
			swapIdentity(me.player, swap.player);
		}

		fixZhu(w);
		scheduleVerify({ idx, src, planId, swap });
	}

	/* ------------------------------------------------------- 窗口调用入口 */
	function onWindowCall(player) {
		if (st.correcting) return; // 自己刷显示，不计数
		if (!readPlan()) return; // 键缺失 ⇒ 零动作直通（正常对局完全不受影响）
		if (!player) return;
		const drawn = player.identity;
		if (!IDS.includes(drawn)) return; // 君/明忠/自定义身份不参与
		if (!st.win || st.win.closed) st.win = { entries: [], closed: false };
		const w = st.win;
		const i = w.entries.findIndex(e => e.player === player);
		if (i >= 0) {
			w.entries[i].drawn = player.identity; // 同座重复赋值：覆盖，不重复计数
			return;
		}
		if (w.entries.length >= SEATS) return; // 第 9 次起视为窗口外（memo §三-1）
		w.entries.push({ player, drawn });
		if (w.entries.length === SEATS) {
			w.closed = true;
			settle(w);
		}
	}

	/* -------------------------------------------------------------- 安装 */
	function wrapProtos() {
		const protos = [];
		try {
			// lib.element.player 是 getter（library/index.js:10741-10744 → this.Player.prototype），
			// 与 lib.element.Player.prototype 同一对象；两种形态都试，照 _yomi_roster_tuning.js:963-964 先例。
			if (lib.element && lib.element.player && typeof lib.element.player.setIdentity === "function") protos.push(lib.element.player);
			if (lib.element && lib.element.Player && lib.element.Player.prototype && typeof lib.element.Player.prototype.setIdentity === "function") {
				protos.push(lib.element.Player.prototype);
			}
		} catch (e) {}
		const seen = new Set();
		for (const proto of protos) {
			if (seen.has(proto)) continue;
			seen.add(proto);
			if (proto.__yomiIdentityPin) continue;
			const orig = proto.setIdentity;
			proto.setIdentity = function (identity, nature) {
				const ret = orig.call(this, identity, nature); // 引擎自身的错不吞
				try {
					if (WINDOW_NATURES.includes(identity)) onWindowCall(this);
				} catch (e) {
					if (e && e.__yomiPinFail) throw e; // 防御门故意失败：必须炸出去
					console.error("[identity_pin] 钩子内部异常（已吞，不影响对局）", e);
				}
				return ret;
			};
			proto.__yomiIdentityPin = true;
			st.hooked++;
		}
		st.hookedOn = protos.length ? "ok" : "miss";
		if (!protos.length) console.error("[identity_pin] 未找到 Player.prototype.setIdentity —— 钩子未安装，A/B 分身将不生效");
	}

	wrapProtos();
	wrapInit();

	/** 主视角武将强制：A/B 臂里 `game.me` 必须是计划 target —— 否则「钉身份」钉在别人身上。
	 *  挂点：`Player.prototype.init`（身份在 `mode/identity.js` step 0 已落位，step 1 才 init 武将），
	 *  覆写 character 参数即可；且发生在 `identity.js:2484-2489` 主公体力/主公技结算**之前**，
	 *  所以钉成主公的那几局拿到的仍是真实主公待遇（不是只改显示）。 */
	function wrapInit() {
		const protos = [];
		try {
			if (lib.element && lib.element.player && typeof lib.element.player.init === "function") protos.push(lib.element.player);
			if (lib.element && lib.element.Player && lib.element.Player.prototype && typeof lib.element.Player.prototype.init === "function") protos.push(lib.element.Player.prototype);
		} catch (e) {}
		const seen = new Set();
		for (const proto of protos) {
			if (seen.has(proto)) continue;
			seen.add(proto);
			if (proto.__yomiIdentityPinInit) continue;
			const orig = proto.init;
			proto.init = function (character, character2) {
				try {
					const t = planTargetSync();
					if (t && this === game.me && character !== t) {
						console.info("[identity_pin] 主视角武将强制 " + character + " → " + t);
						character = t;
						character2 = undefined;
					}
				} catch (e) {}
				return orig.call(this, character, character2);
			};
			proto.__yomiIdentityPinInit = true;
		}
	}

	/** 同步取计划 target（供 init 钩子用；无计划表 ⇒ null） */
	function planTargetSync() {
		try {
			const p = st.plan || readPlan();
			if (p && p.ok && p.plan && p.plan.target) return p.plan.target;
		} catch (e) {}
		return null;
	}
	// Phase B 注入通道：localStorage 缺键时，向页面目录采纳 runner 写的 `_yomi_ab_plan.json` 并回写 localStorage。
	// 为何不是 URL 参数：devtools 会把 `?yomiAuto` 从地址栏抹掉，URL 通道不可靠；
	// 文件通道与既有的 `_yomi_stop.flag` / `_yomi_test_logs/*` 走同一条 fs 服务。
	// 护栏：键已存在就不覆盖；文件不存在 = 普通批次，**零动作直通**。
	void adoptPlanFile().then(m => console.info("[identity_pin] " + m));

	/* ---------------------------------------- 计划表来源（Phase B 注入） */
	async function adoptPlanFile() {
		const PLAN_FILE = "_yomi_ab_plan.json";
		try {
			// 【2026-11-13 修】不再「localStorage 有键就不覆盖」：旧键会跨批残留（实测：换将后仍按上一轮计划钉身份），
			//   改为**文件优先** —— 页面目录的 _yomi_ab_plan.json 由 runner 每批重写/删除，是唯一现役真源。
			const cached = window.localStorage.getItem(KEY_PLAN);
			const t = await readText(PLAN_FILE);
			if (!t) {
				if (cached) {
					window.localStorage.removeItem(KEY_PLAN);
					st.planRaw = null;
					st.plan = null;
					return "无 " + PLAN_FILE + " ⇒ 已清空 localStorage 旧计划表（普通批次：零动作直通）";
				}
				return "无 " + PLAN_FILE + "（普通批次：零动作直通）";
			}
			const o = JSON.parse(t);
			if (!o || o.kind !== "ab_plan") return PLAN_FILE + " 不是 ab_plan（忽略）";
			if (cached === t) return "localStorage 已与 " + PLAN_FILE + " 一致（不重复写，target=" + (o.target || "?") + "）";
			window.localStorage.setItem(KEY_PLAN, t);
			st.planRaw = null;
			st.plan = null;
			return (
				(cached ? "已用 " + PLAN_FILE + " **覆盖旧计划表**" : "已采纳 " + PLAN_FILE) +
				"（" + (o.games || []).length + " 行，target=" + (o.target || "?") + "）"
			);
		} catch (e) {
			return "采纳失败（已忽略，不影响对局）：" + ((e && e.message) || e);
		}
	}
	/* -------------------------------------------------------------- 自检面 */
	window.__yomiIdentityPin = {
		status() {
			const p = readPlan();
			return {
				enabled: !!p,
				planOk: p ? p.ok : null,
				planWhy: p ? p.why : "无计划表（正常对局即为该状态）",
				target: p && p.plan ? p.plan.target || null : null,
				seed: p && p.plan ? p.plan.seed || null : null,
				hookedProtos: st.hooked,
				hookedOn: st.hookedOn,
				localGame: st.localGame,
				invalid: st.invalid,
				loggedGames: st.logged.slice(),
				window: window.__yomiIdentityPin.window(),
			};
		},
		window() {
			const w = st.win;
			if (!w) return null;
			return {
				closed: w.closed,
				seats: w.entries.map(e => ({ player: heroName(e.player), drawn: e.drawn, identity: e.player && e.player.identity })),
			};
		},
		/** 手动演练用：清窗口状态（不动计划表） */
		resetWindow() {
			st.win = null;
			return "window cleared";
		},
	};
	console.info(
		"[identity_pin] 已安装（hooked=" +
			st.hooked +
			"，计划表=" +
			(readPlan() ? "已读到" : "缺失 ⇒ 零动作直通") +
			"）；自检 __yomiIdentityPin.status()"
	);
})();
