// @ts-nocheck
/**
 * 自制游戏卡 · 主题包 5「原创核心·无色牌池」（包名 `yomi_pack_core`，56 张归属 16 张）
 *
 * 结构依据：`卡牌实现方案.md` §一、§七（勾选 / 单卡禁用）、§八（分包方案）。
 * 加载链路与「能看到 / 能勾选 / 能单卡禁用」的三项硬条件同 `yomi_pack_sanguo.js` 头部说明：
 *   ① `export const type = "card"` + `export default {...}`；
 *   ② 每张卡的 `translate[<卡id>_info]` 必须在（`init/loading.ts:17`，缺则该卡不进 `lib.cardPack`，界面看不到也无法禁用）；
 *   ③ `list` 正常填写 `[花色, 点数, 卡id]`（`init/loading.ts:40`、`:57`）。
 * 包名不带 `mode_` 前缀（`cardPackMenu.js:270-272`，否则失去单卡禁用能力）。
 *
 * 卡包可以带 `skill` 段（`init/loading.ts:74-99` 的 `default` 分支会写进 `lib.skill` / `lib.translate`），
 * 本包用它承载：装备牌技能（隼鳞 / 光刃）、各类临时增益载体（泥浆铠甲 / 当头棒喝 / 贪婪 / 伪造账单）。
 *
 * 花色点数依据：本包无色卡按「花色点数轮转发放」规则发放实体花色与点数 ——
 *    规则与游标状态见工作区根目录 `花色点数分配记录.md`（全局第 5、6、8、10、13、14、15、16、17、18、19 位）。
 *    本包不再使用引擎的 `"none"` 无色。
 *
 * 本包内容（累计 15 张）：
 *   A 档（第一批）：
 *   - `yomi_mingsha_xianjing` 鸣沙陷阱 CSV id=34；`yomi_nijiang_kaijia` 泥浆铠甲 CSV id=35；`yomi_huoyunche` 火云车 CSV id=40；
 *   B 档（第二批，本批新增）：
 *   - `yomi_huanhunxianyao`   还魂仙药   CSV id=1（重铸 + 体力上限复原）
 *   - `yomi_huixing`          彗星       CSV id=2 与 id=54（同 id 两张实体牌，list 各一条）
 *   - `yomi_kuangzhanshizhihun` 狂战士之魂 CSV id=3（摸牌链式伤害）
 *   - `yomi_huanma_fengbo`    换马风波   CSV id=23（全场坐骑重铸）
 *   - `yomi_fengyin`          风隐       CSV id=26（跳过双方下个回合）
 *   - `yomi_bianfu`           蝙蝠       CSV id=36（吸血伤害）
 *   - `yomi_tanlan`           贪婪       CSV id=37（本回合牌均吸血）
 *   - `yomi_weizao_zhangdan`  伪造账单   CSV id=39（回复改为流失）⚠️ 见卡内注释的实现偏差
 *   - `yomi_sunlin`           隼鳞       CSV id=41（防具：伤害类型记录）
 *   - `yomi_guangren`         光刃       CSV id=42（武器：每回合首张属性伤害 +1）
 *   - `yomi_shengri_danggao`  生日蛋糕   CSV id=46（判定区操作）
 *
 * ⚠️ 本批含若干**实现偏差**（引擎无对应机制或需事件改写），均已在对应卡片的注释中用 ⚠️ 标出，
 *    并在 `PROJECT_REPORT.md` 的「已知问题 / 待办」中登记，待实机验证后再精修。
 *
 * 命名依据：`名称登记表.md`（一律 `yomi_` 前缀）。本包显示名与本体均不重名，不加「（改）」。
 */
import { lib, game, ui, get, ai, _status } from "noname";

export const type = "card";

/** 隼鳞：读取记录在**装备牌实例**上的伤害类型（卸装即失效） */
function sunlinRecorded(player) {
	const equip = player.getEquip("yomi_sunlin");
	return equip && equip.storage ? equip.storage.yomi_sunlin_type : null;
}

/** 隼鳞：判定一次伤害事件的「类型」—— 基本 / 锦囊 / 技能 / 其它 */
function damageKind(event) {
	if (event.card) {
		const cardType = get.type(event.card);
		if (cardType === "basic") {
			return "basic";
		}
		if (cardType === "trick" || cardType === "delay") {
			return "trick";
		}
		return "other";
	}
	if (event.skill) {
		return "skill";
	}
	return "other";
}

