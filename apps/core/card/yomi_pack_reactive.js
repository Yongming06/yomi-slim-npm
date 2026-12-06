// @ts-nocheck
/**
 * 自制游戏卡 · 主题包 3「机变·应对与奥秘」（包名 `yomi_pack_reactive`，56 张归属 9 张）
 *
 * 结构依据：`卡牌实现方案.md` §一、§七（勾选 / 单卡禁用）、§八（分包方案）。
 * 加载链路与「能看到 / 能勾选 / 能单卡禁用」的三项硬条件同 `yomi_pack_sanguo.js` 头部说明：
 *   ① `export const type = "card"` + `export default {...}`；
 *   ② 每张卡的 `translate[<卡id>_info]` 必须在（`init/loading.ts:17`，缺则该卡不进 `lib.cardPack`，界面看不到也无法禁用）；
 *   ③ `list` 正常填写 `[花色, 点数, 卡id]`（`init/loading.ts:40`、`:57`）。
 * 包名不带 `mode_` 前缀（`cardPackMenu.js:270-272`，否则失去单卡禁用能力）。
 *
 * 花色点数：本包无色卡按轮转规则发放（规则与游标见工作区根目录 `花色点数分配记录.md`）；
 *   有花色点数的卡（欢愉＊笑点 方块 Q）沿用 CSV 原值、不消耗游标。
 *
 * ─────────────────────────────────────────────────────────────────────────
 * 【奥秘】子系统（本项目自定义机制，用户定义）
 * 1. 奥秘牌在**自己的出牌阶段**使用，使用后**其他人看不到你用了什么**（暗置）；
 * 2. 持有者的武将牌左上角出现一个「**奥**」标记，多张时标记右下角显示数字；
 * 3. 达成该奥秘的发动条件时**强制发动**，然后才结算牌面写的后续效果；
 * 4. **发动的那一刻**奥秘牌才进入弃牌堆，此时所有人才看得到；
 * 5. 奥秘牌带**特殊标记**（`card.storage.yomi_aomi = true`），供后续"针对奥秘牌"的牌检测。
 *
 * 实现要点：
 *  · 牌去向（**暗置**）：奥秘牌**不能通过"使用牌"生效** —— 卡牌走 useCard 流程时，牌必定被
 *    `cardsDiscard` 送进弃牌堆（弃牌堆公开 = 暴露）。因此改由卡包级技能 `yomi_aomi_use`：
 *    技能上写 `discard: false` / `lose: false`（**只有技能上的这两个字段有效**，卡定义上无效），
 *    再在 content 里 `player.lose(card, ui.special)` 把牌移入**特殊区** →
 *    牌不在手牌 / 装备 / 判定区，其他人看不到，也不在弃牌堆；
 *  · 标记：技能 `yomi_mark_aomi` 的 `marktext: "奥"`（本体同类写法见 character/bingshi/skill.js:3178 的「田」）；
 *  · 发动：共用函数 `aomiActivate()` 负责「扣标记 → 移除观察者 → `game.cardsDiscard` 让牌进弃牌堆」。
 * ─────────────────────────────────────────────────────────────────────────
 *
 * 本包内容（累计 3 张）：
 *   B 档：`yomi_huanyu_xiaodian` 欢愉＊笑点 CSV id=70（神谕：本回合下一张伤害牌乘「欢愉乘区」）
 *   C 档·奥秘：`yomi_mingku` 命苦啊 CSV id=4、`yomi_houfa_zhiren` 后发制人 CSV id=38
 *
 * 命名依据：`名称登记表.md`（一律 `yomi_` 前缀）。本包暂无与本体重名的显示名。
 */
import { lib, game, ui, get, ai, _status } from "noname";

export const type = "card";

/**
 * 奥秘发动：把某个已暗置的奥秘牌「翻开并送进弃牌堆」，并清理它的标记与观察者技能。
 * @param {*} player 奥秘的拥有者
 * @param {string} cardName 奥秘牌的卡 id（如 "yomi_mingku"）
 * @returns {boolean} 是否真的发动了（找不到牌则返回 false）
 */
function aomiActivate(player, cardName) {
	const all = player.storage.yomi_aomi_cards || [];
	const cards = all.filter(card => card.name === cardName);
	if (!cards.length) {
		return false;
	}
	// 从暗置记录里取出
	player.storage.yomi_aomi_cards = all.filter(card => card.name !== cardName);
	sizeCheck(player);
	// 扣掉一个「奥」标记
	player.removeMark("yomi_mark_aomi", cards.length);
	// 移除该奥秘的观察者技能
	player.removeSkill(`${cardName}_watch`);
	// 此刻才进入弃牌堆 —— 所有玩家都能看到这张奥秘牌
	game.cardsDiscard(cards);
	game.log(player, "翻开了奥秘", get.translation(cardName));
	return true;
}

/** 记录为空时清理 storage 键（避免残留空数组） */
function sizeCheck(player) {
	if ((player.storage.yomi_aomi_cards || []).length === 0) {
		delete player.storage.yomi_aomi_cards;
	}
}

/**
 * 暗置一张奥秘牌：打上「奥秘」特殊标记、计入暗置记录、点亮「奥」标记、挂上该奥秘的观察者技能。
 * ⚠️ 注意：奥秘**不能**通过「使用牌」的流程暗置 —— 卡牌走 useCard 流程时，牌**必定**会被
 *    `cardsDiscard` 送进弃牌堆（弃牌堆是公开的，等于暴露）。
 *    正确做法是用一个**技能**来消耗这张手牌（技能上的 `discard: false` / `lose: false` 才有效），
 *    再在技能 content 里 `player.lose(card, ui.special)` 把它移入特殊区。
 * @param {*} player 奥秘的持有者
 * @param {*} card 要暗置的**实体牌**
 */
function aomiRegister(player, card) {
	const cardName = card.name;
	if (!card.storage) {
		card.storage = {};
	}
	// ★ 特殊标记：标记这张**实体牌**是"奥秘牌"，供后续"针对奥秘"的效果检测
	card.storage.yomi_aomi = true;
	card.storage.yomi_aomi_name = cardName;
	player.storage.yomi_aomi_cards = (player.storage.yomi_aomi_cards || []).concat([card]);
	player.addMark("yomi_mark_aomi", 1);
	player.addSkill(`${cardName}_watch`);
	game.log(player, "暗置了一个奥秘");
}

/**
 * 判断一次 `useCard` 是否被【无懈可击】抵消。
 *
 * 原理：无懈结算时会对「牌的**结算事件**」调用 `neutralize()`（`gameEvent.ts:693`），
 *   给它打上 `_neutralized`；而这个结算事件的**父事件**正是本次 `useCard`。
 *   本体的同类判定见 `character/newjiang/skill.js` 的「蹙国」：
 *     game.getGlobalHistory("everything", evt => evt._neutralized && evt.getParent().name == "useCard")
 *
 * @param {*} useEvent `player.useCard()` 返回的 useCard 事件
 * @returns {boolean} 是否被无懈（事件缺失时视为未成功使用，同样返回 true）
 */
function wasNeutralized(useEvent) {
	if (!useEvent) {
		return true;
	}
	// 兼容个别分支直接在 useCard 事件上打标记的情况
	if (useEvent._neutralized) {
		return true;
	}
	// ① 结算事件（useCard 的直接子事件，如「yomi_aomi」的牌结算事件）被 neutralize
	if ((useEvent.childEvents || []).some(evt => evt._neutralized)) {
		return true;
	}
	// ② 同上，但通过全局历史回溯（与本体「蹙国」同思路），兼容子事件未被记录的情况
	return game.getGlobalHistory("everything", evt => evt._neutralized && evt.getParent() === useEvent).length > 0;
}

/* ─────────────────────────────────────────────────────────────────────────
 * 【应对】子系统（本项目自定义机制，用户定义）
 * 1. 应对牌只能在**自己的出牌阶段**暗置（与【奥秘】同款：走标准 useCard 流程，可被无懈）；
 * 2. 暗置后其他人只能看到「有一张应对牌」+ **花色**，看不到是哪张；
 * 3. **一名角色同时最多暗置 1 张**；
 * 4. 只要挂着就**持续检测**：其他角色以你为**唯一目标**使用一张牌时，翻开它；
 * 5. 按「对方这张牌是伤害类 / 非伤害类」分流触发应对效果；效果结算完后该牌**才**进弃牌堆；
 * 6. 结算后若手里还有应对牌，可以**立即再暗置一张**。
 * 实现思路基本镜像【奥秘】：卡包级全局技能负责暗置、标记技能负责显示、玩家私有观察者负责触发。
 * ───────────────────────────────────────────────────────────────────────── */

/** 这张实体牌是不是「应对牌」 */
function isRespondCard(card) {
	return !!(card && card.name && lib.card[card.name]?.yomi_respond);
}

/** 暗置一张应对牌：打标记 → 记录 → 亮「应」标记 → 挂持续检测器 */
function respondRegister(player, card) {
	if (!card.storage) {
		card.storage = {};
	}
	card.storage.yomi_respond = true;
	card.storage.yomi_respond_name = card.name;
	// 上限 1 张：由 yomi_respond_use.filter 保证，这里直接覆盖式记录
	player.storage.yomi_respond_cards = [card];
	player.addMark("yomi_mark_respond", 1);
	player.addSkill("yomi_respond_watch");
	game.log(player, "暗置了一张应对牌");
}

/** 翻开（公开）一张应对牌 —— ⚠️ 此刻**还不进弃牌堆**，要等应对效果结算完（用户设计） */
function respondReveal(player, card) {
	player.popup(card.name);
	game.log(player, "翻开了应对牌", card);
}

