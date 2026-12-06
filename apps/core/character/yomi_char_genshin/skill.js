import { lib, game, ui, get, ai, _status } from "noname";

/**
 * 自制武将包「原神」（包名 yomi_char_genshin）
 *   - 雷电将军（神/4）：神眼、梦想
 *   - 摩拉克斯（神/5）：璋护、金汤、天星、武神
 *
 * 通用约定：
 * 1. 【命名规范】开发者代号 yomi（v0.12 起；v0.11 及以前为 ym）—— 包内一切
 *    自定义命名实体一律加 `yomi_` 前缀
 *    （技能 id、子技能 id、标记名、player.storage 键、音频文件名）。
 *    否则会与本体或其他扩展重名被**静默覆盖**（曾踩坑：wushen / tianxing / shenyan）。
 *    新增前先查：D:\Documents\dsh-YMCG003.online-agent\名称登记表.md
 * 2. 【翻译】每个技能（含 sub 子技能）都要在 translate.js 里给中文名，
 *    否则弹窗会显示英文 id。
 * 3. 【台词/音频】技能要写 `audio`，才会去读 `#<技能id><序号>`；
 *    引擎 SkillAudio.defaultInfo = false，不写 audio 则 parseAudio() 返回空列表。
 *    本次自定义音频用 `audio: "2:m4a"`：正则 `(?:(.*):|^)(true|\d+)(?::(.*)|$)`
 *    解析为「2 条台词 + 扩展名 .m4a」（见 get/audio.ts parseAudio）。
 * 4. 子技能一律 `sub: true`（隐藏）；不想被「获得技能」类效果看到的用 `charlotte: true`。
 * 5. 必发/锁定效果必须写 `forced: true`，否则引擎会弹「是否发动」确认框。
 * 6. 【重要】判断 useCard 的牌不要用 `get.itemtype(card) === "card"`：
 *    引擎会把 event.card 由实体牌转为虚拟牌（见 content.ts handleEquip），
 *    该判断会恒为假导致技能不触发。虚拟【杀】同样计入。
 * 7. 护甲是引擎原生属性：`player.hujia` / `player.changeHujia(num, type, limit)`。
 *    第三参传 `true` 表示上限 5。
 * 8. 「直到你的下个回合开始」这类窗口用 `player.storage.X = player.phaseNumber` 记录，
 *    因为 player.phaseNumber 只在该角色自己回合开始时自增。
 */

/** @type { importCharacterConfig["skill"] } */
/**
 * 摩拉克斯「该出手了吗」：三条同时满足才允许用牌发动【武神】。
 * ① 本回合（自己回合内）场上失去的护甲合计 ≥ 2
 * ② 手里 ≥ 2 张伤害牌（get.tag damage）
 * ③ 范围内有敌方角色
 */
/**
 * 【金汤】该不该打的分数（0 = 别打）。
 * 创作者口径：他的定位是开盾辅助 ⇒ 未觉醒时权重更高；手牌将溢出时更值（反正要弃）。
 * ⚠️ 真正决定「AI 选不选它」的是 ai.order（见下方），这个分数只是同源输入。
 */
function yomiMoraxJintangScore(player) {
	try {
		if (player.countCards("he") < 3) return 0; // 凑不出代价就别打
		let over = 0;
		const select = player.getHandcardLimit ? player.getHandcardLimit() : player.hp;
		over = player.countCards("h") - select;
		let v = 5 + 2 * Math.max(0, over);
		if (!player.storage.yomi_wushen) v += 2;
		return Math.min(12, v);
	} catch (e) {
		return 0;
	}
}

function yomiMoraxStrikeReady(player) {
	try {
		// ① 真收入：当前场上护甲合计 ≥ 2（【武神】觉醒时清掉的全部护甲就是这份收入）
		//   ⚠️ 2026-10-25 修正：原来用「本回合失去的护甲 ≥ 2」，但【璋护】准备阶段清空全场护甲
		//   （含他自己）本身就会把这条件推过 2 ⇒ 几乎恒真（实测 20 局觉醒 16 次）。
		let pool = 0;
		for (const cur of game.filterPlayer()) pool += cur.hujia || 0;
		if (pool < 2) return false;
		// ② 手里 ≥ 2 张伤害牌
		if (player.countCards("hs", card => get.tag(card, "damage") > 0) < 2) return false;
		// ③ 范围内有敌方角色
		return game.hasPlayer(cur => cur !== player && player.inRange(cur) && get.attitude(player, cur) < 0);
	} catch (e) {
		return false;
	}
}

