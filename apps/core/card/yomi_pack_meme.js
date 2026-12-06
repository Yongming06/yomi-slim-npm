// @ts-nocheck
/**
 * 自制游戏卡 · 主题包 4「名场面·梗卡」（包名 `yomi_pack_meme`，56 张归属 8 张）
 *
 * 结构依据：`卡牌实现方案.md` §一、§七（勾选 / 单卡禁用）、§八（分包方案）。
 * 加载链路与「能看到 / 能勾选 / 能单卡禁用」的三项硬条件同 `yomi_pack_sanguo.js` 头部说明：
 *   ① `export const type = "card"` + `export default {...}`；
 *   ② 每张卡的 `translate[<卡id>_info]` 必须在（`init/loading.ts:17`，缺则该卡不进 `lib.cardPack`，界面看不到也无法禁用）；
 *   ③ `list` 正常填写 `[花色, 点数, 卡id]`（`init/loading.ts:40`、`:57`）。
 * 包名不带 `mode_` 前缀（`cardPackMenu.js:270-272`，否则失去单卡禁用能力）。
 *
 * 花色点数依据：本卡在 CSV 中为「无色」，按「花色点数轮转发放」规则发放实体花色与点数 ——
 *    规则与游标状态见工作区根目录 `花色点数分配记录.md`（全局第 11 位：**黑桃 11**）。
 *
 * 本批内容（B 档第一批 18 张中的 1 张）：
 *   - `yomi_liema_fengbao` 猎马风暴 CSV id=31，「弃置场上所有的坐骑」。
 *     其余 7 张（不是我害了你 / 一对笑面虎 / 热身 / 这就不奇怪了 / 神行太保陶商之马 /
 *     死亡是凉爽的夏夜 / 遗失）为 C、D 档 ——
 *     **批次 04（2026-10-27）** 已补入：神行太保陶商之马（CSV 51，♠4）、
 *     死亡是凉爽的夏夜（CSV 52，♣5）；遗失（CSV 67）按创作者决定**封印登记、不实现**
 *     （见 `_Docs/方案文档/_yomi_seal_archive.md` §八）。
 *
 * 命名依据：`名称登记表.md`（一律 `yomi_` 前缀）。本包暂无与本体重名的显示名。
 */
import { lib, game, ui, get, ai, _status } from "noname";

/* ============================================================================
 * ——— yomiSilence(event, who?) · 「让这一次事件不被别人的技能看到」———
 * 用途：某些卡的效果会产生一个事件（体力流失 / 失去体力上限 / 变更体力 …），
 *   但我们希望**其他角色**的观察者技能对这一次事件装聋（例：死亡是凉爽的夏夜醒来时
 *   「把体力压回进入安眠时的值」——它本质是一次体力流失，不该顺手触发别人的「失去体力时」）。
 *
 * 引擎依据（官方 API，非 hack）：
 *   · `gameEvent.untrigger(all, player)`：`all` 传 false 时把 `player` 塞进 `event._notrigger`
 *     （`library/element/gameEvent.ts:649-662`）。
 *   · `lib.filter.filterTrigger()` 在**所有 filter 之后**检查：
 *     `if (event._notrigger.includes(player) && !lib.skill.global.includes(skill)) return false;`
 *     （`library/index.js:11104-11106`）⇒ 被拉黑的玩家，其**非全局技能**对该事件一律不触发。
 *
 * 关键性质（正是我们要的）：
 *   ① 只作用于**这一个事件对象**，事件结束自动失效，无需恢复；
 *   ② 只挡「该玩家的非全局技能」（角色技能都是非全局）⇒ 挡住绝大多数观察者；
 *   ③ **不会**挡住引擎自己的后续流程（如 `loseHp` 内容里紧接着 `await player.dying(event)`），
 *      因为 `dying` 是**另一个事件**，它的触发照旧 —— 也就是「体力流失看不见，濒死看得见」；
 *   ④ 我们自己的卡技能都是 `game.addGlobalSkill()` 注册的**全局技能**，因此不受影响。
 *
 * ⚠️ 挡不住的部分：同样是**全局技能**的第三方观察者（`lib.skill.global` 里的）。
 *   要连它们也挡，只能对「事件名」下手：`lib.hookmap[事件名] = false` 会让
 *   `gameEvent.trigger()` 直接 return（`gameEvent.ts:487-489`），但那是**全局开关**，
 *   会连我方技能一起静音、且必须 try/finally 恢复 + 联机广播 ⇒ 只在完全自控的短窗口里用。
 * ==========================================================================*/
function yomiSilence(event, who) {
	if (!event || typeof event.untrigger !== "function") {
		return event;
	}
	const list = who || (game.players || []).concat(game.dead || []).filter(Boolean);
	for (const player of list) {
		try {
			event.untrigger(false, player);
		} catch (e) {}
	}
	return event;
}

/**
 * ——— 一对笑面虎 · 「再指一次」重放（2026-12-05 起的主路径）———
 * 创作者口径：把这张牌对选中的两名角色**再结算一次**；完整重放（含响应与无懈），
 * 原牌是否被取消都不影响（追加是一次独立发动）。
 *
 * 两条安全护栏（缺一即违反"不报错、不卡死"底线）：
 *   R1 递归守卫：重放本身也是 useCard，会再次派发 yomi_xiaomianhu_watch ⇒
 *      用 game.__xmhReplayDepth 标记，观察者看到 > 0 直接 return；finally 归零。
 *   R2 异常兜底：整体 try/catch，失败只写 game.log，绝不允许中断对局。
 */
async function yomiXmhReplay(user, card, targets) {
	if (!user || !card || !Array.isArray(targets) || !targets.length) return;
	// 2026-12-05（创作者）：追加结算的**来源/使用者**必须是「原牌的使用者」，不是持牌者。
	//   例：谋杨婉用【万箭齐发】，持牌者只是发动本牌的人；追加那次的伤害来源要记谋杨婉。
	//   原使用者若已死亡/离场：跳过本次追加（最小风险），写日志，不报错。
	if (!user.isAlive() || user.removed) {
		game.log("[笑面虎] 原使用者已死亡，追加跳过");
		return;
	}
	game.log("[笑面虎] 追加结算来源 =", get.translation(user), "→", targets);
	const list = targets.filter(t => t && t.isAlive()).slice(0, 2);
	if (!list.length) return;
	// 【2026-12-05 修】完整复制原牌的可查询描述（属性/花色/点数/颜色），否则火【杀】重放会退化成普通【杀】。
	// 不复制 storage：`_wuxie` 的 filter 读 `event.card.storage?.nowuxie`（standard.js:4231），
	//   复制会把"本牌免无懈"带进重放，违背"重放允许被无懈"的口径；且 storage 里可能有一次性临时标记。
	// 不复制 cards：实体牌的弃置/计数由原牌自己结算，重放传 `cards: []` 避免重复处置。
	const desc = {
		name: get.name(card),
		suit: get.suit(card),
		number: get.number(card),
		nature: get.nature(card),
	};
	// 只复制"显式指定的颜色"（unsure / red / black）；否则让 get.color 从 suit 自然推导。
	if (card.color === "unsure" || (typeof card.color === "string" && lib.color && card.color in lib.color)) {
		desc.color = card.color;
	}
	game.__xmhReplayDepth = (game.__xmhReplayDepth || 0) + 1;
	try {
		await user.useCard({
			card: desc,
			cards: [],
			targets: list,
			addCount: false,
			// C1：重放自身的无懈已提前到「窗口②」问过 ⇒ 这里必须跳过引擎的逐目标无懈检测。
			//   引擎依据：player.useCard 把 nowuxie 挂到 useCard 事件（player.js:7654-7655）；
			//   `_wuxie.filter` 见 `event.getParent().nowuxie` 直接返回 false（standard.js:4243）。
			nowuxie: true,
		});
	} catch (e) {
		game.log("[笑面虎] 重放失败：", (e && e.message) || e);
	} finally {
		game.__xmhReplayDepth = Math.max(0, (game.__xmhReplayDepth || 1) - 1);
	}
}

// C1-MARK-2026-12-05（creator approved）
/**
 * ——— 一对笑面虎 · C1「窗口②」：对**单个目标**发起一次引擎原生的无懈询问 ———
 * 做法：造一个一次性 `useCardToBegin` 探针事件（parent = 原牌 useCard 事件），
 *   直接 `probe.trigger("useCardToBegin")`，让 `_wuxie`（standard.js:4224-4647）
 *   在探针上完整跑一遍「按座次逐个询问 → 无懈卡自身 content → neutralize」。
 *   · 探针**不结算**：`_wuxie` 命中后只调用 `triggerEvent.neutralize()`（standard.js:3136）
 *     ⇒ 探针 `_neutralized = true`，探针自身的 content（emptyEvent）不产生任何效果。
 *   · 因此「无懈是否生效」= `probe._neutralized`；被取消的目标由调用方从追加 targets 剔除。
 *   · 依赖的父链字段：`trigger.getParent().directHit`（standard.js:4470）、`.nowuxie`（:4243）、
 *     `.id`（:4302）—— 探针 parent 设为原牌 useCard 事件，三者天然齐备。
 */
async function yomiXmhAskWuxie(useEvent, target) {
	if (!useEvent || !target || !target.isAlive()) return false;
	const probe = game.createEvent("yomi_xmh_wuxie_probe", false, useEvent);
	probe._yomi_xmh_probe = true;
	probe.player = useEvent.player;
	probe.card = useEvent.card;
	probe.target = target;
	probe.targets = [target];
	// 探针若被事件队列顺带 start，只跑空内容（绝不结算）
	probe.setContent("emptyEvent");
	try {
		const next = probe.trigger("useCardToBegin");
		if (!next) return false;
		// 【v0.20.2 · #2】probe.trigger 会按事件名收集**全部** useCardToBegin 监听者
		//   （gameEvent.ts:623-645），forResult() 会把它们全部执行 ⇒ 探针会误触发其它角色
		//   的真实技能（摸牌/询问响应等）。这里只保留 `_wuxie`（`_` 前缀全局技能，
		//   game/index.js:8888-8890 + addGlobalSkill:6331-6349），其余 todo 全部剪掉；
		//   无懈窗口② 是本技能的本职，必须保留。
		if (Array.isArray(next.doingList)) {
			for (const doing of next.doingList) {
				if (doing && Array.isArray(doing.todoList)) {
					doing.todoList = doing.todoList.filter(item => item && item.skill === "_wuxie");
				}
			}
		}
		await next.forResult();
	} catch (e) {
		game.log("[笑面虎] 窗口② 无懈询问失败（已忽略）：", (e && e.message) || e);
		return false;
	}
	return probe._neutralized === true;
}

/**
 * ——— 一对笑面虎 · 询问持牌者 + 窗口②（C1 主路径）———
 * · 同一张牌只问一次：标记 `use._yomi_xmh_asked`（挂在 useCard 事件上）。
 * · 每位持牌者各问一次（沿用 2026-12-04 口径）；其选中两名后逐个跑窗口②。
 * · 结果写入 `use._yomi_xmh_extra`，由 `yomi_xiaomianhu_extra`（useCardAfter）重放。
 */