/** 应对结算完毕：应对牌进弃牌堆 + 清理「应」标记 / 记录 / 检测器 */
function respondFinish(player, card) {
	// ★ v0.27：**彻底重置**，不再用 filter 局部删除。
	//   旧写法在「链中重挂」时会把新牌的记录误删/误留（记录留着、标记与观察者已没）
	//   → 表现为「应对按钮凭空消失、再也不能暗置（已踩）」。
	// ⚠ 只清理「当前挂载的就是这张牌」的情况；若记录已被新牌覆盖，则不动新牌的状态。
	const current = (player.storage.yomi_respond_cards || [])[0];
	if (current && current !== card) {
		game.cardsDiscard([card]);
		game.log(player, "的应对牌进入弃牌堆");
		return;
	}
	delete player.storage.yomi_respond_cards;
	const markNum = player.countMark("yomi_mark_respond");
	if (markNum > 0) {
		player.removeMark("yomi_mark_respond", markNum);
	}
	player.removeSkill("yomi_respond_watch");
	game.cardsDiscard([card]);
	game.log(player, "的应对牌进入弃牌堆");
}

/**
 * 暗置流程（出牌阶段的入口 与 结算后的「立即再暗置」共用）。
 * 与【奥秘】完全同款：走标准 `useCard` → 引擎在 `useCardToBegin` 开【无懈可击】窗口（含使用者自己）。
 * @returns {Promise<boolean>} 是否成功暗置（被无懈返回 false）
 */
async function respondUse(player, card) {
	// ★ 保留 isCard: true（2026-10-08 子代理复查结论）：它决定「日志/牌史是否显示花色」
	//   （get/index.js:4073）与「isCard 类『使用锦囊时』技能是否触发」，正合本卡设计
	//   （虚拟卡名统一为「应对」，但保留花色、不带点数）。
	//   ⚠️ 别再拿它当「真牌被搬走」的原因：复查逐行追踪引擎后确认
	//   {name,suit,isCard:true} 与 {name,suit} 在「会不会动玩家真实牌」上等价。
	const vcard = { name: "yomi_respond", isCard: true, suit: get.suit(card) };

	// 【探针 2026-11-01】挂上真卡引用，供 _yomi_devtools.js 的卡牌 AI 探针统计（不影响任何结算）

	vcard._yomiReal = card;
	const useEvent = player.useCard(vcard, player, false);
	await useEvent;
	if (wasNeutralized(useEvent)) {
		// 归一于普通锦囊：被无懈 → 牌照样进弃牌堆，但**不**暗置
		await player.loseToDiscardpile(card);
		game.log(player, "暗置应对牌的尝试被【无懈可击】抵消，牌进入弃牌堆");
		return false;
	}
	respondRegister(player, card);
	await player.lose(card, ui.special);
	return true;
}

/** 结算后：若手里还有应对牌，询问是否**立即再暗置一张**（用户设计：可以立即再次使用） */
/** 【应对】结算链深度：>1 表示当前处于**嵌套的**应对结算中（用于禁止链中再次暗置） */
let yomiRespondDepth = 0;

async function respondOfferAgain(player) {
	// ★ v0.27 修复「无限套娃」：结算链中不再提供「立即再暗置」
	//   否则 A 的应对 → 反制杀 → B 的应对 → 反制杀 → A 又再挂一张……
	//   会循环到双方手牌耗尽（用户实测）。
	if (yomiRespondDepth > 1) {
		return;
	}
	if ((player.storage.yomi_respond_cards || []).length) {
		return;
	}
	if (!player.isAlive()) {
		return;
	}
	const hand = player.getCards("h", card => isRespondCard(card));
	if (!hand.length) {
		return;
	}
	const bool = await player.chooseBool("应对牌已结算，是否立即再暗置一张应对牌？").forResult();
	if (!bool.bool) {
		return;
	}
	const result = await player
		.chooseCard({
			prompt: "选择一张要暗置的应对牌",
			position: "h",
			filterCard: card => isRespondCard(card),
			selectCard: 1,
		})
		.forResult();
	if (result.bool && result.cards && result.cards.length) {
		await respondUse(player, result.cards[0]);
	}
}

/**
 * 为「应对伤害」注册一次伤害修正：把修正函数挂在**触发用那张牌**上。
 * 触发时机是 `useCardToTargeted`（早于牌的结算），所以伤害还没发生 —— 需要登记到伤害结算时再应用。
 * @param {*} player 应对牌持有者（也是受伤者）
 * @param {*} useEvent 触发用的 useCard 事件
 * @param {(damageEvent: *) => void} fn 修正函数（直接改 `damageEvent.num`）
 */
export function respondModifyDamage(player, useEvent, fn) {
	if (!player.storage.yomi_respond_mods) {
		player.storage.yomi_respond_mods = [];
	}
	player.storage.yomi_respond_mods.push({ card: useEvent.card, source: useEvent.player, useId: useEvent.id, fn });
	player.addSkill("yomi_respond_damage");
	// 【2026-11-01 · 方案 E · 只影响 AI】本次伤害减半后必然为 0（原 1 点、来源无加伤）时，
	//   ⚠️ 属性杀不额外加伤（雷杀/火杀仍是 1 点），不能被排除；只有【酒】与 damageBonus 才加伤。
	//   给持有者挂一个 AI 专用载体：AI 不会为 0 点伤害白打【闪】。
	//   ⚠️ 人类玩家（player.isUnderControl() 为真）在该载体里直接放行 ⇒ 完全不受影响。
	const yomiHalveSrc = useEvent.player;
	const yomiHalveBonus =
		!!yomiHalveSrc &&
		(yomiHalveSrc.hasSkill("jiu") || yomiHalveSrc.hasSkillTag("damageBonus", true, { target: player, card: useEvent.card }));
	if ((get.tag(useEvent.card, "damage") || 0) <= 1 && !yomiHalveBonus) {
		player.storage.yomi_respond_halve0 = useEvent.id;
		player.addSkill("yomi_respond_halve_ai");
	}
}

/**
 * 【2026-11-13 · 修】应对伤害修正是否命中本次伤害。
 *
 *   旧判据 `mod.card === (event.card || event.yomi_orig_card)` 只认「被应对的那张牌自它就是
 *   伤害事件的牌」。但「视为使用 / 嵌套用牌」的牌做不到：
 *   实机案（2026-11-13）——爱丽丝（临战）用【当头棒喝】♥9，它的 content 里
 *   `player.useCard({ name: "sha" }, target)`（yomi_pack_rock_kingdom_world.js:249）造了一张
 *   **虚拟【杀】**，伤害事件的 card 是那张虚拟杀；而 `respondModifyDamage` 记的 `mod.card`
 *   是实体【当头棒喝】（:261 useEvent.card）⇒ 身份恒不相等 ⇒【吓退】既不减半、也不打「未匹配」
 *   （filter 就已 false，content 根本没跑）。【等价交换】【泡沫幻影】同源。
 *
 *   收口：牌身份相等（含解放留下的 `yomi_orig_card`）**或**该 mod 的 useCard 是本次伤害的祖先事件
 *   （即「这次伤害确实是我应对的那张牌引起的，含其衍生用牌」）。
 *   ⚠ `event.parent` 是引擎真实字段（`getParent` 内部就这么走，gameEvent.ts:152-177）。
 */
function yomiRespondModHit(mod, event) {
	if (!mod) return false;
	const card = event.card || event.yomi_orig_card;
	if (mod.card && card && mod.card === card && mod.source === event.source) return true;
	let evt = event;
	for (let i = 0; evt && i < 40; i++) {
		if (evt.name === "useCard" && evt.id === mod.useId) return true;
		evt = evt.parent;
	}
	return false;
}

/**
 * 【方案 E · 只影响 AI】本次伤害减半后必为 0 时，拦住 **AI** 的【闪】。
 * 人类玩家（本地/托管给我/在线）一律放行 —— 硬红线：不得影响玩家操作。
 * ⚠️ 必须是模块级函数：`mod` 钩子里裸调不会绑定技能对象，写成技能方法会 ReferenceError。
 * @returns {boolean|undefined} false = 这张【闪】对该 AI 不可用；undefined = 不干预
 */
function yomiHalve0Block(card, player) {
	if (!player || player === game.me) {
		return;
	}
	if (typeof player.isUnderControl === "function" && player.isUnderControl(true)) {
		return;
	}
	if (typeof player.isOnline === "function" && player.isOnline()) {
		return;
	}
	if (!player.storage || !player.storage.yomi_respond_halve0) {
		return;
	}
	if (!card || get.name(card) !== "shan") {
		return;
	}
	return false;
}

/**
 * 应对牌的「分支展示」：复刻钟离【武神】的技能动画（人物图 + 技能名，`skillAnimation: true`）。
 * ★ 用户定义（2026-10-04 修正）：以**卡面书写顺序**为准 ——
 *   卡面**第一个**应对（写在前面的那个）对使用者有利 → 展示**应对牌拥有者**；
 *   卡面**第二个**应对对触发者有利 → 展示**触发此应对牌的角色**。
 *   ⚠ 第一个应对**不一定**是「应对伤害」（【冰雹】【暗突袭】的第一个就是「应对非伤害」），
 *   所以用 `isFirst`（书写位置）而不是 `isDamage`（应对种类）决定展示谁；`isDamage` 只决定文案/颜色。
 * 实现：调 `$skill(text, true, color)`（`type` 非字符串会被归一为 `legend`，等价于 `skillAnimation: true`）。
 * @param {*} owner 应对牌拥有者
 * @param {*} source 触发者（使用那张牌的人）
 * @param {boolean} isFirst 触发的是不是卡面**第一个**应对
 * @param {boolean} isDamage 触发的是「应对伤害」还是「应对非伤害」
 */