/**
 * 【折射】辅助：把一张牌解析成「可选目标数区间」[min, max]。
 * 与 lib.filter.filterCard（library/index.js:11573 起）解析 selectTarget 的方式一致：
 *   selectTarget 为 null → 默认 [1,1]；数字 n → [n,n]；数组 → 原样；函数 → 调用后取结果。
 * selectTarget 为 -1（全场 / 任意名）时按「多目标」处理。
 * ⚠️ 例外：声明上界放开、但 filterTarget 实际**只能选到自己**的牌，必须仍归「单目标牌」。
 *   否则会把「只能对自己用」的牌判成多目标牌（用户实机反馈的「折射」bug）。
 * 判据：用 lib.filter.targetEnabled(card, player, target)
 *   （定义见 apps/core/noname/library/index.js:11631-11681；它按 info.filterTarget 的
 *    boolean / function 形态逐目标作答，:11669-11679）逐个询问「除自己之外的任意角色」，
 *   有任何一人可选 → 才认为这张牌真能指向别人（多目标候选）。
 *   另外 info.notarget 为真时本就没有目标（引擎同义判据：library/index.js:11569-11571
 *   `if (info.notarget) { return true; }`），同样归单目标。
 */
export function zhesheTargetRange(card) {
	const info = get.info(card);
	if (!info) {
		return [1, 1];
	}
	// 无目标牌（如「折射」自身、本体「无中生有」）→ 单目标
	if (info.notarget) {
		return [1, 1];
	}
	// 声明放开了目标数上界，还要确认它**真的能选到别人**：
	// 用 lib.filter.targetEnabled 对「除使用者外的任意角色」逐一试探，全都不可选 → 只能对自己 → 单目标。
	const player = get.player();
	const canTargetOther = () => {
		// game.hasPlayer(func) 会把每个 Player 实例直接传入 func
		// （定义：apps/core/noname/game/index.js:10226-10228）
		try {
			return game.hasPlayer(p => p !== player && lib.filter.targetEnabled(card, player, p));
		} catch (e) {
			// 引擎上下文缺失（如卡牌尚未进入使用流程）时保守地按「能选到别人」处理
			return true;
		}
	};
	let select = info.selectTarget;
	if (select == null) {
		// 无 selectTarget：有 filterTarget 时默认单目标
		return [1, 1];
	}
	if (typeof select === "function") {
		select = select(card, get.player());
	}
	if (typeof select === "number") {
		// -1 表示「任意名 / 全场」→ 视其是否真能指向别人
		return select < 0 ? (canTargetOther() ? [1, Infinity] : [1, 1]) : [select, select];
	}
	if (get.itemtype(select) === "select") {
		const min = typeof select[0] === "number" ? select[0] : 1;
		const max = typeof select[1] === "number" ? select[1] : 1;
		return max < 0 ? (canTargetOther() ? [min, Infinity] : [1, 1]) : [min, max];
	}
	return [1, 1];
}

/**
 * 【折射】辅助：从弃牌堆中获得一张符合 pattern 的牌。
 * 弃牌堆用 UI 元素枚举（本体先例：offline/skill/offline_yongjian.js:594），
 * 取到后用 player.gain({cards:[card], animate:"gain2"})（同文件 :613）。
 * 弃牌堆里没有符合的牌时什么也不做（卡面为「获得一张」，无牌则不获得）。
 */
export async function zhesheGainFromDiscard(player, name, prompt) {
	// 【2026-11-03 G1】返回值改成「实际获得的牌 / null」——调用方要据此打【已生效】/【未生效】日志，
	//   否则"弃牌堆里没有这张牌"和"拿到了"在日志里完全分不开。
	const candidates = Array.from(ui.discardPile.childNodes).filter(card => get.name(card) === name);
	if (!candidates.length) {
		return null;
	}
	if (candidates.length === 1) {
		await player.gain({ cards: [candidates[0]], animate: "gain2" });
		return candidates[0];
	}
	const result = await player
		.chooseButton({
			createDialog: [prompt, candidates],
			forced: true,
			ai: get.buttonValue,
		})
		.forResult();
	if (result.bool && result.links && result.links.length) {
		await player.gain({ cards: [result.links[0]], animate: "gain2" });
		return result.links[0];
	}
	return null;
}

