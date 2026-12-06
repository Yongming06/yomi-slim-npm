// @ts-nocheck
/**
 * 自制游戏卡 · 游戏王（包名 `yomi_pack_yugioh`，代号 3）
 * 图库关键词：游戏王 卡牌原画
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
import { yomiHuiliuliTurnKey } from "./yomi_pack_crossover.js";

export const type = "card";

export default {
	name: "yomi_pack_yugioh",
	card: {
		yomi_huiliuli_zhixiao: {
			ai: { order: 5, basic: { value: 6.5, useful: 3.3 } },
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【P10 同族修复】无目标卡必须显式声明 notarget，否则 content 永不执行（content.ts:10329）
			notarget: true,
			enable(card, player) {
				// 【2026-10-17 A 方案】本卡不再由玩家在出牌阶段主动打出，
				//   只由观察器弹窗后经 `useCard` 走真实使用流程。
				//   `enable` 收紧为「窗口开启时才允许」——兼作双重保险。
				return !!player.storage.yomi_huiliuli_window && player.getCards("h").includes(card);
			},
			async content(event, trigger, player) {
				// 消费窗口（无论后续如何都要关闭，避免窗口泄漏致无限可用）。
				const window = player.storage.yomi_huiliuli_window;
				player.storage.yomi_huiliuli_window = false;
				// 【2026-11-03 G1】效果日志用：是否真的走到了 window.target.cancel() 这一支（纯观测，不参与判定）。
				let cancelled = false;
				// 一回合一次：写**回合号**（观察器按同一 key 判定，不依赖任何补齐技能，
				//   避免"复位技能只在 content 里挂 ⇒ 循环依赖"的老问题）。
				//   key 由 `yomiHuiliuliTurnKey()` 统一生成，读写两处必须同源。
				player.storage.yomi_huiliuli_usedTurn = yomiHuiliuliTurnKey();
				// 使那个效果无效。**必须用官方取消接口 `event.cancel()`**
				//   （`gameEvent.ts:677-689`：设 `_cancelled=true` + 触发 `<name>Cancelled` + `finish()`）。
				//   ⚠️ 原先写 `event.cancelled = true` 是**空操作** —— 引擎读的是 `_cancelled`，
				//   所以「使效果无效」从未真正生效（同款错误也在限一锁鸟拦截体里）。
				//   官方先例：`character/sixiang/skill.js:1595` 的 `stdjuxian`。
				if (window && window.target && typeof window.target.cancel === "function") {
					// 【2026-10-17 补】在被取消事件的**祖先 `draw`** 上打取消标记。
					//   为什么：锁鸟观察器钩 `drawAfter`，它拿到的是 draw 事件；
					//   而被取消的 gain 是 draw 的 **child**，不在父链上，
					//   锁鸟无法沿父链发现「这次摸牌已被无效」⇒ 会照常弹窗。
					//   故在此沿**向上**方向找到 draw 并打标。
					{
						let _d = window.target.getParent ? window.target.getParent("draw") : null;
						if (_d && _d.name === "draw") {
							_d.__yomiCancelled = true;
						}
					}
					window.target.cancel();
					cancelled = true;
					// 【2026-10-17 回归修复 · 阻塞】若这次被取消的取牌源自【限一锁鸟】，
					//   必须把它的全局开关一起清掉 —— 否则会出现创作者实测的连锁怪象：
					//     · 灰流丽说「使锁鸟无效」，牌却仍被锁着（那次无中生有摸不到牌）；
					//     · 观察器见 active===true 直接 return false
					//       ⇒ 「新的锁鸟无法再发动」；
					//     · active 只在 phaseAfter 复位 ⇒ 整回合卡死，下回合才恢复。
					//
					//   为什么不用钩子：灰流丽 cancel 的是**原始 gain/lose 事件**
					//   （`window.target = src.event`），引擎触发的是 `gainCancelled`，
					//   **不是**卡片效果事件的 `yomi_xianyi_suoniaoCancelled`，钩子收不到。
					//   故在此**直接**判断并回滚，最可靠。
					if (window && window.cancelIsSuoniao) {
						_status.yomi_xianyi_active = false;
						game.log("【限一锁鸟】的效果被无效，本回合的取牌限制已解除");
					}
				}
				// 【创作者口径 2026-10-17 · 最终版】**不碰次数**。
				//
				//   创作者原话：「如果某技能在发动之后会自动扣除一次数，那么灰流丽就不会
				//   再扣它的次数了……比如出牌阶段用三次，他用了一次，扣除次数，我用灰流丽
				//   将其效果无效，不会使他的那次扣除无效，那之后他还可以再发动两次。」
				//
				//   引擎事实（逐行核实）——**次数由引擎自己扣，灰流丽不该插手**：
				//     · 触发技发动时自动扣费：`content.ts:4276-4278`
				//       `if (info.usable !== undefined) { getStat("triggerSkill")[skill]++ }`
				//     · 主动技发动时自动扣费：`content.ts:9989`
				//       `player.stat[last].skill[event.skill]++`
				//     · 扣费在**效果事件创建之前**完成：`content.ts:4276`(扣费)
				//       → `:4281`(createEvent) → `:4285`(setContent)
				//     · `cancel()` **不回溯**计数：`gameEvent.ts:677-689` 只做
				//       `untrigger()` + `finish()`，不碰任何 stat。
				//
				//   ⇒ 上面那句 `window.target.cancel()` 只抹掉**效果本身**，
				//     引擎已经记下的那次发动次数**照算**。这正是创作者要的语义。
				//
				//   ⚠️ 上一轮的错误做法（已删除，**勿回退**）：
				//     ① 对声明了 `usable` 的技能再 `stat.triggerSkill += 1` —— **双重扣费**；
				//     ② 对未声明 `usable` 的技能回退 `tempBanSkill(..., {player:"phaseEnd"})`
				//        —— 把「无限次的主动技」（如测试武将「调度」，`enable:"phaseUse"`
				//        且刻意不写 usable）**整回合封死**。实测症状就是
				//        「第一次成功取消调度，之后调度直接无法发动」。
				//     `usable` 只描述**触发技**的次数上限，**不能**当作「该技能有没有次数
				//     概念」的判据；「封禁」更不属于「使效果无效」的语义。
				//
				//   若日后确需「额外削一次次数」，那是**另一条独立效果**，
				//   应另立技能/卡面文案，不要塞回这里。
				// 【2026-11-03 G1】逐分支效果日志：把「取消成功」与「没东西可取消」分开——
				//   原来只有一行「使「X」无效」，无法区分「根本没进取消分支」和「取消成功」。
				if (cancelled) {
					game.log(player, "【已生效】灰流丽之笑 → 使「" + (window && window.label ? window.label : "一个效果") + "」无效");
				} else {
					game.log(player, "【未生效】灰流丽之笑 → 没有可无效的效果（响应窗口已失效）");
				}
			},
		},
		yomi_kuangzhanshizhihun: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				// 循环：摸 1 张 → 黑色则弃置并造成 1 点伤害 → 回到开头继续摸；直到摸到非黑色为止。
				// 取牌用 `await next; next.cards`（本体标准写法，见 clan/skill.js:5601、sp2/skill.js:16360），
				// 比 `.forResult()` 更直接，避免个别引擎分支下取不到 cards 而提前跳出循环。
				// guard 只是防御性上限，防止极端情况下的无限循环（正常最多几十次）。
				let guard = 0;
				let draws = 0, blacks = 0, hits = 0; // 【G1】效果日志计数（纯观测，不参与判定）
				while (guard++ < 60) {
					const next = player.draw(1);
					await next;
					// ★ 取「摸到的牌」必须读 `event.result.cards` —— `draw` 的 content 把结果写在这里
					//   （`content.ts:10897` `event.result = { bool: true, cards }`）。
					//   `event.cards` 恒为 undefined → 之前写 `next.cards` 导致 cards 永远为空、直接 break，
					//   于是「即使摸出黑牌也无法造成伤害」。
					const cards = (next.result && next.result.cards) || next.cards || [];
					if (!cards.length) {
						game.log(player, "【未生效】狂战士之魂 → 第", draws + 1, "次取牌为空，循环终止");
						break;
					}
					const card = cards[0];
					const isBlack = get.color(card) === "black";
					game.log(player, "狂战士之魂：摸到", card, isBlack ? "（黑色，继续）" : "（非黑色，停止）");
					draws++;
					if (!isBlack) {
						break;
					}
					await player.discard(cards);
					await target.damage(1, player);
					blacks++;
					hits++;
					game.log(player, "【已生效】狂战士之魂 →", target, "受到 1 点伤害（第", blacks, "次黑色）");
				}
				// 所有重复结束之后，你弃一张牌
				if (player.countCards("he") > 0) {
					await player
						.chooseToDiscard({
							position: "he",
							selectCard: [1, 1],
							forced: true,
							prompt: "狂战士之魂：弃置1张牌",
						})
						.forResult();
				}
				// 【2026-11-03 G1】一次使用的汇总：本牌是「摸到非黑即停」的循环，逐次日志算不出闭环率。
				game.log(player, "【结算·狂战士之魂】对", target, "摸", draws, "张 / 黑色", blacks, "张 / 造成", hits, "点伤害");
			},
			ai: {
				order: 8,
				basic: { useful: 3, value: 6.3 },
				tag: { damage: 1 },
				result: {
					// AI：这是「弃牌换伤害」的牌，只对敌方角色使用
					target(player, target) {
						return get.damageEffect(target, player, player);
					},
				},
			},
		},
		// 手牌抹杀：CSV id=22。选择一名其它角色，你与其弃置所有手牌，然后各摸等同于自己弃置数量的牌。
		yomi_shoupai_mosha: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				const myCards = player.getCards("h");
				const targetCards = target.getCards("h");
				// 第一步：双方各自弃光手牌
				if (myCards.length) {
					await player.discard(myCards);
				}
				if (targetCards.length) {
					await target.discard(targetCards);
				}
				game.log(player, "【已生效】手牌抹杀 → 双方弃光手牌（你", myCards.length, "张 / ", target, targetCards.length, "张），随后各摸等量");
				// 第二步：各摸等同于自己弃置数量的牌
				if (myCards.length) {
					await player.draw(myCards.length);
				}
				if (targetCards.length) {
					await target.draw(targetCards.length);
				}
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				order: 4,
				result: {
					player: 1,
					// 双方弃光手牌再各摸等量 = 双向重铸：只在对方手牌质量更差时值得
					target(player, target) {
						return 1 - get.attitude(player, target);
					},
				},
				basic: { useful: 0.8, value: 4 },
			},
		},
		yomi_xianyi_suoniao: {
			ai: { order: 5, basic: { value: 6.5, useful: 4 } },
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			// 【2026-10-17 第二步】改多目标：使用者自由选择要限制哪些角色。
			selectTarget: -1,
			// 可选任意存活角色（含使用者自己）。
			//   ⚠️ 去掉 notarget 后必须能选到目标，否则 content 不执行
			//      （`content.ts:10329` `if (targets.length == 0 && !info.notarget) return;`）。
			filterTarget(card, player, target) {
				return target && target.isAlive(); // 【2026-11-03 ④】补括号
			},
			enable(card, player) {
				// 【2026-10-17 A 方案】本卡不再由玩家主动打出，只走观察器弹窗路径。
				//   这里恒 false，杜绝「出牌阶段手打一张没用的限一锁鸟」。
				//   （观察器用 `useCard` 直接触发，不经 `enable` 判定。）
				return false;
			},
			async content(event, trigger, player) {
				// 【2026-10-17 修正】目标 = **全体武将**（与五谷丰登同构），
				//   使用者不可自选；【无懈可击】可在结算时针对**其中某一个**，
				//   使其个人不受影响。
				//
				//   ⚠️ 关键：非 multitarget 的卡会被引擎**逐目标各跑一次 content**
				//      （`content.ts:10298-10360` step 12）：
				//        next.targets = targets;       // 恒为全体
				//        next.target  = targets[num];  // 本次结算的那一个人
				//      被无懈者走 `useCardToExcluded` + `emptyEvent` 分支（`:10332`），
				//      **根本不执行 content** ⇒ 不该进名单。
				//   ⇒ 故此处只处理 `event.target`，并**累加**到全局名单。
				//      若每次覆盖，名单只会剩最后一个目标。
				const cur = event.target;
				if (!cur || !cur.isAlive()) {  // 【2026-11-03 ④】补括号
					game.log(player, "【未生效】限一锁鸟 → 目标已阵亡/离场，不加入名单");
					return;
				}
				// ⚠️ 名单的清空由**观察器在 useCard 之前**完成，此处只累加。
				//    不能用「首个目标」来清空：引擎为每个目标新建 content 事件
				//    （`content.ts:10345`），任何挂在 event 上的"首见"标记
				//    对每个目标都是新的 ⇒ 每份结算都会清空 ⇒ 只剩最后一个目标。
				const list = Array.isArray(_status.yomi_xianyi_targets) ? _status.yomi_xianyi_targets : [];
				if (!list.includes(cur)) {
					list.push(cur);
				}
				_status.yomi_xianyi_active = true;
				_status.yomi_xianyi_targets = list;
				game.log(player, "【已生效】限一锁鸟 →", cur, "本回合不得从牌堆将牌加入手牌");
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_yugioh": "游戏王",
		yomi_huiliuli_zhixiao: "灰流丽之笑",
		yomi_huiliuli_zhixiao_info:
			"这个卡名的效果你一回合只能使用1次。①包含以下其中任意种效果的牌或技能发动时，你可使用本牌，使那个效果无效。（对限定技、锁定技无效）•从牌堆将牌加入手牌的效果 •从牌堆将牌移动到场上的效果 •从牌堆将牌送入弃牌堆的效果",
		yomi_kuangzhanshizhihun: "狂战士之魂",
		yomi_kuangzhanshizhihun_info:
			"出牌阶段，对一名其他角色使用。你摸一张牌，若为黑色则弃置之并对其造成1点伤害，如此重复；然后你弃置1张牌。",
		yomi_shoupai_mosha: "手牌抹杀",
		yomi_shoupai_mosha_info: "出牌阶段，对一名其他角色使用。你与其弃置所有手牌，然后各摸等同于各自弃置数量的牌。",
		yomi_xianyi_suoniao: "限一锁鸟",
		yomi_xianyi_suoniao_info:
			"任意角色的回合，有角色在摸牌阶段外从牌堆将牌加入手牌后可使用本牌。本回合，所有角色不得从牌堆将牌加入手牌。",
	},
	list: [
		["diamond", 8, "yomi_huiliuli_zhixiao"], // 方块 8（轮转分配）
		["club", 4, "yomi_kuangzhanshizhihun"], // 梅花 4（CSV 原值）
		["heart", 1, "yomi_shoupai_mosha"], // 红桃 A（无色卡轮转全局第 1 位，游标已推进）
		["heart", 7, "yomi_xianyi_suoniao"], // 红桃 7（轮转分配）
	],
};