const skills = {
	// ================================================================
	// 雷电将军
	// ================================================================

	// ——————————————————————————————
	// “愿”标记的显示载体（本身不发动，仅供标记渲染）
	// ——————————————————————————————
	yomi_yuan: {
		sub: true,
		mark: true,
		intro: {
			name: "愿",
			content: "mark",
		},
	},

	// ——————————————————————————————
	// 神眼
	// 出牌阶段限一次，你可以弃置一张牌，获得一个“愿”标记。
	// 若你拥有“愿”标记，当每回合第一次有角色受到伤害时，你进行一次判定，
	// 若结果为♠，你获得一个“愿”标记。
	// ——————————————————————————————
	yomi_shenyan: {
		// 台词 2 条：#yomi_shenyan1 / #yomi_shenyan2，音频扩展名为 .m4a。
		// 缺 audio 字段时 SkillAudio.defaultInfo=false，parseAudio() 会直接返回空列表
		// → 台词既不显示也不播放（见 get/audio.ts:225/269/402）。
		audio: "2:m4a",
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 1,
		filter(event, player) {
			return player.countCards("he") > 0;
		},
		prompt: "弃置一张牌，获得一个“愿”标记",
		async content(event, trigger, player) {
			player.addMark("yomi_yuan", 1);
		},
		group: ["yomi_shenyan_damage"],
		ai: {
			order: 1,
			result: {
				player: 1,
			},
			threaten: 1.5,
		}
	},

	// ——————————————————————————————
	// 天星
	// 其他角色的回合，当你失去最后一点“护甲”时，可以令所有其他角色到你的下个
	// 回合开始前不能使用【杀】。
	// ——————————————————————————————
	yomi_shenyan_damage: {
		sub: true,
		forced: true,
		trigger: {
			global: "damageEnd",
		},
		filter(event, player) {
			// 需拥有“愿”标记，且本回合尚未因此判定过（game.phaseNumber 唯一标识一个回合）
			return player.hasMark("yomi_yuan") && player.storage.yomi_shenyan_turn !== game.phaseNumber;
		},
		async content(event, trigger, player) {
			player.storage.yomi_shenyan_turn = game.phaseNumber;
			const { bool } = await player
				.judge(card => {
					return get.suit(card) === "spade" ? 1 : 0;
				})
				.forResult();
			if (bool) {
				player.addMark("yomi_yuan", 1);
			}
		},
	},
	yomi_mengxiang: {
		// 台词 2 条：#yomi_mengxiang1 / #yomi_mengxiang2，音频扩展名为 .m4a。
		audio: "2:m4a",
		// 必发效果：不弹「是否发动」确认框
		forced: true,
		trigger: {
			player: "phaseZhunbeiBegin",
		},
		filter(event, player) {
			// 你本局游戏中的第一个准备阶段（player.phaseNumber === 1），或拥有至少9个“愿”标记
			return player.phaseNumber === 1 || player.countMark("yomi_yuan") >= 9;
		},
		async content(event, trigger, player) {
			const num = player.countMark("yomi_yuan");
			if (num > 0) {
				player.removeMark("yomi_yuan", num);
			}
			// X/3，向下取整
			const damage = Math.floor(num / 3);
			if (damage > 0) {
				const { bool, targets } = await player
					.chooseTarget({
						prompt: `梦想：对一名其他角色造成${damage}点雷电伤害`,
						filterTarget: lib.filter.notMe,
						forced: true,
						ai(target) {
							return -get.attitude(player, target);
						},
					})
					.forResult();
				if (bool && targets?.length) {
					const target = targets[0];
					// 伤害不超过目标当前体力值
					await target.damage(Math.min(damage, target.hp), player, "thunder");
				}
			}
			// 开启「梦想」生效窗口：直到你的下个回合开始
			player.storage.yomi_mengxiang_turn = player.phaseNumber;
			// 免疫【过河拆桥】【顺手牵羊】（临时技能，下个自己回合开始时自动移除）
			player.addTempSkill("yomi_mengxiang_immune", { player: "phaseBegin" });
		},
		group: ["yomi_mengxiang_sha"],
	},
	yomi_mengxiang_immune: {
		sub: true,
		mark: true,
		intro: {
			name: "梦想",
			content: "直到你的下个回合开始，你无法成为【过河拆桥】和【顺手牵羊】的目标。",
		},
		mod: {
			targetEnabled(card, player, target) {
				const name = get.name(card);
				if (name === "guohe" || name === "shunshou") {
					return false;
				}
			},
		},
	},
	yomi_mengxiang_sha: {
		sub: true,
		forced: true,
		trigger: {
			global: "useCard",
		},
		filter(event, player) {
			// 仅「梦想」生效窗口内（发动后 → 你的下个回合开始前）
			if (player.storage.yomi_mengxiang_turn !== player.phaseNumber) {
				return false;
			}
			if (!player.hasMark("yomi_yuan")) {
				return false;
			}
			const card = event.card;
			// 普通【杀】= 牌名为 sha 且无属性；实体牌与虚拟牌均计入
			return !!card && get.name(card) === "sha" && !get.nature(card);
		},
		async content(event, trigger, player) {
			player.addMark("yomi_yuan", 1);
			const { bool } = await player
				.judge(card => {
					return get.color(card) === "black" ? 1 : 0;
				})
				.forResult();
			if (bool) {
				const { bool: choose, targets } = await player
					.chooseTarget({
						prompt: "梦想：是否对一名角色造成1点雷电伤害？",
						ai(target) {
							return -get.attitude(player, target);
						},
					})
					.forResult();
				if (choose && targets?.length) {
					await targets[0].damage(1, player, "thunder");
				}
			}
		},
	},
	yomi_zhanghu: {
		forced: true,
		trigger: {
			player: "phaseZhunbeiBegin",
		},
		async content(event, trigger, player) {
			// 清除场上所有的“护甲”（先取快照，避免清除过程中名单变化）
			const owners = game.filterPlayer(current => current.hujia > 0);
			for (const current of owners) {
				await current.changeHujia(-current.hujia);
			}
			// 你选择任意一名角色获得一点“护甲”
			const { bool, targets } = await player
				.chooseTarget({
					prompt: "璋护：选择一名角色获得1点护甲",
					forced: true,
					ai(target) {
						let v = get.attitude(player, target);
						// 创作者口径：自己没护甲、且没有危急友方时，优先给自己
						if (target === player && player.hujia === 0) v += 3;
						else if (target !== player && target.hp <= 1) v += 2;
						return v;
					},
				})
				.forResult();
			if (bool && targets?.length) {
				await targets[0].changeHujia(1);
			}
		},
		group: ["yomi_zhanghu_lose", "yomi_morax_tactic"],
	},
	yomi_zhanghu_lose: {
		sub: true,
		// 注意：这部分是「可以选择」，不加 forced，允许玩家取消
		trigger: {
			player: "changeHujiaAfter",
		},
		filter(event, player) {
			// 只在自己“失去护甲”时触发
			return event.num < 0;
		},
		// ★ AI 判据（2026-10-09 静态审计补）：只有存在**友方**其他角色时才值得发动 ✓
		//   （content 里已用 chooseTarget 询问玩家 ✓，这里只决定 AI 要不要发动）
		check(event, player) {
			return game.hasPlayer(current => current !== player && get.attitude(player, current) > 0);
		},
		async content(event, trigger, player) {
			const num = -trigger.num;
			if (num <= 0) {
				return;
			}
			const { bool, targets } = await player
				.chooseTarget({
					prompt: `璋护：是否令一名其他角色获得${num}点护甲？`,
					filterTarget: lib.filter.notMe,
					ai(target) {
						return get.attitude(player, target);
					},
				})
				.forResult();
			if (bool && targets?.length) {
				await targets[0].changeHujia(num);
			}
		},
	},
	/**
	 * 内部载体：摩拉克斯的「囤牌」AI（**不含任何卡面效果**，只有 ai）
	 * 创作者口径（2026-10-25）：他基本不出牌 —— 因为【武神】是锁定技，用任何一张牌都会强制觉醒、
	 *   清空全场护甲并失去【金汤】【天星】。所以他要把牌囤着，只在「武神收益足够高」时才出牌一锤定音。
	 * 判据（三条同时满足才允许用牌）：
	 *   ① **当前场上护甲合计 ≥ 2**（= 武神觉醒时能清掉的收入）
	 *   ② 手里有 ≥ 2 张「伤害牌」（get.tag damage）
	 *   ③ 范围内有敌方角色
	 *   ★ 另外：只有「这一张本身就是伤害牌」才值得烧掉觉醒（借刀/过河/装备 一律不烧）。
	 * 已觉醒（storage.yomi_wushen）后不再限制；桃/酒 永远放行（否则会被自己憋死）。
	 * ⚠️ 只用 `ai.effect.player_use`（影响「使用」估值），不碰 `effect.player`，
	 *    以免影响他该不该出【闪】等响应决策。人类玩家不受影响。
	 * （`storage.yomi_morax_lost` 仍统计本回合失去的护甲，只作诊断，不再参与闸门）
	 */
	yomi_morax_tactic: {
		charlotte: true,
		sub: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: "changeHujiaAfter", player: "phaseBegin" },
		filter(event, player, triggername) {
			// ⚠️ 触发名只在**第三参**（项目铁律；filter 里的 event 是被触发的源事件，没有 triggername）
			if (triggername === "phaseBegin") return player.storage.yomi_morax_lost !== undefined;
			if (triggername === "changeHujiaAfter") return event.num < 0 && _status.currentPhase === player;
			return false;
		},
		async content(event, trigger, player) {
			if (event.triggername === "phaseBegin") {
				delete player.storage.yomi_morax_lost;
				return;
			}
			player.storage.yomi_morax_lost = (player.storage.yomi_morax_lost || 0) - trigger.num;
		},
		ai: {
			effect: {
				player_use(card, player) {
					if (!player || !player.hasSkill("yomi_morax_tactic")) return;
					// ★ 2026-10-26 修「把技能估值也乘成 0」：get.effect_use 会遍历玩家**全部技能**，
					//   把 player_use 的返回值乘到 result1 上（get/index.js:6926-6943）；技能自己的估值也走这条路，
					//   传进来的 card 就是技能 id 字符串 ⇒ 本来只想拦「用牌」，却把【金汤】这类技能的 AI 估值
					//   一起乘成 0（实测 20 局：order 5.5 最高、click 15 次、弃 3 张已选满、然后被 cancel + _aiexclude）。
					//   用 !viewAs 而不是「所有技能」：viewAs 技能会真的走 useCard ⇒ 会烧【武神】，仍需拦。
					if (typeof card === "string" && lib.skill[card] && !lib.skill[card].viewAs) return;
					if (player.storage.yomi_wushen) return; // 已觉醒：武神没了，正常出牌
					const name = card && (card.name || (card.cards && card.cards[0] && card.cards[0].name));
					if (name === "tao" || name === "jiu") return; // 保命牌放行（哪怕会烧掉武神）
					let isDamage = false;
					try {
						isDamage = !!card && get.tag(card, "damage") > 0;
					} catch (e) {
						isDamage = false;
					}
					if (!isDamage) return 0; // 非伤害牌一律不烧武神
					if (yomiMoraxStrikeReady(player)) return; // 三条都满足：放手一锤定音
					return 0; // 收入不够：这一刀也先攒着
				},
			},
		},
	},

	yomi_jintang: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3;
		},
		prompt: "弃置3张牌，令至多3名角色各获得1点护甲",
		async content(event, trigger, player) {
			const { bool, targets } = await player
				.chooseTarget({
					prompt: "金汤：选择至多3名角色，令其各获得1点护甲",
					selectTarget: [1, 3],
					forced: true,
					ai(target) {
						let v = get.attitude(player, target) + 0.5;
						// 创作者口径：自己没护甲且没有危急友方时，优先给自己（他失去护甲还能再给友方 1 点）
						if (target === player && player.hujia === 0) v += 3;
						else if (target !== player && target.hp <= 1) v += 2;
						return v;
					},
				})
				.forResult();
			if (bool && targets?.length) {
				for (const target of targets) {
					await target.changeHujia(1);
				}
			}
		},
		ai: {
			// ★ 决定 AI 选不选它的是 order（引擎 get.order 只读 ai.order；缺了就是 -1，永不选）
			order(item, player) {
				const s = yomiMoraxJintangScore(player);
				return s > 0 ? 4 + Math.min(2, s / 6) : 0;
			},
			result: {
				player(player) {
					return yomiMoraxJintangScore(player);
				},
			},
			threaten: 1.2,
		},
	},
	yomi_tianxing: {
		trigger: {
			player: "changeHujiaAfter",
		},
		filter(event, player) {
			// 其他角色的回合 + 失去最后一点护甲
			return event.num < 0 && player.hujia === 0 && _status.currentPhase && _status.currentPhase !== player;
		},
		// ★ AI 判据：该效果对敌我双方都禁【杀】→ 敌方不少于友方才值得
		check(event, player) {
			let enemy = 0;
			let friend = 0;
			for (const current of game.filterPlayer(c => c !== player)) {
				if (get.attitude(player, current) < 0) {
					enemy++;
				} else {
					friend++;
				}
			}
			return enemy > 0 && enemy >= friend;
		},
		async content(event, trigger, player) {
			// 令所有其他角色到你下个回合开始前不能使用【杀】
			const others = game.filterPlayer(current => current !== player);
			for (const target of others) {
				target.addSkill("yomi_tianxing_ban");
			}
			player.storage.yomi_tianxing_banned = others;
		},
		// ★ 清理必须由**强制载体**承担：混在可选主技里时，人类玩家点「取消」就会让禁用永久残留 ✗
		//   （ECNU 审查发现；`check` 只影响 AI，管不住人类玩家）
		group: ["yomi_tianxing_clear"],
	},
	/**
	 * 内部载体：天星的**必发清理**
	 *  · `phaseBegin`（自己回合开始）→ 解除上轮禁用（对应卡面「到你的下个回合开始前」✓）
	 *  · `dieAfter`（自己阵亡）→ 也必须解除：否则「下个回合」永不到来 → 禁用永久残留 ✗
	 *    ⚠️ 触发自身阵亡必须 `forceDie: true`（本项目踩过的坑）
	 */
	yomi_tianxing_clear: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		forceDie: true,
		trigger: {
			player: "phaseBegin",
			global: "dieAfter",
		},
		filter(event, player) {
			const banned = player.storage.yomi_tianxing_banned;
			if (!Array.isArray(banned) || !banned.length) {
				return false;
			}
			// 阵亡分支：只有「持有者本人阵亡」才需要清理
			if (event.name === "dieAfter") {
				return event.player === player;
			}
			return true;
		},
		async content(event, trigger, player) {
			const banned = player.storage.yomi_tianxing_banned || [];
			for (const target of banned) {
				target.removeSkill("yomi_tianxing_ban");
			}
			player.storage.yomi_tianxing_banned = [];
		},
	},
	yomi_tianxing_ban: {
		sub: true,
		mark: true,
		intro: {
			name: "天星",
			content: "到摩拉克斯的下个回合开始前，你不能使用【杀】。",
		},
		mod: {
			cardEnabled(card, player) {
				if (get.name(card) === "sha") {
					return false;
				}
			},
		},
	},

	// ——————————————————————————————
	// 武神
	// 觉醒技，锁定技，你使用牌时，失去“金汤”和“天星”，清除场上的所有“护甲”，
	// 直到本回合结束，你使用【杀】造成的伤害提升等量数值。
	// ——————————————————————————————
	yomi_wushen: {
		unique: true,
		forced: true,
		skillAnimation: true,
		animationColor: "metal",
		trigger: {
			player: "useCard",
		},
		filter(event, player) {
			// 未觉醒时才可触发
			if (player.storage.yomi_wushen) return false;
			// ★ 2026-10-25（创作者口径）：只有**使用伤害牌**时才觉醒。
			//   否则 AI 会拿【过河拆桥】【无中生有】甚至装备牌把觉醒白烧掉（实测 15 次里 12 次是这种）。
			try {
				return !!event.card && get.tag(event.card, "damage") > 0;
			} catch (e) {
				return false;
			}
		},
		async content(event, trigger, player) {
			player.awakenSkill("yomi_wushen");
			// 失去「金汤」和「天星」
			player.removeSkill(["yomi_jintang", "yomi_tianxing"]);
			// 天星可能留有未解除的禁用，这里一并清理（否则移除天星后禁用将永远无法解除）
			if (Array.isArray(player.storage.yomi_tianxing_banned)) {
				for (const target of player.storage.yomi_tianxing_banned) {
					target.removeSkill("yomi_tianxing_ban");
				}
				player.storage.yomi_tianxing_banned = [];
			}
			// 清除场上所有护甲，并累计总量
			let total = 0;
			for (const current of game.filterPlayer(c => c.hujia > 0)) {
				total += current.hujia;
				await current.changeHujia(-current.hujia);
			}
			// 直到本回合结束，你使用【杀】造成的伤害提升等量数值
			if (total > 0) {
				player.storage.yomi_wushen_bonus = total;
				player.addTempSkill("yomi_wushen_buff", "phaseJieshuBegin");
			}
		},
	},
	yomi_wushen_buff: {
		sub: true,
		charlotte: true,
		forced: true,
		trigger: {
			source: "damageBegin1",
		},
		filter(event, player) {
			return event.card && get.name(event.card) === "sha" && event.notLink() && player.storage.yomi_wushen_bonus > 0;
		},
		async content(event, trigger, player) {
			trigger.num += player.storage.yomi_wushen_bonus;
		},
		ai: {
			damageBonus: true,
		},
	},

	// ================================================================
	// 巴巴托斯（高天之歌）—— 原神包 v0.31 新增（本包最后一个武将）
	// ================================================================

	// ——————————————————————————————
	// 高天
	// 锁定技，非横置状态的角色不能成为属性【杀】和【火攻】的目标。
	// 实现：光环式 —— 本技能在 gameStart（以及自己每个回合开始时同步一次）把载体
	//   `yomi_barbatos_gaotian_aura` 挂给**全场所有角色**，自己阵亡时收回。
	//   载体带 `mod.targetEnabled`（引擎 lib.filter.targetEnabled 会查询**目标自身**的
	//   mod，先例：本体「帷幕」weimu，character/shenhua/skill.js:6421）。
	// ——————————————————————————————
	yomi_barbatos_gaotian: {
		forced: true,
		locked: true,
		// ★ 必须声明 forceDie：引擎在**调用技能代码之前**就挡掉「阵亡者自己的技能」
		//   （library/index.js:11064 / game/index.js:5997 `if (!info.forceDie && player.isDead()) return`），
		//   而 die 第 1 步已把主人标记 dead → 不加 forceDie 时下面「自己阵亡时收回」这条支**永不执行**
		//   （2026-10-08 复查结论；本体同类技能都带 forceDie，如 diy/skill.js:4190、mobile/skill.js:120）。
		forceDie: true,
		// silent + popup:false：这是「存活期间一直生效」的光环，不需要弹窗提示
		popup: false,
		silent: true,
		// 只在三个时机动作：开局铺满全场、有人复活时补齐、自己阵亡时收回。
		//   ★ 刻意**不监听自己回合的 phaseBegin** —— 光环是持续状态，
		//   不需要每回合特意发动一次（用户 2026-10-04 设计确认）。
		// ⚠️ 引擎没有 `revive` 触发名（revive 事件不 trigger("revive")，player.revive() 多数也不建事件），
		//   复活一律靠「自己回合开始时复查、发现有人没有光环就补齐」兜底；平时 filter 为假，不打扰玩家。
		trigger: { global: ["gameStart", "phaseBegin", "die"] },
		filter(event, player, triggername) {
			// ★ 触发名取**第三参**（规范第 2 条，规范字段）。注意别把因果写错：
			//   · phaseBegin 的源事件 name 是 "phase"（content.ts:4663/4841）→ 这里必须用第三参；
			//   · die 的源事件 name **就是** "die"（content.ts:12543）→ 用 event.name 也能判对。
			//   本支当年失效的真正原因是「缺 forceDie」（见上面 forceDie 注释），与 event.name 无关。
			if (triggername === "die") {
				// 只认自己阵亡 → 收回光环
				return event.player === player;
			}
			if (!player.isAlive()) {
				return false;
			}
			// gameStart 时全场都没有光环 → 必铺；其它时机只在「有人缺光环」时才补
			return game.filterPlayer2().some(current => !current.hasSkill("yomi_barbatos_gaotian_aura"));
		},
		async content(event, trigger, player) {
			// 遍历范围必须用「在场 + 阵亡」全体：die 事件里 game.players 已先把自己移出
			//   （`die` 内容第 1 步即 game.players.remove(player)），只遍历 filterPlayer()
			//   会导致阵亡时回收不干净、复活后残留光环。
			const all = game.filterPlayer2();
			// 只认规范字段 event.triggername（`|| trigger.name === "die"` 作为通用写法会误伤
			// dieBegin/dieAfter/dieEnd 这类子时机——它们的源事件同样是 die 事件，复查 low 项）
			if (event.triggername === "die") {
				for (const current of all) {
					current.removeSkill("yomi_barbatos_gaotian_aura");
				}
				player.removeSkill("yomi_barbatos_gaotian_aura");
				return;
			}
			for (const current of all) {
				if (!current.hasSkill("yomi_barbatos_gaotian_aura")) {
					current.addSkill("yomi_barbatos_gaotian_aura");
				}
			}
		},
	},
	yomi_barbatos_gaotian_aura: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// ★ 双保险：光环自己盯「巴巴托斯还在不在场」。主人阵亡时 game.players 第一步就把死者移出，
		//   所以 hasPlayer 立刻为假 → 光环自我回收，**完全不依赖主人技能能否触发**
		//   （2026-10-08 实机：主人技能那条收回路径曾整条失效，光环常驻导致全场指不到人）。
		trigger: { global: "die" },
		filter(event, player) {
			return !game.hasPlayer(current => current.hasSkill("yomi_barbatos_gaotian"));
		},
		content(event, trigger, player) {
			player.removeSkill("yomi_barbatos_gaotian_aura");
		},
		mod: {
			targetEnabled(card, player, target) {
				// ★★ 根修（2026-10-08 复查结论）：主人不在场 → 本光环**立即失效**。
				//   写在 mod 里而不是靠事件收回，是因为引擎在调用技能代码之前就把「阵亡者自己的技能」挡掉了
				//   （library/index.js:11064 / game/index.js:5997：`if (!info.forceDie && player.isDead()) return`），
				//   而 die 第 1 步（content.ts:12499-12510）已把主人标记 dead 并移出 game.players
				//   → 主人那条「自己阵亡时收回」的路径其实是**死代码**。
				//   includeOut=true：只排除真正被移出 game.players 的死者（被移出游戏但没死的仍算在场）。
				// ★★ 2026-10-30 修复：**主人处于「修整/休整」状态时光环必须失效**。
				//   引擎 `rest` 的 content（content.ts:12705-12730）会把修整角色重新 add 回
				//   `game.players` 并只写 `_status._rest_return[playerid]` —— 所以
				//   `hasPlayer(..., includeOut=true)` 仍然为真 ⇒ 旧判据认为"主人在场"，
				//   锁定技照常限制全场（创作者实机：用「死亡是凉爽的夏夜」让他修整后，
				//   我的雷杀依旧指不到目标）。修整期间锁定技应整体不生效。
				const owner = game.filterPlayer2(true).find(current => current.hasSkill("yomi_barbatos_gaotian"));
				if (!owner) {
					return;
				}
				if (_status._rest_return && _status._rest_return[owner.playerid]) {
					return;
				}
				// target = 被指定的角色，同时也是本载体技能的持有者
				if (!target || typeof target.isLinked !== "function") {
					return;
				}
				// 已横置的角色不受限制
				if (target.isLinked()) {
					return;
				}
				const name = get.name(card);
				// 属性【杀】（实体牌与虚拟牌都算）
				if (name === "sha" && get.nature(card)) {
					return false;
				}
				// 【火攻】：本体 huogong + 本项目自制「火攻（改）」yomi_huogong3
				if (name === "huogong" || name === "yomi_huogong3") {
					return false;
				}
			},
		},
	},

	// ——————————————————————————————
	// 风眼
	// 出牌阶段开始时，你可以选择以下一项：
	//   1. 弃置任意张手牌，然后摸等量的牌；
	//   2. 令任意名体力值不大于你的角色横置或重置。
	//      ★ 2026-10-05 用户确认：卡面「不大于」正确（2026-10-04 曾一度按「不小于」改错，已回退）。
	//      比较的是**当前体力值**（`player.hp` 即当前体力）；实现用闭包里的技能持有者 `player`，
	//      不依赖回调第 2 参 `p` 的语义。
	// ——————————————————————————————
	yomi_barbatos_fengyan: {
		trigger: { player: "phaseUseBegin" },
		filter(event, player) {
			// 第二项条件为「目标当前体力值 ≤ 你」（含自己）；手牌为 0 时只剩第二项
			return player.countCards("h") > 0 || game.hasPlayer(current => current.hp <= player.hp);
		},
		// ★ AI 判据（2026-10-09 静态审计补）：缺 check 时 AI 会**恒发动** ✗
		//   两项都值得做的情形：①有低价值手牌可换 ②场上存在可横置的敌方（体力≤你）
		check(event, player) {
			const hasJunk = player.countCards("h", card => get.value(card) <= 4) > 0;
			const hasEnemy = game.hasPlayer(current => current !== player && current.hp <= player.hp && get.attitude(player, current) < 0);
			return hasJunk || hasEnemy;
		},
		async content(event, trigger, player) {
			// 按「当前真的能做」构造选项：手牌为 0 时不提供「弃牌换牌」
			//   （否则 selectCard [1, 0] 的弃牌框永远点不了确定）
			const handCount = player.countCards("h");
			const controls = [];
			if (handCount > 0) {
				controls.push("弃牌换牌");
			}
			// 第二项的条件是「目标当前体力值 ≤ 你」，自己天然满足 → 该项恒可用
			if (game.hasPlayer(current => current.hp <= player.hp)) {
				controls.push("横置或重置");
			}
			if (!controls.length) {
				return;
			}
			const choice = await player
				.chooseControl(controls)
				.set("prompt", "风眼：选择以下一项")
				.set("ai", () => (handCount > 2 ? "弃牌换牌" : controls[controls.length - 1]))
				.forResult();
			if (choice.control === "弃牌换牌") {
				const discard = await player
					.chooseToDiscard({
						position: "h",
						selectCard: [1, handCount],
						prompt: "风眼：弃置任意张手牌，然后摸等量的牌",
						ai(card) {
							return -get.value(card);
						},
					})
					.forResult();
				if (!discard.bool || !discard.cards || !discard.cards.length) {
					return;
				}
				await player.draw(discard.cards.length);
				return;
			}
			const { bool, targets } = await player
				.chooseTarget({
					prompt: "风眼：令任意名体力值不大于你的角色横置或重置",
					// ★ 用闭包 player（技能持有者 = 巴巴托斯）的**当前体力**比较，不依赖回调参数 p 的语义
					filterTarget: (card, p, t) => t.hp <= player.hp,
					selectTarget: [1, Infinity],
					ai(target) {
						// 敌人已横置 → 重置掉；敌人未横置 → 横置（属性伤害可传导）
						return target.isLinked() ? -get.attitude(player, target) : get.attitude(player, target) * 0.6;
					},
				})
				.forResult();
			if (!bool || !targets || !targets.length) {
				return;
			}
			for (const target of targets) {
				await target.link();
			}
		},
	},

	// ——————————————————————————————
	// 神酒
	// 锁定技，你的【桃】和点数大于你当前体力值的【杀】始终视为【酒】。
	// 每当你使用【酒】，你回复1点体力。
	// 实现：`mod.cardname`（先例：本体「调剂盐梅」quandao，character/extra/skill.js:631）。
	//   ⚠️ 在 cardname 内**不能**调用 `get.name(card)`（会无限递归），必须读 `card.name` 原值。
	// ——————————————————————————————
	yomi_barbatos_shenjiu: {
		forced: true,
		locked: true,
		mod: {
			cardname(card, player) {
				const raw = card && card.name;
				if (raw === "tao") {
					return "jiu";
				}
				if (raw === "sha") {
					const num = Number(card.number);
					// 点数大于「当前体力值」→ 视为【酒】
					if (!Number.isNaN(num) && num > player.hp) {
						return "jiu";
					}
				}
			},
		},
		group: ["yomi_barbatos_shenjiu_recover"],
	},
	yomi_barbatos_shenjiu_recover: {
		sub: true,
		forced: true,
		silent: true,
		trigger: { player: "useCard" },
		filter(event, player) {
			// useCard 允许无实体牌（content.ts:9759），必须判空再取牌名
			return !!event.card && get.name(event.card, player) === "jiu";
		},
		async content(event, trigger, player) {
			await player.recover(1);
		},
	},
};

