// @ts-nocheck
/**
 * 自制游戏卡 · 顾名思义（包名 `yomi_pack_name_imply`，代号 6）
 * 图库关键词：（顾名思义·不搜索，按名称作画）
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
import { yomi_youkaEnsureGhost, yomi_youkaGhost } from "./yomi_pack_sanguo.js";

export const type = "card";

export default {
	name: "yomi_pack_name_imply",
	card: {
		// 还魂仙药：CSV id=1。「重铸。若你的当前体力上限低于武将初始体力上限，则使其变回初始体力上限。」
		// ⚠️ 实现偏差：引擎的「重铸」只做「弃置该牌 + 摸一张牌」，**不经过 content**，
		//     因此本实现让它同时可以正常使用（出牌阶段对自己使用）来触发上限复原效果。
		yomi_huanhunxianyao: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			recastable: true, // 可在手牌区重铸（library/index.js:10969）
			toself: true,
			// 【V0.13.3 · 目标改法统一】原为 `selectTarget: -1` + `filterTarget: t === player`
			//   —— 功能上等价，但 `-1` 是「全体」语义，会令引擎弹出"选择目标"界面（只有自己可选），
			//   且容易被误读成多目标牌（影响无懈与 AI 判定）。
			//   改为 `selectTarget: 1` + 「只选自己」：不弹选目标窗、语义直白。
			//   卡面写「对自己使用」，故目标恒为自己。
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 初始体力上限 = 该武将定义里的第 3 项（lib.character[name][2]）
				const name = player.name1 || player.name;
				const info = lib.character[name];
				const initHp = info ? info[2] : player.maxHp;
				if (typeof initHp === "number" && player.maxHp < initHp) {
					const yomiGain = initHp - player.maxHp; // 【G1】纯观测
					await player.gainMaxHp(yomiGain);
					game.log(player, "【已生效】还魂仙药 → 体力上限 +", yomiGain, "（现", player.maxHp, "/", initHp, "）");
				} else {
					game.log(player, "【未生效】还魂仙药 → 体力上限已达武将初始上限，无可恢复");
				}
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				order(card, player) {
					if (!player) {
						return 0;
					}
					// 只有「当前体力上限 < 武将初始上限」时才算真收益（否则纯亏一张牌）
					const info = lib.character[player.name1 || player.name];
					const initHp = info ? info[2] : player.maxHp;
					return typeof initHp === "number" && player.maxHp < initHp ? 4.5 : 0;
				},
				result: { player: 1 },
				basic: {
					useful: 2.5,
					value(card, player) {
						if (!player) {
							return 1.5;
						}
						const info = lib.character[player.name1 || player.name];
						const initHp = info ? info[2] : player.maxHp;
						// 条件不满足 => 低值，让引擎内建重铸技能 _recasting 主动挑它重铸（人类玩家仍可自行使用 / 重铸）
						return typeof initHp === "number" && player.maxHp < initHp ? 4.5 : 1.5;
					},
				},
			},
		},
		yomi_huanma_fengbo: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【2026-11-03 G10】场上没有任何坐骑（equip3 = +1 马 / equip4 = -1 马）时**不可使用**。
			//   原来写 `enable: true` ⇒ AI 手里有牌就打：G1 日志实测 空打 169 次 vs 真正重铸 12 次（**93% 空打**）。
			//   ⚠️ 判据必须放在 enable 层，而不是只放进 ai.order —— 强制入场（`?yomiForceCard=`）会把
			//      `ai.order` 临时顶成 99，只有 enable 这道门在"必打验收"里仍然有效（否则空打率测不出来）。
			enable(card, player) {
				return game.hasPlayer(current => {
					// ⚠️ 必须显式判 `isAlive()`：`game.hasPlayer` 只过滤 `isOut()`（= 已离场），
					//   **已阵亡但仍留在 game.players 里的角色不会@被滤掉**（game/index.js:10226-10228），
					//   而阵亡者的装备区可能还挂着坐骑 ⇒ 会误判"场上有马"，实测制造 21.4% 残余空打。
					if (!current || !current.isAlive()) {
						return false;
					}
					return (
						current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						}) > 0
					);
				});
			},
			recastable: true,
			selectTarget: -1,
			filterTarget(card, player, target) {
				return target && target.isAlive(); // 【2026-11-03 ④】补括号
			},
			async content(event, trigger, player) {
				// 逐目标各跑一次：只处理本次结算的那一个角色（被无懈者不执行 content）。
				const target = event.target;
				if (!target || !target.isAlive()) {  // 【2026-11-03 ④】补括号
					return;
				}
				// 坐骑判据与猎马风暴统一为 `get.subtypes(card, false)`：
				//   与引擎槽位 API `getVEquips` 同源（player.js:1891-1894）。
				const horses = target.getCards("e", card => {
					const subtypes = get.subtypes(card, false) || [];
					return subtypes.includes("equip3") || subtypes.includes("equip4");
				});
				if (!horses.length) {
					game.log(player, "【未生效】换马风波 →", target, "没有坐骑可重铸");
					return;
				}
				// 【2026-11-03 G1】逐匹打「已生效」+ 末尾一行【结算】（原来整段只有 >1 匹时才有日志）
				for (const horse of horses) {
					// 由**本人**弃置自己的坐骑（`lose` 的 hejsx 白名单必然命中，player.js:8842-8845）
					await target.discard(horse);
					await target.draw(1);
					game.log(player, "【已生效】换马风波 →", target, "重铸", horse, "（弃置 + 摸 1 张）");
				}
				game.log(player, "【结算·换马风波】", target, "共重铸", horses.length, "匹坐骑");
			},
			// 主动技必须有 `ai`，否则 AI 永不使用（扩展开发规范「常见错误 4」）。
			// 收益模型：重铸＝弃一匹马换一张未知手牌 —— 马越没价值越划算，故按马的价值反向打分。
			ai: {
				// 【2026-11-03 G10】空场别打（enable 已经拦死；这里再给一层价值判据，
				//   供技能/视为等不走 cardEnabled 的路径使用）。
				order(card, player) {
					let mounts = 0;
					for (const current of game.filterPlayer(cur => cur && cur.isAlive())) {
						mounts += current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						});
					}
					return mounts > 0 ? 9 : 0;
				},
				value(card, player) {
					if (!player) {
						return 4;
					}
					// 基准 4：敌方坐骑越多越赚（换掉它），我方坐骑越多越亏（自己也得弃）
					let score = 4;
					for (const current of game.filterPlayer(cur => cur && cur.isAlive())) {
						const n = current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						});
						if (!n) {
							continue;
						}
						score += get.attitude(player, current) < 0 ? 0.8 * n : -1 * n;
					}
					return Math.max(0, Math.min(9, score));
				},
				result: {
					player(player) {
						let score = 0;
						for (const current of game.filterPlayer(p => p && p.isAlive())) {
							const mounts = current.getCards("e", card => {
								const subtypes = get.subtypes(card, false) || [];
								return subtypes.includes("equip3") || subtypes.includes("equip4");
							});
							if (!mounts.length) {
								continue;
							}
							// 每匹马：价值高于手牌均价 ⇒ 重铸是亏的
							const val = mounts.reduce((n, c) => n + get.value(c, current), 0) / mounts.length;
							// 对敌方：把好马换掉对我们有利；对自己/队友：换掉好马是亏
							const att = get.attitude(player, current);
							const gain = 4.5 - val; // 手牌期望值约 4.5
							score += att < 0 ? gain : -gain * 1.1;
						}
						return score;
					},
				},
				effect: {
					target(card, player, target) {
						const mounts = target.getCards("e", c => {
							const subtypes = get.subtypes(c, false) || [];
							return subtypes.includes("equip3") || subtypes.includes("equip4");
						});
						if (!mounts.length) {
							return 0;
						}
						const val = mounts.reduce((n, c) => n + get.value(c, target), 0) / mounts.length;
						const gain = 4.5 - val;
						return get.attitude(player, target) < 0 ? gain : -gain;
					},
				},
			},
		},
		yomi_liema_fengbao: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 【2026-11-03 G10 孪生】场上没有任何坐骑（equip3 = +1 马 / equip4 = -1 马）时**不可使用**。
			//   原来写 `enable: true` ⇒ AI 手里有牌、`ai.order: 9.1` 排在前列就打；
			//   与【换马风波】同族的"空场乱丢"（那张实测空打率 93%，按 [用牌] 口径修后降到 3.7%）。
			//   ⚠️ 判据必须放 enable 层：强制入场（`?yomiForceCard=`）会把 `ai.order` 临时顶成 99，
			//      只写在 order 里的门槛在"必打验收"里等于不存在（空打率就测不出来）。
			enable(card, player) {
				return game.hasPlayer(current => {
					// ⚠️ 必须显式判 `isAlive()`：`game.hasPlayer` 只过滤 `isOut()`（= 已离场），
					//   **已阵亡但仍留在 game.players 里的角色不会@被滤掉**（game/index.js:10226-10228），
					//   而阵亡者的装备区可能还挂着坐骑 ⇒ 会误判"场上有马"，实测制造 21.4% 残余空打。
					if (!current || !current.isAlive()) {
						return false;
					}
					return (
						current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						}) > 0
					);
				});
			},
			// 【V0.13.3 · 改为「目标=全场角色」，与五谷丰登 / 限一锁鸟同构（创作者 2026-10-18 要求）】
			//   目的：让【无懈可击】可以**逐个目标**无效，而不是只能整张牌无效。
			//   机制（已核实）：牌定义**不写** `multitarget` 时，引擎按 `targets[num]` 逐个建事件、
			//   各跑一次 `content`，并 `next.target = targets[num]`（content.ts:10298-10360 step 12）；
			//   被无懈的目标进 `event.excluded`，走 `useCardToExcluded` + `emptyEvent` 分支
			//   （content.ts:10332），**根本不执行 content** ⇒ 该角色不受影响，其余人照常。
			//   原先 `notarget: true` 时 `targets.length == 0`，压根没有"目标"概念，
			//   无懈只能把整张牌抵消（content.ts:10329 零目标分支）。
			//   先例：同包 `yomi_xianyi_suoniao`（限一锁鸟）的同一改造；
			//        本体【五谷丰登】`selectTarget: -1` + `filterTarget: true`（standard.js:1019-1026，
			//        其 content 首行就是 `const { target } = event;`）。
			selectTarget: -1,
			filterTarget(card, player, target) {
				return target && target.isAlive(); // 【2026-11-03 ④】补括号
			},
			async content(event, trigger, player) {
				// ⚠️ 非 multitarget 的牌会被**逐目标各跑一次 content**：
				//      next.targets = targets   // 恒为全体
				//      next.target  = targets[num]  // ← 本次结算的那一个人
				//    被无懈者不执行 content ⇒ 只会处理到"真正生效的那些角色"。
				const target = event.target;
				if (!target || !target.isAlive()) {  // 【2026-11-03 ④】补括号
					return;
				}
				// 判据用 `get.subtypes(card, false)` 是否含 `equip3`/`equip4`（+1 马 / -1 马）：
				//   与引擎自己的槽位 API `getVEquips` 完全同源
				//   （`player.js:1891-1894`：`getVCards("e", card => get.subtypes(card, false).includes(subtype))`），
				//   但直接从 `getCards("e")` 取**实体牌**，不会因 VCard 的 `cards` 为空而漏掉坐骑。
				const cards = target.getCards("e", card => {
					const subtypes = get.subtypes(card, false) || [];
					return subtypes.includes("equip3") || subtypes.includes("equip4");
				});
				if (!cards.length) {
					game.log(player, "【未生效】猎马风暴 →", target, "没有坐骑可弃置");
					return;
				}
				// 由**本人**弃置自己的坐骑：`lose` 的 `getCards("hejsx")` 白名单必然命中
				// （player.js:8842-8845），不会出现"日志打了、牌没动"的静默剔除
				// （旧实现用「使用者」一次性 `player.discard(全场)`，正是弃不掉别人坐骑的根因）。
				// 日志由 `discard` 的 content 自带（`game.log(target, "弃置了", cards)`，
				// content.ts:10904），此处不再另打，避免一条弃置刷两行。
				await target.discard(cards);
				// 【2026-11-03 G1】本牌原来**一条自己的日志都没有**（只靠 discard 的"弃置了"），
				//   无法从日志判断"这次使用到底拆到了谁的马"。
				game.log(player, "【已生效】猎马风暴 →", target, "的", cards.length, "匹坐骑被弃置（", get.translation(cards), "）");
			},
			// 主动技必须有 `ai`，否则 AI 永不使用（扩展开发规范「常见错误 4」）。
			// 收益模型：弃掉全场的坐骑 ⇒ 对**敌方的马**是赚、对自己的马是亏。
			// `selectTarget: -1` 的牌引擎按目标逐个结算，故只需给出 order / value 倾向。
			ai: {
				// 【2026-11-03 G10 孪生】空场别打（enable 已经拦死；这里再给一层价值判据，
				//   供技能/视为等不走 cardEnabled 的路径使用）。
				order(card, player) {
					let mounts = 0;
					for (const current of game.filterPlayer(cur => cur && cur.isAlive())) {
						mounts += current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						});
					}
					return mounts > 0 ? 9.1 : 0;
				},
				value(card, player) {
					if (!player) {
						return 4;
					}
					// 基准 4：纯拆牌（无摸牌补偿）=> 对敌方坐骑的权重比【换马风波】更高
					let score = 4;
					for (const current of game.filterPlayer(cur => cur && cur.isAlive())) {
						const n = current.countCards("e", c => {
							const st = get.subtypes(c, false) || [];
							return st.includes("equip3") || st.includes("equip4");
						});
						if (!n) {
							continue;
						}
						score += get.attitude(player, current) < 0 ? 1.2 * n : -1 * n;
					}
					return Math.max(0, Math.min(9, score));
				},
				// 正向 = 值得用。敌方坐骑越多、己方（含自己与队友）坐骑越少，越值得。
				result: {
					player(player) {
						let score = 0;
						for (const current of game.filterPlayer(p => p && p.isAlive())) {
							if (!current.countCards("e", card => {
								const subtypes = get.subtypes(card, false) || [];
								return subtypes.includes("equip3") || subtypes.includes("equip4");
							})) {
								continue;
							}
							// 敌我关系：负敌 → 弃它的马对我们有利
							const att = get.attitude(player, current);
							score += att < 0 ? 1 : att > 0 ? -1.2 : -0.3;
						}
						return score;
					},
				},
				// 目标层面：只对"有价值的马"给出正的 target 值（AI 选择保留谁的马）
				effect: {
					target(card, player, target) {
						const mounts = target.getCards("e", c => {
							const subtypes = get.subtypes(c, false) || [];
							return subtypes.includes("equip3") || subtypes.includes("equip4");
						});
						if (!mounts.length) {
							return 0;
						}
						const val = mounts.reduce((n, c) => n + get.value(c, target), 0);
						return get.attitude(player, target) < 0 ? val : -val;
					},
				},
			},
		},
		yomi_youka_zhima: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip4", // 「+0/-0」：占 -1 马栏，但不提供距离
			recastable: true,
			enable: true,
			selectTarget: 1,
			filterTarget: () => true,
			async content(event, trigger, player) {
				const target = event.target || player;
				if (!target) {
					return;
				}
				// ③ 原生装备
				await target.equip(event.card);
				// 「视为不存在」+ 留幽灵贴图
				yomi_youkaGhost(target, event.card, event.cards);
				// 【v2】逻辑旗标：幽灵的"存在"不再依赖 DOM，顶掉新坐骑后可以随时补回来
				target.storage.yomi_youka_ghost = true;
				yomi_youkaEnsureGhost(target);
				// ④ 顶人观察者
				target.addSkill("yomi_youka_zhima_watch");
				game.log(player, "【已生效】游卡之马 → 为", target, "装备了幽灵坐骑（占两个坐骑栏）");
			},
			ai: {
				// 装备牌必须给 equipValue（get/index.js:6712 起）
				basic: { equipValue: 1 },
				result: {
					target(player, target) {
						return get.attitude(player, target) < 0 ? 1 : 0;
					},
				},
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_name_imply": "顾名思义",
		yomi_huanhunxianyao: "还魂仙药",
		yomi_huanhunxianyao_info: "重铸。出牌阶段，对自己使用。若你的当前体力上限低于武将的初始体力上限，则使其恢复为初始体力上限。",
		yomi_huanma_fengbo: "换马风波",
		yomi_huanma_fengbo_info: "重铸。出牌阶段，对所有角色使用。将场上所有角色的坐骑全部重铸（弃置并各摸一张牌）。",
		yomi_liema_fengbao: "猎马风暴",
		yomi_liema_fengbao_info: "出牌阶段，对所有角色使用。弃置场上所有的坐骑。",
		yomi_youka_zhima: "游卡之马",
		yomi_youka_zhima_info:
			"重铸。+0/-0。这张坐骑可给其它角色装备，同时占两个坐骑栏。你装备此坐骑时，其视为不存在。你装备其它坐骑后，本坐骑会突然闪现并消失，将其顶掉。",
	},
	list: [
		["heart", 5, "yomi_huanhunxianyao"], // 红桃 5（无色卡轮转全局第 5 位）
		["club", 8, "yomi_huanma_fengbo"], // 梅花 8（无色卡轮转全局第 8 位）
		["spade", 11, "yomi_liema_fengbao"], // 黑桃 J(11)（无色卡轮转全局第 11 位）
		["heart", 2, "yomi_youka_zhima"], // 红桃 2（无色卡轮转发号：游卡之马 CSV id=24 优先）
	],
};