async function yomiXmhRunAsk(use) {
	if (!use || use._yomi_xmh_asked) return [];
	use._yomi_xmh_asked = true;
	const targets = use.targets || [];
	const pool = targets.filter(t => t && t.isAlive());
	if (pool.length < 2) return [];
	const xmhCards = p => p.getCards("h", card => card.name === "yomi_xiaomianhu");
	const holders = (game.players || []).filter(p => p && p.isAlive() && xmhCards(p).length);
	if (!holders.length) return [];
	// 用牌者自己持有则先问他（保持旧行为），其余按座次
	const order = holders.includes(use.player) ? [use.player, ...holders.filter(p => p !== use.player)] : holders.slice();
	// 2026-12-05：AI 持牌者跳过 —— chooseTarget 未传 `ai`，AI 分支会走 ai.basic.chooseTarget
	//   （content.ts:7960-7966），第一步 check(...) 必抛 TypeError（ai/basic.js:215）。
	const isXmhHumanHolder = p => p === game.me || p.isOnline2();
	const jobs = [];
	for (const holder of order) {
		if (!isXmhHumanHolder(holder)) {
			game.log("[笑面虎] 跳过 AI 持牌者（AI 无法回答本牌询问）：", holder);
			continue;
		}
		const has = () => xmhCards(holder);
		if (!has().length) continue;
		holder.storage.yomi_xiaomianhu_window = true;
		let chosen = [];
		try {
			const result = await holder
				.chooseTarget({
					prompt: "【一对笑面虎，两头乌角鲨。】：选择两名角色，令此效果对他们各额外结算一次",
					filterTarget: (card, self, target) => pool.includes(target),
					selectTarget: 2,
					forced: false,
				})
				.forResult();
			if (result && result.bool && result.targets && result.targets.length === 2) {
				if (!has().length) {
					game.log("[笑面虎] 【异常】弃牌前手牌已无本牌 —— 代价模型可能已变，请报 lead");
					continue;
				}
				// 【v0.20.2 · #1】has() 是持有者手中**全部**笑面虎副本（不是"剩余"）；
				//   discard(数组) 会整批弃置（player.js:8058-8085）⇒ 只取 1 张。
				await holder.discard(has().slice(0, 1));
				chosen = result.targets.slice(0, 2);
			}
		} finally {
			delete holder.storage.yomi_xiaomianhu_window;
		}
		if (!chosen.length) continue;
		// 窗口②：对选中的两名**各问一次**无懈；被无懈生效者只从追加 targets 剔除
		const keep = [];
		for (const t of chosen) {
			if (!t || !t.isAlive()) continue;
			const wuxied = await yomiXmhAskWuxie(use, t);
			if (wuxied) game.log("[笑面虎] 窗口②：", t, "的追加效果被【无懈可击】抵消（仅剔除该目标，另一名照常）");
			else keep.push(t);
		}
		if (!keep.length) {
			game.log(holder, "的【一对笑面虎】追加被全部无懈，本轮不再追加");
			continue;
		}
		jobs.push({ owner: holder, targets: keep });
		game.log(holder, "发动了【一对笑面虎，两头乌角鲨。】→ 将对", keep, "额外结算一次");
	}
	if (jobs.length) use._yomi_xmh_extra = jobs;
	return jobs;
}


/**
 * ——— 一对笑面虎 · 「额外结算」的落地方式（⚠️ 2026-12-05 起已作废，保留仅用于回滚）———
 * 引擎的 `effectCount` 是**整张牌**重跑一遍（`content.ts:10434`：`goto(11)`），
 * 所以旧实现只能做到"所有目标都再吃一次"，做不到"只让选中的两名再吃一次"。
 * 这里改成**手动对指定目标补跑该牌的 content**：
 *   · 逐目标牌（如【万箭齐发】，`selectTarget:-1` 且无 `multitarget`）：每个目标各建一个事件、`target` 指向它；
 *   · 整体牌（`multitarget: true`）：建一个事件、`targets` 只放这两名。
 * 事件字段照抄引擎 step12 的构造（`content.ts:10344-10390`）：card/cards/player/num/type/skill/
 * multitarget/preResult/baseDamage，保证卡的 content 看到的环境和正常结算一致。
 */
async function yomiXmhExtraResolve(holder, card, cards, trigger, chosen) {
	const list = (Array.isArray(chosen) ? chosen : []).filter(Boolean).slice(0, 2);
	if (!holder || !card || !list.length) {
		return;
	}
	const info = get.info(card, false);
	if (!info || typeof info.content !== "function") {
		return; // 引擎内置字符串 content（极少见）不补跑，避免跑错
	}
	// 【2026-11-01 · 创作者裁定「方案 A」】不再复用卡的 content 重跑整张牌：
	//   旧实现在 useCardAfter 里重建 `card.name` 事件并重放 content，会再次拉起【无懈可击】窗口，
	//   实机报错 `standard.js:4470 Cannot read properties of undefined (reading 'includes')`（_wuxie 内），
	//   而且万箭/南蛮这类多目标牌会出现「只能对一个人结算」。
	//   现在：只对**选中的两名角色各补一次效果**，不重建用牌事件、不开无懈窗口。
	//   · 伤害类牌（杀 / 决斗 / 南蛮 / 万箭 …）⇒ 各补 1 点同源伤害；
	//   · 其它类型（桃园回复 / 五谷摸牌 / 铁索横置 …）⇒ 只记日志，不猜语义（避免又造出引擎级怪 bug）。
	const runOne = async targets => {
		const target = targets && targets[0];
		if (!target || !target.isAlive() || !holder || !holder.isAlive()) {
			return;
		}
		if (get.tag(card, "damage")) {
			await target.damage(1, holder, get.nature(card) || undefined);
		} else {
			game.log(holder, "的", card, "对", target, "的额外结算未实现（非伤害类，按方案 A 只提示）");
		}
	};
	if (info.multitarget) {
		await runOne(list);
	} else {
		for (const target of list) {
			await runOne([target]);
		}
	}
	game.log(card, "对他们额外结算了一次");
}

export const type = "card";

