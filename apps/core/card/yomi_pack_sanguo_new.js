// @ts-nocheck
/**
 * 自制游戏卡 · 新三国（包名 `yomi_pack_sanguo_new`，代号 5）
 * 图库关键词：新三国 台词 名场面 梗图
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
export const type = "card";
/* ============================================================================
 * 【2026-11-02 修复 · AI 估值递归爆栈】（40 局跑批第 2 / 11 / 23 局 `Maximum call stack size exceeded`）
 * 栈顶：get.iterableChildNodes ← player.iterableGetCards ← 本文件 清成而出 的 ai.value
 * 成因：清成而出 的 value 对**手里其它每张非伤害牌**调 `get.value(c, player)`；
 *       全库仅此一处在 value 里再调 get.value ⇒ 手里一旦出现「会回指本牌」的牌
 *       （同名重复元素 / 别家 value 又回头估价本卡），即成
 *       value(A) → get.value(B) → value(B) → get.value(A) → … 的无限互递归。
 * 修法（只动 AI 估值；卡牌效果、目标、数值、牌堆名单一律未动）：
 *   ① 重入守卫：同一张牌在估值栈上只算一次，重入直接返回基准 2；
 *   ② 去掉对其它牌的 get.value 递归调用，改用 `lib.card[<id>].ai.basic.value` 的静态近似
 *      （O(1)、零引擎递归；缺省 5 ≈ 引擎手牌期望值）。
 * 依据：探针 715 条 AI 使用记录里本卡仅命中 1 次，非高频主力牌 ⇒ 近似值对 AI 强度影响可忽略。
 * ==========================================================================*/
const qingchengerchuValueStack = new Set();
function qingchengerchuStaticValue(card) {
	try {
		const info = lib.card[get.name(card)];
		const value = info && info.ai && info.ai.basic && info.ai.basic.value;
		return typeof value === "number" ? value : 5;
	} catch (e) {
		return 5;
	}
}