// ================================================================
// 配音（2026-10-18 用户放好音频）
//   · 技能台词：audio: "<条数>:wav"（本包源文件全是 .wav，不转码）
//   · 受伤 / 回复：<武将id>_hurt<n>.wav / _recover<n>.wav 的音效载体
//   · 摩拉克斯受伤分两组（用户 2026-10-18 特殊要求，见下）
// ================================================================

// —— 技能台词条数（音频: audio/skill/<技能id><序号>.wav）——
const GENSHIN_SKILL_VOICE = {
	yomi_tianxing: 2,
	yomi_wushen: 2,
	yomi_zhanghu: 2,
	yomi_jintang: 4,
	yomi_barbatos_shenjiu: 2,
	yomi_barbatos_fengyan: 3,
	yomi_barbatos_gaotian: 2,
};
for (const sid of Object.keys(GENSHIN_SKILL_VOICE)) {
	if (skills[sid]) skills[sid].audio = `${GENSHIN_SKILL_VOICE[sid]}:wav`;
}

// —— 受伤 / 回复载体（普通版：单组）——
const GENSHIN_VOICE_TABLE = {
	yomi_barbatos: { hurt: 4, recover: 2, ext: "wav" },
	// 2026-10-31：创作者补齐（受伤 2 / 回复 1）
	yomi_leidian: { hurt: 2, recover: 1, ext: "wav" },
};
for (const cid of Object.keys(GENSHIN_VOICE_TABLE)) {
	const v = GENSHIN_VOICE_TABLE[cid];
	if (v.hurt) {
		skills[`${cid}_hurt`] = {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			sub: true,
			audio: `${v.hurt}:${v.ext}`,
			audioNoText: true, // 纯音效，不出台词
			trigger: { player: ["damageEnd", "loseHpEnd"] },
			async content(event, trigger, player) {
				const _cd = `${cid}_hurt_at`;
				const _now = Date.now();
				if (_now - (player.storage[_cd] || 0) < 800) return;
				player.storage[_cd] = _now;
				game.trySkillAudio(`${cid}_hurt`, player, true, true);
			},
		};
	}
	if (v.recover) {
		skills[`${cid}_recover`] = {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			sub: true,
			audio: `${v.recover}:${v.ext}`,
			audioNoText: true, // 纯语音（台词键可选；没有就不显示字幕）
			trigger: { player: "recoverEnd" },
			async content(event, trigger, player) {
				const idx = Array.from({ length: v.recover }, (_, i) => i + 1).randomGet();
				if (lib.config.background_speak) {
					game.playAudio("skill", `${cid}_recover${idx}.${v.ext}`);
				}
				const text = lib.translate[`#${cid}_recover${idx}`];
				if (text) player.say(text);
			},
		};
	}
}

