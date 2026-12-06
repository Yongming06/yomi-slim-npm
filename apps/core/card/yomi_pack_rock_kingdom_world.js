// @ts-nocheck
/**
 * 自制游戏卡 · 洛克王国世界（包名 `yomi_pack_rock_kingdom_world`，代号 4）
 * 图库关键词：洛克王国 技能图标
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
import { zhesheGainFromDiscard, zhesheTargetRange } from "./yomi_pack_core.js";
import { antuixiRespond, moveSeatAfter, respondGrantVampire, respondModifyDamage, respondNeutralize } from "./yomi_pack_reactive.js";

export const type = "card";

export default {
	name: "yomi_pack_rock_kingdom_world",
	card: {
		yomi_antuixi1: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			yomiRespondFirst: "other", // 卡面顺序：应对非伤害 在前
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				return;
			},
			yomiRespondDamage: (useEvent, player) => antuixiRespond(useEvent, player, 1, false, "暗突袭（弃1张）"),
			yomiRespondOther: (useEvent, player) => antuixiRespond(useEvent, player, 1, true, "暗突袭（弃1张）"),
			ai: {
				basic: { useful: 3, value: 6.5 },
				tag: { respond: 1, damage: 1 },
			},
		},
		// 暗突袭（弃 2 张）：CSV id=44，锦囊·应对。吸血；同 43，弃牌数改为 2。
		yomi_antuixi2: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			yomiRespondFirst: "other", // 卡面顺序：应对非伤害 在前
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				return;
			},
			yomiRespondDamage: (useEvent, player) => antuixiRespond(useEvent, player, 2, false, "暗突袭（弃2张）"),
			yomiRespondOther: (useEvent, player) => antuixiRespond(useEvent, player, 2, true, "暗突袭（弃2张）"),
			ai: {
				basic: { useful: 2.5, value: 6 },
				tag: { respond: 1, damage: 1 },
			},
		},
		// 蝙蝠：CSV id=36。「吸血。弃一张牌，对一名其它角色造成1点伤害。其可打出一张【闪】以抵消此伤害。」
		yomi_bianfu: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				// 代价：弃一张牌
				const discardResult = await player
					.chooseToDiscard({
						position: "he",
						selectCard: [1, 1],
						forced: true,
						prompt: "蝙蝠：弃置1张牌",
					})
					.forResult();
				if (!discardResult.bool) {
					game.log(player, "【未生效】蝙蝠 → 放弃了弃牌代价");
					return;
				}
				// 目标可打出一张【闪】抵消
				// 【G20 · 2026-11-04】chooseToRespond 的 respondTo 不能漏（与官方【杀】【闪】同口径）：
				//   content.ts:5716-5718 只有 event.parent.card 存在时才给 respond() 事件补 respondTo；
				//   本牌响应窗口挂在 useCard 的逐目标结算事件下，父事件没有 card，被【无懈可击】等取消
				//   respond 时链路会断，且 forResult() 可能返回 undefined。官方写法 standard.js:1372(杀)/1751(闪)。
				//   三件事一起补：① respondTo；② 统一 ?.bool 判空（undefined = 响应失败/被打断）；
				//   ③ 致死/护甲判据补 || target.hasSkill("gangzhi")（官方 :1346 / :1725 同为「无甲」）。
				const next = target.chooseToRespond();
				next.set("filterCard", (card, target2) => get.name(card) === "shan" && lib.filter.cardRespondable(card, target2));
				next.set("prompt", "蝙蝠：请打出一张【闪】，否则受到1点伤害");
				next.set("ai", card => (get.event().toRespond ? get.order(card) : -1));
				next.set("toRespond", 1 >= target.hp + (player.hasSkillTag("jueqing", false, target) || target.hasSkill("gangzhi") ? 0 : target.hujia) || get.damageEffect(target, player, target) < 0);
				next.set("respondTo", [player, event.card]);
				const result = await next.forResult();
				if (!result?.bool) {
					// 吸血（本项目自定义关键词）：造成伤害后为你回复**等量**体力 ——
					// 伤害因其他效果增减时，回复量随之变化（见《卡牌作业手册》「吸血」条）。
					const damageEvent = target.damage(1, player);
					await damageEvent;
					await player.recover(damageEvent.num || 1);
					game.log(player, "【已生效】蝙蝠 →", target, "未打出【闪】，受到", damageEvent.num || 1, "点伤害，你吸血", damageEvent.num || 1, "点");
				} else {
					game.log(player, "【未生效】蝙蝠 →", target, "打出【闪】抵消了伤害");
				}
			},
			ai: {
				order: 4.5,
				basic: { useful: 2.5, value: 5.5},
				tag: { damage: 1 },
				result: {
					// AI：只对敌方角色使用（造成伤害 + 自己吸血，对敌人是负收益）
					target(player, target) {
						return get.damageEffect(target, player, player);
					},
				},
			},
		},
		//   应对伤害：你弃一张牌，以视为你在之后对其使用一张无距离次数限制的普通【杀】。
		yomi_bingbao: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			yomiRespondFirst: "other", // 卡面顺序：应对非伤害 在前
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				return;
			},
			async yomiRespondOther(useEvent, player) {
				// ★「以」字规则：必须先弃得出 1 张牌（**手牌或装备区**），否则后续效果不生效
				if (!player.countCards("he")) {
					game.log(player, "【未生效】冰雹 → 手牌与装备区都没有牌可弃，后续效果不生效");
					return;
				}
				const cost = await player
					.chooseToDiscard({
						prompt: `冰雹：弃一张牌，使${get.translation(useEvent.card)}失效`,
						position: "he",
						selectCard: 1,
						forced: true,
					})
					.forResult();
				if (!cost.bool) {
					game.log(player, "【未生效】冰雹 → 放弃了弃牌代价，后续效果不生效");
					return;
				}
				respondNeutralize(useEvent, player);
				game.log(player, "【已生效】冰雹 → 令", useEvent.card, "失效");
				const source = useEvent.player;
				if (!source || !source.isAlive()) {
					game.log(player, "【未生效】冰雹 → 来源已阵亡，后续效果不生效");
					return;
				}
				// 那之后，若本回合是其的回合：至多再使用一张牌 + 受到1点伤害
				if (_status.currentPhase === source) {
					game.log(player, "【已生效】冰雹 →", source, "本回合至多再用一张牌，并受到 1 点伤害");
					source.storage.yomi_bingbao_allow = 1;
					source.addTempSkill("yomi_bingbao_limit", { player: "phaseUseEnd" });
					await source.damage(1, player);
				}
			},
			async yomiRespondDamage(useEvent, player) {
				const source = useEvent.player;
				if (!source || !source.isAlive()) {
					game.log(player, "【未生效】冰雹 → 来源已阵亡，后续效果不生效");
					return;
				}
				// ★「以」字规则：必须先弃得出 1 张牌（**手牌或装备区**），否则后续效果不生效
				if (!player.countCards("he")) {
					game.log(player, "【未生效】冰雹 → 手牌与装备区都没有牌可弃，后续效果不生效");
					return;
				}
				const cost = await player
					.chooseToDiscard({
						prompt: `冰雹：弃一张牌，以视为对${get.translation(source)}使用一张【杀】`,
						position: "he",
						selectCard: 1,
						forced: true,
					})
					.forResult();
				if (!cost.bool) {
					game.log(player, "【未生效】冰雹 → 放弃了弃牌代价，后续效果不生效");
					return;
				}
				// 「弃牌后」立即视为对触发者使用一张无距离次数限制的普通【杀】
				await player.useCard({ name: "sha" }, source).set("addCount", false);
				game.log(player, "【已生效】冰雹 → 视为对", source, "使用了一张【杀】（无视距离与次数）");
			},
			ai: {
				basic: { useful: 3.5, value: 8 },
				tag: { damage: 1, respond: 1 },
			},
		},
		yomi_dangtou_banghe: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "basic",
			enable: true,
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target !== player && player.inRange(target);
			},
			async content(event, trigger, player) {
				const target = event.target;
				// 统计目标本回合「使用过」与「打出过」的牌类型
				const typeSet = new Set();
				for (const evt of target.getHistory("useCard")) {
					if (evt.card) {
						typeSet.add(get.type(evt.card));
					}
				}
				for (const evt of target.getHistory("respond")) {
					if (evt.card) {
						typeSet.add(get.type(evt.card));
					}
				}
				const strong = typeSet.size >= 2;
				if (strong) {
					// 让这一张【杀】的伤害变为三倍（一次性加成，结算后自行移除）
					player.storage.yomi_dangtou_banghe_triple = true;
					game.log(player, "【已生效】当头棒喝 → 目标用过", typeSet.size, "种类型的牌，本次【杀】伤害三倍");
					player.addTempSkill("yomi_dangtou_banghe_buff", { player: "phaseUseEnd" });
				}
				// 视为使用一张普通【杀】；满足条件时改为「不计入次数」
				// （本体写法：在 useCard 事件上设 addCount = false，见 character/key/skill.js:263-266）
				if (!strong) {
					game.log(player, "【未生效】当头棒喝 → 目标本回合只用过", typeSet.size, "种类型的牌（<2），伤害不翻三倍");
				}
				const useEvent = player.useCard({ name: "sha" }, target);
				if (strong) {
					useEvent.addCount = false;
					game.log(useEvent.card, "不计入次数");
				}
				await useEvent;
				game.log(player, "【结算·当头棒喝】对", target, "的类型数", typeSet.size, "（三倍=" + (strong ? "是" : "否") + "）");
			},
			ai: {
				order: 5,
				basic: { useful: 3, value: 6.5},
				result: {
					// AI：视为对目标使用【杀】（条件满足时伤害三倍），只对敌方角色使用
					target(player, target) {
						return get.damageEffect(target, player, player);
					},
				},
			},
		},
		// 等价交换：CSV id=29，锦囊·应对。
		//   应对伤害：令此伤害减半(向下取整)，使你使用的下一张伤害牌具有吸血。
		//   应对非伤害：无事发生。
		yomi_dengjia_jiaohuan: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			yomiRespondFirst: "damage", // 卡面顺序：应对伤害 在前
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				return;
			},
			async yomiRespondDamage(useEvent, player) {
				// 【2026-11-01 · 回退「方案 A」】原方案在「减半后为 0」时把整张牌判为失效，
				//   等于**替玩家决定不出【闪】** —— 违反「不得影响玩家操作」红线（创作者要求回退）。
				//   现在恢复纯减半：所有人（含 AI）都照常获得【闪】的响应窗口。
				respondModifyDamage(player, useEvent, damage => {
					damage.num = Math.max(0, Math.floor(damage.num / 2));
				});
				respondGrantVampire(player);
				game.log(player, "【已生效】等价交换 → 该伤害减半，且", player, "下一张伤害牌获得吸血");
			},
			async yomiRespondOther(useEvent, player) {
				game.log(player, "【未生效】等价交换 → 应对的是非伤害牌，无事发生");
			},
			ai: {
				basic: { useful: 2.5, value: 5 },
				tag: { respond: 1 },
			},
		},
		yomi_fengyin: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			recastable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				// 代价：弃一张手牌
				const discardResult = await player
					.chooseToDiscard({
						position: "h",
						selectCard: [1, 1],
						forced: true,
						prompt: "风隐：弃置1张手牌",
					})
					.forResult();
				if (!discardResult.bool) {
					game.log(player, "【未生效】风隐 → 放弃了弃牌代价");
					return;
				}
				// 你与该角色各挂一个「跳过下个回合」标记
				player.addSkill("yomi_fengyin_skip");
				target.addSkill("yomi_fengyin_skip");
				game.log(player, "【已生效】风隐 → 你与", target, "各跳过下个回合");
			},
			ai: {
				value(card, player) {
					if (!player) {
						return 5;
					}
					// 基准 5；对方回合的收益越高（手牌多 / 血厚）越值，自己少一回合的代价固定不减
					const phase = _status.currentPhase;
					if (!phase || phase === player) {
						return 4;
					}
					const threat = phase.countCards("h") * 0.5 + phase.hp * 0.5;
					return Math.max(2, Math.min(9, 4 + threat * 0.4));
				},
				order: 4,
				basic: { useful: 2, value: 3.5 },
				result: {
					// AI：本牌会让「你与目标」都跳过下个回合，只对敌方角色使用才划算
					target(player, target) {
						return get.attitude(player, target) < 0 ? 1 : -1;
					},
				},
			},
		},
		// 光刃：CSV id=42。武器，攻击范围 4。「每个回合你使用的第一张属性伤害牌伤害+1。」
		yomi_guangren: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip1",
			distance: { attackFrom: -3 }, // 攻击范围 4 → -(4-1) = -3
			skills: ["yomi_guangren_skill"],
			// 【2026-10-26 · 只加 ai】武器：每回合首张属性伤害 +1：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 6},
			},
		},
		// 后发制人：CSV id=38，锦囊·奥秘。
		// 「奥秘：你成为其它角色【杀】的目标而非因其受到伤害后可以发动，
		//   视为你对其使用一张伤害+1，无次数距离限制、需要两张【闪】响应的【杀】。」
		yomi_houfa_zhiren: {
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
			// 暗置方式与「命苦啊」相同（见上面的说明）：不能直接使用，由 yomi_aomi_use 暗置
			async content(event, trigger, player) {
				// 占位：本卡不能被直接使用（enable: false），此处不产生任何结算
				return;
			},
			ai: {
				basic: { useful: 3.5, value: 7 },
				tag: { respond: 1, damage: 1 },
			},
		},
		// 彗星：CSV id=2（与 id=54 同效果、同 id，两张实体牌）。「使你的体力流失至0，对一名其它角色造成
		// 等同于流失值+1点伤害，其可弃置若干张牌，每弃置两张抵消1点伤害。（伤害上限为5）」
		yomi_huixing: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				const lose = player.hp; // 流失值 = 当前体力（把体力流失至 0）
				// 卡面：「本牌造成濒死时，优先结算对方的濒死」——
				// 做法：先用 player.nodying 压住**自己**的濒死结算（引擎的 dying 流程会检查该标记，
				// 见 content.ts:12450），让自己的体力归零但不立刻进入濒死；接着正常对目标造成伤害
				// （目标若濒死，按引擎默认流程结算）；最后再补触发自己的濒死。
				if (lose > 0) {
					// ⚠️ 必须 try/finally：`nodying` 是引擎的「不死」开关（content.ts 濒死流程会读它），
					//    一旦 loseHp 中途被打断/抛错而没删掉，这个角色会**永久免疫濒死**（隐形大 BUG）。
					player.nodying = true;
					try {
						await player.loseHp(lose);
					} finally {
						delete player.nodying;
					}
				}
				let num = Math.min(5, lose + 1);
				const yomiNumInit = num; // 【G1】纯观测：抵消前的伤害点数
				// 目标可弃置若干张牌，每两张抵消 1 点
				while (num > 0 && target.countCards("he") >= 2) {
					const result = await target
						.chooseToDiscard({
							position: "he",
							selectCard: [2, 2],
							prompt: `彗星：弃置2张牌以抵消1点伤害（剩余${num}点，可取消）`,
						})
						.forResult();
					if (!result.bool) {
						break;
					}
					num--;
				}
				if (num > 0) {
					await target.damage(num, player);
					game.log(player, "【已生效】彗星 → 体力流失", lose, "点，对", target, "造成", num, "点伤害（原", yomiNumInit, "点，被抵消", yomiNumInit - num, "点）");
				} else {
					game.log(player, "【未生效】彗星 → 体力流失", lose, "点，但", target, "弃牌把", yomiNumInit, "点伤害全部抵消");
				}
				// 对方的濒死已经结算完毕，这时才轮到自己进入濒死
				if (player.hp <= 0 && player.isAlive() && !player.isOut()) {
					await player.dying();
				}
			},
			ai: {
				value(card, player) {
					if (!player) {
						return 1.5;
					}
					if (player.hp >= 4) {
						return 7;
					}
					if (player.hp === 3) {
						return 6;
					}
					return 1.5;
				},
				// 代价极高（自己体力流失至 0）⇒ 判据 = 「这一下打得死敌方」。
				// 【创作者 2026-10-26 口径】**允许自杀式击杀**：只要能换掉敌方，自己进濒死也算值
				//   （与下方 result.target 用同一套判据，避免「order 有值但选目标那步取消」的抖动）。
				order(card, player) {
					if (!player) {
						return 1.5;
					}
					// 自残换大伤害：血量决定是收益还是自杀（沿用创作者此前的分档函数）
					if (player.hp >= 4) {
						return 7;
					}
					if (player.hp === 3) {
						return 6;
					}
					return 1.5;
				},
				basic: { useful: 2.5, value: 4 },
				tag: { damage: 1 },
				result: {
					// AI：本牌代价极高（自己体力流失至 0），只在「打得死对方」时才用。
					// 【创作者 2026-10-26 口径】允许**自杀式击杀**：能换掉敌方就换，不再要求手里有【桃】。
					target(player, target) {
						if (get.damageEffect(target, player, player) <= 0) {
							return -1;
						}
						const damage = Math.min(5, player.hp + 1);
						// 打不死就别拿命去换
						if (damage < target.hp + (target.hujia || 0)) {
							return -1;
						}
						return 1;
					},
				},
			},
		},
		yomi_huoyunche: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			cardnature: "fire", // 火属性牌
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			// 卡级 enable：只要有牌可弃就能使用（不再要求 ≥2 张）
			enable(card, player) {
				return player.countCards("he") > 0;
			},
			async content(event, trigger, player) {
				const target = event.target;
				// 代价：弃置至多 2 张牌（不足 2 张则把可弃的牌全部弃掉）
				const count = Math.min(2, player.countCards("he"));
				const discardResult = await player
					.chooseToDiscard({
						position: "he",
						selectCard: [count, count],
						forced: true,
						prompt: `火云车：请弃置${count}张牌`,
					})
					.forResult();
				if (!discardResult.bool) {
					game.log(player, "【未生效】火云车 → 放弃了弃牌代价");
					return;
				}
				// 目标打出一张【闪】可抵消这次火焰伤害
				const next = target.chooseToRespond();
				next.set("filterCard", (card, target2) => get.name(card) === "shan" && lib.filter.cardRespondable(card, target2));
				next.set("prompt", "火云车：请打出一张【闪】，否则受到2点火焰伤害");
				next.set("ai", card => (get.event().toRespond ? get.order(card) : -1));
				const toRespond = 2 >= target.hp + (player.hasSkillTag("jueqing", false, target) || target.hasSkill("gangzhi") ? 0 : target.hujia) || get.damageEffect(target, player, target, "fire") < 0;
				next.set("toRespond", toRespond);
				// 【G20】同蝙蝠：补 respondTo + ?.bool 判空（官方 standard.js:1751 / :1346 口径）
				next.set("respondTo", [player, event.card]);
				const result = await next.forResult();
				if (!result?.bool) {
					await target.damage(2, player, "fire");
					game.log(player, "【已生效】火云车 →", target, "未打出【闪】，受到 2 点火焰伤害");
				} else {
					game.log(player, "【未生效】火云车 →", target, "打出【闪】抵消了火焰伤害");
				}
			},
			ai: {
				order: 5,
				basic: { useful: 2.5, value: 5.5},
				tag: { damage: 1 },
				result: {
					// AI：只对敌方角色使用（造成 2 点火焰伤害对敌人是负收益）
					target(player, target) {
						return get.damageEffect(target, player, player, "fire");
					},
				},
			},
		},
		// 鸣沙陷阱：CSV id=34。限「你攻击范围内的一名其它角色」；X = 体力上限 × 1/4（向上取整）+ 护甲值；
		// 其可用任意张【杀】或【闪】响应，每张抵消 1 点。
		yomi_mingsha_xianjing: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			ai: {
				tag: { damage: 1 },
				// 数据：X = 体力上限/4（向上取整）+ 护甲，通常 2~3 点 ⇒ AI 应当主动使用
				order: 5.5,
				result: {
					// AI：只把敌方角色选为目标（伤害对敌人是负收益）
					target(player, target) {
						return get.damageEffect(target, player, player);
					},
				},
				basic: { useful: 2.5, value: 6},
			},
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget(card, player, target) {
				// 卡面限定：「你攻击范围内的一名其它角色」——不再用不加范围限制的 lib.filter.notMe
				return target !== player && player.inRange(target);
			},
			async content(event, trigger, player) {
				const target = event.target;
				// X 在结算时计算：体力上限的四分之一（向上取整）＋ 使用者当前护甲值。
				let num = Math.ceil(player.maxHp * 0.25 + player.hujia);
				if (num <= 0) {
					game.log(player, "【未生效】鸣沙陷阱 → X 计算为 0（体力上限/4 + 护甲）");
					return;
				}
				// 【2026-11-03 G1】开局先写「已生效 + X 值」，结算完再写「实际造成 / 全部抵消」
				game.log(player, "【已生效】鸣沙陷阱 → 目标", target, "，X =", num, "点");
				let msBlocked = 0;
				// 卡面：其可用**任意张**【杀】或【闪】打出以响应，**每张抵消 1 点伤害**。
				// 故逐张询问：每成功打出 1 张就扣掉 1 点；随时可停（chooseToRespond 可取消）。
				// chooseToRespond 写法仿本体【南蛮入侵】（standard.js:1325-1330）。
				while (num > 0) {
					const next = target.chooseToRespond();
					next.set("filterCard", (card, target2) => {
						const name = get.name(card);
						return (name === "sha" || name === "shan") && lib.filter.cardRespondable(card, target2);
					});
					next.set("prompt", `鸣沙陷阱：请打出一张【杀】或【闪】抵消1点伤害（剩余${num}点，可随时停止）`);
					next.set("ai", card => (get.event().toRespond ? get.order(card) : -1));
					next.set("toRespond", num >= target.hp + (player.hasSkillTag("jueqing", false, target) || target.hasSkill("gangzhi") ? 0 : target.hujia) || get.damageEffect(target, player, target) < 0);
					// 【G20】同蝙蝠：补 respondTo + ?.bool 判空（官方 standard.js:1751 / :1346 口径）
					next.set("respondTo", [player, event.card]);
					const result = await next.forResult();
					if (!result?.bool) {
						break;
					}
					msBlocked++;
					num--;
				}
				// 剩余未被抵消的伤害一次性结算
				if (num > 0) {
					await target.damage(num, player);
					game.log(player, "【已结算】鸣沙陷阱 → 目标打出", msBlocked, " 张抵消，实际造成", num, "点伤害");
				} else {
					game.log(player, "【未生效】鸣沙陷阱 → 目标打出", msBlocked, " 张，伤害被全部抵消");
				}
			},
		},
		// 魔能爆：CSV id=32。「弃掉你的所有手牌，每弃掉两张，对你选定的固定的一名其它角色造成1点伤害
		// （伤害上限为5），其可打出任意张牌响应以抵消等量伤害。」
		yomi_monengbao: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			selectTarget: 1,
			filterTarget: lib.filter.notMe,
			async content(event, trigger, player) {
				const target = event.target;
				const hand = player.getCards("h");
				if (hand.length) {
					await player.discard(hand);
				}
				// 每弃两张 1 点伤害，上限 5
				let num = Math.min(5, Math.floor(hand.length / 2));
				const yomiNumInit = num; // 【G1】纯观测
				if (num <= 0) {
					game.log(player, "【未生效】魔能爆 → 手牌", hand.length, "张不足 2 张，弃完也造不成伤害");
					return;
				}
				// 目标可打出任意张牌响应，每张抵消 1 点（写法仿【南蛮入侵】standard.js:1325-1330 与鸣沙陷阱）
				while (num > 0) {
					const next = target.chooseToRespond();
					next.set("filterCard", (card, target2) => lib.filter.cardRespondable(card, target2));
					next.set("prompt", `魔能爆：请打出一张牌抵消1点伤害（剩余${num}点，可随时停止）`);
					next.set("ai", card => (get.event().toRespond ? get.order(card) : -1));
					next.set("toRespond", num >= target.hp + (player.hasSkillTag("jueqing", false, target) || target.hasSkill("gangzhi") ? 0 : target.hujia) || get.damageEffect(target, player, target) < 0);
					// 【G20】同蝙蝠：补 respondTo + ?.bool 判空（官方 standard.js:1751 / :1346 口径）
					next.set("respondTo", [player, event.card]);
					const result = await next.forResult();
					if (!result?.bool) {
						break;
					}
					num--;
				}
				if (num > 0) {
					await target.damage(num, player);
					game.log(player, "【已生效】魔能爆 → 弃", hand.length, "张手牌，对", target, "造成", num, "点伤害（原", yomiNumInit, "点，被抵消", yomiNumInit - num, "点）");
				} else {
					game.log(player, "【未生效】魔能爆 → 弃", hand.length, "张手牌，", target, "把", yomiNumInit, "点伤害全部抵消");
				}
			},
			ai: {
				// 伤害 = floor(弃牌数 / 2)（上限 5）⇒ 手牌 < 2 张时是纯亏
				order: 4.5,
				basic: { useful: 2, value: 5},
				tag: { damage: 1 },
				result: {
					// AI：这是「弃光自己的手牌换伤害」的高代价牌，只对敌方角色使用
					target(player, target) {
						return get.damageEffect(target, player, player);
					},
				},
			},
		},
		// 泥浆铠甲：CSV id=35。弃 1 张牌，获得 1 点护甲（上限 5），本回合下一张【杀】伤害 +1；
		// 第二段：本回合中你的伤害牌被响应而未造成伤害时，额外 +1 护甲与伤害 +1（由 sub 子技能观察）。
		yomi_nijiang_kaijia: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			toself: true,
			selectTarget: -1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			// 卡级 enable：没有牌可弃时不可使用（本体【桃】同款写法，standard.js:577-579）
			enable(card, player) {
				return player.countCards("he") > 0;
			},
			async content(event, trigger, player) {
				// 代价：弃置一张牌（不可取消，故在 enable 里先保证有牌可弃）
				const discardResult = await player
					.chooseToDiscard({
						position: "he",
						selectCard: [1, 1],
						forced: true,
						prompt: "泥浆铠甲：请弃置1张牌",
					})
					.forResult();
				if (!discardResult.bool) {
					return;
				}
				// 卡面第二句（按用户澄清的设计意图）：判定「**发动本牌之前**，本回合中你是否有伤害牌
				// 被响应而未造成伤害」。依据：响应牌在其 useCard 事件上带 `respondTo: [原使用者, 原牌]`
				// （content.ts:5717），故在本回合历史里找「respondTo[0] 是我、且原牌带伤害标签」的记录。
				// 有 → 本次额外再获得 1 点护甲与伤害 +1（合计 2 点护甲、伤害 +2）；无 → 只有基础 1 点。
				const responded = game.getGlobalHistory("useCard").some(evt => {
					return (
						Array.isArray(evt.respondTo) &&
						evt.respondTo[0] === player &&
						!!evt.respondTo[1] &&
						!!get.tag(evt.respondTo[1], "damage")
					);
				});
				const gain = responded ? 2 : 1;
				if (responded) {
					game.log(player, "【已生效】泥浆铠甲 → 本回合已有伤害牌被响应，走额外档（护甲与伤害各 +2）");
				}
				// 护甲 gain 点；第三参 true 即上限 5（player.js:9204-9212）
				await player.changeHujia(gain, null, true);
				game.log(player, "【已生效】泥浆铠甲 → 获得", gain, "点护甲，本回合下一张【杀】伤害 +" + gain);
				// 本回合内下一张【杀】伤害 +gain：辅助技能 yomi_nijiang_kaijia_buff（到本回合结束阶段开始前失效）。
				if (!player.hasSkill("yomi_nijiang_kaijia_buff")) {
					player.storage.yomi_nijiang_kaijia_bonus = 0;
				}
				player.storage.yomi_nijiang_kaijia_bonus = (player.storage.yomi_nijiang_kaijia_bonus || 0) + gain;
				player.addTempSkill("yomi_nijiang_kaijia_buff", { player: "phaseJieshuBegin" });
			},
			ai: {
				order: 7,
				basic: { useful: 2.5, value: 5.5 },
				tag: { gain: 1 },
			},
		},
		// 泡沫幻影：CSV id=27，锦囊·应对。
		//   应对伤害：令此伤害减半(向下取整)，你可以将座次调整到任意其它两名角色之间。
		//   应对非伤害：无事发生。
		yomi_paomo_huanying: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			yomiRespondFirst: "damage", // 卡面顺序：应对伤害 在前
			enable: false,
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				return;
			},
			async yomiRespondDamage(useEvent, player) {
				// 【2026-11-01 · 回退「方案 A」】原方案在「减半后为 0」时把整张牌判为失效，
				//   等于**替玩家决定不出【闪】** —— 违反「不得影响玩家操作」红线（创作者要求回退）。
				//   现在恢复纯减半：所有人（含 AI）都照常获得【闪】的响应窗口。
				respondModifyDamage(player, useEvent, damage => {
					damage.num = Math.max(0, Math.floor(damage.num / 2));
				});
				game.log(player, "【已生效】泡沫幻影 → 该伤害减半（向下取整）");
				// ② 你可以将座次调整到任意其它两名角色之间（选一名角色，坐到他与其下家之间）
				if (game.filterPlayer(c => c !== player && c.isAlive()).length < 2) {
					return;
				}
				const result = await player
					.chooseTarget({
						prompt: "泡沫幻影：是否调整座次？（你将坐到所选角色与其下家之间）",
						filterTarget: (card, p, t) => t !== p && t.isAlive(),
						selectTarget: 1,
					})
					.forResult();
				if (result.bool && result.targets && result.targets.length) {
					moveSeatAfter(player, result.targets[0]);
					game.log(player, "【已生效】泡沫幻影 → 座次已调整到", result.targets[0], "与其下家之间");
				}
			},
			async yomiRespondOther(useEvent, player) {
				game.log(player, "【未生效】泡沫幻影 → 应对的是非伤害牌，无事发生");
			},
			ai: {
				basic: { useful: 2.5, value: 5 },
				tag: { respond: 1 },
			},
		},
		yomi_reshen: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【2026-11-01 · 创作者要求】本牌**只能在窗口中使用**，不应在出牌阶段「正常时候」亮起。
			//   旧写法用 enable 读 storage 痕迹 ⇒ 痕迹一直留在身上，整段出牌阶段都会亮。
			//   改为 enable: false（与【生日蛋糕】同款），由观察者 `yomi_reshen_watch` 在窗口里主动询问。
			enable: false,
			// 【V0.13.3 · 目标改法统一】由 `notarget: true` 改为「只对自己」。
			//   本牌效果只作用于使用者自己（下一张伤害牌伤害翻倍），无对外目标。
			//   改用 `selectTarget: 1` + 「只选自己」：不弹选目标窗、语义直白。
			//   ⚠️ 不能删目标声明后留空：零目标且无 `notarget` 时引擎跳过整张牌结算
			//      （content.ts:10329），那会让这张牌"点了没反应"。
			toself: true,
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				const ratio = player.storage.yomi_reshen_ratio || 2;
				delete player.storage.yomi_reshen;
				delete player.storage.yomi_reshen_ratio;
				player.addTempSkill("yomi_reshen_buff", { player: "phaseJieshuBegin" });
				player.storage.yomi_reshen_buff = ratio;
				game.log(player, "【已生效】热身 → 令本回合下一张伤害牌的伤害", "#y变为" + ratio + "倍");
			},
			ai: {
				order: 8,
				basic: { useful: 3.5, value: 6 },
				tag: { gain: 1 },
			},
		},
		yomi_shengri_danggao: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			toself: true,
			selectTarget: -1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			// ★「只能在准备阶段使用」的实现：引擎**只在出牌阶段提供用牌窗口**，准备阶段没有入口，
			//   所以这里 `enable: false` 禁止主动使用；改由全局技能 `yomi_shengri_danggao_use`
			//   在你的准备阶段开始时**主动询问**是否使用这张牌（方案与「奥秘」一致）。
			enable: false,
			async content(event, trigger, player) {
				// 代价：弃一张其它手牌
				const discardResult = await player
					.chooseToDiscard({
						position: "h",
						selectCard: [1, 1],
						forced: true,
						prompt: "生日蛋糕：弃置1张其它手牌",
					})
					.forResult();
				if (!discardResult.bool) {
					return;
				}
				const judges = player.getCards("j");
				if (!judges.length) {
					game.log(player, "【未生效】生日蛋糕 → 判定区没有牌，效果无事可做");
					return;
				}
				// 第一步：选择任意张判定区的牌弃置
				const discardCards = await player
					.chooseCardButton(judges, "生日蛋糕：选择要弃置的判定牌（可取消）", [0, judges.length])
					.forResult();
				if (discardCards.bool && discardCards.links && discardCards.links.length) {
					await player.discard(discardCards.links);
					game.log(player, "【已生效】生日蛋糕 → 弃置了", discardCards.links.length, "张判定牌");
				}
				// 第二步：再选任意张判定区的牌，使其立即额外判定一次（牌不会因此离开判定区）
				const rest = player.getCards("j");
				if (!rest.length) {
					return;
				}
				const judgeCards = await player
					.chooseCardButton(rest, "生日蛋糕：选择要立即额外判定的牌（可取消）", [0, rest.length])
					.forResult();
				if (!judgeCards.bool || !judgeCards.links || !judgeCards.links.length) {
					return;
				}
				for (const card of judgeCards.links) {
					const cardName = card.name;
					const cardInfo = lib.card[cardName];
					if (!cardInfo || !cardInfo.effect) {
						continue;
					}
					game.log(player, "【已生效】生日蛋糕 → 对", card, "进行了一次额外判定");
					// ① 判定：与引擎 phaseJudge 一致
					let result;
					if (cardInfo.judge) {
						result = await player.judge(card).set("type", "phase").forResult();
					} else {
						result = { bool: false };
					}
					// ② 复刻该牌判定成功/失败的后续效果
					const next = game.createEvent(cardName);
					next.setContent(cardInfo.effect);
					next._result = result;
					next.card = card;
					next.cards = [card];
					next.player = player;
					await next;
					// ③ 不调用 player.lose(card)：这张牌仍然留在判定区
				}
			},
			ai: {
				order: 3,
				basic: { useful: 2.5, value: 5 },
			},
		},
		// 隼鳞：CSV id=41。防具。「你装备此牌后造成的第一次伤害类型会被记录（基本、锦囊、技能、其它）。
		// · 你受到的与记录相同的伤害类型伤害翻倍。· 你受到的与记录不同的伤害类型伤害减半（向下取整）。无记录时上述效果不生效。」
		yomi_sunlin: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip2",
			skills: ["yomi_sunlin_skill"],
			// 【2026-10-26 · 只加 ai】防具：记录你造成的伤害类型：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 5},
			},
		},
		// 贪婪：CSV id=37。「在本回合中，使你之后使用的牌均具有吸血。」
		yomi_tanlan: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			toself: true,
			// 【V0.13.3 · 目标改法统一】原为 `selectTarget: -1`（全体语义）配
			//   `filterTarget: t === player`：功能等价，但 `-1` 会弹"选择目标"窗、
			//   且易被误读成多目标牌。卡面是「对自己使用」⇒ `selectTarget: 1` + 只选自己。
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				player.addTempSkill("yomi_tanlan_buff", { player: "phaseJieshuBegin" });
				game.log(player, "【已生效】贪婪 → 本回合你之后使用的牌均具有吸血");
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				order: 7,
				result: { player: 1 },
				basic: { useful: 3, value: 6.5},
			},
		},
		yomi_weizao_zhangdan: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: false, // 只能通过观察者技能在「有角色回复体力时」触发，不能主动使用
			// 【2026-10-26 架构调整】效果从观察者搬进卡 content：
			//   只有 content 里的东西才会被【无懈可击】挡住 —— 无懈走 `neutralize()` → `finish()`
			//   （gameEvent.ts:692-712），卡的 content 事件根本不会创建 ⇒ 回复照常。
			//   旧实现是「观察者里直接触发效果 + 把这牌 discard 掉」，既不吃无懈、战报也显示「弃置」而非「使用」。
			async content(event, trigger, player) {
				const win = player.storage.yomi_weizao_zhangdan_window;
				if (!win || !win.target) {
					game.log(player, "【未生效】伪造账单 → 缺少窗口信息，效果跳过");
					return;
				}
				delete player.storage.yomi_weizao_zhangdan_window; // 一次性消费
				const target = win.target;
				const num = win.num;
				const origin = win.origin;
				if (!target || !(num > 0)) {
					game.log(player, "【未生效】伪造账单 → 窗口数值无效（目标缺失或回复量为 0）");
					return;
				}
				// 代价：本牌已离开手牌（在处理区），还要再弃等量张
				if (player.countCards("he") < num) {
					game.log(player, "【未生效】伪造账单 → 手牌+装备不足", num, "张，付不起代价");
					return;
				}
				const discardResult = await player
					.chooseToDiscard({
						position: "he",
						selectCard: [num, num],
						forced: true,
						prompt: `伪造账单：弃置${num}张牌`,
					})
					.forResult();
				if (!discardResult.bool) {
					return;
				}
				// 撤销这次回复（recoverBegin 的源事件），并令其流失等量体力
				if (origin) {
					origin.cancel();
						game.log(player, "【已生效】伪造账单 → 已撤销", target, "的这次回复（", num, "点）");
				}
				await target.loseHp(num);
				game.log(player, "【已生效】伪造账单 →", target, "改为流失", num, "点体力");
			},
			ai: {
				basic: { useful: 3.5, value: 7 },
				tag: { respond: 1 },
			},
		},
		// 吓退：CSV id=45，锦囊·应对（本包【应对】子系统的**原型卡**，用于验证整套机制）。
		//   应对伤害：令此伤害减半(向下取整)，然后你可令来源的装备区内的一张牌弃置。
		//   应对非伤害：无事发生。
		yomi_xiadui: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			yomi_respond: true,
			// 卡面**第一个**应对是哪个分支（决定分支动画展示持有者还是触发者）：
			//   "damage" = 应对伤害写在前；"other" = 应对非伤害写在前
			yomiRespondFirst: "damage",
			enable: false, // 不能直接使用；暗置由全局技能 yomi_respond_use 完成
			toself: true,
			// 【V0.13.3 · 目标改法统一】selectTarget: -1（全体语义）→ 1（只对自己）。
			//   应对的公共虚拟卡：效果只作用于持有者本人，暗置由 yomi_respond_use 完成。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 占位（enable: false，本卡不会被直接使用）
				return;
			},
			// ── 应对【伤害类牌】：由 yomi_respond_watch 在 useCardToTargeted 时调用 ──
			async yomiRespondDamage(useEvent, player) {
				// 【2026-11-01 · 回退「方案 A」】原方案在「减半后为 0」时把整张牌判为失效，
				//   等于**替玩家决定不出【闪】** —— 违反「不得影响玩家操作」红线（创作者要求回退）。
				//   现在恢复纯减半：所有人（含 AI）都照常获得【闪】的响应窗口。
				respondModifyDamage(player, useEvent, damage => {
					damage.num = Math.max(0, Math.floor(damage.num / 2));
				});
				game.log(player, "【已生效】吓退 → 该伤害减半（向下取整）");
				// ② 然后你可令来源弃置装备区内的一张牌
				const source = useEvent.player;
				if (!source || !source.isAlive() || !source.countCards("e")) {
					game.log(player, "【未生效】吓退 → 来源已阵亡或装备区为空，没有牌可弃");
					return;
				}
				const bool = await player.chooseBool(`吓退：是否令${get.translation(source)}弃置装备区内的一张牌？`).forResult();
				if (!bool.bool) {
					return;
				}
				game.log(player, "【已生效】吓退 → 令", source, "弃置装备区内的一张牌");
				await player.discardPlayerCard({ target: source, position: "e", forced: true });
			},
			// ── 应对【非伤害类牌】：无事发生 ──
			async yomiRespondOther(useEvent, player) {
				game.log(player, "【未生效】吓退 → 应对的是非伤害牌，无事发生");
			},
			ai: {
				basic: { useful: 2.5, value: 5.5 },
				tag: { respond: 1 },
			},
		},
		yomi_zheshe: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			// 【V0.13.3 · 目标改法统一】由 `notarget: true` 改为「只对自己」。
			//   卡面效果全部作用于使用者自身（展示自己手牌、给自己加伤害/酒），
			//   按本项目规范统一写成 `selectTarget: 1` + 「只选自己」：语义直白、不弹选目标窗。
			//   ⚠️ 不能直接删掉目标声明：零目标且无 `notarget` 时，引擎会跳过整张牌的结算
			//      （content.ts:10329 `if (targets.length == 0 && !info.notarget) return;`）。
			toself: true,
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target === player;
			},
			// 【2026-10-27 平衡调整（创作者要求）】「使用本牌**并弃置一张牌**」——
			//   代价是必付的 1 张，所以卡级 enable 要求至少 1 张可弃的牌（手册 §7.1「以」字规则）。
			enable(card, player) {
				// 【v0.20.2 · #10】本牌自身也在 countCards("he") 里，必须扣除：
				//   仅 1 张且无装备时打出后无牌可弃 ⇒ 白用；`> 1` 即「另有一张可弃」。
				return player.countCards("he") > 1;
			},
			async content(event, trigger, player) {
				// ① 先付代价：弃置一张牌（必发，不可跳过）
				const discarded = await player
					.chooseToDiscard("he", "折射：请弃置一张牌", 1, true)
					.set("prompt2", "弃置一张牌后才能开始展示")
					.forResult();
				if (!discarded || !discarded.bool || !(discarded.cards || []).length) {
					return;
				}
				// ② 六类结果容器：先全部收集（含展示），最后才结算 —— 对应卡面「效果在全部展示完后触发」
				const picked = { damage: [], respond: [], single: [], multi: [], delay: [], equip: [] };
				// 每张手牌至多被本牌展示一次
				const shown = [];
				// —— 第一轮：依次为每一类挑出手牌并展示 ——
				const rounds = [
					{ key: "damage", name: "伤害牌", filter: card => get.is.damageCard(card) },
					{ key: "respond", name: "响应牌", filter: card => get.name(card) === "shan" },
					{ key: "single", name: "单目标牌", filter: card => zhesheTargetRange(card)[1] === 1 },
					{ key: "multi", name: "多目标牌", filter: card => zhesheTargetRange(card)[1] !== 1 },
					{ key: "delay", name: "延时锦囊牌", filter: card => get.type(card) === "delay" },
					{ key: "equip", name: "装备牌", filter: card => get.type(card) === "equip" },
				];
				for (const round of rounds) {
					const has = player.countCards("h", card => !shown.includes(card) && round.filter(card)) > 0;
					if (!has) {
						continue;
					}
					const result = await player
						.chooseCard({
							prompt: `折射：可展示一张${round.name}手牌以获得对应效果`,
							position: "h",
							selectCard: [1, 1],
							filterCard: card => !shown.includes(card) && round.filter(card),
						})
						.forResult();
					if (!result.bool || !result.cards || !result.cards.length) {
						continue;
					}
					const card = result.cards[0];
					shown.push(card);
					picked[round.key].push(card);
				}
				// 统一展示（卡面：「展示符合下列要求的手牌」）
				if (shown.length) {
					await player.showCards(shown, `${get.translation(player)}发动【折射】展示的手牌`);
				}
				// —— 第二轮：全部展示完后，才逐条触发效果 ——
				// 【2026-11-03 G1】六条分支**逐条**输出「已生效/未生效 + 具体结果」，末尾再汇总一行【结算·折射】。
				//   原来只有"额外结算"有日志 ⇒ 六分支里五支是否真的生效完全无法判定。
				let zsApplied = 0;
				// ·伤害牌：从弃牌堆中获得一张【杀】
				if (picked.damage.length) {
					const zsSha = await zhesheGainFromDiscard(player, "sha", "折射：从弃牌堆中获得一张【杀】");
					if (zsSha) {
						zsApplied++;
						game.log(player, "【已生效】折射·伤害牌 → 从弃牌堆获得", zsSha, "（【杀】）");
					} else {
						game.log(player, "【未生效】折射·伤害牌 → 弃牌堆没有【杀】可拿");
					}
				}
				// ·响应牌：从弃牌堆中获得一张【闪】
				if (picked.respond.length) {
					const zsShan = await zhesheGainFromDiscard(player, "shan", "折射：从弃牌堆中获得一张【闪】");
					if (zsShan) {
						zsApplied++;
						game.log(player, "【已生效】折射·响应牌 → 从弃牌堆获得", zsShan, "（【闪】）");
					} else {
						game.log(player, "【未生效】折射·响应牌 → 弃牌堆没有【闪】可拿");
					}
				}
				// ·单目标牌：进入【酒】的状态（不可叠加）
				if (picked.single.length) {
					if (!player.storage.jiu) {
						player.storage.jiu = 1;
						player.addSkill("jiu");
						zsApplied++;
						game.log(player, "【已生效】折射·单目标牌 → 进入【酒】状态");
					} else {
						game.log(player, "【未生效】折射·单目标牌 → 已处于【酒】状态（不可叠加）");
					}
				}
				// ·多目标牌：你回复1点体力
				if (picked.multi.length) {
					await player.recover(1);
					zsApplied++;
					game.log(player, "【已生效】折射·多目标牌 → 回复 1 点体力");
				}
				// ·延时锦囊牌：摸一张牌
				if (picked.delay.length) {
					await player.draw(1);
					zsApplied++;
					game.log(player, "【已生效】折射·延时锦囊牌 → 摸 1 张牌");
				}
				// ·装备牌：你的下一张牌额外结算一次
				if (picked.equip.length) {
					player.addTempSkill("yomi_zheshe_extra", { player: "phaseJieshuBegin" });
					zsApplied++;
					game.log(player, "【已生效】折射·装备牌 → 下一张牌额外结算一次");
				}
				// 汇总（G1：一行就能判定这次结算到底有没有效果）
				game.log(player, "【结算·折射】展示", shown.length, "张手牌，生效", zsApplied, "条", zsApplied ? "" : "（本次无任何效果落地）");
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				// 折射：一次最多六类收益（弃牌堆取杀/闪、酒、回血、摸牌、下一张牌额外结算）
				order: 5.5,
				result: { player: 1 },
				basic: { useful: 2.5, value: 6},
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_rock_kingdom_world": "洛克王国世界",
		yomi_antuixi1: "暗突袭（弃1张）",
		yomi_antuixi1_info:
			"吸血。应对：当其他角色以你为唯一目标使用牌时翻开。应对非伤害：你弃一张手牌，以视为你对来源使用一张伤害+1、需要两张【闪】响应、无距离次数限制的普通【杀】。应对伤害：你弃一张手牌，以视为你对来源使用一张无距离次数限制的普通【杀】。",
		yomi_antuixi2: "暗突袭（弃2张）",
		yomi_antuixi2_info:
			"吸血。应对：当其他角色以你为唯一目标使用牌时翻开。应对非伤害：你弃两张手牌，以视为你对来源使用一张伤害+1、需要两张【闪】响应、无距离次数限制的普通【杀】。应对伤害：你弃两张手牌，以视为你对来源使用一张无距离次数限制的普通【杀】。",
		yomi_bianfu: "蝙蝠",
		yomi_bianfu_info: "出牌阶段，对一名其他角色使用。你弃置1张牌，对其造成1点伤害并回复等量体力（吸血）；其可以打出一张【闪】抵消此伤害。",
		yomi_bingbao: "冰雹",
		yomi_bingbao_info:
			"应对：当其他角色以你为唯一目标使用牌时翻开。应对非伤害：你弃一张牌，以使之失效。那之后，若本回合是其的回合，令其在本回合内至多再使用一张牌并受到1点伤害。应对伤害：你弃一张牌，以视为你在之后对其使用一张无距离次数限制的普通【杀】。",
		yomi_dangtou_banghe: "当头棒喝",
		yomi_dangtou_banghe_info:
			"出牌阶段，对攻击范围内的一名其他角色使用。视为你对其使用一张计入次数的普通【杀】；若其本回合已使用或打出过两种或以上不同类型的牌（基本、锦囊、装备），此【杀】不计入次数且伤害变为三倍。",
		yomi_dengjia_jiaohuan: "等价交换",
		yomi_dengjia_jiaohuan_info:
			"应对：当其他角色以你为唯一目标使用牌时翻开。应对伤害：令此伤害减半（向下取整），使你使用的下一张伤害牌具有吸血。应对非伤害：无事发生。",
		yomi_fengyin: "风隐",
		yomi_fengyin_info: "重铸。出牌阶段，对一名其他角色使用。你弃置1张手牌，然后你与该角色跳过各自的下一个回合。",
		yomi_guangren: "光刃",
		yomi_guangren_info: "攻击范围4。每个回合你使用的第一张属性伤害牌伤害+1。",
		yomi_houfa_zhiren: "后发制人",
		yomi_houfa_zhiren_info:
			"奥秘：当你成为其他角色【杀】的目标、且那张【杀】结算完毕后，强制发动。视为你对其使用一张伤害+1、无距离与次数限制、需要连续打出两张【闪】才能抵消的普通【杀】。",
		yomi_huixing: "彗星",
		yomi_huixing_info:
			"出牌阶段，对一名其他角色使用。你失去全部体力，然后对其造成等同于失去值+1的伤害（至多5点）；其可以弃置任意张牌，每弃置2张抵消1点伤害。",
		yomi_huoyunche: "火云车",
		yomi_huoyunche_info:
			"出牌阶段，对一名其他角色使用。你弃置2张牌（不足2张则全部弃置），对其造成2点火焰伤害；其可以打出一张【闪】抵消此伤害。",

		// 隼鳞记录类型的中文名（game.log 用）
		yomi_mingsha_xianjing: "鸣沙陷阱",
		yomi_mingsha_xianjing_info:
			"出牌阶段，对你攻击范围内的一名其他角色使用。令X为你体力上限的四分之一（向上取整）加你的护甲值；该角色可打出任意张【杀】或【闪】响应，每张抵消1点伤害，最后受到剩余点数的伤害。",
		yomi_monengbao: "魔能爆",
		yomi_monengbao_info:
			"出牌阶段，对一名其他角色使用。你弃置所有手牌，每弃置两张对其造成1点伤害（至多5点）；其可以使用或打出任意张牌响应，每张抵消1点伤害。",
		yomi_nijiang_kaijia: "泥浆铠甲",
		yomi_nijiang_kaijia_info:
			"出牌阶段，对自己使用。你弃置1张牌，获得1点护甲（上限5点），本回合你使用的下一张【杀】伤害+1；若发动本牌之前，本回合已有你的伤害牌被响应而未造成伤害，则改为获得2点护甲且伤害+2。",
		yomi_paomo_huanying: "泡沫幻影",
		yomi_paomo_huanying_info:
			"应对：当其他角色以你为唯一目标使用牌时翻开。应对伤害：令此伤害减半（向下取整），你可以将座次调整到任意其它两名角色之间。应对非伤害：无事发生。",
		yomi_reshen: "热身",
		yomi_reshen_info:
			"你的牌被响应而未造成伤害时可以使用本牌，令你本回合下一张伤害牌的伤害翻倍。若响应牌为【无懈可击】，改为伤害变为三倍。",
		yomi_shengri_danggao: "生日蛋糕",
		yomi_shengri_danggao_info:
			"准备阶段开始时，你可以弃置1张其它手牌来使用本牌。你可以弃置你判定区内的任意张牌，并可使你判定区内的任意张牌立即额外进行一次判定（该判定不会使这些牌离开判定区）。",
		yomi_sunlin: "隼鳞",
		yomi_sunlin_info:
			"防具。你装备此牌后造成的第一次伤害类型会被记录（基本、锦囊、技能、其它）；你受到的与记录相同类型的伤害翻倍，不同类型的伤害减半（向下取整）。无记录时上述效果不生效。",
		yomi_tanlan: "贪婪",
		yomi_tanlan_info: "出牌阶段，对自己使用。本回合内你使用的牌造成的伤害，均会为你回复等量体力。",
		yomi_weizao_zhangdan: "伪造账单",
		yomi_weizao_zhangdan_info:
			"有角色回复体力时可以使用。你弃置与其回复量等量的牌，以撤销其本次回复，并令其流失等量体力。",
		yomi_xiadui: "吓退",
		yomi_xiadui_info:
			"应对：当其他角色以你为唯一目标使用牌时翻开。应对伤害：令此伤害减半（向下取整），然后你可以令来源弃置装备区内的一张牌。应对非伤害：无事发生。",
		yomi_zheshe: "折射",
		yomi_zheshe_info:
			"出牌阶段，你可以使用本牌并弃置一张牌，然后依次可展示符合下列要求的手牌，并获得对应效果（每张手牌至多为本牌效果展示一次；效果在全部展示完后触发）：伤害牌，从弃牌堆中获得一张【杀】；响应牌，从弃牌堆中获得一张【闪】；单目标牌，进入【酒】的状态（不可叠加）；多目标牌，你回复1点体力；延时锦囊牌，摸一张牌；装备牌，你的下一张牌额外结算一次。",
	},
	list: [
		["diamond", 13, "yomi_antuixi1"], // 方块 13（轮转第 26 位；CSV id=43）
		["spade", 1, "yomi_antuixi2"], // 黑桃 A(1)（轮转第 27 位；CSV id=44）
		["heart", 13, "yomi_bianfu"], // 红桃 K(13)（无色卡轮转全局第 13 位）
		["club", 11, "yomi_bingbao"], // 梅花 11（轮转第 24 位；CSV id=28）
		["heart", 9, "yomi_dangtou_banghe"], // 红桃 9（无色卡轮转全局第 9 位）
		["heart", 12, "yomi_dengjia_jiaohuan"], // 红桃 12（轮转第 25 位；CSV id=29）
		["diamond", 10, "yomi_fengyin"], // 方块 10（无色卡轮转全局第 10 位）
		["heart", 4, "yomi_guangren"], // 红桃 4（无色卡轮转全局第 17 位）
		["heart", 8, "yomi_houfa_zhiren"], // 红桃 8（无色卡轮转全局第 21 位）
		["diamond", 6, "yomi_huixing"], // 方块 6（无色卡轮转全局第 6 位，CSV id=2）
		// ⚠️ 2026-10-30 创作者要求：彗星**只保留一张**实体牌（原 CSV id=54 的黑桃 6 那张已删除）。
		//    注意：删除的是 list 中间项，**其后的条目下标整体 -1**。
		//    若玩家曾对本包这 13 张（huoyunche 之后到 zheshe）用过「单卡禁用」，下标会错位，
		//    需在游戏设置里重新勾选一次（一次性影响，之后不再变）。
		["club", 4, "yomi_huoyunche"], // 梅花 4（无色卡轮转全局第 4 位，第一批）
		["diamond", 2, "yomi_mingsha_xianjing"], // 方块 2（无色卡轮转全局第 2 位，第一批）
		["club", 12, "yomi_monengbao"], // 梅花 Q(12)（无色卡轮转全局第 12 位）
		["spade", 3, "yomi_nijiang_kaijia"], // 黑桃 3（无色卡轮转全局第 3 位，第一批）
		["spade", 10, "yomi_paomo_huanying"], // 黑桃 10（轮转第 23 位；CSV id=27）
		["spade", 9, "yomi_reshen"], // 黑桃 9（轮转分配）
		["diamond", 5, "yomi_shengri_danggao"], // 方块 5（无色卡轮转全局第 18 位）
		["club", 3, "yomi_sunlin"], // 梅花 3（无色卡轮转全局第 16 位）
		["diamond", 1, "yomi_tanlan"], // 方块 A(1)（无色卡轮转全局第 14 位）
		["spade", 2, "yomi_weizao_zhangdan"], // 黑桃 2（无色卡轮转全局第 15 位）
		["diamond", 9, "yomi_xiadui"], // 方块 9（无色卡轮转全局第 22 位；CSV id=45 吓退）
		["club", 10, "yomi_zheshe"], // 梅花 10（CSV 无色 → 轮转分配，本批第 9 位，CSV id=47）
	],
};
