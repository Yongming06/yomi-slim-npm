// @ts-nocheck
/**
 * 自制游戏卡 · 机制内核（包名 `yomi_pack_mech`）
 *
 * ## 为什么需要这个包
 * 2026-10-30 卡包重构后，**7 个主题包只装「卡」**，而技能与共享机制仍住在旧 5 个包文件里：
 *   · 若旧 5 包继续登记为卡包 → 卡包菜单里会出现 5 个「0 张卡」的空包（难看且容易误关）；
 *   · 若直接从 `package.js` 摘除 → 它们的模块**不会被 import**，技能与机制（应对/耐久/游卡幽灵/折射…）全部失效。
 * 因此用一个「无实体牌的机制宿主包」承接：本文件把旧 5 包的 `skill` + `translate` 组合起来，
 * 主题包继续 `import { … } from "./yomi_pack_xxx.js"` 复用机制函数（同一模块实例，只执行一次，不会重复注册）。
 *
 * ## 引擎依据
 *   · `init/index.ts:117-122`：包必须在 `game/package.js` 里登记，才会被 `importCardPack` 导入；
 *   · `init/loading.ts:14-22`：`card:{}` 决定卡池，`skill`/`translate` 直接并入 `lib.skill` / `lib.translate`；
 *   · 因此本包 `list: []`（无实体牌）也不影响技能注册。
 *
 * ## 维护须知
 *   · **不要**把实体牌塞进这里（会变成"机制内核包里能抽到的牌"，语义混乱）；
 *   · 唯一保留的 card 是 reactive 的 2 张**虚拟入口卡**（`yomi_aomi` / `yomi_respond`），
 *     它们是「暗置奥秘 / 暗置应对」的字幕载体，必须有 `lib.card` 定义；
 *   · 组合顺序 = 旧 `lib.config.cards` 的注册顺序（sanguo → crossover → core → reactive → meme），
 *     保证同名键的覆盖行为与重构前一致。
 */
import { lib, game, ui, get, ai, _status } from "noname";

import sanguo from "./yomi_pack_sanguo.js";
import crossover from "./yomi_pack_crossover.js";
import core from "./yomi_pack_core.js";
import reactive from "./yomi_pack_reactive.js";
import meme from "./yomi_pack_meme.js";

export const type = "card";