export default {
	name: "yomi_pack_core",
	// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
	connect: true,

	card: {


		// 狂战士之魂：CSV id=3。「摸一张牌并选择一个目标，若摸到的牌为黑色，弃置其并对目标造成1点伤害，
		// 重复此操作。那之后，你弃一张牌。」
		// 注：原牌面还有「此过程中，摸牌相关技能改为摸完所有牌后结算」一句 ——
		// 用户已确认**线上不需要**这条限制（它只是线下与技能互动难以结算时的权宜），故不实现。

		// 换马风波：CSV id=23。「重铸。为场上所有角色将其坐骑重铸。」
		// 重铸语义 = 弃置该牌并摸一张，故对每匹坐骑执行「弃置 + 摸一」。
		// 【V0.13.3 · 改为「目标=全场角色」，与五谷丰登 / 限一锁鸟同构（创作者 2026-10-18 要求）】
		//   目的：【无懈可击】可以**逐个目标**无效，而不是只能整张牌无效。
		//   机制同猎马风暴（`yomi_pack_meme.js` 的 `yomi_liema_fengbao`，那里有完整依据）：
		//     牌定义**不写** `multitarget` ⇒ 引擎按 `targets[num]` 逐个建事件、各跑一次 `content`，
		//     `next.target = targets[num]`（content.ts:10298-10360 step 12）；
		//     被无懈的目标进 `event.excluded`，走 `useCardToExcluded` 分支（content.ts:10332），
		//     **根本不执行 content** ⇒ 该角色的坐骑不重铸，其余人照常。
		//   原先 `notarget: true` 时没有"目标"概念，无懈只能整张抵消。

		// 风隐：CSV id=26。「重铸。弃一张手牌，跳过你与一名其它角色的下一个回合。」
		// 【跳过回合的落地方式 · 2026-10-26 源码核实】
		//   不用 `player.skip("phase")`：`checkSkipped()` 只在**事件 loop 开头**跑一次
		//   （gameEvent.ts:255 → :293 `player.skipList.includes(this.name)`），
		//   而我们是在目标自己的 `phaseBegin` 里动手 —— 那时 phase 事件已经在跑，塞 "phase" 来不及。
		//   正确做法：给目标挂 `yomi_fengyin_skip`，在它的 `phaseBegin` 里把 `lib.phaseName` 的
		//   每个**阶段事件**都塞进 skipList；每个阶段事件开跑时 `checkSkipped()` 都会命中并 finish()。
		//   skipList 只在 `uninit()` 里清（player.js:4120 位于 uninit 内），命中即消费
		//   （gameEvent.ts:297 `skipList.remove(this.name)`）⇒ 不会残留到下个回合。



		// 伪造账单：CSV id=39。「有角色回复体力时可以使用，你弃等量张牌，以使其的回复改为流失。」
		// 实现：**完全响应式** —— 这张牌不能在出牌阶段主动使用（enable: false），
		// 而是由一个**全局观察者技能** `yomi_weizao_zhangdan_watch` 在「有角色回复体力时」
		// 检查持有者手牌并给出使用机会（思路参照【无懈可击】standard.js:3096 的响应窗口）。
		// 使用效果：弃置与该角色回复量**等量**的牌 → 撤销这次回复 → 令其流失等量体力。
		// 注：该观察者技能在**文件末尾**被注册进 lib.skill.global（卡包 skill 段不会自动加入全局）。

		// 折射：CSV id=47。
		// 卡面：「出牌阶段，你可以使用本牌，然后依次可展示符合下列要求的手牌，并获得对应效果。
		//   (每张手牌至多为本牌效果展示一次)(效果在全部展示完后触发)
		//   ·伤害牌：从弃牌堆中获得一张【杀】。 ·响应牌：从弃牌堆中获得一张【闪】。
		//   ·单目标牌：进入【酒】的状态。(不可叠加) ·多目标牌：你回复1点体力。
		//   ·延时锦囊牌：摸一张牌。 ·装备牌：你的下一张牌额外结算一次。」
		//
		// 实现要点：
		//  ① 六类判定（依据引擎概念逐类等效，详见各分支注释）：
		//     伤害牌  = get.is.damageCard(card)（读 ai.tag.damage，见 get/is.js:238）
		//     响应牌  = 本体【闪】系卡名（shan，含转化闪）
		//     单目标牌= info.selectTarget 解析出的可选目标上限为 1
		//     多目标牌= 可选目标上限大于 1，或「全场/多人」型（selectTarget:-1 等）
		//     延时锦囊= get.type(card) === "delay"
		//     装备牌  = get.type(card) === "equip"
		//  ② 「每张手牌至多为本牌效果展示一次」：用 `shown` 数组按**牌的实例**去重。
		//  ③ 「效果在全部展示完后触发」：**先把六类各选出的牌收集好（含展示），最后才逐条结算**。
		//     展示用 player.showCards(cards, 文案)（本体用法见 extra/skill.js:216）。
		//  ④ 弃牌堆取牌：Array.from(ui.discardPile.childNodes) 过滤后用 player.gain({cards:[c], animate:"gain2"})。
		//     （本体先例：offline/skill/offline_yongjian.js:594 取牌 → :613 player.gain）
		//  ⑤ 「进入【酒】的状态(不可叠加)」：本体【酒】的做法是 `player.storage.jiu += baseDamage`
		//     后再 `player.addSkill("jiu")`（card/extra.js:88-95）；本卡固定 1 点且**不叠加**——
		//     已有【酒】状态时直接跳过，不重复累加。
		//  ⑥ 「下一张牌额外结算一次」：跨牌窗口，挂临时技能 `yomi_zheshe_extra`，
		//     在其 useCard 里 `trigger.effectCount += 1`（引擎的额外结算机制，见 library/skill.js:733）。



		// 生日蛋糕：CSV id=46。「准备阶段，弃一张其它手牌才能使用本牌。选择你判定区内的任意张牌，将其弃置。
		// 再选择你判定区内的任意张牌，使其立即额外进行一次判定，本判定不会使其弃置。」
		// 实现要点：
		//  · 使用时机限定「你自己的准备阶段」（enable 里向上查找 phaseZhunbei 父事件）；
		//  · 「额外判定」复刻该延时锦囊**自身**的判定成功/失败效果：参照引擎 phaseJudge 的做法
		//    （content.ts:4931-4990）—— 先 `player.judge(card)` 得出结果，再创建同名事件并
		//    `setContent(lib.card[cardName].effect)`、把 `_result` 传进去；
		//  · 与引擎的唯一区别：**不调用 player.lose(card)**，所以这张牌仍留在判定区（卡面要求）。
		//    例：额外判定【乐不思蜀】生效 → 立即跳过出牌阶段；随后它的正常判定照常进行，
		//    若正常判定没生效，也不影响已被额外判定跳过的那一次。



		// 火云车：CSV id=40。弃两张牌，造成2点火焰伤害。
		// 用户的设计规则：卡面上「弃X张牌」后面**紧跟着效果**（没有「以」字）时，
		// 表示牌不够 X 张也可以把可弃的牌全部弃掉、效果照常结算；若效果前有「以」字，则必须先满足代价。
		// 本卡无「以」字 → 不足 2 张时全弃并照样造成 2 点火焰伤害。
	},

	skill: {
		// 折射的「下一张牌额外结算一次」载体：挂在使用者身上，用掉一次后自行移除。
		// ⚠️ 这段原本被错误地写在 `card:` 段里（旧位置 L509-520，详见下方 A1 修复说明），导致：
		//   ① lib.skill.yomi_zheshe_extra 根本不存在 → 引擎 apps/core/noname/get/index.js:3790-3797
		//      走 `if (!info) { console.warn("孩子，你的技能" + str + "是不是忘写了什么？！"); }` 报出警告；
		//   ② 该技能的 trigger 从未被注册挂钩 →「下一张牌额外结算一次」实际不生效。
		//   依据：apps/core/noname/init/loading.ts:196-199 —— 卡包导出的每个段是按
		//   `lib[key][key2] == null` 逐键挂到 lib.card / lib.skill / … 上的，**段位决定它进哪个表**。
		// 引擎的额外结算机制：在 useCard 事件里把 `effectCount` 加上要额外结算的次数
		// （本体先例：library/skill.js:733 `trigger.effectCount += num;`）。
		yomi_zheshe_extra: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { player: "useCard" },
			async content(event, trigger, player) {
				trigger.effectCount = (trigger.effectCount || 1) + 1;
				game.log(trigger.card, "【已生效】折射·额外结算 → 因【折射】多结算一次");
				player.removeSkill("yomi_zheshe_extra");
			},
		},

		// 【生日蛋糕】的**准备阶段使用入口**（全局技能，文件末尾会被注册）：
		// 引擎只在出牌阶段提供用牌窗口，准备阶段没有入口，所以这张「仅限准备阶段使用」的牌
		// 必须由本技能在你进入准备阶段时**主动询问**是否使用（方案同「奥秘」）。
		yomi_shengri_danggao_use: {
			trigger: { player: "phaseZhunbeiBegin" },
			// 可选发动：不要写 forced，否则会强制你用掉
			filter(event, player) {
				// 手里要有这张牌，且至少有一张「其它」手牌可以弃置
				return player.countCards("h", card => card.name === "yomi_shengri_danggao") > 0 && player.countCards("h") > 1;
			},
			prompt: "是否使用【生日蛋糕】？",
			async content(event, trigger, player) {
				const cards = player.getCards("h", card => card.name === "yomi_shengri_danggao");
				if (!cards.length) {
					return;
				}
				// 强制使用这张牌（直接走 useCard，不受它 enable:false 的限制），目标为使用者自己
				await player.useCard(cards[0], [player]);
			},
		},

		// 风隐的「跳过下个回合」载体（挂在被选中的玩家身上，触发一次后自行移除）。
		// 【时机已源码核实（2026-10-26）】`phaseBegin` 时把每个阶段名塞进 skipList 是**有效**的：
		//   `checkSkipped()` 在每个事件 loop 开头执行（gameEvent.ts:255/:293），阶段事件名都在
		//   `lib.phaseName` 里，命中即 finish 该阶段；skipList 只在 `uninit()` 清空（player.js:4120）。
		yomi_fengyin_skip: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { player: "phaseBegin" },
			async content(event, trigger, player) {
				// 跳过整个回合的正确做法：引擎在每个**阶段事件**开始前调用 checkSkipped()
				// （gameEvent.ts:292，比对的是 lib.phaseName 里的阶段名，见 library/index.js:14929），
				// 所以在 phaseBegin（各阶段尚未开始）把全部阶段塞进 skipList，本回合就没有任何阶段会执行。
				// ⚠️ 直接 skip("phase") 是无效的 —— "phase" 不在 lib.phaseName 里。
				for (const phase of lib.phaseName) {
					player.skip(phase);
				}
				game.log(player, "的回合被", "#y风隐", "跳过");
				player.removeSkill("yomi_fengyin_skip");
			},
		},

		// 贪婪的吸血载体：本回合内你使用的牌造成伤害后，为你回复等量体力。
		yomi_tanlan_buff: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { source: "damageAfter" },
			filter(event, player) {
				// 只对「由牌造成的伤害」生效（卡面：使你之后使用的牌均具有吸血）
				return !!event.card && event.num > 0;
			},
			async content(event, trigger, player) {
				await player.recover(trigger.num);
			},
		},

		// 伪造账单的**响应式观察者**（全局技能，文件末尾会把它注册进 lib.skill.global）：
		// 每当任意角色回复体力时，若本技能拥有者手牌中有【伪造账单】，就给出使用机会。
		// 使用流程：先弃置本牌本身（视为使用）→ 再弃置与其回复量**等量**的牌 →
		//           `trigger.cancel()` 撤销这次回复 → 令其流失等量体力。
		// 注：卡面写的是「弃等量张牌，**以**使其的回复改为流失」，有「以」字 → 必须先满足代价。
		yomi_weizao_zhangdan_watch: {
			forced: true,
			charlotte: true,
			trigger: { global: "recoverBegin" },
			filter(event, player) {
				if (!event.player || event.num <= 0) {
					return false;
				}
				return player.countCards("h", card => card.name === "yomi_weizao_zhangdan") > 0;
			},
			async content(event, trigger, player) {
				const target = trigger.player;
				const num = trigger.num;
				if (!target || num <= 0) {
					return;
				}
				// 询问是否使用【伪造账单】
				const result = await player
					.chooseBool(`伪造账单：是否弃置${num}张牌，撤销${get.translation(target)}的${num}点回复，并令其流失${num}点体力？`)
					.set("ai", () => {
						// AI：只有「撤销敌方角色的回复」才划算；自己或队友回复体力时不该发动。
						return get.attitude(player, target) < 0;
					})
					.forResult();
				if (!result.bool) {
					return;
				}
				const ownCard = player.getCards("h", card => card.name === "yomi_weizao_zhangdan")[0];
				if (!ownCard) {
					return;
				}
				// 【2026-10-26】效果已搬进卡的 content（见 yomi_weizao_zhangdan.content）：
				//   这里只置窗 → useCard（可被无懈）→ 清窗。
				player.storage.yomi_weizao_zhangdan_window = { target: target, num: num, origin: trigger };
				try {
					await player.useCard(ownCard, player);
				} finally {
					delete player.storage.yomi_weizao_zhangdan_window;
				}
			},
		},

		// 隼鳞的装备技能：记录你造成的第一次伤害类型，并按该类型修正你受到的伤害。
		yomi_sunlin_skill: {
			forced: true,
			charlotte: true,
			// 【Patch3-a · 乘除区】排序证据：gameEvent.ts:424/426/573 全是 `sort((a,b)=>b.priority-a.priority)`（降序），
			//   arrangeTrigger（content.ts:4031/4041）取 usableSkills[0] ⇒ **priority 越大越先跑**。
			//   故「乘除」用负 priority 才能排在 priority 0 的「加减」之后（交接文档「值小者先」方向相反，已核实）。
			priority: -1,
			// source 侧只记录首次伤害类型（纯观测，仍留在 Begin1）；player 侧是乘除，搬到 Begin3。
			trigger: { source: "damageBegin1", player: "damageBegin3" },
			filter(event, player) {
				const recorded = sunlinRecorded(player);
				if (event.source === player) {
					// 只记录第一次造成的伤害类型
					return !recorded;
				}
				// 你受到的伤害：有记录才生效
				return !!recorded;
			},
			async content(event, trigger, player) {
				const type = damageKind(trigger);
				if (trigger.source === player) {
					// 记录到**装备牌实例**上：卸装后记录随牌一起失效，
					// 避免 storage 常驻导致「重新装备时不再记录首次伤害类型」。
					const equip = player.getEquip("yomi_sunlin");
					if (equip) {
						if (!equip.storage) {
							equip.storage = {};
						}
						equip.storage.yomi_sunlin_type = type;
					}
					game.log(player, "记录了伤害类型", get.translation(`yomi_sunlin_type_${type}`));
					game.log(player, "【已生效】隼鳞 → 记录了你造成的首次伤害类型：", get.translation(`yomi_sunlin_type_${type}`));
					return;
				}
				// 你受到的伤害：同类型翻倍，异类型减半（向下取整）
				const yomiBefore = trigger.num; // 【G1】纯观测
				if (type === sunlinRecorded(player)) {
					trigger.num = trigger.num * 2;
				} else {
					trigger.num = Math.floor(trigger.num / 2);
				}
				game.log(player, "【已生效】隼鳞 → 受到的", get.translation(`yomi_sunlin_type_${type}`), "伤害", type === sunlinRecorded(player) ? "翻倍" : "减半", "（", yomiBefore, "→", trigger.num, "）");
			},
		},

		// 光刃的装备技能：每个回合你使用的第一张属性伤害牌伤害 +1（回合开始时重置）。
		yomi_guangren_skill: {
			forced: true,
			charlotte: true,
			trigger: { source: "damageBegin1", global: "phaseBegin" },
			filter(event, player, triggername) {
				// ★ 触发名取第三参（规范第 2 条）：phaseBegin 的源事件 name 是 "phase"，不是 "phaseBegin"
				//   → 原来在 filter 里判 event.name === "phaseBegin" 恒假，「每回合重置」从未生效（复查 medium）。
				if (triggername === "phaseBegin") {
					return true;
				}
				return typeof event.hasNature === "function" && event.hasNature() && !player.storage.yomi_guangren_used;
			},
			async content(event, trigger, player) {
				// content 里两个判据都留着（event.triggername 有效；trigger.name === "phase" 是源事件名）
				if (event.triggername === "phaseBegin" || trigger.name === "phase") {
					// 每个回合开始时重置「本回合是否已用过」
					delete player.storage.yomi_guangren_used;
					return;
				}
				trigger.num++;
				player.storage.yomi_guangren_used = true;
				game.log(player, "【已生效】光刃 → 本回合第一张属性伤害牌伤害 +1（", trigger.num - 1, "→", trigger.num, "）");
			},
		},

		// 泥浆铠甲的临时增益：本回合下一张【杀】伤害 +1，结算前触发一次后自行移除（仿本体裸衣 luoyi2）。
		yomi_nijiang_kaijia_buff: {
			trigger: { source: "damageBegin1" },
			filter(event) {
				return event.card && get.name(event.card) === "sha" && event.notLink();
			},
			forced: true,
			charlotte: true,
			// 加成层数由卡定义在发动时一次写入（1 层或 2 层，取决于发动前本回合是否有伤害牌被响应）。
			async content(event, trigger, player) {
				trigger.num += player.storage.yomi_nijiang_kaijia_bonus || 1;
				delete player.storage.yomi_nijiang_kaijia_bonus;
				player.removeSkill("yomi_nijiang_kaijia_buff");
			},
			ai: {
				damageBonus: true,
			},
		},
	},

	translate: {
		yomi_pack_core: "原创核心·无色牌池", // → lib.translate["yomi_pack_core_card_config"]

		yomi_huanhunxianyao_bg: "魂",

		yomi_huixing_bg: "彗",

		yomi_kuangzhanshizhihun_bg: "魂",

		yomi_huanma_fengbo_bg: "马",

		yomi_fengyin_bg: "隐",
		yomi_fengyin_skip: "风隐",
		yomi_fengyin_skip_info: "你的下一个回合被跳过。",

		yomi_bianfu_bg: "蝠",

		yomi_tanlan_bg: "贪",
		yomi_tanlan_buff: "贪婪",
		yomi_tanlan_buff_info: "本回合内你使用的牌造成伤害后，你回复等量体力。",

		yomi_weizao_zhangdan_bg: "账",
		yomi_weizao_zhangdan_watch: "伪造账单",
		yomi_weizao_zhangdan_watch_info:
			"任意角色回复体力时，若你手牌中有【伪造账单】，你可以弃置与其回复量等量的牌，撤销这次回复并令其流失等量体力。",

		yomi_zheshe_bg: "折",
		yomi_zheshe_extra: "折射",
		yomi_zheshe_extra_info: "你的下一张牌额外结算一次。",

		yomi_sunlin_bg: "鳞",
		yomi_sunlin_skill: "隼鳞",
		yomi_sunlin_skill_info: "记录你首次造成的伤害类型；你受到同类型伤害翻倍，不同类型伤害减半。",

		yomi_guangren_bg: "刃",
		yomi_guangren_skill: "光刃",
		yomi_guangren_skill_info: "每个回合你使用的第一张属性伤害牌伤害+1。",

		yomi_shengri_danggao_bg: "糕",
		yomi_shengri_danggao_use: "生日蛋糕",
		yomi_shengri_danggao_use_info: "你的准备阶段开始时，若你手牌中有【生日蛋糕】且还有其它手牌，你可以使用它。",

		yomi_mingsha_xianjing_bg: "沙",

		yomi_nijiang_kaijia_bg: "泥",

		yomi_nijiang_kaijia_buff: "泥浆铠甲", // 卡包级辅助技能的中文显示名（必填，否则弹窗显示英文 id）
		yomi_nijiang_kaijia_buff_info: "本回合你使用的下一张【杀】伤害+1（若发动泥浆铠甲前本回合已有伤害牌被响应，则为+2）。",

		yomi_huoyunche_bg: "车",
		yomi_sunlin_type_basic: "基本",
		yomi_sunlin_type_trick: "锦囊",
		yomi_sunlin_type_skill: "技能",
		yomi_sunlin_type_other: "其它",
	},

	// 勾选本包后，下列牌进入牌堆。
	list: [
	],
};