export default {
	name: "yomi_pack_meme",
	// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
	connect: true,

	card: {
		// 猎马风暴：CSV id=31。「弃置场上所有的坐骑。」
		// 实现说明：坐骑在无名杀里是 subtypes `equip3`（+1 马）与 `equip4`（-1 马）。
		// 【V0.13.3 修复 · 为什么"弃不掉别人的坐骑"】
		//   旧实现把全场坐骑收成一个数组，然后 `player.discard(cards)` 由**使用者**一次性弃置。
		//   `player.discard` 的 content 第一行是**无条件**的
		//     `game.log(player, "弃置了", cards)`（content.ts:10904），
		//   随后才 `player.lose(cards)`（:10907）；而 `lose` 会先用
		//     `var hej = this.getCards("hejsx");`（player.js:8842）
		//   把**不在自己五个区域内**的牌 **静默 splice 剔除**（:8843-8845），
		//   剔除后若为空则 `next.resolve()` 直接收场（:8849）——**不报错、日志照打**。
		//   ⇒ 弃别人装备区的坐骑时：日志显示"弃置了某某的马"，牌却留在原主装备区。
		//   （实测对照：两匹马都在**使用者自己**装备区时能正常弃掉 —— 因为 hejsx 命中。）
		//   正解：走引擎的**按持有者分组弃置**管线
		//     `game.loseAsync({ lose_list }).setContent("discardMultiple")`
		//   —— 它内部对每一对 `[持有者, 牌]` 调 `target.lose(...)`
		//   （content.ts:6245-6262），归属正确，`onLose` 亡语也会正常派发。
		//   先例：character/huicui/skill.js:11797、character/sp/skill.js:2875。

		// 不是我害了你，是这个乱世害了你呀!：CSV id=8。宝物（equip5）。卡面：
		// 「你造成的伤害均视为无来源伤害。你使用牌指定目标时可视为是一名其它角色指定的。（结算按你正常结算）」
		// ① 无来源伤害：挂装备自带技能 `yomi_luanshi_haileni_skill`，
		//    在 `damageBegin1`（伤害生效前最后一个可改点）把 params.source 置空并补 `nosource: true`。
		//    引擎先例：`apps/core/noname/library/skill.js:376` `trigger: { source: "damageBegin1" },`。
		//    `nosource` 的消费点在 `apps/core/noname/library/element/player.js:8909-8912`。
		// ② 「可视为是另一名角色指定的」属展示/日志层语义：引擎无「伪造使用者」概念
		//    （`damage` 的 source 决定伤害归属、结算与后续技能，不能替换），故做降级——
		//    在 log 中附加说明，结算仍按本人正常结算（与卡面括号「结算按你正常结算」一致）。

		// 死亡是凉爽的夏夜：CSV id=52。锦囊（无色 3 → 轮转发号 **梅花 5**）。卡面（创作者 2026-10-26 降级定稿）：
		// 「重铸。有一名角色陷入濒死时，在其他效果与响应之前，你可以使用本牌，使其陷入休整状态。
		//   在下轮结束时，其休整结束，并以原本的体力上限、体力值、护甲值回归，并摸四张牌。」
		// ① 「休整」= **引擎原生**：`player.rest(restMap)` / `player.restEnd({hp})`
		//    （`library/element/player.js:9396/9411`；事件内容 `content.ts:12705/12745`），
		//    与十常侍同款 —— 移出游戏、不可操作、跳过其回合，别自己写冻结。
		// ② 时机：「濒死」事件的 trigger 阶段早于一切救援响应（`content.ts:12396-12410`），
		//    故 `trigger:{global:"dying"}` 就是「在其他效果与响应之前」。
		//    不死开关用原生 `trigger.nodying = true`（同处 step② 读它）。
		// ③ 使用方式：观察者只做「提示 → 置窗 → 真 useCard（可被【无懈可击】）→ 清窗」，
		//    **效果全写在卡的 content 里**（手册 §8.2：无懈走 neutralize→finish，
		//    写在观察者里挡不住）。
		// ④ 醒来：「下轮结束」= `global:"roundEnd"` + `game.roundNumber >= 进入轮+1`；
		//    唤醒用 `restEnd({hp:快照hp})` 再把体力上限 / 护甲按快照补齐，最后摸四张。
		// ⑤ 创作者 2026-10-26 定：醒来**严格按快照**体力（hp≤0 ⇒ 回归后立即重新进入濒死）。
		//    ⚠️ 已知引擎细节：`reviveEvent` 里 `if (hp) … else next.hp = 1`（player.js:9498-9502），
		//    所以快照 hp **正好为 0** 时引擎会兜成 1 点、不会立刻再濒死；hp<0 才严格按负数回归。
		// ⑥ 两个入口都走卡定义顶层 `global:[…]`：引擎在卡牌实例化时
		//    `game.addGlobalSkill(name)`（`library/element/card.js:302-311`）。

		// 神行太保陶商之马：CSV id=51，坐骑（无色 2）。卡面：
		// 「-5000。你指定目标或被指定为目标时，必须进行一次判定，若结果为黑色，则取消该目标。
		//   每回合本判定至多进行三次。」
		// ① 距离：`distance:{globalFrom:-5000}` 与本体 -1 马**同族字段**
		//    （赤兔 `distance:{globalFrom:-1}`，card/standard.js:860）。
		//    引擎在 `get/index.js:3734-3746` 对「from 侧」每张装备累加 `globalFrom`，
		//    再 clamp 到最小 1 ⇒「-5000」只是把数字改大，**不需要任何 hack**。
		//    注意 `globalFrom` 只影响「你到别人」的距离，别人到你的距离仍按座次算。
		// ② 判定 / 取消：装备技能 `yomi_shenxingtaibao_zhima_skill`，
		//    `trigger:{global:"useCardToPlayer"}`；黑 ⇒ `useCard 事件.excluded.add(目标)`，
		//    官方先例 `character/onlyOL/skill.js:10986`（ol'sbguliang 取消自身目标）。
		// ③ 次数：`player.storage.yomi_shenxing_n`，≥3 不再判定；清零由
		//    `…_reset` 内部载体在 `global:"phaseBegin"` 完成
		//    （创作者 2026-10-26 定案：**任一角色**回合开始清零 ⇒ 每个回合各 3 次）。

		// 热身：CSV id=33。锦囊。卡面：
		// 「你的牌被响应而未造成伤害时可以使用本牌，令你本回合下一张伤害牌的伤害翻倍。
		//   若响应牌为[无懈可击]，改为伤害变为三倍。」
		// ① 可用窗口：引擎无「被响应时也可用手牌」的通用机制，故以 `enable` 做等效前置条件——
		//    仅当本回合出现过「你使用的牌被响应且未造成伤害」时才可出牌。
		//    痕迹由常驻观察者技能 `yomi_reshen_watch` 写在 `player.storage.yomi_reshen` 上。
		//    观察时点参考 `yomi_pack_core.js:512` 的 `yomi_zheshe_extra`（`trigger:{player:"useCard"}`）。
		// ② 翻倍载体：使用本牌后 `addTempSkill("yomi_reshen_buff", {player:"phaseJieshuBegin"})`
		//    （API 出处 `apps/core/noname/library/element/player.js:11952`；
		//      对象式 expire 先例 `player.js:9529`）。
		//    载体在 `damageBegin1` 改 `trigger.num`，只生效一次后 `removeSkill` 自卸。
		//    倍率取自 `player.storage.yomi_reshen_buff`（2 或 3）。

		// 一对笑面虎，两头乌角鲨。：CSV id=9。锦囊。卡面：
		// 「当有两名角色同时成为完全等价的效果的目标时,你可使用本牌,
		//   令此效果额外对他们结算一次。
		//   注:如南、万、五谷、多目标杀、铁索等均可能满足本牌发动条件。」
		//
		// 【实现路径】本牌自身不产生结算，而是「对**正在发生的**某次用牌追加一次结算」。
		//   引擎没有「使用某张牌时附带他人牌」的通用机制，故采用**全局观察者当场询问**方案：
		//   ① 全局技能 `yomi_xiaomianhu_watch`（见 skill 段）在【任意角色】`useCard` 时点
		//      检查该次用牌的 targets 里是否含 ≥2 名「完全等价」的角色（判据见下）；
		//   ② 满足则**当场**用 `chooseBool` 询问用牌者（= trigger.player，即持牌者，
		//      由 content 开头的 `player !== trigger.player` 座位守卫筛出）；
		//   ③ 确认后弃置本牌，并**立即对同一个 useCard 事件对象**
		//      `trigger.effectCount += 1`，令引擎随后重跑一次目标结算。
		//   ⚠️ 已废止旧设计「写 storage 痕迹、等玩家以后再出牌补加」——
		//      旧路径存在「痕迹存在期间该用牌已结算完毕」的时序窗口（复审确认不可靠）。
		//
		// ⚠️ 「完全等价」的工程判据（**等效近似，不是卡面原义**，必须写明）：
		//   卡面原义是「效果对两名角色完全等价」——引擎无法在结算前静态判定
		//   「某一效果对两个目标是否等价」（效果逻辑由各自 content 决定）。
		//   故取**可静态比较的状态指纹**：同一张牌的多个目标中，
		//   存在 2 名角色满足「体力值、手牌数、装备区牌数」三项完全相同 → 视为等价。
		//   这是充分条件而非必要条件：它保证「南蛮/万箭/五谷/多目标杀/铁索」这类
		//   「对目标一视同仁」的牌在其目标状态相同时可发动，同时避免对
		//   「决斗/顺手牵羊」这类目标差异化结算的牌误判。
		//   统计口径：见 `yomi_xiaomianhu_watch` 的 `fingerprint` 实现（体力值|手牌数|装备数）。

		// 这就不奇怪了：CSV id=48。锦囊。卡面：
		// 「这张牌不可被响应,不会被无效。你使用另一张牌时,可将本牌一起打出,
		//   如此做,那张牌具有以下效果之一:①无视距离和次数限制;②不可被响应;
		//   ③不会被无效;④额外指定一名目标(合理解释);⑤造成任意一种属性伤害(你选定);
		//   ⑥成为无来源牌(合理解释)。」
		//
		// 【落地说明】分两半：
		//  ① 前半句「不可被响应、不会被无效」——由本牌 content 里挂上的
		//     `card.storage.nowuxie = true`（消费点 standard.js:4230-4233）与
		//     `yomi_buqiguaile_self`（`mod.cardRespondable` 对本品返回 false）实现。
		//  ② 后半句「与另一张牌一起打出」——【问题 6 已改为自动窗口】：
		//     per-owner 观察者 `yomi_buqiguaile_watch` 挂在每个玩家身上，
		//     **只用牌者本人** `useCard` 时才被引擎派发（本轮 v4：原来用 `global` 型，
		//     任何人用任何牌都会进 content → 询问刷爆）；
		//     若该角色手上还有本牌，就 `chooseBool` 询问是否一起打出；
		//     确认后 `discard` 本牌，并 `chooseControl` 六选一（①②③④⑤⑥；④ 于 2026-10-27 补回）
		//     把效果施加到**那张被使用的牌**上。
		//     ⚠️ 旧设计「先出本牌 → addTempSkill(yomi_buqiguaile_escort) 挂窗口」
		//        已废止（用户指出方向说反了）；本牌现 `enable() { return false; }`。
	},

	skill: {
		// 「不是我的你，是乱世」的伤害改写载体：装备期间常驻，卸下即失去。
		yomi_luanshi_haileni_skill: {
			forced: true,
			charlotte: true,
			popup: false,
			// 你造成的伤害 → 用 source 时点（先例 skill.js:376 同）
			// 【2026-11-02 · 创作者裁定 P1】卡面后半句「可视为他人指定」**已删除**：
			//   引擎里"指定者"只有 useCard.player 一个字段，中途改写会重入爆栈（实测），
			//   重建事件又与"结算按你正常结算"冲突 ⇒ 文案与实现一并去掉，只保留前半句。
			trigger: { source: "damageBegin1" },
			async content(event, trigger, player) {
				const source = trigger.source || trigger.player;
				// ── 前半句：你造成的伤害视为无来源 ──
				// 只为「你造成」的伤害动手；已经是无来源的伤害不重复处理。
				if (source !== player || trigger.nosource) return;
				trigger.nosource = true; // 消费点：player.js:8909-8912
				trigger.source = null; // 双保险：清掉来源，避免来源类技能继续生效
				game.log(player, "造成的伤害", "#y视为无来源伤害");
				game.log(player, "【已生效】乱世哈雷尼 → 你造成的这次伤害视为无来源伤害");
			},
		},

		// 热身的观察者：常驻判定「你使用的牌被响应且未造成伤害」。
		// 判据（2026-11-01 重写后的现状，实际代码在本技能 content 里）：
		//   ① `useCard`：你出的是一张带目标、且 `get.tag(card, "damage")` 的牌 ⇒ 在**用牌事件自身**打标
		//      `trigger.__yomiReshen = { damaged: false, ratio: 2 }`（不依赖任何响应钩子）；
		//   ② `damageAfter`（source=你）⇒ 打 `damaged = true`；
		//   ③ `useCardAfter`（未受伤）⇒ 开窗口；【FH-001】再加 `eventNeutralized` 入口：
		//      被【无懈可击】无效时倍率抬到 3（卡面后半段，旧版卡Responded 方案废弃时一并丢失）。
		// 神行太保陶商之马 · 判定取消目标（装备技能，必发）
		// 死亡是凉爽的夏夜 · 濒死窗口（全局入口；卡定义 global:[…] 注册）
		// ⚠️ 手册 §8.1：global 型技能的 content 会按「当前玩家数」各跑一次 ⇒
		//    filter 必须带「本技能（本玩家）与该事件相关」的门：**自己手上有本牌**才问。
		yomi_siwang_shiliangshuang_use: {
			nopop: true,
			forced: true,
			charlotte: true,
			trigger: { global: "dying" },
			filter(event, player) {
				const target = event.player;
				if (!target || target.isRest()) {
					return false;
				}
				if (target.hp > 0) {
					return false;
				}
				// 相关门：自己手牌里有本牌
				return player.countCards("h", card => card.name === "yomi_siwang_shiliangshuang") > 0;
			},
			async content(event, trigger, player) {
				const target = trigger.player;
				if (!target) {
					return;
				}
				const result = await player
					.chooseBool(`死亡是凉爽的夏夜：是否对${get.translation(target)}使用？`)
					.set("ai", () => {
						// AI：只在「救自己 / 队友」时才用（救人牌，不给敌人白送一张）
						return get.attitude(player, target) > 0;
					})
					.forResult();
				if (!result.bool) {
					return;
				}
				const ownCard = player.getCards("h", card => card.name === "yomi_siwang_shiliangshuang")[0];
				if (!ownCard) {
					return;
				}
				// 观察者只置窗；效果在卡的 content（无懈可击挡得住）
				player.storage.yomi_siwang_window = { target, dying: trigger };
				try {
					await player.useCard(ownCard, target).set("_yomi_sgb_respond", true);
				} finally {
					delete player.storage.yomi_siwang_window;
				}
			},
		},
		// 死亡是凉爽的夏夜 · 下轮结束醒来（全局入口）
		// 门：存在「属于我 / 我代管」的沉睡记录且已跨轮；content 里先给记录打 done 标记再处理
		//   （global 型技能每人一份 ⇒ 用 done 做一次性认领，避免同一记录被处理 N 次）
		yomi_siwang_shiliangshuang_wake: {
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			nopop: true,
			trigger: { global: "roundEnd" },
			filter(event, player) {
				const list = game.yomi_siwang_sleep || [];
				return list.some(
					rec =>
						!rec.done &&
						rec.round >= 0 &&
						game.roundNumber >= rec.round + 1 &&
						(!rec.owner || rec.owner === player || rec.owner.isDead())
				);
			},
			async content(event, trigger, player) {
				const list = (game.yomi_siwang_sleep || []).filter(
					rec =>
						!rec.done &&
						rec.round >= 0 &&
						game.roundNumber >= rec.round + 1 &&
						(!rec.owner || rec.owner === player || rec.owner.isDead())
				);
				for (const rec of list) {
					// 一次性认领（同步置位，后面的 await 不会让别的副本重复处理）
					rec.done = true;
					const target = rec.target;
					if (!target || target.isDead()) {
						const idx = game.yomi_siwang_sleep.indexOf(rec);
						if (idx >= 0) {
							game.yomi_siwang_sleep.splice(idx, 1);
						}
						continue;
					}
					// 【2026-10-27 口径（创作者定案 · 方案 A）】醒来 = 避险结束、**赊一条命**：
					//   ① 先用合法体力复活（引擎 `reviveEvent` 会把 hp=0 兜成 1，见 `player.js:9498-9502`，
					//      所以不能直接把 ≤0 的快照塞进去）；
					//   ② 补回体力上限 / 护甲；
					//   ③ **先摸四张**（否则"回归并摸四张"的顺序反了，且玩家来不及拿桃自救）；
					//   ④ 再把体力精确压回「进入安眠时的体力值」（≤0 也精确到 0），
					//      用 `target.loseHp(delta)` —— 它在自己的 content 里 `await player.dying(event)`
					//      （`content.ts:12258-12282`），所以濒死是**引擎自己走的正常链路**，绝不手工建事件
					//      （手工建 = 上一版「0 血无敌」的根因：事件被打断就把角色永久留在 `_status.dying`）。
					//   ⑤ 这次体力流失用 `yomiSilence()` 屏蔽掉**其他角色**对 `loseHp` 事件的观察
					//      （官方 API `event.untrigger(false, player)` → 该事件不再触发这些玩家的非全局技能），
					//      但 `dying` 是另一个事件、照常求桃 —— 也就是"流失看不见，濒死看得见"。
					try {
						if (Array.isArray(_status.dying) && _status.dying.includes(target)) {
							_status.dying.remove(target);
							game.broadcast(list => {
								_status.dying = list;
							}, _status.dying);
						}
					} catch (e) {}
					try {
						target.classList.remove("out");
						delete target.nodying;
					} catch (e) {}
					const snapHp = typeof rec.snap.hp === "number" ? rec.snap.hp : 1;
					await target.restEnd({ hp: Math.max(1, snapHp) });
					const dh = rec.snap.maxHp - target.maxHp;
					if (dh > 0) {
						await target.gainMaxHp(dh);
					} else if (dh < 0) {
						await target.loseMaxHp(-dh);
					}
					const hj = rec.snap.hujia - (target.hujia || 0);
					if (hj) {
						await target.changeHujia(hj, null);
					}
					await target.draw(4);
					// ④⑤ 把体力压回快照值；delta 按「当前体力 - 目标体力」现算，天然吸收上限变动
					const delta = target.hp - snapHp;
					if (delta > 0) {
						await yomiSilence(target.loseHp(delta));
					}
					const idx = game.yomi_siwang_sleep.indexOf(rec);
					if (idx >= 0) {
						game.yomi_siwang_sleep.splice(idx, 1);
					}
				}
			},
		},

		yomi_shenxingtaibao_zhima_skill: {
			// 必发（卡面「必须进行」）：forced ⇒ 不弹询问
			forced: true,
			trigger: { global: "useCardToPlayer" },
			// ⚠️ 手册 §8.1：global 型 trigger 会按「拥有该技能的玩家」各派发一份 ⇒
			//    filter 必须自带「与本技能相关」的门，否则同一次用牌会被问/判多次。
			//    这里只有「使用者或目标就是本技能持有者」这一份才放行。
			filter(event, player) {
				if (!player.isIn()) {
					return false;
				}
				if (event.player !== player && event.target !== player) {
					return false;
				}
				// 每回合至多三次（计数由 …_reset 在任一角色回合开始时清零）
				return (player.storage.yomi_shenxing_n || 0) < 3;
			},
			async content(event, trigger, player) {
				const target = trigger.target;
				const useCard = trigger.getParent("useCard");
				if (!target || !useCard) {
					return;
				}
				// 幂等兜底：同一目标已被取消过就不再判定
				const excluded = useCard.excluded || [];
				if (excluded.includes(target)) {
					return;
				}
				player.storage.yomi_shenxing_n = (player.storage.yomi_shenxing_n || 0) + 1;
				const judge = player.judge(card => (get.color(card) === "black" ? 1 : 0));
				judge.judgestr = "神行太保";
				const result = await judge.forResult();
				// 黑 ⇒ 取消该目标（你是使用者 ⇒ 取消该目标；你是被指定者 ⇒ 取消你自己；
				// 两种情况在 useCardToPlayer 事件里都是同一个 trigger.target）
				if (result.color === "black") {
					excluded.add(target);
					game.log("【神行太保陶商之马】令", target, "不再是", trigger.card, "的目标");
					game.log(player, "【已生效】神行太保陶商之马 → 判定黑桃，", target, "不再是", trigger.card, "的目标（本回合第", player.storage.yomi_shenxing_n, "次）");
				} else {
					game.log(player, "【未生效】神行太保陶商之马 → 判定非黑，目标不变（本回合第", player.storage.yomi_shenxing_n, "次）");
				}
			},
			group: ["yomi_shenxingtaibao_zhima_reset"],
		},
		// 内部载体：每回合三次的计数清零（任一角色回合开始）
		yomi_shenxingtaibao_zhima_reset: {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { global: "phaseBegin" },
			filter(event, player) {
				return player.isIn() && (player.storage.yomi_shenxing_n || 0) > 0;
			},
			content(event, trigger, player) {
				delete player.storage.yomi_shenxing_n;
			},
		},

		yomi_reshen_watch: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// 【2026-10-27 实机报错修复 · 弹窗永远不出来】
			//   旧 trigger 里挂了 `cardResponded` —— **引擎里根本没有这个事件名**（全仓 grep 0 命中），
			//   于是「被响应」这一半永不触发 ⇒ 热身永远不可用（创作者实机：杀被闪抵消后没有弹窗）。
			//   现改用引擎真实数据：
			//     · `respond` 事件的 `respondTo = [用牌者, 被响应的那张牌]`
			//       （`content.ts:5716-5717` 在 `player.respond(...)` 上设的）⇒ 判定"谁被响应"；
			//     · `damageAfter`（source=自己）⇒ 判定这次用牌有没有造成伤害；
			//     · `useCardAfter`（player=自己）⇒ 本次结算收尾时一次性结论：被响应 + 没有伤害 = 开窗口。
			// 【2026-11-01 第三版】实机探针证明 `respond` 钩子在引擎里不收不到（只看到 useCardAfter 触发），
			//   所以彻底改为「用牌事件对象自记」：useCard 打标 → damageAfter 标伤害 → useCardAfter 判定。
			// 【FH-001 · 2026-11-13】加 `eventNeutralized`（官方先例：character/newjiang/skill.js:4622）：
			//   卡面后半段「若响应牌为[无懈可击]，改为伤害变为三倍」此前**没有任何代码实现**（ratio 恒为 2）。
			//   被【无懈可击】无效的牌不会再产生伤害，只能靠「被无效」这个引擎真实事件补上 3 倍分支。
			// 【FH-001b · 2026-11-13】监听角色必须是 global：无懈的 content 是
			//   `event.getParent(2)._trigger.neutralize()`（card/standard.js:3131-3136）⇒ eventNeutralized
			//   在「被无懈的那个事件」自身上触发。两张无懈对消时，被无效的是**对方那张无懈**（player=对方）
			//   ⇒ 用 player 角色根本收不到；必须 global + 沿父链找回自己的用牌。
			trigger: { player: ["useCard", "useCardAfter"], global: ["eventNeutralized"], source: "damageAfter" },
			async content(event, trigger, player) {
				// 【一次性 debug 探针】只统计「本观察者是否真被引擎触发过」，不改任何行为 ✓
				try {
					const box = (game.__yomiObserverHits = game.__yomiObserverHits || {});
					const key = "yomi_reshen_watch";
					if (!box[key]) {
						box[key] = { n: 0, first: new Date().toISOString().slice(11, 19), via: (trigger && trigger.name) || (event && event.name) || "?" };
						game.log("[观察者] " + key + " 首次触发 via " + box[key].via);
					}
					box[key].n++;
					box[key].last = new Date().toISOString().slice(11, 19);
				} catch (e) {}
				const tn = event.triggername;
				// ① 我使用了一张**有目标**的牌 ⇒ 直接在这个用牌事件对象上打标（不依赖 respond 钩子）
				if (tn === "useCard") {
					if (!trigger.card || !(trigger.targets || []).length) {
						return;
					}
					// 【2026-11-01 修回归】只对**会造成伤害的牌**开窗；否则顺拆/兵粮/桃园这类非伤害牌也会弹「是否使用热身」（实机）
					if (!get.tag(trigger.card, "damage")) {
						return;
					}
					// 版本横幅：用于区分「页面还是旧代码」（FH-001b）
					if (!game.__yomiReshenVer) {
						game.__yomiReshenVer = 1;
						game.log("[热身] FH-001b 已加载（无懈可击 → 三倍）");
					}
					// ratio 默认 2；本次结算里出现【无懈可击】时在 ②b 改成 3
					trigger.__yomiReshen = { damaged: false, ratio: 2 };
					return;
				}
				// ② 这张牌造成了伤害 ⇒ 打脏标记
				if (tn === "damageAfter") {
					const yomiUseEvt = trigger.getParent("useCard");
					if (yomiUseEvt && yomiUseEvt.__yomiReshen && yomiUseEvt.card === trigger.card) {
						yomiUseEvt.__yomiReshen.damaged = true;
					}
					return;
				}
				// ②b 本次结算里出现了【无懈可击】⇒ 卡面后半段：倍率 3
				//   被无效的事件可能是我这张牌本身，也可能是「别人那张无懈」（两发无懈对消时）
				//   ⇒ 一律沿父链找到我打过标的 useCard 事件。
				if (tn === "eventNeutralized") {
					let evt = trigger;
					let marked = null;
					for (let i = 0; evt && i < 40; i++) {
						if (evt.__yomiReshen) {
							marked = evt;
							break;
						}
						evt = evt.parent;
					}
					if (!marked) {
						return;
					}
					marked.__yomiReshen.ratio = 3;
					game.log(player, "【已生效】热身 → 本次结算里出现了【无懈可击】，倍率提升为 3 倍");
					return;
				}
				// ③ 结算完毕：有目标 + 未造成伤害 ⇒ 开窗口
				if (tn !== "useCardAfter") {
					return;
				}
				const seen = trigger.__yomiReshen;
				if (!seen) {
					return;
				}
				delete trigger.__yomiReshen;
				if (seen.damaged) {
					return;
				}
				if (trigger.card && get.name(trigger.card) === "yomi_reshen") {
					return;
				}
				player.storage.yomi_reshen = true;
				player.storage.yomi_reshen_ratio = seen.ratio;
				game.log(player, "的牌被响应且未造成伤害，可以使用【热身】");
				// 【2026-11-01】卡级 enable 已关闭 ⇒ 由窗口主动询问（玩家点「取消」即放弃本次机会）
				const yomiReshenCards = player.getCards("h", c => get.name(c) === "yomi_reshen");
				if (!yomiReshenCards.length) {
					delete player.storage.yomi_reshen;
					return;
				}
				// 【2026-11-01 修复】改用 chooseToUse：
				//   旧写法 chooseBool + player.useCard 在观察者上下文里不弹窗（实机确认）；
				//   现在走引擎标准用牌流程，弹窗即正常的「选择要使用的牌」，并用 filterCard 覆盖
				//   卡级 `enable: false`（否则会被引擎过滤掉，点了也没反应）。
				const yomiUseReshen = await player
					.chooseToUse("你的牌被响应且未造成伤害，是否使用【热身】？（取消即放弃本次机会）")
					// 【2026-11-02 修】字符串形式创建的 chooseToUse 事件**没有 filterTarget 字段**，
					//   官方技能（如一将成名 yijiang/skill.js:14698）会直接 `event.filterTarget(...)` ⇒ 崩。
					// 【2026-11-13 修】但原来补的是**恒真**函数 `() => true` —— 事件级 filterTarget 会**盖掉**
					//   卡自己的目标限制（热身的 `toself` + `selectTarget:1` + `filterTarget: t===player`），
					//   于是热身能对全场任意角色使用（创作者实机）。按《卡牌目标填写规范》④「只对自己」：
					//   事件级也必须是「只能选自己」，三个形参（card, 用牌者, 目标）一个不能少。
					.set("filterTarget", (card, self, target) => target === self)
					.set("filterCard", c => get.name(c) === "yomi_reshen")
					.set("ai", () => (player.countCards("h", c => get.tag(c, "damage")) > 0 ? 1 : 0))
					.forResult();
				// 防守：chooseToUse 在「无可选牌 / 被自动取消」时 forResult() 可能返回 undefined（实机报错 13 条）
				if (!yomiUseReshen || !yomiUseReshen.bool) {
					// 放弃则清掉痕迹（避免下次误判）
					delete player.storage.yomi_reshen;
					delete player.storage.yomi_reshen_ratio;
					return;
				}
			},
		},

		// 热身的翻倍载体：本回合下一张伤害牌伤害 ×倍率，只生效一次后自卸。
		yomi_reshen_buff: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// 【2026-11-02 修】原来是 `source: "damageBegin1"`：一旦伤害"无来源"（如装备【不是我害了你…】
			//   把造成的伤害改为无来源），source 角色根本匹配不上 ⇒ 热身的翻倍彻底失效（实机）。
			//   改为 global 触发，并用"沿父链找回本次用牌者"认定归属，无来源也照样生效。
			// 【Patch3-a · 乘除区】搬到 Begin3：priority 降序排序（gameEvent.ts:424/426/573）⇒ 值大先跑，
			//   故乘除用负 priority 才能排在 priority 0 的「加减」之后。
			priority: -1,
			trigger: { global: "damageBegin3" },
			filter(event, player) {
				const use = event.getParent("useCard");
				// 不要求 event.source 存在（无来源伤害时必须照样生效）；来源若存在则由 content 再判一次
				return !!(use && use.player === player);
			},
			async content(event, trigger, player) {
				const source = trigger.source || trigger.player;
				if (source && source !== player) return;
				const ratio = player.storage.yomi_reshen_buff || 2;
				// 【Patch3-a】原来写 `(trigger.num || 1)`：搬到 Begin3 后，Begin2 阶段把伤害取消成 0 的情况
				//   会被 `|| 1` 错当“未设置”而膨胀成 ratio 点。改为只对“非数字”兑底 ⇒ 0 点伤害保持 0（创作者口径②）。
				trigger.num = (typeof trigger.num === "number" ? trigger.num : 1) * ratio;
				game.log(player, "的伤害因", "#y热身", "变为", trigger.num, "点");
				player.removeSkill("yomi_reshen_buff");
				delete player.storage.yomi_reshen_buff;
			},
		},

		// ==================================================================
		// 卡 9【一对笑面虎，两头乌角鲨。】的全局观察者
		// ==================================================================
		// 必须注册为全局技能（文件末尾 `registerMemeGlobalSkills`），
		// 否则只会在「本技能的拥有者」身上监听，无法观察**任意角色**的用牌。
		//
		// 时点（C1，2026-12-05 起）：`useCardToBegin`（用牌者 = 监听对象），priority 4 < `_wuxie` 的 5，
		//   同一 doing 内先让引擎问完**原牌窗口①（目标1）**，再问持牌者 + **窗口②**，
		//   然后把追加结算留到 `useCardAfter`（`yomi_xiaomianhu_extra`）。
		//   旧的 `useCard`（step 4）时点已作废：那样窗口② 会排在原牌所有无懈窗口之前，
		//   且原牌结算尚未开始，不符合创作者 2026-12-05 选定的 C1 顺序。
		yomi_xiaomianhu_watch: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// C1（2026-12-05 创作者选定）：时点 `useCard` → `useCardToBegin`。
			//   priority 4（=400）< `_wuxie`（5 ⇒ 500；它带 silent ⇒ 501，见 get/index.js:621-635），
			//   同一 doing 内**先问原牌窗口①（目标1）再跑本观察者**：
			//     窗口①(目标1) → 问持牌者 → 窗口② → 其余目标窗口① → 原牌结算 → 追加结算(useCardAfter)
			//   引擎按 priority **降序**执行（content.ts:4026-4033 `event.current = usableSkills[0]`；
			//      gameEvent.ts:426/573 的 sort 也是 `b.priority - a.priority`）⇒ 排在 501 之后必须写 < 5。
			priority: 4,
			trigger: { player: "useCardToBegin" },
			filter(event, player) {
				// R1 递归守卫：重放自身也是 useCard，会再次派发本观察者
				if (game.__xmhReplayDepth > 0) return false;
				// 窗口② 的探针事件不触发本技能（否则自己问自己 ⇒ 递归）
				if (event._yomi_xmh_probe) return false;
				// 座位守卫（本技能为全局技能，按座位各派发一次）
				if (player !== event.player) return false;
				const use = event.getParent("useCard");
				// 同一张牌只问一次（标记挂在 useCard 事件上）
				if (!use || use._yomi_xmh_asked) return false;
				if (!use.card) return false;
				if (get.name(use.card) === "yomi_xiaomianhu") return false;
				const targets = use.targets;
				if (!targets || targets.length < 2) return false;
				return targets.filter(t => t && t.isAlive()).length >= 2;
			},
			async content(event, trigger, player) {
				// 【一次性 debug 探针】只统计「本观察者是否真被引擎触发过」，不改任何行为
				try {
					const box = (game.__yomiObserverHits = game.__yomiObserverHits || {});
					const key = "yomi_xiaomianhu_watch";
					if (!box[key]) {
						box[key] = { n: 0, first: new Date().toISOString().slice(11, 19), via: (trigger && trigger.name) || (event && event.name) || "?" };
						game.log("[观察者] " + key + " 首次触发 via " + box[key].via);
					}
					box[key].n++;
					box[key].last = new Date().toISOString().slice(11, 19);
				} catch (e) {}
				if (game.__xmhReplayDepth > 0) return;
				if (trigger._yomi_xmh_probe) return;
				if (player !== trigger.player) return;
				const use = trigger.getParent("useCard");
				if (!use || use._yomi_xmh_asked) return;
				await yomiXmhRunAsk(use);
			},
		},

		// 一对笑面虎 · 追加结算（`useCardAfter` 分支：无懈已在 C1 观察者的「窗口②」问过，这里只重放）
		yomi_xiaomianhu_extra: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// S14（2026-12-05）：原使用者可能在追加前死亡/离场。没有这两项时，
			//   引擎在 filterTrigger 阶段就把本技能过滤掉（library/index.js:11064-11069），
			//   连「跳过」日志都不会出现；加上后 content 会走到 yomiXmhReplay 的守卫里写日志。
			forceDie: true,
			forceOut: true,
			trigger: { player: "useCardAfter" },
			filter(event, player) {
				// 重放自身不得再触发本技能（R1 的 After 侧）
				if (game.__xmhReplayDepth > 0) return false;
				if (event._yomi_xmh_extra && event._yomi_xmh_extra.length) return true;
				// C1 兜底：主询窗口没跑（例如目标1 的 useCardToBegin 被无懈取消后引擎不再派发）时，
				//   在结算后补问一次 —— 宁可晚问，也不静默丢询问（晚问 = A 的时序）。
				if (event._yomi_xmh_asked) return false;
				if (!event.card || get.name(event.card) === "yomi_xiaomianhu") return false;
				if (!event.targets || event.targets.length < 2) return false;
				return (game.players || []).some(p => p && p.isAlive() && p.countCards("h", c => c.name === "yomi_xiaomianhu"));
			},
			async content(event, trigger, player) {
				let xmhJobs = trigger._yomi_xmh_extra || [];
				delete trigger._yomi_xmh_extra;
				if (!xmhJobs.length) {
					game.log("[笑面虎] C1 主询窗口未执行（目标1 事件可能被取消），改在结算后兜底询问");
					xmhJobs = await yomiXmhRunAsk(trigger);
				}
				for (const job of xmhJobs) {
					if (!job || !job.owner || !Array.isArray(job.targets) || !job.targets.length) continue;
					// 2026-12-05：完整重放（含响应）；无懈已在窗口② 问过 ⇒ 重放 nowuxie:true
					// 来源 = 原牌使用者（useCardAfter 的 trigger 就是原 useCard 事件）
					// 注：job.owner 仍只用于日志「谁发动了本牌」
					await yomiXmhReplay(trigger.player, trigger.card, job.targets);
				}
			},
		},

		// ==================================================================
		// 卡 48【这就不奇怪了】的配合技能
		// ==================================================================
		// ── ① 本牌自身「不可被响应、不会被无效」的常驻载体 ──
		// 挂在本牌使用时（由 content 里 addTempSkill 挂给使用者），
		// 负责对**本牌自身**打 nowuxie 与关闭响应。
		// 「不会被无效」的既定 key = `card.storage.nowuxie = true`
		//   （消费点 apps/core/card/standard.js:4230-4233 `if (event.card.storage?.nowuxie) return false;`
		//     在 `_wuxie` 的无懈可击过滤器上；本项目先例 yomi_pack_reactive.js:301-311）。
		// 「不可被响应」= `mod.cardRespondable` 返回 false
		//   （过滤器 lib.filter.cardRespondable 在 apps/core/noname/library/index.js:11358；
		//     player.js:689 / :3051 / :13992 / :14074 是消费点）。
		yomi_buqiguaile_self: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			mod: {
				cardRespondable(card, player) {
					// 仅对自己这张牌生效（用 name 判定，避免影响其他牌）
					if (card && card.name === "yomi_buqiguaile") return false;
				},
			},
		},

		// ── ② 【问题 6 修复】「你使用另一张手牌时可一起打出」的全局观察者 ──
		// ⚠️ 旧设计（已废止）：让玩家**先出本牌**，content 里把 `yomi_buqiguaile_escort`
		//    挂到自己身上（`addTempSkill`）来模拟「下一次用牌的窗口」——
		//    这正是用户指出「说反了」的地方：本牌不该被主动打出，应在**你用别的牌**时被询问。
		// 新设计：本技能**per-owner** 挂到「持有本牌的玩家」身上，
		//    在**该玩家自己**`useCard` 的时点观察；只有「用牌者手上恰好还有本牌」才询问。
		//
		// 【本轮修复 v4 · 询问滤得太宽】原方案是 `{ global: "useCard" }` + 全局注册，
		//   于是**任何人用任何牌都会进 content**（97 局实测单会话累计 2480 次、
		//   via=useCard），询问刷爆。根因是角色选错了：卡面要求的是「**你**使用另一张牌」，
		//   而 `global` 型对全场每一次 useCard 都触发。
		//
		// 现在改为 per-owner（`player` 型）：
		//   · 准入条件由引擎负责 —— `apps/core/noname/library/index.js:11078-11080`
		//       `!Object.keys(info.trigger).some(role => {`
		//         `if (role !== "global" && player !== event[role]) { return false; }`
		//     即 `player` 型要求「技能拥有者 === event.player」→ 只有【你用牌】时才进来，
		//     天然满足卡面「你用另一张手牌时」，filter 里不再需要任何身份守卫。
		//   · **必须**同时从 `registerMemeGlobalSkills` 的全局注册列表里摘掉：
		//     `player` 型技能被全局注册时，引擎会把**同一个技能名**按座位各派发一次
		//     （`apps/core/noname/library/element/gameEvent.ts:624`
		//       `doing.addList(lib.hook.globalskill[role + "_" + name]);`
		//      位于 :523 `let player = start;` … :631 `player = player.nextSeat;` 的 do-while 内），
		//     `lib.skill.global` 里的技能在任何座位都能通过 `filterTrigger`
		//     （`index.js:11058` `game.expandSkills(player.getSkills("invisible").concat(lib.skill.global))`），
		//     结果是「一个座位问一次」→ 恰好复现用户报告的多问。
		//   · 改成 per-owner 后**不能**只靠全局注册，必须有人把它挂到持有者身上。
		//     本文件同包已有先例：`yomi_pack_reactive.js:151` `player.addSkill("yomi_respond_watch");`
		//     （暗置应对牌时挂上 per-owner 观察者，:178 `player.removeSkill("yomi_respond_watch")` 摘掉）。
		//     卡 48 的牌**常驻手牌**、没有"暗置/翻开"的生命周期，所以这里用更简单且等价的做法：
		//     在本文件的 arenaReady 注册回调里，**给每个玩家补齐一次** `addSkill`
		//     （见文件末尾 `_yomiMemeRegisterAll` 的 `_yomiGrantBuqiguaileWatch`）。
		//     这比全局注册更精确：技能只存在于持有者身上，别人压根不会被派发。
		//
		// 六选一效果：① 无视距离与次数 ② 不可被响应 ③ 不会被无效
		//            ④ 额外指定一名目标 ⑤ 造成任意属性伤害 ⑥ 成为无来源牌
		//            （④ 曾因「引擎无事后加目标 API」被删；2026-10-27 用官方 skill 同款写法补回：
		//              在 useCard 触发期直接 `trigger.targets.push(target)`，
		//              先例 `character/key/skill.js:4018-4023` erika_yousheng）
		yomi_buqiguaile_watch: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// `player` 型：引擎只在**技能拥有者自己用牌**时派发（index.js:11078-11080）。
			trigger: { player: "useCard" },
			async content(event, trigger, player) {
				// 【一次性 debug 探针】只统计「本观察者是否真被引擎触发过」，不改任何行为 ✓
				try {
					const box = (game.__yomiObserverHits = game.__yomiObserverHits || {});
					const key = "yomi_buqiguaile_watch";
					if (!box[key]) {
						box[key] = { n: 0, first: new Date().toISOString().slice(11, 19), via: (trigger && trigger.name) || (event && event.name) || "?" };
						game.log("[观察者] " + key + " 首次触发 via " + box[key].via);
					}
					box[key].n++;
					box[key].last = new Date().toISOString().slice(11, 19);
				} catch (e) {}
				// ★ 事件主体 = 用牌者（global 型只跑一次，此守卫是防御性冗余）
				// ★ 事件主体 = 用牌者。`player` 型 trigger 已被引擎保证
				//   「技能拥有者 === event.player」（index.js:11078-11080），
				//   此守卫保留为防御性冗余（与同文件既有写法一致，且不依赖引擎实现细节）。
				const user = trigger.player;
				if (!user || player !== user) return;
				// 技能栏入口（`yomi_buqiguaile_use`）自己打出的那张牌：本牌已经"一起打出"，不要再问一次
				if (user.storage.yomi_buqiguaile_skipwatch) return;
				const card = trigger.card;
				if (!card) return;
				// 不对「本牌自己」再次询问（本牌已 enable=false，此处为防御）
				if (card.name === "yomi_buqiguaile") return;
				// ⚠️ 必须是**手牌**（排除装备区/技能视为的牌）。
				// 【修复】原写法用**裸属性** `c.position === "h"` —— 该属性不可靠：
				//   ① 引擎权威的取区域方式是**函数** `get.position(card[, ordering])`
				//      （apps/core/noname/get/index.js:3905 `position(card, ordering) {`）；
				//      本体先例 apps/core/character/refresh/skill.js:9116
				//      `return get.position(i) === "h";`、
				//      apps/core/character/yingbian/skill.js:2453
				//      `if (get.position(card) === "h" && ...)`。
				//   ② `get.position` 是 **DOM 判定**（get/index.js:3921-3948 读
				//      `card.destiny.classList`：handcards→"h"、discardPile→"d"、
				//      ordering→`ordering ? "o" : "d"`）。
				//      —— 用牌时牌可能已进入处理区/ordering，
				//      此刻位置既可能是 "h" 也可能是 "o"，用位置判定「是否来自手牌」
				//      在 `useCard` 时点**不可靠**。
				//   ③ 故改用**位置无关**的判据：把本次用到的实体牌与
				//      「使用者当前手牌」取交 —— 只要本次用牌消耗的实体牌里
				//      有牌属于其手牌集合，即认定「使用了手牌」。
				//      依据：`trigger.cards` 是 useCard 的实体牌列表
				//      （content.ts:11287 `event.cards = cards.map(i => (i.cards ? i.cards : [i])).flat();`
				//       即把 vcard 展平成实体牌），与 `player.getCards("h")` 同域可比。
				//
				// 【2026-10-27 实机报错修复 · 弹窗永远不出来】
				//   ⚠️ 上面 ③ 这条"与当前手牌取交"**在 useCard 时点必然失败**：
				//   `useCard` 事件派发时，实体牌已经被移出手牌（进入处理区/ordering），
				//   所以 `handCards.includes(c)` 恒为假 ⇒ 观察者每次都 return ⇒ **从不弹窗**
				//   （创作者实机："永远无法出现弹窗跟随我用的上一张牌一起被打出"）。
				//   ⇒ 改成「只要这次用牌**有实体牌**就询问」。极少数「从装备区/判定区打出实体牌」
				//     的罕见情形也会问一次，属可接受的多问；宁多问、不可永不问。
				const usedCards = trigger.cards || [];
				if (!usedCards.length) return;
				// 手上有本牌才询问
				const has = () => user.getCards("h", c => c.name === "yomi_buqiguaile");
				if (!has().length) return;
				// 询问是否一起打出
				const ask = await user
					.chooseBool("【这就不奇怪了】：是否将本牌与" + get.translation(card) + "一起打出？")
					.forResult();
				if (!ask || !ask.bool) return;
				// 弃置前重新确认（询问期间牌可能已失去）
				if (!has().length) {
					game.log("[这就不奇怪了] 【异常】弃牌前手牌已无本牌 —— 代价模型可能已变，请报 lead");
					return;
				}
				// 五选一（②③④⑤⑥；① 已改为技能栏主动技 `yomi_buqiguaile_use`，2026-10-27）
				// 【v0.20.2 · #6】④ 的合法目标必须在 chooseControl **之前**判定：
				//   否则玩家先选 ④、先弃本牌，随后才发现无目标 ⇒ 白弃。
				const already = trigger.targets || [];
				const info = get.info(card, false) || {};
				const okTarget = target => {
					if (!target || target === user || already.includes(target)) {
						return false;
					}
					if (!target.isAlive() || target.isOut() || target.removed) {
						return false;
					}
					if (typeof info.filterTarget !== "function") {
						return true;
					}
					try {
						return !!info.filterTarget(card, user, target);
					} catch (e) {
						return true; // filterTarget 依赖"正在使用"的上下文，抛错就宽松放行
					}
				};
				// 【v0.20.3-REAL1 · #6 补边】延时锦囊（兵粮寸断/乐不思蜀等）走 addJudgeCard：
				//   条件 `!card.cards.some(c => get.position(c, true) !== "o") && target.canAddJudge(card)`
				//   （content.ts:3674-3678）——第一个目标 addJudge 后实体牌已离开处理区，
				//   第二个目标时条件恒假 ⇒ 追加目标被静默跳过、无任何效果。
				//   引擎不支持「同一张实体延时牌多目标」，故延时牌不提供 ④。
				const isDelay = get.type(card) === "delay" || get.subtype(card) === "delay";
				const hasExtra = !isDelay && game.players.some(okTarget);
				const choices = [
					"②不可被响应",
					"③不会被无效",
					...(hasExtra ? ["④额外指定一名目标"] : []),
					"⑤造成任意一种属性伤害",
					"⑥成为无来源牌",
				];
				const res = await user
					.chooseControl(...choices)
					.set("prompt", "【这就不奇怪了】：选择赋予" + get.translation(card) + "的效果")
					.set("forced", true)
					.forResult();
				const choice = (res && res.control) || choices[0];
				// 一起打出 = 弃置本牌（本牌不进入结算，效果转嫁给那张牌）
				const buqiguaile = user.getCards("h", c => c.name === "yomi_buqiguaile");
				if (!buqiguaile.length) return;
				// 【v0.20.2 · #4】buqiguaile 是手中**全部**本牌（不是"剩余"）；
				//   discard(数组) 会整批弃置（player.js:8058-8085）⇒ 只取 1 张。
				await user.discard(buqiguaile.slice(0, 1));

				const ensureStorage = obj => {
					if (!obj.storage) obj.storage = {};
					return obj.storage;
				};

				// ④ 额外指定一名目标（2026-10-27 补回，此前标「难以实现」被删）
				//    引擎没有「事后加目标」的公开 API，但**官方技能自己就是这么干的**：
				//      `character/key/skill.js:4018-4023`（erika_yousheng）
				//      → `evt.targets.push(player); evt.triggeredTargets2.push(player);`
				//    我们此刻在 `useCard` **触发期**（早于目标结算 step 6~15，也早于无懈询问），
				//    所以只要往 `trigger.targets` 里加一名角色，引擎随后会：
				//      · 派发它的 useCardToPlayer / useCardToTarget / … （`_triggerTo` 遍历 targets）
				//      · 让它走完整的目标结算（step 12 按 `targets[num]` 逐个跑卡 content）
				//    因此只需 push targets（`sortTarget()` 之后由引擎自己排座次）；
				//    顺带同步引擎在 player.js:7734 留的目标快照 `_targets`。
				//    「合理」的边界（创作者卡面允许"合理解释"）：
				//      · 只能选**这张牌本来就能指定**的角色 ⇒ 遵守该牌的 `filterTarget`；
				//      · 不能重复指定已在目标里的人；不能是自己、不能是已阵亡/休整角色。
				if (choice.indexOf("④") === 0) {
					if (!hasExtra) {
						game.log(card, "【未生效】这就不奇怪了 → 想额外指定一名目标，但没有合法目标");
					} else {
						const pick = await user
							.chooseTarget({
								prompt: "【这就不奇怪了】④：额外指定一名目标（" + get.translation(card) + "）",
								filterTarget: (card2, self, target) => okTarget(target),
								selectTarget: 1,
								forced: true,
							})
							.forResult();
						const extra = pick && pick.targets && pick.targets[0];
						if (extra) {
							trigger.targets.push(extra);
							if (Array.isArray(trigger._targets)) {
								trigger._targets.push(extra);
							}
							game.log(card, "【已生效】这就不奇怪了 → 额外指定了目标：", extra);
						}
					}
				}

				// ① 已于 2026-10-27 改成「技能栏里的主动技」`yomi_buqiguaile_use`：
				//   创作者指出「牌既然已经打出去，距离与次数必然已满足，再无视没有意义」，
				//   所以 ① 从这里的六选一里移除，改为：点技能 → 选一张牌打出（无视距离/次数）→
				//   本牌与其一起打出。见下方 `yomi_buqiguaile_use` / `yomi_buqiguaile_apply`。

				// ② 不可被响应 → cardRespondable 返回 false
				//    ⚠️ storage key 统一全小写 `yomi_buqiguaile_norespond`
				//       （原 `noRespond` 驼峰写法是全文件无消费者的死写入，已删）。
				//       消费者：yomi_buqiguaile_norespond 的 mod.cardRespondable（全小写读取）。
				if (choice.indexOf("②") === 0) {
					player.addTempSkill("yomi_buqiguaile_norespond", { player: "phaseJieshuBegin" });
					player.storage.yomi_buqiguaile_norespond = card.name;
					game.log(player, "【已生效】这就不奇怪了 → 令", card, "不可被响应");
				}

				// ③ 不会被无效 → card.storage.nowuxie = true
				//    （消费点 standard.js:4230-4233；先例 yomi_pack_reactive.js:301-311）
				if (choice.indexOf("③") === 0) {
					ensureStorage(card).nowuxie = true;
					game.log(player, "【已生效】这就不奇怪了 → 令", card, "不会被无效");
				}

				// ⑤ 造成任意一种属性伤害（你选定）→ 改 card.nature
				//    ⚠️ 风险：改 nature 会让牌重新识别（content.ts:11081 附近说明），
				//    可能影响牌名/花色判定。这里仅在**本张牌**上设置 nature，
				//    不修改 viewAs，尽量把影响限制在属性伤害上。
				if (choice.indexOf("⑤") === 0) {
					const nat = await player
						.chooseControl("火", "雷")
						.set("prompt", "【这就不奇怪了】：选择属性")
						.set("forced", true)
						.forResult();
					const nature = (nat && nat.control) === "雷" ? "thunder" : "fire";
					card.nature = nature;
					const storage = ensureStorage(card);
					storage.yomi_buqiguaile_nature = nature;
					// 【2026-10-27 实机报错修复 · 改属性后伤害不传导（铁索）】
					//   只写 `card.nature` **不够**：像【决斗】这种牌的 content 是
					//   `event.turn.damage(event.source)`（`card/standard.js:2228`）——
					//   伤害事件既不带头像也不带 card ⇒ 属性完全传不过去，铁索自然不传导
					//   （创作者实机：连环两人 → 决斗改火 → 伤害没有传导）。
					//   ⇒ 把属性**记在 useCard 事件上**，再由 `yomi_buqiguaile_nature` 在每次
					//     `damageBegin1` 把 nature 补到这次结算产生的伤害上。
					//     时机可行：`_lianhuan4`（`library/skill.js:2036-2052`）是在 `changeHp` 时
					//     判 `evt.hasNature("linked")`，而 damageBegin1 远早于 changeHp ✓。
					trigger.yomi_buqiguaile_nature = nature;
					player.addTempSkill("yomi_buqiguaile_nature", { player: "phaseJieshuBegin" });
					game.log(player, "【已生效】这就不奇怪了 → 令", card, "改为", nature === "thunder" ? "#y雷" : "#y火", "属性伤害");
				}

				// ⑥ 成为无来源牌 → 伤害事件 params 键 `nosource: true`
				//    消费点 apps/core/noname/library/element/player.js:8909-8914
				//    （`if (params.nosource) { noSource = true; delete next.nosource; }`）
				if (choice.indexOf("⑥") === 0) {
					ensureStorage(card).yomi_buqiguaile_nosource = true;
					player.addTempSkill("yomi_buqiguaile_nosource", { player: "phaseJieshuBegin" });
					player.storage.yomi_buqiguaile_nosource = card.name;
					game.log(player, "【已生效】这就不奇怪了 → 令", card, "成为无来源牌");
				}
			},
		},

		// ==================================================================
		// 卡 48【这就不奇怪了】· 技能栏入口（2026-10-27 把「①无视距离和次数」改成主动技）
		// ==================================================================
		// 创作者口径：拿着本牌**先打一张牌**再用 ① 没有意义（牌能打出去就说明距离/次数已满足）。
		// 所以 ① 改为：技能栏点本技能 → 选一张**本来打不出**（距离不够/次数已满）的牌使用 →
		// 本牌随后与它一起打出（本牌被弃置）。选牌窗口可以取消（取消则什么都不发生）。
		yomi_buqiguaile_use: {
			// ★ nopop：本技能是「手牌里有【这就不奇怪了】才亮」的技能栏入口。
			//   不加 nopop 的话，它会出现在**查看武将**的技能列表里（ui/click/index.js:4232 只跳过 nopop）,
			//   等于向全场公开「该角色手上有这张牌」—— 创作者 2026-10-30 报的信息泄露。
			nopop: true,
			enable: "phaseUse",
			// ★★ 2026-10-30 卡死修复：每阶段**只能用一次**。
			//   根因：本技能内部开 `chooseToUse()` 窗口，取消或没有可用牌时**游戏状态没变**
			//   （牌仍在手里）⇒ AI 托管会在同一出牌阶段**无限重试**本技能
			//   （实机：日志刷屏「孙坚发动了【这就不奇怪了】」×N 直到卡死）。
			//   `usable: 1` 由引擎按 `player.getStat().skill` 计数，天然截断循环。
			usable: 1,
			// 手上真有本牌、且本阶段没被取消过时按钮才亮
			filter(event, player) {
				if (player.storage.yomi_buqiguaile_running) return false;
				if (player.storage.yomi_buqiguaile_cancelled) return false;
				return player.countCards("h", c => c.name === "yomi_buqiguaile") > 0;
			},
			// 新阶段清掉「本阶段取消过」的标记
			group: ["yomi_buqiguaile_use_reset"],
			async content(event, trigger, player) {
				// 重入守卫（防御性：即使引擎/AI 重复进入，也绝不再开第二个窗口）
				if (player.storage.yomi_buqiguaile_running) {
					return;
				}
				player.storage.yomi_buqiguaile_running = true;
				const own = () => player.getCards("h", c => c.name === "yomi_buqiguaile");
				if (!own().length) {
					delete player.storage.yomi_buqiguaile_running;
					return;
				}
				// 窗口期间挂上「无视距离与次数」的 mod 载体，并屏蔽观察者（避免同一张牌再问一次）
				player.addSkill("yomi_buqiguaile_apply");
				player.storage.yomi_buqiguaile_freeuse = true;
				player.storage.yomi_buqiguaile_skipwatch = true;
				let used = false;
				try {
					const next = player.chooseToUse();
					next.set("openskilldialog", "【这就不奇怪了】：选择一张牌使用（无视距离与次数限制）");
					next.set("prompt", "【这就不奇怪了】：选择一张牌使用（无视距离与次数限制）");
					const result = await next.forResult();
					used = !!(result && result.bool);
				} finally {
					delete player.storage.yomi_buqiguaile_freeuse;
					delete player.storage.yomi_buqiguaile_skipwatch;
					delete player.storage.yomi_buqiguaile_running;
					player.removeSkill("yomi_buqiguaile_apply");
				}
				if (!used) {
					// 取消：本牌保留在手里，但**本阶段不再重复询问**
					//   （否则 AI 会在同一阶段无限重试 → 卡死；2026-10-30 实机踩过）
					player.storage.yomi_buqiguaile_cancelled = true;
					return;
				}
				const mine = own();
				if (!mine.length) {
					game.log("[这就不奇怪了] 【异常】用牌后手牌已无本牌 —— 代价模型可能已变，请报 lead");
				} else {
					// 【v0.20.2 · #4】mine 是手中**全部**本牌（不是"剩余"）；
					//   discard(数组) 会整批弃置（player.js:8058-8085）⇒ 只取 1 张。
					await player.discard(mine.slice(0, 1));
				}
				game.log(player, "将", "#y这就不奇怪了", "与上述牌一起打出");
			},
			ai: {
				order: 8,
				result: { player: 1 },
			},
		},

		// `yomi_buqiguaile_use` 的 group 子技能：新出牌阶段清掉「本阶段取消过」的标记。
		//   为什么需要：取消后本阶段不再询问（防 AI 无限重试卡死），下阶段要能重新用。
		yomi_buqiguaile_use_reset: {
			nopop: true,
			silent: true,
			forced: true,
			popup: false,
			charlotte: true,
			trigger: { player: "phaseUseBegin" },
			filter() {
				return true;
			},
			content(event, trigger, player) {
				delete player.storage.yomi_buqiguaile_cancelled;
			},
		},

		// 上面那个窗口的 mod 载体：本回合这一次用牌「无视距离与次数」
		//   · 次数：`mod.cardUsable` 返回 Infinity（引擎按"无限"处理）
		//   · 距离：`mod.targetInRange` 直接放行（本体先例：美腿之神 dcshentui，character/collab/skill.js:2416）；
		//     另外把 `globalFrom` 压到 0，连带「距离 1 的牌」（顺手牵羊等）也能指到人
		yomi_buqiguaile_apply: {
			charlotte: true,
			forced: true,
			silent: true,
			popup: false,
			nopop: true,
			mod: {
				cardUsable(card, player) {
					if (player.storage.yomi_buqiguaile_freeuse) {
						return Infinity;
					}
				},
				targetInRange(card, player) {
					if (player.storage.yomi_buqiguaile_freeuse) {
						return true;
					}
				},
				globalFrom(from, to, distance) {
					if (from.storage.yomi_buqiguaile_freeuse) {
						return 0;
					}
				},
			},
		},

		// ① 的旧「无视次数」mod 载体 —— **2026-10-27 已废弃删除**：
		//   ① 改成技能栏主动技（`yomi_buqiguaile_use` + `yomi_buqiguaile_apply`）后，
		//   这个按「牌名」放行的老载体没有任何调用方了。

		// ② 的「不可被响应」mod 载体
		yomi_buqiguaile_norespond: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			mod: {
				cardRespondable(card, player) {
					const name = player.storage.yomi_buqiguaile_norespond;
					if (card && card.name === name) return false;
				},
			},
		},

		// ⑤ 的「属性伤害」载体（2026-10-27 新增）
		//   为什么需要它：有些牌（【决斗】【南蛮入侵】…）的 content 里是
		//   `event.turn.damage(event.source)` —— 伤害事件既不带 card 也不带 nature，
		//   光把 `card.nature` 改成火/雷，伤害照样是普通伤害（实机：铁索连环不传导）。
		//   做法：⑤ 选中属性时在 **useCard 事件**上打标记 `yomi_buqiguaile_nature`，
		//   本载体监听 `damageBegin1`（早于 changeHp，而 `_lianhuan4` 是 changeHp 才判属性），
		//   给这次结算链里的伤害补上 nature ⇒ 铁索/属性类技能都能正常识别。
		yomi_buqiguaile_nature: {
			nopop: true,
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			trigger: { global: "damageBegin1" },
			filter(event, player) {
				if (event.nature) {
					return false; // 已经是属性伤害就不动
				}
				const useCard = event.getParent("useCard");
				return !!(useCard && useCard.yomi_buqiguaile_nature && useCard.player === player);
			},
			async content(event, trigger, player) {
				const useCard = trigger.getParent("useCard");
				const nature = useCard && useCard.yomi_buqiguaile_nature;
				if (!nature) {
					return;
				}
				trigger.nature = nature;
				if (!trigger.card) {
					trigger.card = useCard.card; // 让"这张牌造成的伤害"在日志/判定上对得上
				}
				game.log(trigger.card || useCard.card, "因", "#y这就不奇怪了", "改为", nature === "thunder" ? "#y雷" : "#y火", "属性伤害");
			},
		},

		// ⑥ 的「无来源」载体：在伤害生效前清掉来源并打 nosource
		//    （同 yomi_luanshi_haileni_skill 的手法；先例 skill.js:376）
		yomi_buqiguaile_nosource: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { source: "damageBegin1" },
			async content(event, trigger, player) {
				const name = player.storage.yomi_buqiguaile_nosource;
				if (!name) return;
				const source = trigger.source || trigger.player;
				if (source !== player) return;
				// 只对「用那张牌造成的伤害」生效：由事件的 card 名匹配
				const dmgCard = trigger.card || (trigger.parent && trigger.parent.card);
				if (!dmgCard || dmgCard.name !== name) return;
				if (trigger.nosource) return;
				trigger.nosource = true; // 消费点 player.js:8909-8914
				trigger.source = null;
				game.log(player, "造成的伤害因", "#y这就不奇怪了", "视为无来源伤害");
			},
		},
	},

	translate: {
		yomi_pack_meme: "名场面·梗卡", // → lib.translate["yomi_pack_meme_card_config"]

		yomi_liema_fengbao_bg: "猎",

		yomi_luanshi_haileni_bg: "乱",
		yomi_luanshi_haileni_skill: "不是我害了你，是这个乱世害了你呀!",
		yomi_luanshi_haileni_skill_info:
			"锁定技，你造成的伤害均视为无来源伤害。你使用牌指定目标时视为由一名其它角色指定（仅提示，结算仍按你正常结算）。",

		yomi_siwang_shiliangshuang_bg: "眠",
		yomi_siwang_shiliangshuang_use: "死亡是凉爽的夏夜",
		yomi_siwang_shiliangshuang_use_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_siwang_shiliangshuang_wake: "死亡是凉爽的夏夜·醒来",
		yomi_siwang_shiliangshuang_wake_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",

		yomi_shenxingtaibao_zhima_bg: "神",
		yomi_shenxingtaibao_zhima_skill: "神行太保陶商之马",
		yomi_shenxingtaibao_zhima_skill_info:
			"锁定技，-5000。你指定目标或被指定为目标时，进行一次判定，若结果为黑色，则取消该目标。每回合本判定至多进行三次。",
		yomi_shenxingtaibao_zhima_reset: "神行太保陶商之马·计数",
		yomi_shenxingtaibao_zhima_reset_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",

		yomi_reshen_bg: "热",
		yomi_reshen_skill: "热身",
		yomi_reshen_skill_info: "你的牌被响应且未造成伤害时，本回合可以使用【热身】。",

		yomi_xiaomianhu_bg: "虎",
		yomi_xiaomianhu_skill: "一对笑面虎，两头乌角鲨。",
		yomi_xiaomianhu_skill_info:
			"当有角色使用的牌同时指定了两名及以上「状态等价」（体力值、手牌数、装备数均相同）的角色时，该角色本回合可以使用【一对笑面虎，两头乌角鲨。】。",

		yomi_buqiguaile_bg: "怪",
		yomi_buqiguaile_skill: "这就不奇怪了",
		yomi_buqiguaile_skill_info:
			"这张牌不可被响应、不会被无效。技能栏可单独发动：选一张牌使用（无视距离与次数限制），本牌随后与其一起打出。你使用另一张牌时，也可将本牌一起打出，令那张牌获得：②不可被响应；③不会被无效；④额外指定一名目标（只能选该牌本来就能指定的角色）；⑤造成任意一种属性伤害（你选定）；⑥成为无来源牌。",
		// 内部载体（2026-10-26 补；只补翻译，不改任何逻辑）
		yomi_reshen_watch: "热身·监听",
		yomi_reshen_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_reshen_buff: "热身·增益",
		yomi_reshen_buff_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_xiaomianhu_watch: "一对笑面虎，两头乌角鲨。·监听",
		yomi_xiaomianhu_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_xiaomianhu_extra: "一对笑面虎，两头乌角鲨。·额外结算",
		yomi_xiaomianhu_extra_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_self: "这就不奇怪了·自身",
		yomi_buqiguaile_self_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_watch: "这就不奇怪了·监听",
		yomi_buqiguaile_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_use: "这就不奇怪了",
		yomi_buqiguaile_use_info:
			"出牌阶段，若你手牌中有【这就不奇怪了】，你可以选择一张牌使用（本次无视距离与次数限制），然后【这就不奇怪了】与其一起打出（弃置）。",
		yomi_buqiguaile_use_reset: "这就不奇怪了·阶段重置",
		yomi_buqiguaile_use_reset_info: "（内部载体：新出牌阶段清掉「本阶段已取消」标记，不单独显示说明）",
		yomi_buqiguaile_apply: "这就不奇怪了·无视限制",
		yomi_buqiguaile_apply_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_norespond: "这就不奇怪了·不可响应",
		yomi_buqiguaile_norespond_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_nosource: "这就不奇怪了·无来源",
		yomi_buqiguaile_nosource_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_buqiguaile_nature: "这就不奇怪了·属性",
		yomi_buqiguaile_nature_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
	},

	// 勾选本包后，下列牌进入牌堆。
	list: [
	],
};

