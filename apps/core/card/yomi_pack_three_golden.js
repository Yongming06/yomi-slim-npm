// @ts-nocheck
/**
 * 自制游戏卡 · 金色三连（包名 `yomi_pack_three_golden`，代号 1）
 * 图库关键词：金色 三国杀 原版卡牌
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
export const type = "card";

export default {
	name: "yomi_pack_three_golden",
	card: {
		// 火攻（改）：CSV id=17。目标展示 2 张手牌，你弃置 1~2 张与之花色相同的牌，弃几张造成几点火焰伤害。
		yomi_huogong3: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			cardnature: "fire", // 火属性牌（本体 huogong 同样写 cardnature: "fire"）
			wuxieable: false, // 方案 §4.3：此牌不可被【无懈可击】响应
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target !== player && target.countCards("h") > 0;
			},
			async content(event, trigger, player) {
				const target = event.target;
				const count = Math.min(2, target.countCards("h"));
				if (!count) {
					game.log(player, "【未生效】火攻（改）→", target, "没有手牌可展示");
					return;
				}
				// 第一步：目标展示 2 张手牌（不足 2 张则全部展示）
				const showResult = await target
					.chooseCard({
						position: "h",
						selectCard: [count, count],
						forced: true,
						prompt: `火攻：请展示${count}张手牌`,
					})
					.forResult();
				const cards = showResult.cards || [];
				if (!cards.length) {
					game.log(player, "【未生效】火攻（改）→", target, "没有展示任何手牌");
					return;
				}
				await target.showCards(cards, "火攻：展示的牌");
				const suits = [];
				for (const card of cards) {
					const suit = get.suit(card);
					if (suit && !suits.includes(suit)) {
						suits.push(suit);
					}
				}
				// 【2026-11-03 G1】展示成功就先记一笔「已生效」（这是本牌唯一能观测到的前置效果）
				game.log(player, "【已生效】火攻（改）→", target, "展示了", cards.length, "张手牌（花色：", suits.join("/") || "无", "）");
				// 第二步：你可以弃置 1~2 张与展示牌花色相同的牌（无可用牌则跳过）
				if (!player.countCards("h", card => suits.includes(get.suit(card)))) {
					game.log(player, "【未生效】火攻（改）→ 你没有与展示牌同花色的手牌，未造成伤害");
					return;
				}
				const discardResult = await player
					.chooseToDiscard({
						position: "h",
						selectCard: [1, 2],
						filterCard: card => suits.includes(get.suit(card)),
						prompt: "火攻：请弃置1至2张与展示牌花色相同的牌，每弃置1张对其造成1点火焰伤害",
						ai: card => 8 - get.value(card),
					})
					.forResult();
				const num = discardResult.bool ? (discardResult.cards || []).length : 0;
				// 第三步：按弃置数量造成等量火焰伤害
				if (num > 0) {
					await target.damage(num, player, "fire");
					game.log(player, "【已结算】火攻（改）→ 弃置", num, " 张同花色牌，对", target, "造成", num, "点火焰伤害");
				} else {
					game.log(player, "【未生效】火攻（改）→ 未弃置同花色牌，未造成伤害");
				}
			},
			ai: {
				order: 9.4,
				basic: { useful: 3, value: 7 },
				tag: { damage: 1, natureDamage: 1 },
				result: {
					// AI：只把敌方角色选为目标（火焰伤害对敌人是负收益）
					target(player, target) {
						return get.damageEffect(target, player, player, "fire");
					},
				},
			},
		},
		// 桃园结义（改）：CSV id=18。由旧试点包 `yomi_cards` 原样迁入（仅去掉 mode 白名单）。
		yomi_taoyuanjieyi2: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			// 【V0.13.3 · 改为「全体角色逐个结算」（创作者 2026-10-18 要求）】
			//   目的：让【无懈可击】可以**逐个目标**无效，而不是只能整张牌无效。
			//   改动要点：
			//     ① 去掉 `multitarget: true` —— 引擎才会按 `targets[num]` 逐个建事件各跑一次
			//        content，`next.target = targets[num]`（content.ts:10298-10360）；
			//        被无懈的目标进 `event.excluded`，走 `useCardToExcluded` 分支（:10332），
			//        **根本不执行 content** ⇒ 该角色不回复体力。
			//     ② `wuxieable: false` 一并去掉（原值 false 时引擎直接不弹无懈，standard.js:4239），
			//        否则"逐个无懈"无从谈起。
			//     ③ 「先选若干人回复 2 点」的交互移到 `contentBefore`：
			//        它在逐目标循环**之前**执行一次（content.ts:10254-10260），
			//        选好的名单记在 `event.getParent().yomiTaoYuanChosen` 上，供每个目标的
			//        content 读取 —— 否则每个目标都会各弹一次选人窗。
			//        名单里若含被无懈者也无妨：其 content 不执行，自然不会回复。
			selectTarget: -1, // 目标为全体角色（含使用者），参照本体 taoyuan standard.js:1265-1280
			filterTarget: () => true,
			async contentBefore(event, trigger, player) {
				const all = (event.targets || []).slice();
				if (!all.length) {
					return;
				}
				// 由使用者指定「回复 2 点」的角色集合（0 名也允许，此时所有人回复 1 点）
				const result = await player
					.chooseTarget({
						prompt: "桃园结义：请选择回复2点体力的角色",
						selectTarget: [0, all.length],
						filterTarget: (card, player, target) => all.includes(target),
						ai(target) {
							const me = get.player();
							if (!me || target.isHealthy()) {
								return 0;
							}
							return Math.max(0, get.attitude(me, target)) + 1;
						},
					})
					.forResult();
				const chosen = result.bool ? result.targets || [] : [];
				// 【名单传递】各目标的 content 跑在 `game.createEvent(event.card.name)` 创建的独立事件里
				//   （content.ts:10344），该事件**没有 parent 指向 useCard**，故不能用 `event.parent` 传值。
				//   改用使用者身上的临时存储：contentBefore 写、各目标 content 读、最后一个目标读完即删。
				player.storage.yomi_taoyuan_chosen = chosen;
			},
			async content(event, trigger, player) {
				// 逐目标各跑一次：只处理本次结算的那一个角色（被无懈者不执行 content）。
				const target = event.target;
				if (!target || !target.isAlive()) {  // 【2026-11-03 ④】补括号
					return;
				}
				// 名单由 contentBefore 预先算好（存在使用者身上）；兜底空数组（全员回 1 点）
				const chosen = player.storage.yomi_taoyuan_chosen || [];
				// recover 会自行按体力上限截断；满血角色 num <= 0 时安全空转（content.ts:12229-12249）
				const yomiHeal = chosen.includes(target) ? 2 : 1; // 【G1】纯观测
				await target.recover(yomiHeal);
				game.log(player, "【已生效】桃园结义（改） →", target, "回复", yomiHeal, "点体力（指定名单", chosen.length, "人）");
				// ⚠️ 只能**最后一个目标**结算完才清空：每个目标各跑一次 content，
				//    若每次都清，第二个目标起就读不到名单、全部退化成回 1 点。
				const all = event.targets || [];
				if (all[all.length - 1] === target) {
					delete player.storage.yomi_taoyuan_chosen;
				}
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				// 全体逐个回复 2 点（可被逐个无懈）：自己也能吃到，价值高于单体回复
				order: 7,
				result: { player: 1 },
				basic: { useful: 3.5 },
				value(card, player) {
					if (!player) {
						return 7.1;
					}
					// 基准 2（全员满血时几乎无用）：友方残血最多回 2 加分，敌方残血也会回 1 扣分
					let score = 2;
					for (const current of game.filterPlayer(cur => cur && cur.isAlive())) {
						const depth = Math.max(0, current.maxHp - current.hp);
						if (!depth) {
							continue;
						}
						if (get.attitude(player, current) > 0) {
							score += Math.min(2, depth);
						} else {
							score -= Math.min(1, depth);
						}
					}
					return Math.max(0, Math.min(11, score));
				},
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_three_golden": "金色三连",
		yomi_huogong3: "火攻（改）",
		yomi_huogong3_info:
			"出牌阶段，对一名有手牌的其他角色使用。该角色展示2张手牌（不足2张则全部展示），然后你可以弃置1至2张与其展示牌花色相同的手牌，每弃置1张对其造成1点火焰伤害。此牌不能被【无懈可击】响应。",
		yomi_taoyuanjieyi2: "桃园结义（改）",
		yomi_taoyuanjieyi2_info:
			"出牌阶段，对所有角色使用。你指定任意名角色，这些角色回复2点体力，其余角色各回复1点体力。此牌不能被【无懈可击】响应。",
		// 内部载体（2026-10-26 补；只补翻译，不改任何逻辑）
	},
	list: [
		["heart", 11, "yomi_huogong3"], // 红桃 J(11)（CSV id=17 原值）
		["club", 12, "yomi_taoyuanjieyi2"], // 梅花 Q
	],
};