export default {
	name: "yomi_pack_mech",
	// 只保留 2 张虚拟入口卡（无实体牌，不可抽取）
	card: { ...reactive.card },
	skill: {
		...sanguo.skill,
		...crossover.skill,
		...core.skill,
		...reactive.skill,
		...meme.skill,

		// ── 【G12 · 2026-11-03】「被取消」观测器（纯日志，无任何游戏效果）──────────────
		// 目的：把「被【无懈可击】/其它无效效果取消」从「零效果」里分离出来。
		//   背景：猎马风暴 19 次使用里 3 次零效果（15.8%）。本卡 `selectTarget:-1` 逐目标结算，
		//   **被无懈的目标根本不执行 content** ⇒ 逐目标日志天然看不见它，只能在事件层观测。
		//
		// 引擎依据（2026-11-03 逐行核实，见交接文档 §G12）：
		//   ① `useCardToExcluded` **挂不上**：content.ts:10333 用 `game.createEvent(name, false)` 创建；
		//      gameEvent.ts:32 只有 `trigger && !game.online` 才置 `_triggered = 0`，传 false ⇒
		//      `_triggered` 恒为 null ⇒ `loop()` 永不调 `trigger()`（官方 jsrg 里那条钩子是死代码）。
		//   ② 可行钩子是 `global: "eventNeutralized"`：standard.js 的 `wuxie.content` 对
		//      `triggerEvent` 调 `neutralize()`，gameEvent.ts:693 置 `_neutralized/_neutralize_event`
		//      并 `trigger("eventNeutralized")`；而 `triggerEvent` 正是 step 12 建的
		//      **逐目标结算事件**（带 card/target/num/player）⇒ 精确指到「哪个目标被取消」。
		//   ③ 官方先例：zhanfa.js:353 / sixiang/skill.js:4836 / huicui/skill.js:2981。
		//
		// 覆盖面：`event.card.name` 以 `yomi_` 开头 ⇒ 全部 51 张自制牌自动继承（G1 推广无需再改本文件）。
		// 边界：延时锦囊被无懈走 `phaseJudge` 的 `untrigger("currentOnly") + cancelled` 分支
		//   （**不调 neutralize**）⇒ 不产生本行；step 12 的 isDead/isOut/removed/ignoreTarget 早退
		//   也不产生事件 ⇒ 仍属"无痕"，如实测仍有真空打再补 useCardAfter 侧的对账行。
		yomi_wuxie_cancel_watch: {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			log: false,
			trigger: { global: "eventNeutralized" },
			filter(event) {
				// 去重：`global:` 型触发器会被引擎按座位各派发一次（gameEvent.ts:481-586）
				if (event._yomiCancelLogged) {
					return false;
				}
				const name = event.card && event.card.name;
				return typeof name === "string" && name.indexOf("yomi_") === 0;
			},
			async content(event, trigger, player) {
				if (trigger._yomiCancelLogged) {
					return;
				}
				trigger._yomiCancelLogged = true;
				const cardName = get.translation(trigger.card.name);
				const srcCard = trigger._neutralize_event && trigger._neutralize_event.card;
				const srcName = srcCard && srcCard.name;
				const how = srcName === "wuxie" ? "被无懈" : srcName ? "被无效（" + get.translation(srcName) + "）" : "被无效";
				// 逐目标结算事件 ⇒ 本次只取消了一个目标；整张 useCard 被取消 ⇒ 逐个目标各打一行。
				const list = trigger.name === "useCard" ? trigger.targets || [] : trigger.target ? [trigger.target] : [];
				if (!list.length) {
					game.log("【被取消】" + cardName + " → " + how + "，不结算");
					return;
				}
				for (const target of list) {
					game.log("【被取消】" + cardName + " →", target, how + "，不结算");
				}
			},
		},
	},
	translate: {
		yomi_pack_mech: "机制内核",
		...sanguo.translate,
		...crossover.translate,
		...core.translate,
		...reactive.translate,
		...meme.translate,
		// 【G12】观测器技能名（内部载体，charlotte 隐藏；只为了让日志/调试不显示裸 id）
		yomi_wuxie_cancel_watch: "被取消观测",
		yomi_wuxie_cancel_watch_info: "内部观测载体：任意自制卡的效果被【无懈可击】或其它无效效果取消时，打一行【被取消】日志。无游戏效果。",
	},
	list: [],
};

/* ─────────────────────────────────────────────────────────────────────────
 * 【G12】把上面的观测器注册成**全局技能**。
 * 依据：卡包的 `skill` 段只会把技能写进 `lib.skill`，**不会**自动加入 `lib.skill.global`
 *   ⇒ 必须显式注册（`lib.skill.global` 里的技能才会在任意座位通过 `filterTrigger`）。
 * ⚠️ 必须用 `game.addGlobalSkill`：它除把技能名加进 `lib.skill.global`，还会把 trigger
 *   注册进 `lib.hook.globalskill`（game/index.js:6316-6345）；只写 `lib.skill.global.add(name)`
 *   的话 **trigger 永远不会被触发**（yomi_pack_core.js:520-540 的同款踩坑记录）。
 * ⚠️ 时机：模块 body 执行时 `lib.skill` 还没并包 ⇒ 走 `lib.arenaReady` + 多次 setTimeout 重试，
 *   与 yomi_pack_core.js 的 `registerWeizaoWatch` 完全同构（那条路径已实机验证）。
 * ───────────────────────────────────────────────────────────────────────── */
function registerCancelWatch() {
	const name = "yomi_wuxie_cancel_watch";
	if (!lib.skill || !lib.skill[name]) {
		return;
	}
	if (typeof game.addGlobalSkill === "function") {
		game.addGlobalSkill(name);
		return;
	}
	const g = lib.skill.global;
	if (g && typeof g.add === "function") {
		g.add(name);
	} else if (Array.isArray(g) && !g.includes(name)) {
		g.push(name);
	}
}
[0, 300, 1000, 3000, 8000, 15000, 30000].forEach(t => setTimeout(registerCancelWatch, t));
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(registerCancelWatch);
} else {
	registerCancelWatch();
}