/**
 * ============================================================================
 * 【第 0 项 · 缺陷修复】包级全局技能的注册
 * ============================================================================
 * 问题：卡 33【热身】`yomi_reshen` 的 `enable` 读 `player.storage.yomi_reshen`，
 *   而该 storage 由包级观察者技能 `yomi_reshen_watch` 写入。
 *   但卡包的 `skill` 段只会把技能写进 `lib.skill`，
 *   **不会**自动加入 `lib.skill.global`（引擎不提供自动注册）
 *   → 观察者永远挂不上 → 卡 33 永远不可用（`enable` 恒为假）。
 *
 * 既定做法照抄：`yomi_pack_core.js:1090-1121`、
 *   `yomi_pack_reactive.js:1552-1616`（同名函数 + 文件末尾调用）。
 * ⚠️ 踩坑记录（core:1094-1096 原文）：
 *   只写 `lib.skill.global.add(name)` 会静默抛错、技能永远挂不上；
 *   必须走 `game.addGlobalSkill`（它除加进 lib.skill.global，
 *   还会把 trigger 注册到 lib.hook.globalskill，见 game/index.js:6324-6345）。
 */

/** 注册重试失败的技能名（供最后一轮汇总告警，避免控制台刷屏） */
const _yomiMemeRegFailed = new Set();
/** 已成功注册的短路标记：注册一次成功即不再重复（7 档 setTimeout + arenaReady） */
let _yomiRegistered = false;