export default {
	name: "yomi_pack_sanguo_new",
	card: {
		yomi_buqiguaile: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【问题 6 修复】出牌阶段**不得直接使用**本牌（硬要求）。
			//   用户要求：「你使用另一张手牌时进行询问，是否将其一起打出并触发其效果」
			//   → 触发时点是**你用别的牌**的那一刻，由全局观察者
			//     `yomi_buqiguaile_watch` 发起询问，而不是玩家主动出本牌。
			//   引擎依据：`lib.filter.cardEnabled`（library/index.js:11314-11345）
			//   在 `get.info(card2).enable` 为 falsy 时直接 `return false`
			//   （index.js:11325-11327）→ 本牌在出牌阶段置灰、点不动。
			//   返回函数（而非 `false` 字面量）只是为了让「恒假」意图显式可读。
			enable() {
				return false;
			},
			notarget: true,
			async content(event, trigger, player) {
				const card = event.card;
				if (card) {
					// 「不会被无效」的既定 key（消费点 standard.js:4230-4233）
					if (!card.storage) card.storage = {};
					card.storage.nowuxie = true;
				}
				// 「不可被响应」：两条路径都写 storage（老法师复审 ③）
				//   (a) `yomi_buqiguaile_self` 的 `mod.cardRespondable` 按**牌名**直接关闭响应；
				//   (b) `yomi_buqiguaile_norespond` 按 `player.storage.yomi_buqiguaile_norespond`
				//       记录的**具体牌名**关闭响应 —— 此写入原先只在 escort 窗口路径存在，
				//       导致「单独使用卡 48」时卡面「不可被响应」完全不生效。
				//       现补上自身 content 的写入（key 统一全小写）。
				player.addTempSkill("yomi_buqiguaile_self", { player: "phaseJieshuBegin" });
				if (card) {
					player.addTempSkill("yomi_buqiguaile_norespond", { player: "phaseJieshuBegin" });
					player.storage.yomi_buqiguaile_norespond = card.name;
				}
				// 【问题 6 修复】原来这里挂「下一次用牌」的窗口技能
				//   `yomi_buqiguaile_escort` —— 该技能已改名为常驻全局观察者
				//   `yomi_buqiguaile_watch`（不再需要临时挂载，也不该在这里挂）。
				//   本 content 现在只在「本牌被实际使用」时才走到，而本牌已
				//   `enable() { return false; }` → 正常途径无法使用。
				//   保留本 content 是为了：① 卡面「不可被响应、不会被无效」的语义
				//   仍然有落点（若将来有技能/视为途径强制使用本牌）；
				//   ② 避免删除后留下 `yomi_buqiguaile_self` 的孤立引用。
				game.log(player, "【已生效】这就不奇怪了 → 本牌不可被响应、不会被无效（临时技能挂到本阶段结束）");
			},
			ai: {
				order(card, player) {
					if (!player) {
						return 2;
					}
					// 手里有可被强化的牌（锦囊 / 杀 / 装备）才值得先打；否则留着
					const canBoost = player.countCards("h", c => c !== card && (get.type(c) === "trick" || get.name(c) === "sha" || get.type(c) === "equip"));
					return canBoost > 0 ? 8.5 : 2;
				},
				basic: { useful: 2.5, value: 7 },
				tag: { gain: 1 },
			},
		},
		yomi_caoshibingfa_qingchengerchu: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip5",
			skills: ["yomi_caoshibingfa_qingchengerchu_skill"],
			// 【2026-10-26 · 只加 ai】宝物：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				order(card, player) {
					if (!player) {
						return 2;
					}
					// 只有在「能大概率打穿」时才优先装；否则留到后面（装了要弃光手牌）
					const dmg = player.countCards("h", c => c !== card && get.tag(c, "damage"));
					for (const target of game.filterPlayer(t => t !== player && t.isAlive() && get.attitude(player, t) < 0)) {
						if (dmg >= target.hp) {
							return 10;
						}
					}
					return 2;
				},
				value(card, player) {
					if (!player) {
						return 2;
					}
					if (qingchengerchuValueStack.has(card)) {
						// 重入守卫：同一张牌在估值栈上只算一次（2026-11-02 递归爆栈修复）
						return 2;
					}
					qingchengerchuValueStack.add(card);
					// 基础 2：普遍情况「用必中换掉回合外留牌」是亏的
					let score = 2;
					const dmg = player.countCards("h", c => c !== card && get.tag(c, "damage"));
					score += dmg * 2;
					// 本回合用不出去的牌（近似：非伤害牌）各扣其价值的一半
					for (const c of player.getCards("h")) {
						if (c !== card && !get.tag(c, "damage")) {
							// ⚠️ 禁止再调 get.value(c, player)：那正是 2026-11-02 递归爆栈根因；
							//    改用牌面 ai.basic.value 的静态近似（O(1)、零引擎递归；缺省 5 ≈ 手牌期望值）
							score -= Math.min(2, qingchengerchuStaticValue(c) * 0.5);
						}
					}
					if (player.identity === "fan") {
						score += 2; // 反贼：唯一目标就是杀主公
					}
					// 大概率击杀（手中伤害牌数 ≥ 目标体力）⇒ 直接锁 10，必定先用
					for (const target of game.filterPlayer(t => t !== player && t.isAlive() && get.attitude(player, t) < 0)) {
						if (dmg >= target.hp) {
							qingchengerchuValueStack.delete(card);
							return 10;
						}
					}
					qingchengerchuValueStack.delete(card);
					return Math.max(0, Math.min(10, score));
				},
				basic: { useful: 1, equipValue: 8},
			},
		},
		yomi_caoshibingfa_zhanwubusheng: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip5",
			enable: true,
			selectTarget: 1, // 可指定任意一名角色（含自己）作为宝物区的承接者
			filterTarget: () => true,
			// 【v10 修复·关键一行】声明式挂载装备技能：本牌只要在**任意角色**的装备区里，
			//   引擎就把这个技能挂到该角色身上（$equip → addSkillTrigger(info.skills)，player.js:15967-15972），
			//   牌离场时自动卸下（removeEquipTrigger，player.js:11714-11735）。旧版手工 addTempSkill 已删除。
			skills: ["yomi_caoshibingfa_zhanwubusheng_skill"],
			async content(event, trigger, player) {
				const target = event.target;
				if (!target) {
					game.log(player, "【未生效】曹氏兵法：战无不胜 → 没有目标，未置入宝物区");
					return;
				}
				// 登记「本局第一个**使用**本牌的角色」：就是**使用这张牌的人**，
				// 与「把它放进了谁的宝物区」无关，也与「谁第一个把它装上去」无关（首个使用 ≠ 首个装备）。
				// 只在无记录时登记 ⇒ 后来者（哪怕拿着牌再打一次）不会抢走这个身份。
				if (!game.yomi_caoshibingfa_zhanwubusheng_first) {
					game.yomi_caoshibingfa_zhanwubusheng_first = player;
					game.log(player, "【已生效】曹氏兵法：战无不胜 → 本局第一个使用者登记为", player);
				}
				game.log(player, "【已生效】曹氏兵法：战无不胜 → 将", event.card, "置入", target, "的宝物区");
				// 把本牌从处理区置入目标角色的宝物区（先登记、后装备，装备一到位效果即可用）。
				// 依据：player.equip(card) 会把牌放进装备区并触发 equip 技能（player.js 装备区 API）。
				await target.equip(event.card);
				// 【v10 已删除】此处旧版为 `addTempSkill(skill, { player: "phaseEnd" })`，
				//   是「毫无效果」的元凶：phaseEnd 只在整回合末尾触发一次（content.ts:4907-4914），
				//   技能随即被卸下 ⇒「装备还在、技能没了」。现由卡定义顶层 `skills: [...]`
				//   声明式挂载（见本卡上方注释 ①）。另注：旧注释自称本卡 type 是 "trick" 亦为旧结论残留。

			},
			ai: {
				// 【2026-10-26 · 只加 ai】装备牌也必须有 equipValue：
				//   get.equipValue 只读 ai.equipValue / ai.basic.equipValue，缺了直接 return 0
				//   （get/index.js:6712 起）⇒ AI 把这张宝物当零价值。
				basic: { equipValue: 10},
				order: 9.5,
				result: {
					target(player, target) {
						// 优先序：① 有宝物的敌人（拆牌+强化）② 无宝物的友方 ③ 无宝物的敌方（免得成为敌人弃牌素材）
						const treasure = target.countCards("e", c => get.subtype(c, false) === "equip5");
						const att = get.attitude(player, target);
						if (att < 0) {
							return treasure ? 3 : 0.5;
						}
						return treasure ? 1.5 : 2;
					},
				},
			},
		},
		yomi_gezhugong_daoxi: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【修复】原来是恒真 `enable: true` → 出牌阶段也能直接对自己使用（用户报的问题 2）。
			// 现在只认「全局观察者 `yomi_gezhugong_daoxi_skill` 在其它角色受其以外角色伤害后开的窗口」。
			enable(card, player) {
				return !!player.storage.yomi_gezhugong_daoxi_window && player.getCards("h").includes(card);
			},
			// ⚠️ 必须保留：重铸由引擎走另一条路（弃置此牌 + 摸一张牌），不经过 content，
			//   这条路径不受上面的 enable 收紧影响，继续可用（卡面第一句「重铸。」，手册 §7.2）。
			recastable: true,
			async content(event, trigger, player) {
				// 消费窗口：本牌一旦使用即关窗（避免"本回合一旦出现过条件就永远可用"）。
				const win = player.storage.yomi_gezhugong_daoxi_window;
				delete player.storage.yomi_gezhugong_daoxi_window;
				player.removeSkill("yomi_gezhugong_daoxi_use");
				game.log(player, "【已结算】给主公道喜 → 本牌已使用（响应窗口已消费）");
				const victim = win && win.player;
				const source = win && win.source;
				if (!victim || !source) {
					game.log(player, "【未生效】给主公道喜 → 窗口信息缺失，效果跳过");
					return;
				}
				// 三方决策（原在观察者技能里，现随窗口一起移到卡content）：
				const satisfied = await victim
					.chooseBool("给主公道喜", "是否满意？（不满意则" + get.translation(player) + "受到1点伤害）")
					.forResult();
				if (!satisfied.bool) {
					game.log(player, "【已生效】给主公道喜 → 受礼者不满意，", player, "受到来自", source, "的 1 点伤害");
					await player.damage(1, source);
					return;
				}
				const control = await victim
					.chooseControl("对来源造成1点伤害", "弃置来源区域内的一张牌", "视为对来源使用【杀】")
					.set("prompt", "给主公道喜：请选择一项")
					.forResult();
				const choice = control.control;
				if (choice === "对来源造成1点伤害") {
					game.log(player, "【已生效】给主公道喜 → 受礼者选择：对来源造成 1 点伤害（", source, "）");
					await source.damage(1, victim);
				} else if (choice === "弃置来源区域内的一张牌") {
					game.log(player, "【已生效】给主公道喜 → 受礼者选择：弃置来源一张牌（可弃牌数", source.countCards("hej"), "）");
					if (source.countCards("hej") > 0) {
						await victim.discardPlayerCard(source, "hej", true);
					}
				} else {
					victim.storage.yomi_gezhugong_daoxi_buff = true;
					victim.addTempSkill("yomi_gezhugong_daoxi_sha", { player: "phaseUseEnd" });
					game.log(player, "【已生效】给主公道喜 → 受礼者选择：视为对来源使用【杀】（", source, "）");
					const useEvent = victim.useCard({ name: "sha" }, source);
					useEvent.addCount = false;
					await useEvent;
					delete victim.storage.yomi_gezhugong_daoxi_buff;
				}
			},
			ai: {
				basic: { useful: 2, value: 5 },
				order: 3.5,
			},
		},
		yomi_jiezhe_zouyue: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 弹窗式：不可在出牌阶段主动使用（enable 恒 false）。
			// 真正的发动入口是观察者的 chooseBool 询问 + 观察者内部的 useCard。
			enable: false,
			// 【2026-10-26 架构调整】效果从观察者搬进本牌 content：
			//   只有 content 里的东西才会被【无懈可击】挡住 —— 无懈走 `neutralize()` → `finish()`
			//   （gameEvent.ts:692-712），**卡的 content 事件根本不会创建** ⇒ 整体不执行，
			//   原牌照常结算、判定区不出现乐不思蜀（创作者口径）。
			async content(event, trigger, player) {
				const win = player.storage.yomi_zouyue_window;
				if (!win || !win.trigger) {
					game.log(player, "【未生效】接着奏乐接着舞 → 缺少窗口信息，效果跳过");
					return;
				}
				delete player.storage.yomi_zouyue_window; // 一次性消费（观察者另有 finally 兜底）
				const origin = win.trigger; // 被响应的那个事件（useCardToPlayer 子事件 / addJudge 事件）
				const isUseCard = win.mode === "useCard";
				// 【无效实现】把「你」从那次出牌的目标列表里排除。
				//   引擎消费点：content.ts:10332 `if (targets[num] && event.excluded.includes(targets[num]))`
				//   ⇒ 走 useCardToExcluded + emptyEvent，该目标不结算。
				//   官方先例：character/onlyOL/skill.js:10986 `origin.getParent().excluded.add(player);`
				//   excluded 数组由 content.ts:9957 在 useCard 事件上初始化。
				if (isUseCard) {
					// origin 是 useCardToPlayer 子事件，getParent() 回到 useCard 主事件。
					let useCardEvent = origin.getParent();
					// 兜底：若 getParent() 拿到的不是 useCard（例如层级差异），沿父链再找一层。
					if (!useCardEvent || useCardEvent.name !== "useCard") {
						useCardEvent = origin.getParent("useCard");
					}
					if (useCardEvent && Array.isArray(useCardEvent.excluded)) {
						useCardEvent.excluded.add(player);
						game.log(player, "【已生效】接着奏乐接着舞 → 已把", player, "从那次出牌的目标列表排除");
					}
				} else {
					origin.cancel();
					game.log(player, "【已生效】接着奏乐接着舞 → 已取消被响应的判定事件");
				}
				// 把被无效的那张实体牌抓进判定区，充当转化后的【乐不思蜀】。
				// 依据：player.addJudge(card, cards)（player.js:9637），
				//   content.ts:12853 `get.autoViewAs({name:cardName}, event.cards)` ⇒ 牌名显示为 lebu，
				//   content.ts:12960 addVirtualJudge(event.card, event.cards) ⇒ 保留原牌花色点数。
				// 卡面「可叠加」：lib.filter.judge（player.js:9753 → canAddJudge :9741-9743）
				//   会因 `!cardInfo.allowDuplicate && this.hasJudge(name)` 拒绝同名延时锦囊，
				//   这里临时置 allowDuplicate，try/finally 保证恢复，无泄漏窗口。
				const victimCard = origin.card;
				if (!victimCard) {
					game.log(player, "【未生效】接着奏乐接着舞 → 取不到被响应的牌，不转化");
					return;
				}
				// 【必须解包成实体牌 · 第四次修正，方案换成「自造 lebu」】
				//   探针实录（一次报全）：
				//     triggerCardOwnKeys: ['name','cards','suit','color','number','nature','storage']
				//     triggerCardSuit: "none"     triggerCardCards: []
				//     parentCardsLen: 0           discardPileLen: 0
				//     parentParentName: "yomi_ceshi_zhihui"
				//   ⇒ 触发本卡的那张【杀】/【兵粮寸断】是**技能视为使用**的虚拟牌
				//     （父父事件是测试·指挥技能），它没有任何实体牌支撑。
				//     所以无论沿父链、查弃牌堆、还是读 card.cards 都拿不到牌 ——
				//     这不是取法写错，而是**这张牌本来就不存在实体**。
				//
				//   正确做法（也更贴合卡面）：
				//     卡面写的是「视为一张【乐不思蜀】进入你的判定区」，那就**自己造一张**
				//     lebu 虚拟牌放进去，不去抢原牌。判定失败奖励靠打在这张虚拟牌
				//     storage 上的专属标签识别，与实体牌无关。
				//   若原牌确实有实体牌（普通出牌路径），仍优先复用原实体牌，
				//   这样卡面显示的花色点数与原牌一致，更符合直觉。
				let victimCards = [];
				// —— 优先：能拿到原实体牌就复用（保留原花色点数）
				let parentEvt = origin;
				let guard = 0;
				while (parentEvt && guard++ < 8) {
					if (parentEvt.name === "useCard" && Array.isArray(parentEvt.cards) && parentEvt.cards.length) {
						victimCards = parentEvt.cards.slice(0);
						break;
					}
					parentEvt = parentEvt._trigger;
				}
				if (!victimCards.length && Array.isArray(origin.cards) && origin.cards.length) {
					victimCards = origin.cards.slice(0);
				}
				if (!victimCards.length && get.itemtype(victimCard) === "card") {
					victimCards = [victimCard];
				}
				// 拿不到实体牌不算失败：下面造虚拟 lebu 即可。
				// （旧实现在这里 return，导致虚拟牌场景永远转化不生效。）
				const lebuInfo = lib.card && lib.card.lebu;
				const prevAllowDuplicate = lebuInfo ? lebuInfo.allowDuplicate : undefined;
				const restoreAllowDuplicate = function () {
					if (!lebuInfo) {
						return;
					}
					if (prevAllowDuplicate === undefined) {
						delete lebuInfo.allowDuplicate;
					} else {
						lebuInfo.allowDuplicate = prevAllowDuplicate;
					}
				};
				if (lebuInfo) {
					lebuInfo.allowDuplicate = true;
				}
				// 【允许叠加 · 时机必须覆盖到结算结束】
				//   addJudge(card, cards)（player.js:9637）只返回一个**未结算的事件对象**，
				//   canAddJudge 是在该事件的 **content 执行时**才被调用的
				//   （content.ts:3676 `if (!card... && target.canAddJudge(card))`），
				//   其中 player.js:9741-9743 判断
				//     `if (!cardInfo.allowDuplicate && this.hasJudge(name)) return false;`
				//   ⇒ 若在 await judgeEvent 之前就恢复 allowDuplicate，那一刻它已是 undefined，
				//     canAddJudge 返回 false，整个 addJudge 被**静默跳过**（不报错、不挂牌）。
				//   这正是「点了确定、无报错、乐不思蜀却没挂上」的根因。
				//   故 allowDuplicate 必须一直保持到 await judgeEvent 之后才恢复。
				let judgeEvent;
				// 【防重入】本技能自己也要 addJudge，而 addJudgeBefore 又会命中本技能，
				//   不设标记会自己触发自己 ⇒ 无限递归。标记覆盖整个 addJudge 生命周期。
				player.storage.yomi_zouyue_in_transfer = true;
				try {
					// 第二参传实体牌数组（可能为空 ⇒ 造纯虚拟 lebu，引擎安全支持：
					//   player.js:9648 `next.cards = cards` → get.autoViewAs({name:"lebu"}, undefined)
					//   → vcard.js:128-134 补齐 storage/cards 空值；
					//   addJudge content 的 content.ts:12880 `loseCards` 为空则整块跳过，
					//   直接走 :12947 `player.addVirtualJudge(event.card, event.cards)`，不崩。）
					judgeEvent = player.addJudge({ name: "lebu" }, victimCards.length ? victimCards : undefined);
					await judgeEvent;
				} finally {
					delete player.storage.yomi_zouyue_in_transfer;
					restoreAllowDuplicate();
				}
				// 【标签位置 · 直接打在 addJudge 事件产出的那张牌上】
				//   不能写 origin.card.storage：VCard 构造里
				//   `this.storage = get.copy(suitOrCard.storage)`（vcard.js:46）是**拷贝**，
				//   加 addJudge 内部又 get.autoViewAs 包了一层（player.js:9652）
				//   ⇒ 判定时 event.card 是**另一个对象**，写在别处的标签会丢。
				//   judgeEvent.card 正是最终进判定区的那个 VCard（content.ts:12858 的
				//   `event.card = card` 与 :12947 `player.addVirtualJudge(event.card, ...)` 同一个），
				//   所以标签直接打在它身上。
				//   ⚠️ 实测结论（探针）：判定时 event.card 的 storage 只剩 { vanish: true }，
				//   这个标签在引擎内部复制链条中**仍然会丢**，因此它只作为辅助记录，
				//   真正的识别依靠下面 player.storage 上的 pending 计数。
				const converted = judgeEvent && judgeEvent.card;
				if (converted) {
					if (!converted.storage) {
						converted.storage = {};
					}
					converted.storage.yomiFromZouyue = true;
					game.log(player, "【已生效】接着奏乐接着舞 → 判定区多了一张由本牌转化的", converted);
				} else {
					game.log(player, "【未生效】接着奏乐接着舞 → 转化失败：未取得判定牌对象");
				}
				// 【识别主依据 · pending 计数】
				//   牌实例上的标签在引擎内部复制链条中会丢（见上），
				//   故在 player.storage 上记「已转化、尚未被判定消费的数量」。
				//   判定技 filter 只认这个计数 > 0 + 当前判定牌是 lebu。
				//   每张转化牌判定一次递减 1，不会无限累积。
				player.storage.yomi_zouyue_pending = (player.storage.yomi_zouyue_pending || 0) + 1;
				// 【挂载判定失败奖励技能】yomi_jiezhe_zouyue_skill 是 player 型触发技
				//   （trigger: { player: "judgeAfter" }），必须挂在玩家身上才会被引擎收集。
				//   它在 addJudge 之后才可能用到，挂在此处时机正确；
				//   用 addSkill 常驻（不是 addTempSkill），由技能自己在结算后 removeSkill，
				//   避免「到期点与触发点相同 ⇒ 先卸技能后收集钩子」那个坑（交接文档 P5 记述）。
				if (!player.hasSkill("yomi_jiezhe_zouyue_skill")) {
					player.addSkill("yomi_jiezhe_zouyue_skill");
				}
			},
			ai: {
				basic: { useful: 4.5, value: 13 },
				order: 5,
				result: { target: () => 1 },
			},
		},
		yomi_luanshi_haileni: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip5",
			skills: ["yomi_luanshi_haileni_skill"],
			// 【2026-10-26 · 只加 ai】宝物：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 4.5},
			},
		},
		// 命苦啊：CSV id=4，锦囊·奥秘。「奥秘：当你连续两个回合体力减少过时可以发动，使你回复两点体力。」
		yomi_mingku: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_aomi: true,
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			//   奥秘的公共虚拟卡：效果只作用于持有者本人，暗置由 yomi_aomi_use 完成。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			// ⚠️ 实现方式（重要）：奥秘**不能通过「使用牌」生效** —— 卡牌走 useCard 流程时，
			//   牌**必定**被 `cardsDiscard` 送进弃牌堆（弃牌堆是公开的，等于直接暴露）。
			//   真正的暗置由卡包级技能 `yomi_aomi_use` 完成（技能上的 discard/lose 字段才有效）。
			async content(event, trigger, player) {
				// 占位：本卡不能被直接使用（enable: false），此处不产生任何结算
				return;
			},
			ai: {
				basic: { useful: 3, value: 6.5 },
			},
		},
		yomi_sanjun_tingling: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			// 【2026-11-02 · G5 三修】「只对自己使用」必须写 `toself: true`（规范见 game-card-development §二）。
			//   缺它时引擎/AI 找不到合法目标 ⇒ AI 手里有牌也**永远不打**（创作者 21:30 截图：宁可弃掉）。
			//   之前我一直在"响应窗口"上找原因，真因是**这张牌在 AI 手里根本用不出去**。
			toself: true,
			filterTarget: (card, player, target) => target === player, // 只对自己使用
			async content(event, trigger, player) {
				// 视为对自己使用一张【杀】，忽略距离与次数限制。
				// 依据：yomi_dangtou_banghe 的 `player.useCard({name:"sha"}, target)`；
				//      不计入次数 = 在 useCard 事件上设 `addCount = false`（character/key/skill.js:263-266）。
				player.storage.yomi_sanjun_tingling_active = true;
				// 【2026-11-02 · G5】先打瞬态窗口标记：AI 不响应这张「视为的杀」（见技能 yomi_sanjun_tingling_noai）
				player.storage._yomiSanjunNoAiRespond = true;
				// 【2026-11-02 · 取证+自愈】确认"AI 不响应"观察者是否真在全局表里；不在就现场补注册
				//   （实测：创作者 21:05 那局 AI 仍然出闪，且观察者一条日志都没打 ⇒ 高度怀疑它根本没被注册成全局技能）
				try {
					const g = lib.skill && lib.skill.global;
					const has = g && (typeof g.has === "function" ? g.has("yomi_sanjun_tingling_noai") : Array.isArray(g) ? g.includes("yomi_sanjun_tingling_noai") : false);
					game.log(player, "【取证·noai】全局注册状态=" + (has ? "已注册" : "未注册") + " 技能定义=" + (lib.skill && lib.skill.yomi_sanjun_tingling_noai ? "有" : "无"));
					if (!has && typeof game.addGlobalSkill === "function" && lib.skill && lib.skill.yomi_sanjun_tingling_noai) {
						game.addGlobalSkill("yomi_sanjun_tingling_noai");
						game.log(player, "【取证·noai】已在卡 content 内补注册");
					}
				} catch (e) {
					game.log(player, "【取证·noai】注册检查异常：" + e);
				}
				player.addTempSkill("yomi_sanjun_tingling_buff", { player: "phaseUseEnd" });
				/* 【2026-11-02 · G5 终版】AI 与真人**分两条路**结算，从根本上杜绝"AI 自己出闪废掉这张卡"：
				 *   · AI / 托管：**不出【杀】**，直接 `damage(1, 自己, "nocard")` ⇒ 没有响应窗口 ⇒ AI 无从出闪；
				 *     伤害 source 仍是自己 ⇒ buff（player:damageEnd + source===player）照常成立 ⇒ 后段结算跑起来。
				 *   · 真人（本地玩家 + 未托管 + 非自动对局）：**完全照旧**——视为对自己使用【杀】、照常弹响应框。
				 * 说明：上一版靠"全局观察者在响应窗口里封 filterCard"，实测 AI 仍出闪且观察者无日志（触发名/注册时序不可靠），
				 *   故改为不依赖响应窗口的分支式结算。 */
				let isAiSeat = false;
				try {
					isAiSeat = player !== game.me || (typeof player.isUnderControl === "function" && player.isUnderControl(true)) || !!_status.auto;
				} catch (e) {}
				if (isAiSeat) {
					game.log(player, "【已生效】三军听令，自刎归天! → AI 分支：直接结算自伤（不出【杀】、无响应窗口）");
					await player.damage(1, player, "nocard");
					game.log(player, "【已结算】三军听令，自刎归天! → AI 分支自伤结算完毕");
				} else {
					game.log(player, "【已生效】三军听令，自刎归天! → 真人分支：视为对自己使用【杀】（可正常响应/出闪）");
					const useEvent = player.useCard({ name: "sha" }, player);
					useEvent.addCount = false; // 无视次数限制
					game.log(useEvent.card, "不计入次数");
					await useEvent;
					game.log(player, "【已结算】三军听令，自刎归天! → 视为杀结算完毕");
				}
				delete player.storage._yomiSanjunNoAiRespond;
				delete player.storage.yomi_sanjun_tingling_active;
			},
			ai: {
				basic: { useful: 2.5, value: 5.5 },
				order(card, player) {
					if (!player) {
						return 3;
					}
					// 血越少收益越高（自己濒死时全场流失改为 2 点）
					return player.hp <= 2 ? 5.5 : 3;
				},
				result: {
					// 【2026-11-03 lead 修 · C1】旧实现恒 `-1` ⇒ AI 认定"对自己使用是负收益" ⇒ **永远不选目标**，
					//   即使 order 已经给到 3~5.5（实测：389 局自然对局里 AI 使用 0 次）。
					//   判据与 order 一致：自己 hp<=2（濒死时全场流失改为 2 点）才值，否则不打。
					target(player, target) {
						return player && player.hp <= 2 ? 1 : -1;
					},
				},
			},
		},
		yomi_shenxingtaibao_zhima: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip4", // 效果写「-5000」⇒ 减距离马（-1 马栏，同赤兔）
			distance: { globalFrom: -5000 },
			// 声明式挂载装备技能：装到哪个角色身上就挂给谁，离场时引擎自动卸下
			// （`$equip → addSkillTrigger(info.skills)`、`removeEquipTrigger`；先例 yomi_pack_sanguo.js 战无不胜）
			skills: ["yomi_shenxingtaibao_zhima_skill"],
			ai: {
				// 装备牌必须给 equipValue，否则 get.equipValue 直接 return 0（get/index.js:6712 起）
				basic: { equipValue: 7 },
				// 【2026-11-01 · 实机反馈】本坐骑的判定是**双向**的：自己指定目标时也会被取消。
				//   若在出牌阶段早期装备，AI 自己后面的牌会被判定取消（实机：装了马再打人，目标被取消）。
				//   ⇒ 出手顺序压到最低（1.2），让 AI 把其它行动都做完再装；
				//     只有「手上只剩这一张」时才提高优先级，避免永远不装。
				order(card, player) {
					if (!player) {
						return 1.2;
					}
					const others = player.countCards("h", c => c !== card);
					return others > 0 ? 1.2 : 9.5;
				},
			},
		},
		yomi_siwang_shiliangshuang: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			recastable: true,
			enable: false, // 不在出牌阶段主动使用：只在「角色陷入濒死」窗口使用
			selectTarget: 1,
			filterTarget: (card, player, target) => target.isDying(),
			global: ["yomi_siwang_shiliangshuang_use", "yomi_siwang_shiliangshuang_wake"],
			async content(event, trigger, player) {
				const target = event.target || (event.targets && event.targets[0]);
				if (!target) {
					return;
				}
				// 只允许从「濒死」窗口使用（enable:false 已挡出牌阶段；此处再兜一层）
				const win = player.storage.yomi_siwang_window;
				if (!win || win.target !== target) {
					game.log(player, "【未生效】死亡是凉爽的夏夜 → 濒死窗口信息缺失或不匹配，不结算");
					return;
				}
				if (target.isRest() || target.isDead()) {
					return;
				}
				const snap = { maxHp: target.maxHp, hp: target.hp, hujia: target.hujia || 0 };
				// 原生「不死」开关：濒死事件 step② 读 event.nodying（content.ts:12403-12410）
				if (win.dying) {
					win.dying.nodying = true;
				}
				game.yomi_siwang_sleep = game.yomi_siwang_sleep || [];
				game.yomi_siwang_sleep.push({ target, snap, round: game.roundNumber, owner: player });
				// 「休整」用常驻模式（count:-1）：`_rest_return`（library/skill.js:2055-2075）对
				// count<0 直接 return false ⇒ 引擎不会自己唤醒，唤醒时机交给本卡的 …_wake 载体。
				await target.rest({ type: "round", count: -1 });
				game.log(player, "【已生效】死亡是凉爽的夏夜 →", target, "本回合不死并进入休整（体力快照", snap.hp, "/", snap.maxHp, "）");
			},
			ai: {
				basic: { useful: 5, value: 12 },
			},
		},
		yomi_xiaomianhu: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【问题 5 修复】出牌阶段**不得直接使用**本牌。
			// 收紧口径：只有「窗口期」可用 = 观察者 `yomi_xiaomianhu_watch` 在
			// 检测到「同一张牌同时指定 ≥2 名等价目标」时写活
			// `player.storage.yomi_xiaomianhu_window`；本 enable 只认该窗口标记。
			// 引擎依据：`lib.filter.cardEnabled`（library/index.js:11314-11345）
			//   读 `get.info(card2).enable`，函数式会被调用为 `filter(card2, player, event)`；
			//   falsy 直接 `return false`（index.js:11325-11327）。
			// 因此「无窗口 → enable 为假 → 牌置灰不可用」，出牌阶段无法直接使用。
			enable(card, player) {
				if (player.storage.yomi_xiaomianhu_window !== true) return false;
				return player.countCards("h", card => card.name === "yomi_xiaomianhu") > 0;
			},
			// 本牌无目标（效果作用于「已经被指定的那批目标」，不是新指定目标）
			notarget: true,
			async content(event, trigger, player) {
				// 本牌的效果由观察者**当场**完成（对同一个 useCard 事件对象
				// `event.effectCount += 1`）。若玩家自行从手牌正常打出本牌，
				// 则没有可追加的事件 → 仅提示，不产生额外结算。
				// （这是已知降级：本牌的语义是「对某次既有用牌追加结算」，
				//   脱离那次用牌单独打出没有意义。）
				game.log(player, "【未生效】一对笑面虎，两头乌角鲨。 → 当前没有可额外结算的用牌事件");
			},
			ai: {
				order: 5,
				basic: { useful: 3.5, value: 8 },
			},
		},
		yomi_caoshibingfa_shibuguosan: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip5",
			// B1 复审修正：改用**卡定义顶层 `skills` 声明式写法**（同文件 :101
			// `yomi_caoshibingfa_qingchengerchu` 的写法），让引擎按装备区状态自动挂/卸装备技能，
			// 不再在 content 里手工 addSkill（那会永久残留）。原 `player.addSkill(...)` 已删除。
			skills: ["yomi_caoshibingfa_shibuguosan_skill"],
			ai: {
				order: 7,
				// 宝物：AI 估值（缺这一项 get.equipValue 恒 0，AI 会无视它）
				basic: { equipValue: 8, 
					equipValue: 6,
				},
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_sanguo_new": "新三国",
		yomi_buqiguaile: "这就不奇怪了",
		yomi_buqiguaile_info:
			"这张牌不可被响应，不会被无效。你可以单独发动本牌：选择一张牌使用（本次无视距离与次数限制），然后本牌与其一起打出。此外，你使用另一张牌时，也可将本牌一起打出，令那张牌获得以下效果之一：②不可被响应；③不会被无效；④额外指定一名目标（合理解释）；⑤造成任意一种属性伤害（你选定）；⑥成为无来源牌（合理解释）。",
		yomi_caoshibingfa_qingchengerchu: "曹氏兵法：倾城而出",
		yomi_caoshibingfa_qingchengerchu_info:
			"你使用的牌不可被响应、不会被无效。弃牌阶段，你弃置所有手牌。结束阶段，若你有手牌，弃置本牌。",
		yomi_caoshibingfa_zhanwubusheng: "曹氏兵法：战无不胜",
		yomi_caoshibingfa_zhanwubusheng_info:
			"出牌阶段，你可以将本牌置入任意一名角色的宝物区。只要本牌在任意角色的宝物区存在，本局游戏中首个使用本牌的角色使用的【杀】不可被响应。",
		yomi_gezhugong_daoxi: "给主公道喜",
		yomi_gezhugong_daoxi_info:
			"重铸。当有其它角色受到其以外角色的伤害时你可以使用本牌；若其满意，其可选择：1.对来源造成1点伤害 2.弃置来源区域内的一张牌 3.视为其对来源使用一张伤害+1、无次数距离限制的普通【杀】，此【杀】若造成濒死，弃置来源所有手牌与装备。若其不满意，你受到来源为其的一点伤害。",
		yomi_jiezhe_zouyue: "接着奏乐接着舞",
		yomi_jiezhe_zouyue_info:
			"任意角色的回合中，当你成为其它角色牌的唯一目标时，你可以使用本牌：那张牌不产生任何效果，直接进入你的判定区，并视为一张【乐不思蜀】（可与你判定区内的其它【乐不思蜀】叠加）。由本牌转化而来的【乐不思蜀】判定生效时（即不为红桃），你可以摸五张牌并跳过本个弃牌阶段。",
		yomi_luanshi_haileni: "不是我害了你，是这个乱世害了你呀!",
		yomi_luanshi_haileni_info:
			"你造成的伤害均视为无来源伤害。",
		yomi_mingku: "命苦啊",
		yomi_mingku_info: "奥秘：当你连续两个回合体力减少过时，强制发动，使你回复2点体力。",
		yomi_sanjun_tingling: "三军听令，自刎归天!",
		yomi_sanjun_tingling_info:
			"出牌阶段，对你使用。视为你对你自己使用了一张无视规则限制的【杀】；如果你因此受到伤害，则所有其它角色必须打出一张【杀】，视为对其自己使用了一张无视规则限制的【杀】，否则流失1点体力。如果你还因此陷入濒死，流失的体力改为2点。（先结算你的濒死）",
		yomi_shenxingtaibao_zhima: "神行太保陶商之马",
		yomi_shenxingtaibao_zhima_info:
			"-5000。你指定目标或被指定为目标时，必须进行一次判定，若结果为黑色，则取消该目标。每回合本判定至多进行三次。",
		yomi_siwang_shiliangshuang: "死亡是凉爽的夏夜",
		yomi_siwang_shiliangshuang_info:
			"重铸。有一名角色陷入濒死时，在其他效果与响应之前，你可以使用本牌，使其陷入休整状态。在下轮结束时，其休整结束，并以原本的体力上限、体力值、护甲值回归，并摸四张牌。",
		yomi_xiaomianhu: "一对笑面虎，两头乌角鲨。",
		yomi_xiaomianhu_info:
			"当有两名角色同时成为完全等价的效果的目标时，你可使用本牌，令此效果额外对他们结算一次。注：如南蛮入侵、万箭齐发、五谷丰登、多目标杀、铁索连环等均可能满足本牌发动条件。",
		yomi_caoshibingfa_shibuguosan: "曹氏兵法：事不过三",
		yomi_caoshibingfa_shibuguosan_info: "每回合中，当以下效果第四次被发动时，你可取消之，并令本回合不得再发动此类效果：1.造成伤害；2.使用或打出响应牌（被取消时，该响应牌置入弃牌堆）；3.回复体力。",
	},
	list: [
		["heart", 11, "yomi_buqiguaile"], // 红桃 11（轮转分配）
		["spade", 7, "yomi_caoshibingfa_qingchengerchu"], // 黑桃 7（无色卡轮转全局第 7 位）
		["club", 2, "yomi_caoshibingfa_zhanwubusheng"], // 梅花 2（轮转分配，CSV id=5）
		["club", 1, "yomi_gezhugong_daoxi"], // 梅花 A(1)（轮转分配，CSV id=53）
		["diamond", 12, "yomi_jiezhe_zouyue"], // 方块 Q(12)（轮转分配，CSV id=49）
		["diamond", 4, "yomi_luanshi_haileni"], // 方块 4（轮转分配）
		["club", 7, "yomi_mingku"], // 梅花 7（无色卡轮转全局第 20 位）
		["spade", 13, "yomi_sanjun_tingling"], // 黑桃 K(13)（轮转分配，CSV id=50）
		["spade", 4, "yomi_shenxingtaibao_zhima"], // 黑桃 4（轮转发号；方块 3 已被埃辛诺斯壁垒占用，跳过）
		["club", 5, "yomi_siwang_shiliangshuang"], // 梅花 5（轮转发号，接黑桃 4 之后）
		["spade", 5, "yomi_xiaomianhu"], // 黑桃 5（轮转分配）
		["heart", 3, "yomi_caoshibingfa_shibuguosan"], // 红桃 3（回收封印号位；CSV id=7）
	],
};