function respondShowBranch(owner, source, isFirst, isDamage) {
	const who = isFirst ? owner : source;
	if (!who || typeof who.$skill !== "function" || !who.isIn()) {
		return;
	}
	who.$skill(isDamage ? "应对伤害" : "应对非伤害", true, isDamage ? "metal" : "wood");
}

/** 使触发用的那张牌**失效**（套用【无懈可击】的 neutralize 思路 + 剔除目标兜底）
 * @param {*} useEvent 触发用的 useCard 事件
 * @param {*} target 应对牌持有者（被这张牌指定为目标的人）
 */
export function respondNeutralize(useEvent, target) {
	if (!useEvent) {
		return false;
	}
	// ① 常规：把这张牌置为「无效」
	if (!useEvent._neutralized) {
		useEvent.neutralize();
	}
	// ② 兜底：把持有者从这张牌的目标里剔除。
	//    某些嵌套时机下 neutralize() 不足以停住正在执行的 useCard，
	//    而把目标加入 excluded 后，引擎在「逐个目标结算」时会跳过它 —— 单目标牌等同整张牌不生效。
	if (target && Array.isArray(useEvent.excluded) && Array.isArray(useEvent.targets) && useEvent.targets.includes(target)) {
		useEvent.excluded.add(target);
	}
	// ③ v0.29：这张牌已经被应对判为「失效」，就不要再弹「即将生效、是否使用【无懈可击】？」
	//    引擎的 `_wuxie` 过滤器首先看 `event.card.storage.nowuxie`（standard.js:4230），把它打上即可。
	const markNowuxie = obj => {
		if (!obj) {
			return;
		}
		if (!obj.storage) {
			obj.storage = {};
		}
		obj.storage.nowuxie = true;
	};
	markNowuxie(useEvent.card);
	if (useEvent.card && Array.isArray(useEvent.card.cards)) {
		for (const sub of useEvent.card.cards) {
			markNowuxie(sub);
		}
	}
	if (Array.isArray(useEvent.cards)) {
		for (const sub of useEvent.cards) {
			markNowuxie(sub);
		}
	}
	return true;
}


/**
 * 应对结算完毕后的**兜底**：确保「被响应的那张牌」的实体牌进了弃牌堆。
 *
 * 为什么需要（2026-10-31 创作者实机 BUG：彗星被【吓退】应对后又回到了手里）：
 *   `neutralize()` 的实现是 `untrigger() + finish()`（gameEvent.ts:709-712）——它会把
 *   `useCard` 的**后续 step 整体跳过**，而"把实体牌送进弃牌堆"正是在后续 step 里做的。
 *   于是牌既没被弃置、也没留在处理区，表现成"打出去的牌又回到手上"。
 *   这里做一次**幂等**收尾：只要它的实体牌不在弃牌堆（位置不是 "d"），就显式送进去。
 *   卡已正常进弃牌堆时什么也不做，因此对所有应对分支（伤害/非伤害、抵消/未抵消）都安全。
 */
export async function respondEnsureUsedCardDiscarded(useEvent) {
	if (!useEvent) {
		return;
	}
	const list = [];
	const push = arr => {
		if (!arr) {
			return;
		}
		for (const c of Array.isArray(arr) ? arr : [arr]) {
			if (c && c.isCard && !list.includes(c)) {
				list.push(c);
			}
		}
	};
	push(useEvent.cards);
	if (useEvent.card) {
		push(useEvent.card.isCard ? [useEvent.card] : useEvent.card.cards);
	}
	const left = list.filter(card => {
		try {
			return get.position(card, true) !== "d";
		} catch (e) {
			return false;
		}
	});
	if (left.length) {
		await game.cardsDiscard(left);
		game.log("（应对结算完毕，相关牌进入弃牌堆）");
	}
}

/** 「在触发牌结算完之后」执行一段逻辑（一次性观察者）。
 * ⚠ 保留备用：v0.24 起【冰雹】伤害支已改为「弃牌后**立即**出【杀】」，暂无卡使用它。 */
function respondDeferAfter(player, useEvent, fn) {
	const list = player.storage.yomi_respond_defer || [];
	list.push({ id: useEvent.id, fn });
	player.storage.yomi_respond_defer = list;
	player.addSkill("yomi_respond_defer");
}

/**
 * 把 `player` 的座次移动到 `target` 与其下家之间（其余人相对顺序不变）。
 * 写法参考本体**神鲁肃【榻谋】`tamo`**（`character/shiji/skill.js:1613`）：
 *   先算出目标座次顺序，再用一串 `game.swapSeat`（`game.broadcastAll` 广播执行）把它调成目标顺序。
 */
export function moveSeatAfter(player, target) {
	const players = game.filterPlayer().slice();
	players.sortBySeat(_status.currentPhase || player);
	const order = players.slice();
	order.splice(order.indexOf(player), 1);
	order.splice(order.indexOf(target) + 1, 0, player);
	const swaps = [];
	for (let i = 0; i < order.length; i++) {
		const j = players.indexOf(order[i]);
		if (j !== i) {
			swaps.push([players[i], players[j]]);
			[players[i], players[j]] = [players[j], players[i]];
		}
	}
	if (!swaps.length) {
		return;
	}
	game.broadcastAll(list => {
		for (const pair of list) {
			game.swapSeat(pair[0], pair[1], false);
		}
	}, swaps);
	game.log(player, "将座次调整到", target, "与其下家之间");
}

/** 授予「你使用的下一张伤害牌具有吸血」（等价交换 / 暗突袭用） */
export function respondGrantVampire(player) {
	delete player.storage.yomi_vampire_card;
	player.storage.yomi_vampire_pending = true;
	player.addSkill("yomi_vampire_buff");
}

/** 暗突袭共用逻辑：弃 num 张手牌 → 视为对来源使用一张【杀】（enhanced = 伤害+1 / 需两张闪） */
export async function antuixiRespond(useEvent, player, num, enhanced, label) {
	// 【2026-11-03 G1】label = 卡中文名（两张暗突袭共用本函数，日志必须能按卡聚合）
	const yomiName = label || "暗突袭";
	const source = useEvent.player;
	if (!source || !source.isAlive()) {
		game.log(player, "【未生效】" + yomiName + " → 来源已阵亡，不反击");
		return;
	}
	if (player.countCards("h") < num) {
		game.log(player, "手牌不足", num, "张，【暗突袭】无法弃牌");
		game.log(player, "【未生效】" + yomiName + " → 手牌不足", num, "张，付不起代价");
		return;
	}
	const cost = await player
		.chooseToDiscard({
			prompt: `暗突袭：弃${get.cnNumber(num)}张手牌`,
			position: "h",
			selectCard: [num, num],
			forced: true,
		})
		.forResult();
	if (!cost.bool) {
		game.log(player, "【未生效】" + yomiName + " → 放弃了弃牌代价");
		return;
	}
	// 卡面「吸血」：给这一张【杀】上吸血
	respondGrantVampire(player);
	player.storage.yomi_antuixi_bonus = enhanced;
	delete player.storage.yomi_antuixi_dying;
	player.storage.yomi_antuixi_target = source;
	player.addTempSkill("yomi_antuixi_sha_buff", { player: "phaseJieshuBegin" });
	await player.useCard({ name: "sha" }, source).set("addCount", false);
	game.log(player, "【已生效】" + yomiName + " → 视为对", source, "使用【杀】（吸血、无距离次数限制）");
	// ★ 用户设计（2026-10-04 再修正）：非伤害支（卡面**第一个**应对，enhanced）的这张【杀】
	//   **若造成濒死**，则「这张牌应对到的那张牌」（触发用的那张牌）**直接失效**
	// ★ v0.29.1：先取一次标记（下面的日志/判定都用它）
	const gotDying = !!player.storage.yomi_antuixi_dying;
	if (enhanced) {
		game.log(player, "【暗突袭】本次反击是否造成濒死：", gotDying ? "是" : "否");
	}
	if (enhanced && gotDying) {
		respondNeutralize(useEvent, player);
		game.log(player, "【暗突袭】反击造成濒死，", useEvent.card, "失效");
		game.log(player, "【已生效】" + yomiName + " → 反击造成濒死，被应对的", useEvent.card, "失效");
	}
	delete player.storage.yomi_antuixi_dying;
	delete player.storage.yomi_antuixi_target;
	// 若这张【杀】没造成伤害（被【闪】抵消等），清理未触发的吸血载体
	if (player.hasSkill("yomi_vampire_buff") && !player.storage.yomi_vampire_card) {
		delete player.storage.yomi_vampire_pending;
		player.removeSkill("yomi_vampire_buff");
	}
}

/**
 * 对武将包暴露的小 API（现位于 `character/yomi_char_test/skill.js`，v0.31 前为 `character/custom/skill.js`）。
 * 为何要暴露：`respondRegister` 等本是卡包内的模块级私有函数，武将包拿不到；
 * 测试技能需要「把一张应对牌直接挂到某个角色身上」的能力。
 * 属性名固定为 `lib.yomiRespond`，缺失时测试技能会优雅失败并打日志。
 */
lib.yomiRespond = {
	isRespondCard,
	register: respondRegister,
	finish: respondFinish,
	use: respondUse,
	reveal: respondReveal,
};