function registerGlobalSkill(name, final = false) {
	if (!lib.skill || !lib.skill[name]) {
		// 注册失败与成功在外部不可区分，不能静默跳过；但会在多个时间点重试，
		// 中间几次「还没到时候」的失败是预期内的 → 只在最后一轮（final）告警。
		if (final) {
			console.warn("[yomi] 全局技能注册最终失败，lib.skill 里始终没有：", name);
		} else {
			_yomiMemeRegFailed.add(name);
		}
		return false;
	}
	_yomiMemeRegFailed.delete(name);
	// ★ 必须用 game.addGlobalSkill：
	//   它除把技能名加进 lib.skill.global，还会注册 hook ——
	//   `lib.hook.globalskill[name]` 与 `lib.hookmap[evt] = true`（game/index.js:6338-6345）。
	//   ⚠️ 已删除原先的「lib.skill.global.add/push」假兜底（老法师复审指出）：
	//     · `lib.skill.global` 是 **Array**（library/index.js:11052/11055/11104/11148 全用
	//       `.includes`/`.concat`），所以 `typeof g.add === "function"` 恒为 false；
	//     · `typeof game.addGlobalSkill === "function"` 在 game/index.js:6324 恒为真。
	//   → 兜底分支永不可达；且只 push 名字**不注册 hook**，技能会「加载但永不触发」，
	//     比不写更危险。此处直接调用，不做无声降级。
	game.addGlobalSkill(name);
	return true;
}