/**
 * 【伪造账单】的响应式观察者 `yomi_weizao_zhangdan_watch` 必须是**全局技能**（对所有玩家生效）：
 * 每当任意角色回复体力时，检查各玩家手牌里有没有这张牌并给出使用机会。
 *
 * 但卡包的 `skill` 段只会把技能写进 `lib.skill`，**不会**自动加入 `lib.skill.global`，
 * 所以这里手动注册。⚠️ 踩坑记录：早先只写 `lib.skill.global.add(name)`，
 *   若此时 `lib.skill.global` 还不是带 `.add` 的扩展数组，就会**静默抛错**、技能永远挂不上
 *   （表现为"有角色回复体力时根本不弹询问框"）。现在改成容错写法 + 多时间点重试。
 */
function registerGlobalSkill(name) {
	if (!lib.skill || !lib.skill[name]) {
		return;
	}
	// ★ 必须用 game.addGlobalSkill：它除了把技能名加进 lib.skill.global，
	//   还会把技能的 trigger 注册到 lib.hook.globalskill（见 game/index.js:6316-6345）——
	//   只写 lib.skill.global.add(name) 的话，**trigger 永远不会被触发**，
	//   表现为"有角色回复体力时根本不弹询问框"。
	if (typeof game.addGlobalSkill === "function") {
		game.addGlobalSkill(name);
		return;
	}
	// 兜底：老引擎没有该 API 时，至少把技能名挂进 global
	const g = lib.skill.global;
	if (g && typeof g.add === "function") {
		g.add(name);
	} else if (Array.isArray(g) && !g.includes(name)) {
		g.push(name);
	}
}
function registerWeizaoWatch() {
	registerGlobalSkill("yomi_weizao_zhangdan_watch");
	// 顺带注册【生日蛋糕】的准备阶段使用入口（同样是"对所有人生效"的技能）
	registerGlobalSkill("yomi_shengri_danggao_use");
}
[0, 300, 1000, 3000, 8000, 15000, 30000].forEach(t => setTimeout(registerWeizaoWatch, t));
// ★ 正确时机是 lib.arenaReady（晚于 loadCard、早于玩家创建）；lib.onload / lib.onload2 都太早，
//   详见 yomi_pack_reactive.js 同位置的注释（2026-10-08 复查结论）。
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(registerWeizaoWatch);
} else {
	registerWeizaoWatch();
}