/**
 * 【奥秘】同样对武将包暴露一套最小 API（2026-10-08）：
 *   测试/调试需要「把某张奥秘牌直接暗置到某个角色身上」的能力，
 *   而 aomiRegister / aomiActivate 是卡包内的模块级私有函数。
 * 属性名固定为 `lib.yomiAomi`，缺失时调用方应优雅失败并打日志。
 */
lib.yomiAomi = {
	isAomiCard: card => !!(card && card.name && lib.card[card.name]?.yomi_aomi),
	register: aomiRegister,
	activate: aomiActivate,
};

export default {
	name: "yomi_pack_reactive",
	// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
	connect: true,

	card: {
		// ★【奥秘】的**公共虚拟卡**：用于让"暗置奥秘"这个动作在字幕／日志里显示为「奥秘」，
		//   而不是暴露真实卡名。它**不进 `list`**（没有实体牌），只作为 useCard 的虚拟载体。
		//   —— 保留 `suit`（花色）与花色相关交互，但不带 `number`（点数），
		//      这样玩家只能"按花色猜是哪张奥秘"，无法用"花色+点数"直接锁定。
		//   ⚠️ 必须 `enable: true`：`player.useCard()` 虽然是把牌"强制使用"，
		//      但引擎在结算前仍会检查 `lib.filter.cardEnabled`；若这里是 false，
		//      整个使用流程会被静默跳过 —— 表现就是「没有字幕、也无法被无懈」（本项目已踩此坑）。
		yomi_aomi: {
			type: "trick",
			enable: true,
			wuxieable: true, // 明确允许被【无懈可击】响应（暗置动作可被无懈）
			toself: true,
			// 【V0.13.3 · 目标改法统一】原为 `selectTarget: -1`（全体语义）配
			//   `filterTarget: t === player`。功能等价，但 `-1` 会弹"选择目标"窗，
			//   且易被误读成多目标牌。暗置只作用于自己 ⇒ `selectTarget: 1` + 只选自己。
			//   `wuxieable: true` **保持不变**（创作者确认：暗置动作仍可被无懈）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 虚拟牌不产生任何结算（真正的效果由各奥秘的观察者技能负责）
				return;
			},
		},

		// ★【应对】的公共虚拟卡：让「暗置应对牌」在字幕/日志里显示为「应对」而不暴露真实卡名。
		//   与【奥秘】同款：不进 list、保留花色、不带点数。
		//   ⚠️ 必须 enable: true（否则使用流程被静默跳过，见上方 yomi_aomi 的注释）。
		yomi_respond: {
			type: "trick",
			enable: true,
			wuxieable: true,
			toself: true,
			// 【V0.13.3 · 目标改法统一】同【奥秘】：`selectTarget: -1` → `1` + 只选自己。
			//   `wuxieable: true` 保持不变（暗置动作仍可被无懈）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 虚拟牌不产生结算；真正的效果由 yomi_respond_watch 负责
				return;
			},
		},



		// 冰雹：CSV id=28，锦囊·应对。
		//   应对非伤害：你弃一张牌，以使之失效。那之后，若本回合是其的回合，
			//     令其在本回合内至多再使用一张牌并受到1点伤害。


		// 暗突袭（弃 1 张）：CSV id=43，锦囊·应对。吸血。
		//   应对非伤害：你弃一张手牌，以视为你对来源使用一张伤害+1、需要两张【闪】响应、
		//     无距离次数限制的普通【杀】。此【杀】若造成溣死，那【闪】无效。
		//   应对伤害：你弃一张手牌，以视为你对来源使用一张无距离次数限制的普通【杀】。




	},

	skill: {
		// 【奥秘】暗置入口（卡包级技能，**替代"使用奥秘牌"的流程**）：
		// 出牌阶段，选择一张你手里的奥秘牌，把它暗置到「特殊区」。
		//
		// ★ 关键：`discard: false` / `lose: false` 这两个字段**只有写在技能上才有效**
		//   （卡牌定义上的同名字段无效）—— 它们让引擎不弃置本次消耗的牌，
		//   随后 content 里我们自己 `player.lose(card, ui.special)` 把牌移入特殊区，
		//   牌因此**不会进弃牌堆**（弃牌堆是公开的，进去就等于暴露）。
		yomi_aomi_use: {
			enable: "phaseUse",
			discard: false,
			lose: false,
			// 只有「手牌区里带 yomi_aomi 标记」的牌才能被暗置
			filter(event, player) {
				return player.countCards("h", card => !!lib.card[card.name]?.yomi_aomi);
			},
			filterCard(card, player) {
				return !!lib.card[card.name]?.yomi_aomi;
			},
			position: "h",
			selectCard: 1,
			prompt: "选择一张要暗置的奥秘牌",
			// ★ 技能说明（点开技能看到的内容）：**按查看者区分** ——
			//   持有者本人列出自己暗置的每一张奥秘（卡名 + 花色）；
			//   其他人只看到数量与花色，看不到是哪张（保持奥秘的不可知性）。
			intro: {
				name: "奥秘",
				content(storage, player) {
					const cards = (player && player.storage && player.storage.yomi_aomi_cards) || [];
					if (!cards.length) {
						return "你没有暗置的奥秘";
					}
					if (player === game.me) {
						return cards.map(card => `【${get.translation(card.name)}】（${get.translation(get.suit(card))}）`).join("<br>");
					}
					const suits = cards.map(card => get.translation(get.suit(card))).join("、");
					return `暗置的奥秘 ${cards.length} 张（花色：${suits}）`;
				},
			},
			async content(event, trigger, player) {
				const card = event.cards[0];
				if (!card) {
					return;
				}
				// ① 走**标准使用流程**，把「暗置奥秘」表现为「使用一张【奥秘】锦囊」。
				//    ★ 无懈可击的规则（用户 2026-10-04 定为标准，与本体现行规则一致）：
				//      【无懈可击】响应的是**锦囊牌本身**，不是使用者；因此只要该锦囊尚未结算完，
				//      **任何人都可以响应它 —— 包括使用者自己**（`standard.js` 的 `_wuxie`：
				//      第一步 `game.filterPlayer(current => ... current.hasWuxie(map))` 的候选里
				//      **不排除**牌的使用者，使用者排在自己回合的座位序里还会最先被询问）。
				//    · 引擎在牌的**结算事件**的 `useCardToBegin` 上插入无懈窗口；`player.useCard`
				//      与 `chooseToUse` 走的是同一个 `useCard` 事件（`player.js` 的 chooseToUse 最后
				//      也是调 `this.useCard(...)`），所以这里直接用 `player.useCard` 即可，
				//      并且能**拿到 useCard 事件本身**用于精确判定是否被无懈（见 ②）。
				//    · 黄月英等「使用锦囊时摸牌」的技能也会因此被触发（奥秘属于锦囊大类）。
				//    ★ 信息脱敏：虚拟卡名字统一是「奥秘」，**不暴露真实卡名**；保留花色（suit）、
				//      不带点数（number）—— 其他人只能"按花色猜"，无法用"花色+点数"锁定身份。
				// ★ 同 respondUse：保留 isCard: true（日志显示花色 + 触发 isCard 类「使用锦囊时」技能）；
				//   复查确认它与「动玩家真实牌」无关，详见 respondUse 上方注释。
				const vcard = { name: "yomi_aomi", isCard: true, suit: get.suit(card) };

				// 【探针 2026-11-01】同上：记录暗置的是哪张真卡

				vcard._yomiReal = card;
				const useEvent = player.useCard(vcard, player, false);
				await useEvent;
				// ② 被【无懈可击】抵消 → **牌直接进入弃牌堆**（用户设计 2026-10-04，归一于普通锦囊：
				//    锦囊被无懈后其牌仍然进弃牌堆，只是效果不结算；弃牌堆公开 → 这张奥秘的身份随之暴露），
				//    但不进行暗置（不会挂「奥」标记 / 观察者）。
				//    旧的判定 `useResult.cancelled || useResult.result === false` 是错的：
				//    `chooseUseTarget`/`useCard` 的 `result` 只反映"是否成功发起使用"，
				//    被无懈后它照样是 `{bool:true}`，所以旧代码会把被无懈的奥秘照常暗置。
				//    正确依据见 `wasNeutralized()`。
				if (wasNeutralized(useEvent)) {
					// 技能带 lose:false / discard:false，引擎不会自动弃置，所以此处显式送进弃牌堆
					await player.loseToDiscardpile(card);
					game.log(player, "暗置的奥秘被【无懈可击】抵消，进入弃牌堆");
					return;
				}
				// ③ 没被无懈 → 正式登记并暗置：打上奥秘标记、记录、点亮「奥」标记、挂观察者技能
				aomiRegister(player, card);
				// 移入特殊区（技能带 lose: false，引擎不会把它弃置）
				await player.lose(card, ui.special);
				game.log(player, "把一张手牌暗置为奥秘");
			},
			ai: {
				order: 12,
				result: {
					player: 1,
				},
			},
		},

		// 「奥」标记的显示载体：marktext 决定标记上显示的字（多张时数字自动显示在右下角）
		yomi_mark_aomi: {
			nopop: true,
			charlotte: true,
			marktext: "奥",
			intro: {
				name: "奥秘",
				// ★ 信息脱敏：默认只暴露「数量 + 花色」，**不暴露是哪张奥秘**。
				//   设计思想（用户定义）：奥秘可参与「花色」相关交互，但**不参与点数**相关交互 ——
				//   否则"花色+点数"双重身份可直接锁定是哪张卡，破坏奥秘的不可知性与猜测乐趣。
				//   注意：intro 是在**查看者的客户端**渲染的，因此用 `player === game.me` 判断"我是不是持有者"。
				//
				// mark：**点击「奥」标记时弹出的详情框**（引擎钩子：`get/index.js:5633` 的 mark 分支，
				//   与本体标记技能「连接」`_sxrm_connect` 同款写法，`dialog.addAuto(cards)` 可直接展示真牌）。
				//   持有者本人：列出每一张奥秘的**真实牌面**（牌名/花色/点数/卡图）+ 完整卡面说明；
				//   其他人：仍然只看到「数量 + 花色」，保持不可知性。
				mark(uiintro, storage, player) {
					const cards = (player && player.storage && player.storage.yomi_aomi_cards) || [];
					if (!cards.length) {
						return "没有暗置的奥秘";
					}
					if (player === game.me) {
						uiintro.addText(`你暗置的奥秘 ${cards.length} 张（仅你可见）：`);
						// 展示真实牌面
						uiintro.addAuto(cards);
						// 逐张附上完整卡面说明，方便回忆各自的效果
						for (const card of cards) {
							const info = lib.translate[`${card.name}_info`] || "";
							uiintro.addText(`【${get.translation(card.name)}】${info}`);
						}
						return false;
					}
					// 其他人：保持不可知性，只给「数量 + 花色」
					const suits = cards.map(card => get.translation(get.suit(card))).join("、");
					return `暗置的奥秘 ${cards.length} 张（花色：${suits}）`;
				},
				// content：技能面板 / 其它调用点的纯文本版（口径与 mark 一致）
				content(storage, player) {
					const cards = (player && player.storage && player.storage.yomi_aomi_cards) || [];
					if (!cards.length) {
						return "没有暗置的奥秘";
					}
					if (player === game.me) {
						const names = cards.map(card => `${get.translation(card.name)}（${get.translation(get.suit(card))}）`).join("、");
						return `你暗置的奥秘 ${cards.length} 张：${names}`;
					}
					const suits = cards.map(card => get.translation(get.suit(card))).join("、");
					return `暗置的奥秘 ${cards.length} 张（花色：${suits}）`;
				},
			},
		},

		// 【应对】暗置入口（卡包级**全局技能**，同 yomi_aomi_use 思路）：
		// 出牌阶段，选一张手里的应对牌，暗置到特殊区；同一角色最多 1 张。
		yomi_respond_use: {
			enable: "phaseUse",
			discard: false,
			lose: false,
			filter(event, player) {
				// ★ 数量限制：同时最多 1 张。
				//   v0.27 自带修复：若「记录在、观察者不在」（说明上一次结算链异常中断），
				//   就地把脏数据清掉，否则会出现「应对按钮凭空消失、再也挂不上」。
				const hanging = player.storage.yomi_respond_cards;
				if (hanging && hanging.length) {
					// ★ 2026-10-06 修复「应对按钮凭空消失、再也挂不上」：
					//   判定「这张应对是否真的还挂在身上」要**四个条件同时成立**，
					//   而不是只看「观察者技能在不在」——
					//   只要 记录 / 观察者 / 标记 / 牌的标记 任一缺失，就说明这套状态是脏数据，
					//   立刻整体重置（否则会永久卡在「上限 1 张」的分支里，再也暗置不了）。
					const card = hanging[0];
					// ★ 判据不再包含 hasSkill("yomi_respond_watch")：技能在「失效」窗口内 hasSkill 会变 false
					//   （game.filterSkills 会剔除 disabledSkills），一次临时失效就会误判成脏数据、清掉合法暗置（复查 medium）。
					const valid = !!card && !!card.storage && card.storage.yomi_respond === true && player.countMark("yomi_mark_respond") > 0;
					if (!valid) {
						// ★ 清理时**必须把牌送进弃牌堆**，否则它滞留 ui.special 无人追踪 = 从牌局蒸发（复查 medium）
						if (card) game.cardsDiscard([card]);
						delete player.storage.yomi_respond_cards;
						const n = player.countMark("yomi_mark_respond");
						if (n > 0) {
							player.removeMark("yomi_mark_respond", n);
						}
						player.removeSkill("yomi_respond_watch");
						game.log(player, "的应对状态已重置（此前处于异常残留）");
					} else {
						// 自愈：状态是好的、只是观察者技能被临时禁用/丢失 → 补回来，而不是清掉合法暗置
						if (!player.hasSkill("yomi_respond_watch")) player.addSkill("yomi_respond_watch");
						return false;
					}
				}
				return player.countCards("h", card => isRespondCard(card)) > 0;
			},
			filterCard(card, player) {
				return isRespondCard(card);
			},
			position: "h",
			selectCard: 1,
			prompt: "选择一张要暗置的应对牌",
			intro: {
				name: "应对",
				content: "出牌阶段，你可以暗置一张应对牌（同时至多 1 张）。其他角色以你为唯一目标使用牌时翻开并触发。",
			},
			async content(event, trigger, player) {
				const card = event.cards[0];
				if (!card) {
					return;
				}
				await respondUse(player, card);
			},
			ai: {
				order: 11,
				result: { player: 1 },
			},
		},

		// 「应」标记的显示载体：点击可查看（本人=真牌，其他人=数量+花色）
		yomi_mark_respond: {
			charlotte: true,
			marktext: "应",
			intro: {
				name: "应对",
				mark(uiintro, storage, player) {
					const cards = (player && player.storage && player.storage.yomi_respond_cards) || [];
					if (!cards.length) {
						return "没有暗置的应对牌";
					}
					if (player === game.me) {
						uiintro.addText("你暗置的应对牌（仅你可见）：");
						uiintro.addAuto(cards);
						for (const card of cards) {
							uiintro.addText(`【${get.translation(card.name)}】${lib.translate[`${card.name}_info`] || ""}`);
						}
						return false;
					}
					const suits = cards.map(card => get.translation(get.suit(card))).join("、");
					return `应对牌 ${cards.length} 张（花色：${suits}）`;
				},
				content(storage, player) {
					const cards = (player && player.storage && player.storage.yomi_respond_cards) || [];
					if (!cards.length) {
						return "没有暗置的应对牌";
					}
					if (player === game.me) {
						return `你暗置的应对牌：${cards.map(card => `【${get.translation(card.name)}】`).join("")}`;
					}
					const suits = cards.map(card => get.translation(get.suit(card))).join("、");
					return `应对牌 ${cards.length} 张（花色：${suits}）`;
				},
			},
		},

		// 【应对】的持续检测器（玩家私有技能，暗置时挂上、结算后摘掉）：
		// 其他角色以你为**唯一目标**使用一张牌时触发。
		yomi_respond_watch: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { global: "useCardToTargeted" },
			filter(event, player) {
				// ★ v0.29：**结算锁**——同一张应对在自己结算期间不能再被新牌重复触发，
				//   否则会 A应对→反制杀→B应对→反制杀→A应对（它还没响应完）……无限递归。
				if (player.storage.yomi_respond_locked) {
					return false;
				}
				const cards = player.storage.yomi_respond_cards;
				if (!cards || !cards.length) {
					return false;
				}
				if (event.player === player) {
					return false; // 只响应**其他角色**
				}
				if (!event.card) {
					return false;
				}
				const targets = event.targets || [];
				if (targets.length !== 1 || targets[0] !== player) {
					return false; // 必须是「以你为**唯一目标**」
				}
				// 同一张牌只响应一次
				const done = player.storage.yomi_respond_done || [];
				return !done.includes(event.parent ? event.parent.id : -1);
			},
			async content(event, trigger, player) {
				const card = (player.storage.yomi_respond_cards || [])[0];
				if (!card) {
					return;
				}
				const useEvent = trigger.parent || trigger.getParent();
				// ★ v0.27：进入应对结算链（配合 respondOfferAgain 的深度门限，防套娃）
				yomiRespondDepth++;
				try {
					// ★ v0.29：上锁（在 finally 里解锁），保证「同一张应对在本次结算中只触发一次」
					player.storage.yomi_respond_locked = true;
				// 记账：这张牌不再重复触发
				player.storage.yomi_respond_done = (player.storage.yomi_respond_done || []).concat([useEvent.id]);
				// ① 翻开（公开，但此刻**还不进弃牌堆**）
				respondReveal(player, card);
				// ② 分流：对方这张牌是「伤害类」还是「非伤害类」
				const info = lib.card[card.name] || {};
				const isDamage = !!get.tag(trigger.card, "damage");
				game.log(player, "的应对牌响应了", isDamage ? "伤害类牌" : "非伤害类牌", trigger.card);
				// 分支展示（人物图 + 「应对伤害/非伤害」）：以**卡面书写顺序**为准 ——
				//   第一个应对 → 展示持有者；第二个应对 → 展示触发者
				const firstBranch = info.yomiRespondFirst || "damage";
				const isFirst = (isDamage && firstBranch === "damage") || (!isDamage && firstBranch === "other");
				respondShowBranch(player, useEvent.player, isFirst, isDamage);
				if (isDamage && typeof info.yomiRespondDamage === "function") {
					await info.yomiRespondDamage(useEvent, player);
				} else if (!isDamage && typeof info.yomiRespondOther === "function") {
					await info.yomiRespondOther(useEvent, player);
				}
				// ③ 结算完成 → 进弃牌堆 + 清理
				respondFinish(player, card);
				// ③b 兜底：被响应的那张牌也必须落到弃牌堆
				//     （neutralize() 会跳过 useCard 后续 step，"送进弃牌堆"那一步随之被跳过
				//      ⇒ 出现「应对后打出去的牌回到手上」，2026-10-31 彗星×吓退 实机复现）
				await respondEnsureUsedCardDiscarded(useEvent);
				// ④ 手里还有应对牌 → 可以立即再暗置一张
				await respondOfferAgain(player);
				} finally {
					// 无论分支是否抛错都要退栈，避免深度泄漏导致永远禁止再暗置
					yomiRespondDepth--;
					delete player.storage.yomi_respond_locked;
				}
			},
		},

		// 「令此伤害减半」等伤害修正的载体（应对牌持有者在被伤害时结算）
		yomi_respond_damage: {
			forced: true,
			charlotte: true,
			silent: true, // ★ v0.30：避免与同优先级的其它技能触发时弹「选择下一个触发的技能」
			popup: false,
			// 【2026-11-01】「（向下取整）」按创作者口径作用于**最终伤害**：
			//   旧写在 damageBegin2（会被后续乘区再次放大或归零）⇒ 改到伤害计算的最后一步 damageBegin4。
			// 【Patch4 · 乘除区】减半 = 乘除 ⇒ priority -1（排在 priority 0 的加减之后）。
			//   它与 yomi_damage_normalize(-100) / 绝对覆写 的关系：乘除先、归一化最后。
			priority: -1,
			trigger: { player: ["damageBegin4"], global: ["useCardAfter"] },
			filter(event, player) {
				const mods = player.storage.yomi_respond_mods;
				if (!mods || !mods.length) {
					return false;
				}
				if (event.name === "useCardAfter") {
					return mods.some(mod => mod.useId === event.id);
				}
				// 【2026-11-12 · 方案 A】判据兼容 `yomi_orig_card`：
				//   临战爱丽丝的【解放】在 damageBegin1 把 `event.card` 删掉（视为技能伤害），
				//   本判据若只看 `event.card` 则恒为 false ⇒ 减半静默失效（实机：2 点应为 1 点）。
				//   解放现已把原牌存进 `yomi_orig_card`，这里优先识破它。
				//   （具体判据见模块级 yomiRespondModHit）
				return mods.some(mod => yomiRespondModHit(mod, event));
			},
			async content(event, trigger, player) {
				let mods = player.storage.yomi_respond_mods || [];
				if (trigger.name === "useCardAfter") {
					// 触发牌已结算完毕却仍未造成伤害 → 丢弃过期修正
					mods = mods.filter(mod => mod.useId !== trigger.id);
					// 【2026-11-01 · 方案 E】顺手清掉 AI 载体的临时标记
					if (player.storage.yomi_respond_halve0 === trigger.id) {
						delete player.storage.yomi_respond_halve0;
						player.removeSkill("yomi_respond_halve_ai");
					}
				} else {
					// 【2026-11-12 · 方案 A】消费侧同样要识破 `yomi_orig_card`：
					//   filter 放行后若这里仍只认 `trigger.card`，findIndex 依旧 -1 ⇒ 减半照样不执行。
					// 【2026-11-13 · 修】判据收口到 yomiRespondModHit（兼容 yomi_orig_card / 嵌套用牌）
					const dmgCard = trigger.card || trigger.yomi_orig_card;
					const idx = mods.findIndex(mod => yomiRespondModHit(mod, trigger));
					if (idx >= 0) {
						const hit = mods.splice(idx, 1)[0];
						// 衍生用牌命中（被应对的牌 ≠ 伤害事件的牌）→ 给玩家一条可见凭据
						if (hit.card && dmgCard && hit.card !== dmgCard) {
							game.log(
								player,
								"【已生效】应对减伤按衍生用牌命中（",
								get.translation(hit.card),
								"→",
								get.translation(dmgCard),
								"）"
							);
						}
						hit.fn(trigger);
					} else {
						// 静默失效护标（铁律：关键路径失败必须玩家可见）
						game.log(player, "【未匹配】应对减伤没找到对应的牌，本次修正未生效");
					}
				}
				if (mods.length) {
					player.storage.yomi_respond_mods = mods;
				} else {
					delete player.storage.yomi_respond_mods;
					player.removeSkill("yomi_respond_damage");
				}
			},
		},

		// 【2026-11-01 · 方案 E】应对减伤的 AI 专用提示载体：
		//   本次伤害减半后为 0 ⇒ AI 不必为它打出【闪】。人类玩家完全不受影响（isUnderControl 直接放行）。
		yomi_respond_halve_ai: {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			mod: {
				// 【2026-11-01 · 关键修复】官方【杀】的闪请求走的是 `chooseToUse` + 自定义 filterCard，
				//   其中只调 `lib.filter.cardEnabled(card, player, "forceEnable")`（standard.js:165-172），
				//   而该函数（library/index.js:11314）第一步就 `checkMod(..., "cardEnabled2", ...)`，
				//   **不会**经过 cardRespondable ⇒ 原来的门对【杀】完全无效。这里补上 cardEnabled2。
				cardEnabled2(card, player) {
					return yomiHalve0Block(card, player);
				},
				cardRespondable(card, player) {
					return yomiHalve0Block(card, player);
				},
			},
		},

		// 冰雹的「本回合至少再使用一张牌」限制载体（加在**对方**身上）
		yomi_bingbao_limit: {
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			trigger: { player: "useCard" },
			filter(event, player) {
				return typeof player.storage.yomi_bingbao_allow === "number";
			},
			async content(event, trigger, player) {
				if (player.storage.yomi_bingbao_allow <= 0) {
					trigger.cancel();
					game.log(player, "受【冰雹】限制，本回合不能再使用牌");
				} else {
					player.storage.yomi_bingbao_allow--;
				}
			},
		},

		// 暗突袭那一张【杀】的载体：伤害+1 / 「需两张【闪】」/ 「造成濒死」追踪（供原牌失效判定）
		yomi_antuixi_sha_buff: {
			forced: true,
			charlotte: true,
			silent: true, // ★ v0.30：与 yomi_vampire_buff 同优先级同时触发 → 不标 silent 会弹技能选择框（已踩）
			popup: false,
			trigger: { player: ["useCardToPlayered", "useCardAfter"], source: ["damageBegin1", "damageAfter"], global: "dying" },
			filter(event, player) {
				if (event.name === "dying") {
					// 「造成濒死」判定：濒死者正好是这次反击的目标，且伤害来源是我们自己
					return (
						!!player.storage.yomi_antuixi_bonus &&
						event.player === player.storage.yomi_antuixi_target &&
						(!event.source || event.source === player)
					);
				}
				if (event.name === "damageAfter") {
					// 兜底通道（见下方 content 的 damageAfter 分支）
					return !!player.storage.yomi_antuixi_bonus && event.player === player.storage.yomi_antuixi_target;
				}
				if (!player.storage.yomi_antuixi_bonus || !event.card || get.name(event.card) !== "sha") {
					return false;
				}
				if (event.name === "useCardToPlayered") {
					return !event.getParent()?.directHit.includes(event.target);
				}
				return true;
			},
			async content(event, trigger, player) {
				if (trigger.name === "useCardToPlayered") {
					// 「需两张【闪】」：本体「无双」同款写法
					const id = trigger.target.playerid;
					const map = trigger.getParent()?.customArgs;
					if (id != null) {
						if (!map[id]) {
							map[id] = {};
						}
						map[id].shanRequired = 2;
					}
					game.log(trigger.target, "需要连续打出两张【闪】才能抵消", trigger.card);
					return;
				}
				if (trigger.name === "useCardAfter") {
					delete player.storage.yomi_antuixi_bonus;
					player.removeSkill("yomi_antuixi_sha_buff");
					return;
				}
				if (trigger.name === "dying") {
					// 记录「这张【杀】造成了濒死」——供暗突袭的「若造成濒死则原牌失效」判定
					player.storage.yomi_antuixi_dying = true;
					return;
				}
				if (trigger.name === "damageAfter") {
					// ★ 兜底通道：伤害事件自带 `_dyinged` 标记（content.ts:12160 / 12279 在调用 dying() 前设置），
					//   比 global:dying 钩子更可靠；即使目标随后被【桃】救回（hp>0）也算「曾进入濒死」。
					if (trigger._dyinged && trigger.player === player.storage.yomi_antuixi_target) {
						player.storage.yomi_antuixi_dying = true;
					}
					return;
				}
				trigger.num++;
			},
		},

		// 「吸血」载体：你使用的**下一张伤害牌**造成伤害后回复等量体力
		yomi_vampire_buff: {
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			trigger: { player: "useCard", source: "damageAfter" },
			filter(event, player) {
				if (event.name === "useCard") {
					return !!player.storage.yomi_vampire_pending && !!get.tag(event.card, "damage");
				}
				// 【2026-11-12 · 方案 A】兼容 yomi_orig_card（【解放】在 damageBegin1 删了 card）
				return (
					!!player.storage.yomi_vampire_card && (event.card || event.yomi_orig_card) === player.storage.yomi_vampire_card
				);
			},
			async content(event, trigger, player) {
				if (trigger.name === "useCard") {
					player.storage.yomi_vampire_card = trigger.card;
					delete player.storage.yomi_vampire_pending;
					return;
				}
				const num = trigger.num;
				delete player.storage.yomi_vampire_card;
				player.removeSkill("yomi_vampire_buff");
				if (num > 0) {
					await player.recover(num);
					game.log(player, "吸血回复", num, "点体力");
				}
			},
		},

		// 延迟执行载体：触发牌**结算完之后**再执行（冰雹「在之后」用）
		yomi_respond_defer: {
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			trigger: { global: "useCardAfter" },
			filter(event, player) {
				return (player.storage.yomi_respond_defer || []).some(d => d.id === event.id);
			},
			async content(event, trigger, player) {
				const list = player.storage.yomi_respond_defer || [];
				const idx = list.findIndex(d => d.id === trigger.id);
				if (idx < 0) {
					return;
				}
				const defer = list.splice(idx, 1)[0];
				if (list.length) {
					player.storage.yomi_respond_defer = list;
				} else {
					delete player.storage.yomi_respond_defer;
					player.removeSkill("yomi_respond_defer");
				}
				await defer.fn();
			},
		},

		// 命苦啊的观察者：连续两个回合体力减少过 → 强制发动
		yomi_mingku_watch: {
			forced: true,
			charlotte: true,
			popup: false,
			silent: true, // 条件未达成时不打日志（避免回合开始无条件弹「奥秘」）
			trigger: { player: ["changeHp", "phaseBegin"] },
			async content(event, trigger, player) {
				if (trigger.name === "changeHp") {
					// 本回合体力减少过（num 为负即减少）
					if (trigger.num < 0) {
						player.storage.yomi_mingku_lost = true;
					}
					return;
				}
				// 回合开始时：判断「连续两个回合都减少过」
				const continuous = !!player.storage.yomi_mingku_prevLost && !!player.storage.yomi_mingku_lost;
				// 滚动标记：本回合 → 上回合，并重置本回合
				player.storage.yomi_mingku_prevLost = !!player.storage.yomi_mingku_lost;
				delete player.storage.yomi_mingku_lost;
				if (!continuous) {
					return;
				}
				// 强制发动：先翻开奥秘（进弃牌堆），再结算效果
				if (aomiActivate(player, "yomi_mingku")) {
					await player.recover(2);
					game.log(player, "【已生效】命苦啊 → 连续两个回合体力减少，翻开奥秘回复 2 点体力");
				}
			},
		},

		// 后发制人的观察者：自己成为其他角色【杀】的目标、且那张【杀】结算完毕后 → 强制发动。
		// 反击的【杀】由 yomi_houfa_zhiren_buff 负责「伤害+1」与「需要连续两张【闪】才能抵消」（套用本体「无双」）。
		yomi_houfa_zhiren_watch: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { global: "useCardAfter" },
			filter(event, player) {
				if (event.player === player || !event.card) {
					return false;
				}
				if (!event.card || get.name(event.card) !== "sha") {
					return false;
				}
				return (event.targets || []).includes(player);
			},
			async content(event, trigger, player) {
				const source = trigger.player;
				if (!source || !source.isAlive()) {
					game.log(player, "【未生效】后发制人 → 来源已阵亡，不反击");
					return;
				}
				if (!aomiActivate(player, "yomi_houfa_zhiren")) {
					game.log(player, "【未生效】后发制人 → 没有暗置着的奥秘可翻开");
					return;
				}
				// 视为对来源使用一张伤害+1、无距离与次数限制的普通【杀】
				player.storage.yomi_houfa_bonus = true;
				player.addTempSkill("yomi_houfa_zhiren_buff", { player: "phaseJieshuBegin" });
				await player.useCard({ name: "sha" }, source).set("addCount", false);
				game.log(player, "【已生效】后发制人 → 视为对", source, "使用【杀】（伤害+1、需连续两张【闪】）");
			},
		},

		// 后发制人那一张【杀】的载体（一次性），两件事一起做：
		//   ① 让目标「需要连续打出两张【闪】才能抵消」—— 套用本体「无双」的写法
		//      （character/standard/skill.js:2133-2169：在 useCard 事件的 customArgs[目标playerid].shanRequired 上登记）；
		//   ② 该【杀】伤害 +1。
		yomi_houfa_zhiren_buff: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { source: "damageBegin1", player: ["useCardToPlayered", "useCardAfter"] },
			filter(event, player) {
				if (!player.storage.yomi_houfa_bonus || !event.card || get.name(event.card) !== "sha") {
					return false;
				}
				if (event.name === "useCardToPlayered") {
					// 若这张【杀】本身已「不可被响应」，就无需再要求两张【闪】
					return !event.getParent()?.directHit.includes(event.target);
				}
				return true;
			},
			async content(event, trigger, player) {
				if (trigger.name === "useCardToPlayered") {
					// ★ 登记「需要两张【闪】」（本体「无双」同款写法）
					const id = trigger.target.playerid;
					const map = trigger.getParent()?.customArgs;
					if (id != null) {
						if (!map[id]) {
							map[id] = {};
						}
						map[id].shanRequired = 2;
					}
					game.log(trigger.target, "需要连续打出两张【闪】才能抵消", trigger.card);
					return;
				}
				if (trigger.name === "useCardAfter") {
					// 这张【杀】结算完毕（无论是否被抵消），加成窗口结束并清理技能
					delete player.storage.yomi_houfa_bonus;
					player.removeSkill("yomi_houfa_zhiren_buff");
					return;
				}
				// damageBegin1：伤害 +1
				trigger.num++;
			},
		},

		// 欢愉乘区载体：统计间隔期间的锦囊 / 基本牌，命中伤害牌时算乘区，并在伤害结算时翻倍。
		yomi_huanyu_xiaodian_buff: {
			forced: true,
			charlotte: true,
			popup: false,
			silent: true,
			// 【2026-11-01】技能到期/被摘掉时清掉乘区残留（否则下次欢愉挂上后第一张牌就误判"牌A已存在"）
			onremove(player) {
				delete player.storage.yomi_huanyu_zone;
				delete player.storage.yomi_huanyu_card;
			},
			// 【2026-11-01 · R11/R12】生效期改写手牌使用顺序：
			//   伤害牌压后（先攒乘区，否则乘区吃不到）、基本牌尽量不打（打一张扣一次乘区）、
			//   非伤害锦囊提前（每张都在加乘区）。走引擎 aiOrder checkMod
			//   （get/index.js:6797 → game.checkMod(..., "aiOrder", ...)），只影响 AI。
			mod: {
				aiOrder(player, card, order) {
					if (typeof order !== "number") {
						return order;
					}
					// 【2026-11-01 修正】上一版伤害牌 −6（杀 3.2 → −2.8）会让 AI 干脆不打伤害牌，
					//   乘区永远兑现不了。现改为温和偏向，并保证不产生负数（负数等同「不主动使用」）。
					if (get.tag(card, "damage")) {
						return Math.max(0.5, order - 2.5);
					}
					const yomiType = get.type(card);
					if (yomiType === "basic") {
						return Math.max(0.5, order - 1.5);
					}
					if (yomiType === "trick" || yomiType === "delay") {
						return order + 2.5;
					}
					return order;
				},
			},
			// 【2026-11-02 修】`source: "damageBegin2"` 在"无来源伤害"（【不是我害了你…】等）下匹配不上 ⇒ 乘区白算。
			//   改为 global 触发 + 沿父链认定用牌者（原本就靠"牌A"身份判定，与来源无关）。
			trigger: { player: "useCard", global: "damageBegin2" },
			filter(event, player) {
				if (event.name === "damageBegin2") {
					const use = event.getParent("useCard");
					if (!use || use.player !== player) return false;
					// 只修正「被记录的那张牌A」造成的伤害
					// 【2026-11-12 · 方案 A】兼容 yomi_orig_card（【解放】会删 event.card）
					return (
						!!player.storage.yomi_huanyu_card &&
						(player.storage.yomi_huanyu_card === (event.card || event.yomi_orig_card))
					);
				}
				return true;
			},
			async content(event, trigger, player) {
				if (trigger.name === "useCard") {
					const card = trigger.card;
					if (!card) {
						return;
					}
					// 已经锁定了一张"牌A"但还没造成伤害 → 它没打出伤害，本次窗口作废。
					// 卡面：若该伤害最终被抵消，欢愉乘区的效果**不再延续**到后续的牌。
					if (player.storage.yomi_huanyu_card) {
						player.removeSkill("yomi_huanyu_xiaodian_buff");
						return;
					}
					// ★ 判定「会造成伤害的牌」= 牌A —— 靠引擎标准标签 `ai.tag.damage`
					//   （get.tag 只读 lib.card[name].ai.tag.damage，见 get/index.js:4670-4678）。
					//   所有自制伤害卡已由 yomi_pack_core.js 末尾的 injectDamageTag() 统一补上该标签。
					if (get.tag(card, "damage")) {
						const targets = trigger.targets || [];
						const trickCount = player.storage.yomi_huanyu_trick || 0;
						const basicCount = player.storage.yomi_huanyu_basic || 0;
						// 乘区至少为 1；此刻统计里**不含**牌A自身（它还没被计入），无需回减
						const zone = Math.max(1, targets.length * (trickCount - basicCount) - 1);
						player.storage.yomi_huanyu_zone = zone;
						player.storage.yomi_huanyu_card = card;
						game.log(player, "的", card, "进入欢愉乘区", zone);
						return;
					}
					// 非伤害牌：计入"间隔期间"的统计（装备牌与其它类型不计入，不影响连续性）
					const type = get.type(card);
					if (type === "trick" || type === "delay") {
						player.storage.yomi_huanyu_trick = (player.storage.yomi_huanyu_trick || 0) + 1;
					} else if (type === "basic") {
						player.storage.yomi_huanyu_basic = (player.storage.yomi_huanyu_basic || 0) + 1;
					}
					return;
				}
				// ★ damageBegin2：伤害数值**已全部计算完成、还没实际打上** —— 此刻把乘区乘上去
				const zone = player.storage.yomi_huanyu_zone || 1;
				// 【探针 2026-11-01】记录乘区与结算前后数值，用于定位「算了没乘上」
				// 【2026-11-02 修】技能伤害（如刚烈）没有 card ⇒ get.name(undefined) 抛错。这里必须判空。
				console.log("[探针-欢愉-结算] " + JSON.stringify({ zone, before: trigger.num, card: trigger.card && trigger.card.name ? get.name(trigger.card) : null }));
				if (zone > 1) {
					trigger.num = trigger.num * zone;
				}
				console.log("[探针-欢愉-结算后] " + JSON.stringify({ zone, after: trigger.num }));
				// 【2026-11-01 修缺陷】以前在这里立刻清乘区+摘技能 ⇒ **南蛮/万箭只放大第一个目标**。
				//   改为：乘区保留，本张「牌A」的**每个**伤害事件都放大；
				//   清理交给下一次 useCard（已存在「牌A已结算，新牌 ⇒ 摘技能」的分支）。
			},
		},
	},

	translate: {
		yomi_pack_reactive: "机变·应对与奥秘", // → lib.translate["yomi_pack_reactive_card_config"]

		yomi_mingku_bg: "苦",
		yomi_mingku_watch: "奥秘",
		yomi_mingku_watch_info: "你暗置的奥秘：会在某些时刻触发。",

		yomi_houfa_zhiren_bg: "发",
		yomi_houfa_zhiren_watch: "奥秘",
		yomi_houfa_zhiren_watch_info: "你暗置的奥秘：会在某些时刻触发。",

		// 暗置奥秘时使用的公共虚拟卡（字幕/日志里显示为「奥秘」，不暴露真实卡名）
		yomi_aomi: "奥秘",
		yomi_aomi_info: "一张暗置的奥秘（其他人只能看到它的花色）。",
		yomi_houfa_zhiren_buff: "后发制人",
		yomi_houfa_zhiren_buff_info: "你使用的下一张【杀】伤害+1。",

		yomi_mark_aomi: "奥", // 「奥」标记的中文显示名

		// 奥秘的暗置入口技能（卡包级，非玩家武将技能）
		yomi_aomi_use: "奥秘",
		yomi_aomi_use_info: "出牌阶段，你可以选择一张手牌中的奥秘牌，将其暗置（其他人看不到，武将牌旁出现「奥」标记）。暗置视为使用一张【奥秘】锦囊，可以被【无懈可击】响应——包括你自己；若被无懈，该牌直接进入弃牌堆（身份由此公开）。",

		yomi_huanyu_xiaodian_bg: "愉",

		yomi_huanyu_xiaodian_buff: "欢愉＊笑点", // 卡包级辅助技能中文名（必填，否则弹窗显示英文 id）
		yomi_huanyu_xiaodian_buff_info: "本回合你使用的下一张伤害牌，其伤害额外乘以欢愉乘区。",
		yomi_respond: "应对",
		yomi_respond_info: "一张暗置的应对牌（其他人只能看到它的花色）。",
		yomi_respond_use: "应对",
		yomi_respond_use_info:
			"出牌阶段，你可以选择一张手牌中的应对牌，将其暗置（同时至多 1 张；其他人看不到是哪张，只能看到花色）。暗置视为使用一张【应对】锦囊，可以被【无懈可击】响应；若被无懈，该牌直接进入弃牌堆。当其他角色以你为唯一目标使用一张牌时，翻开该应对牌：按其是伤害类/非伤害类触发对应效果，结算后进入弃牌堆；此时若你手里还有应对牌，可以立即再暗置一张。",
		yomi_mark_respond: "应",
		yomi_mark_respond_info: "你暗置的应对牌。",
		yomi_respond_watch: "应对",
		yomi_respond_watch_info: "你暗置的应对牌：其他角色以你为唯一目标使用牌时触发。",
		yomi_respond_damage: "应对",
		yomi_respond_damage_info: "应对牌的伤害修正载体（内部技能）。",
		yomi_respond_halve_ai: "应对减伤提示",
		yomi_respond_halve_ai_info: "内部载体：本次伤害减半后为 0 时，让 AI 不必为它打出【闪】（人类玩家不受影响）。",

		yomi_xiadui_bg: "退",

		yomi_paomo_huanying_bg: "泡",

		yomi_bingbao_bg: "雹",

		yomi_dengjia_jiaohuan_bg: "价",

		yomi_antuixi1_bg: "袭",

		yomi_antuixi2_bg: "袭",

		yomi_bingbao_limit: "冰雹",
		yomi_bingbao_limit_info: "本回合内至多再使用一张牌。",
		yomi_antuixi_sha_buff: "暗突袭",
		yomi_antuixi_sha_buff_info: "你使用的这一张【杀】伤害+1、需要两张【闪】才能抵消。",
		yomi_vampire_buff: "吸血",
		yomi_vampire_buff_info: "你使用的下一张伤害牌造成伤害后，你回复等量体力。",
		yomi_respond_defer: "应对",
		yomi_respond_defer_info: "应对效果的延迟执行载体（内部技能）。",
		// 内部载体（2026-10-26 补；只补翻译，不改任何逻辑）
		yomi_mark_aomi_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
	},

	// 勾选本包后，下列牌进入牌堆。
	list: [
	],
};