/**
 * 本包需要全局生效的技能（注册为 `lib.skill.global` + hook）：
 *   - `yomi_reshen_watch`     热身的观察者（卡 33 的可用性判据来源）★ 核心修复
 *   - `yomi_xiaomianhu_watch` 卡 9「一对笑面虎」的等价目标观察者（`player` 型 trigger）
 * 二者 trigger 均为 `player` 型，由引擎按座位派发（gameEvent.ts:523-633），
 *   故必须在 content 内用 `player !== trigger.player` 筛出真正的事件主体。
 *
 * ⚠️ 卡 48「这就不奇怪了」的观察者 `yomi_buqiguaile_watch` **不在本列表**：
 *   它已改为 per-owner（`player` 型），由 `_yomiGrantBuqiguaileWatch` 直接 `addSkill`
 *   挂到持有本牌的玩家身上。理由见其定义处 —— `player` 型技能若被全局注册，
 *   引擎会按座位把同一个技能名各派发一次（`lib.skill.global` 里的技能在任意座位
 *   都能通过 `lib.filter.filterTrigger` 的 `expandSkills(...lib.skill.global)` 检查，
 *   index.js:11058），一个座位问一次 → 正是用户报告的「询问刷爆」。
 *
 * ⚠️ 历史说明：卡 48 的旧窗口技能 `yomi_buqiguaile_escort` 曾被**刻意不注册**
 *   （per-owner 型、由 addTempSkill 挂在具体玩家身上）。中途一度改为 `global` 型
 *   并全局注册（会观察任意角色的用牌），本轮已回到 per-owner 路线。
 */