/**
 * 给**所有会造成伤害的自制卡**统一补上引擎标准标签 `ai.tag.damage`。
 *
 * 依据：`get.tag(card, "damage")` 只读 `lib.card[卡名].ai.tag.damage`
 *   （见 get/index.js:4670-4678；本体只有伤害牌才写这个标签）。
 * 自制卡漏写它，任何"以伤害牌为条件"的联动都会失效 —— 例如【欢愉＊笑点】的乘区、
 * 技能里 `get.tag(card, "damage")` 的判断（本项目已踩过此坑）。
 * 放在此处**集中注入**，避免逐张漏写；新增伤害卡时只要加进下面的清单即可。
 */
const YOMI_DAMAGE_CARDS = [
	"yomi_huixing", // 彗星
	"yomi_kuangzhanshizhihun", // 狂战士之魂
	"yomi_bianfu", // 蝙蝠
	"yomi_mingsha_xianjing", // 鸣沙陷阱
	"yomi_huoyunche", // 火云车
	"yomi_dangtou_banghe", // 当头棒喝（sanguo 包）
	"yomi_huogong3", // 火攻（改）（sanguo 包）
	"yomi_monengbao", // 魔能爆（crossover 包）
];
function injectDamageTag() {
	if (!lib.card) {
		return;
	}
	for (const name of YOMI_DAMAGE_CARDS) {
		const info = lib.card[name];
		if (!info) {
			continue;
		}
		info.ai = info.ai || {};
		info.ai.tag = Object.assign({ damage: 1 }, info.ai.tag);
	}
}
[0, 300, 1000, 3000, 8000, 15000, 30000].forEach(t => setTimeout(injectDamageTag, t));
// ★ 同源修复：injectDamageTag 也依赖 lib.card（loadCard 之后才有），只靠 setTimeout 会静默失效
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(injectDamageTag);
}