// ================================================================
// ★ 摩拉克斯受伤语音分两组（用户 2026-10-18 特殊要求）
//   1. 失去护甲值时        → 播 3 条「（护甲）」组：<id>_hurt_a1..3.wav
//   2. 伤害/失去体力与护甲无关 → 播另 3 条：<id>_hurt_b1..3.wav
//   3. ★ 用户指定：一次伤害「先穿护甲再扣血」时**只播护甲那一声**（不叠播）
//
//   判定方式（**与事件到达顺序无关**，比靠先后更稳）：
//     · 引擎在 content.ts changeHp 里把「被护甲吸收的点数」写在**伤害事件**的 `hujia` 上
//       （content.ts:12331-12336）→ damageEnd 时读 `trigger.hujia > 0` 即知本次护甲吃到了伤害
//     · changeHujia 事件的 `type` 为 "damage" 时说明该次失甲就来自上一条伤害，
//       此时**跳过**（否则与 damageEnd 双响）；不为 "damage" 则是别的途径失甲（如璋护清除）
//     · 未涉及护甲的伤害 / 失去体力 → B 组
// ================================================================
const MORAX = {
	ext: "wav",
	a: 3, // 护甲组条数
	b: 3, // 常规组条数
};
skills.yomi_morax_hurt = {
	charlotte: true,
	silent: true,
	forced: true,
	popup: false,
	nopop: true,
	sub: true,
	// 两组条数不同、且要自定义选组 → 不写 audio（写了引擎会再随机播一条，变双播）
	audioNoText: true,
	trigger: { player: ["damageEnd", "loseHpEnd", "changeHujiaAfter"] },
	async content(event, trigger, player) {
		const _cd = "yomi_morax_hurt_at";
		const _now = Date.now();
		const _tn = trigger && trigger.name;
		let grp = null;
		if (_tn === "damage") {
			// 伤害事件：`hujia` = 本次被护甲吸收的点数（引擎在 changeHp 里写的）
			grp = (trigger.hujia || 0) > 0 ? "a" : "b";
		} else if (_tn === "changeHujia") {
			// 来自伤害的失甲：已由上面 damageEnd 那一支处理，跳过以免双响
			if (trigger.type === "damage") return;
			grp = "a"; // 非伤害途径的失甲
		} else {
			// loseHpEnd：失去体力不涉及护甲
			grp = "b";
		}
		// 节流：同一瞬间多段结算不叠播（与其余载体一致）
		if (_now - (player.storage[_cd] || 0) < 800) return;
		player.storage[_cd] = _now;
		if (!lib.config.background_speak) return;
		const n = grp === "a" ? MORAX.a : MORAX.b;
		const idx = Array.from({ length: n }, (_, i) => i + 1).randomGet();
		game.playAudio("skill", `yomi_morax_hurt_${grp}${idx}.${MORAX.ext}`);
	},
};
// 回复：普通单组
skills.yomi_morax_recover = {
	charlotte: true,
	silent: true,
	forced: true,
	popup: false,
	nopop: true,
	sub: true,
	audio: `2:${MORAX.ext}`,
	trigger: { player: "recoverEnd" },
	async content(event, trigger, player) {
		const idx = Array.from({ length: 2 }, (_, i) => i + 1).randomGet();
		if (lib.config.background_speak) {
			game.playAudio("skill", `yomi_morax_recover${idx}.${MORAX.ext}`);
		}
		const text = lib.translate[`#yomi_morax_recover${idx}`];
		if (text) player.say(text);
	},
};

export default skills;