function registerMemeGlobalSkills(final) {
	if (_yomiRegistered) return;
	registerGlobalSkill("yomi_reshen_watch", final);
	registerGlobalSkill("yomi_xiaomianhu_watch", final);
	// 一对笑面虎的「额外结算」补跑载体（useCardAfter 分支，2026-10-27 新增）
	registerGlobalSkill("yomi_xiaomianhu_extra", final);
	// 【批次 04 · 必须显式注册】死亡是凉爽的夏夜的两个全局入口。
	//   卡定义上的 `global: […]` 由 `lib/element/card.js:302-311` 在**首次实例化该牌**时
	//   `game.addGlobalSkill(...)` 并 **`delete info.global`**（只生效一次）。
	//   ⇒ 只要那一次实例化发生在 `lib.skill` 就绪之前（或在别的包里被提前实例化），
	//     `global` 就被吃掉了，两个入口**永远不会注册**（= 这牌只剩「重铸」能用）。
	//   这里用同一条重试机制兜住：`game.addGlobalSkill` 对已注册技能是幂等的
	//   （`lib.skill.global.add` 去重 + `if (!lib.hook.globalskill[name])` 保护，game/index.js:6324-6345），
	//   且 `lib.skill[name]` 不存在时只 return false、不抛错。
	registerGlobalSkill("yomi_siwang_shiliangshuang_use", final);
	registerGlobalSkill("yomi_siwang_shiliangshuang_wake", final);
	if (
		lib.skill &&
		lib.skill.yomi_reshen_watch &&
		lib.skill.yomi_xiaomianhu_watch &&
		lib.skill.yomi_siwang_shiliangshuang_use &&
		lib.skill.yomi_siwang_shiliangshuang_wake
	) {
		_yomiRegistered = true;
	}
}