/**
 * 把【奥秘】的暗置入口技能 `yomi_aomi_use` 注册成**全局技能**。
 *
 * 为什么必须注册：卡包的 `skill` 段只是把技能**定义**写进 `lib.skill`，**不会**让玩家"拥有"它 ——
 *   玩家只拥有自己武将的技能。而奥秘的规则是「任何拿到奥秘牌的玩家都能把它暗置」，
 *   所以必须让它成为全局技能（所有玩家都拥有），否则会出现"牌在手里变灰、技能栏里没有【奥秘】"。
 *   卡包 skill 段不会自动加入 `lib.skill.global`（那由 game.addGlobalSkill / lib.skill.global.add 管理），
 *   因此这里手动注册：用 setTimeout(0) 等引擎写完 `lib.skill` 之后再挂，并补挂一次以防时机问题（幂等）。
 */
const _yomiRegFailed = new Set();

function registerGlobalSkill(name, final = false) {
	if (!lib.skill || !lib.skill[name]) {
		// ★ 注册失败与成功在外部完全不可区分，正是「按钮消失很久查不出原因」的根源 →
		//   不能静默跳过。但本文件会在多个时间点重试注册（见文末），
		//   中间那几次“还没到时候”的失败是**预期内**的 ——
		//   以前每轮都打 warn，控制台被同一句话刷屏 4 次（用户反馈）。
		//   现在只在最后一次尝试（final）时才告警；中途失败仅记下，供 final 时汇总。
		if (final) {
			console.warn("[yomi] 全局技能注册最终失败，lib.skill 里始终没有：", name);
		} else {
			_yomiRegFailed.add(name);
		}
		return false;
	}
	_yomiRegFailed.delete(name);
	// ★ 用 game.addGlobalSkill：它除了加进 lib.skill.global，还会注册技能的 trigger
	//   （lib.hook.globalskill，见 game/index.js:6316-6345）。对没有 trigger 的技能
	//   （如本包的奥秘入口）效果相同，但统一走这条路径最稳。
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
function registerAomiUseSkill(final) {
	registerGlobalSkill("yomi_aomi_use", final);
	// 「奥」标记的显示载体也必须是全局技能 —— 否则 player.addMark("yomi_mark_aomi") 没有对应技能，
	// 标记（以及它的 intro）根本不会渲染出来（ECNU 独立审查指出）。
	registerGlobalSkill("yomi_mark_aomi", final);
}

/**
 * 【应对】的全局技能注册：暗置入口 `yomi_respond_use` 与「应」标记 `yomi_mark_respond`
 * 必须让所有玩家都拥有，否则会出现“牌在手里点不动 / 标记不渲染”（同 yomi_aomi 的踩坑）。
 */
function registerRespondSkills(final) {
	registerGlobalSkill("yomi_respond_use", final);
	registerGlobalSkill("yomi_mark_respond", final);
}
// 多时间点尝试，覆盖各种初始化时序（重复注册无害）。
// ⚠️ 最后一档传 final=true：只有那时仍未注册才告警，避免控制台被刷屏。
const _YOMI_RETRY = [0, 300, 1000, 3000, 8000, 15000, 30000];
_YOMI_RETRY.forEach(t =>
	setTimeout(
		() => {
			const final = t === _YOMI_RETRY[_YOMI_RETRY.length - 1];
			registerAomiUseSkill(final);
			registerRespondSkills(final);
		},
		t,
	),
);
// ★ 正确时机是 lib.arenaReady（init/index.ts:597 由 ui.create.arena() 排空；ui/create/index.js:3133-3136）：
//   它**晚于** loadCard（init/index.ts:530 才把卡包 skill 写进 lib.skill），又早于任何玩家被创建。
//   ⚠️ 别用 lib.onload / lib.onload2：它们在 init/index.ts:361-363 / 509 就执行了，比 loadCard 早，
//      回调里 lib.skill[name] 仍是 undefined → registerGlobalSkill 静默 return（2026-10-08 踩过）。
//   （本体同款写法见 init/loading.ts:260-263。）setTimeout 那几档只作兜底。
const _yomiRegisterAll = () => {
	registerAomiUseSkill();
	registerRespondSkills();
};
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(_yomiRegisterAll);
} else {
	_yomiRegisterAll();
}