/**
 * 【本轮修复 v4】把卡 48 的 per-owner 观察者 `yomi_buqiguaile_watch` 挂到每个玩家身上。
 *
 * 为什么需要这一步：该技能已从 `registerMemeGlobalSkills` 的全局注册列表移除
 *   （`player` 型全局注册会被引擎按座位各跑一次 → 询问刷爆），
 *   而 **不注册就必须有人显式 `addSkill`**，否则技能永不触发（= filter 从未通过）。
 *
 * 为什么挂在**每个玩家**（而不是「只挂持有者」）：
 *   · `player` 型技能的准入由引擎负责 —— `apps/core/noname/library/index.js:11078-11080`
 *       `if (role !== "global" && player !== event[role]) { return false; }`
 *     ⇒ 只有「技能拥有者 === 出牌者」时才会进 `filter`/`content`。
 *   · `filterTrigger` 里的 `if (event._notrigger.includes(player) && !lib.skill.global.includes(skill)) return false;`
 *     以及其余 `hasSkill` 系检查都只认**玩家身上真的挂着**这个技能。
 *   · 技能本身在 content 内已硬性要求 `player.getCards("h")` 里有本牌（`has()` 判据），
 *     所以「挂给所有人、用牌时自己检查手牌」与「只挂给持有者」行为等价，
 *     且**天然覆盖**「牌中途获得手牌 → 之后才用牌」的场景（无需监听 gain 事件）。
 *   · 同包先例：`yomi_pack_reactive.js:151` `player.addSkill("yomi_respond_watch");`
 *     （暗置应对牌时挂上 per-owner 观察者；:178 `player.removeSkill` 摘掉）。
 *     卡 48 的牌常驻手牌、无「暗置/翻开」生命周期，故不做 removeSkill。
 *
 * ⚠️ 时序：必须在玩家**已创建**之后调用（否则 `game.players` 为空）。
 *   本文件末尾的 `_yomiMemeRegisterAll` 挂在 `lib.arenaReady` 上 ——
 *   该回调晚于 loadCard、且玩家已由 `ui.create.arena()` 建好，故这里再 `addSkill` 是安全的。
 *   `addSkill` 内部对已拥有的技能是幂等的（`player.js` 的 `initedSkills` 去重）。
 */
function _yomiGrantBuqiguaileWatch() {
	if (!lib.skill || !lib.skill.yomi_buqiguaile_watch) {
		return;
	}
	if (!game.players || !game.players.length) {
		return;
	}
	// 两个 per-owner 技能一起挂：
	//   · `yomi_buqiguaile_watch` —— 用别的牌时询问「是否一起打出」（②③④⑤⑥）
	//   · `yomi_buqiguaile_use`   —— 技能栏入口（①无视距离与次数，2026-10-27 新增）
	for (const player of game.players) {
		for (const id of ["yomi_buqiguaile_watch", "yomi_buqiguaile_use"]) {
			if (lib.skill[id] && !player.hasSkill(id)) {
				player.addSkill(id);
			}
		}
	}
}
// 多时间点尝试，覆盖各种初始化时序（成功后由 _yomiRegistered 短路，不再重复）。
// ⚠️ 最后一档传 final=true：只有那时仍未注册才告警，避免控制台被刷屏。
const _YOMI_MEME_RETRY = [0, 300, 1000, 3000, 8000, 15000, 30000];
_YOMI_MEME_RETRY.forEach(t =>
	setTimeout(
		() => {
			const final = t === _YOMI_MEME_RETRY[_YOMI_MEME_RETRY.length - 1];
			registerMemeGlobalSkills(final);
			// 【2026-10-27】per-owner 观察者一起补挂：太早调用时 lib.skill 里还没有它，
			//   只在 arenaReady 挂一次会「永远没挂上」⇒ 卡 48【这就不奇怪了】没有任何窗口。
			//   addSkill 对已拥有技能是幂等的（player.js 的 initedSkills 去重）。
			try {
				_yomiGrantBuqiguaileWatch();
			} catch (e) {}
		},
		t,
	),
);
// ★ 正确时机是 lib.arenaReady（晚于 loadCard，玩家已由 ui.create.arena() 建好）；
//   lib.onload / lib.onload2 太早，回调里 lib.skill[name] 仍是 undefined
//   → registerGlobalSkill 静默 return（2026-10-08 踩过，见 yomi_pack_reactive.js:1609-1613）。
const _yomiMemeRegisterAll = () => {
	registerMemeGlobalSkills();
	// 【本轮修复 v4】卡 48 的 per-owner 观察者不注册为全局技能，改由这里挂到每个玩家身上。
	_yomiGrantBuqiguaileWatch();
};
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(_yomiMemeRegisterAll);
} else {
	_yomiMemeRegisterAll();
}

