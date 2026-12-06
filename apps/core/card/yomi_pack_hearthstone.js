// @ts-nocheck
/**
 * 自制游戏卡 · 炉石传说（包名 `yomi_pack_hearthstone`，代号 2）
 * 图库关键词：炉石传说 卡牌原画
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
import { yomi_clearHpDisplay, yomi_getHp } from "./yomi_pack_crossover.js";

export const type = "card";

export default {
	name: "yomi_pack_hearthstone",
	card: {
		yomi_aixinnuosi_bilei: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip1",
			hp: 2, // 耐久 2：仅元数据，引擎不消费，真实计数见 storage.hp（用户 2026-10-13 要求由 CSV 的 4 改为 2）
			// 攻击范围 1 → -(1-1) = 0（与本包 `yomi_suoruisendadi_chui` 同）
			distance: { attackFrom: 0 },
			skills: ["yomi_aixinnuosi_bilei_skill"],
			// 【P3 修复 2026-10-16 · 「装备离场」的可靠挂点】
			//   装备技能会因为"离开装备区"被 `removeEquipTrigger` 一并卸掉（player.js:11728-11734），
			//   所以挂在技能上的 `loseAfter` 在被顶掉/被拿走时**根本不会触发**（这才是标记清不掉的根因）。
			//   而卡牌自带的 `onLose` 钩子就在同一处紧接着触发（player.js:11736-11741，
			//   条件 `info.clearLose && typeof info.onLose == "function"`）—— 与技能是否还挂着无关，
			//   是所有"离开装备区"路径（被顶替 / 过河拆桥 / 耐久归零 / 被拿走）的统一挂点。
			clearLose: true,
			async onLose(event, trigger, player) {
				const card = event.card;
				if (!card) {
					return;
				}
				// 耐久标记**无条件清除**：留着就会像用户看到的那样残留在武将旁
				yomi_clearHpDisplay(card, card.storage?.yomi_hp_owner || player);
				// 顺手清掉耐久计数：避免"0 耐久"的牌被洗回牌堆后再被装回时立刻自弃
				// （`yomi_getHp` 的懒初始化对数字 0 不回填，只有清空才会重新取卡定义 hp）
				delete card.storage.hp;
				// 注：`trigger` 参数恒为 undefined（引擎创建 `lose_<name>` 时未设 `_trigger`），故只用 event。
			},
			// 【2026-10-26 · 只加 ai】武器（带耐久）：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 12 },
			},
		},
		yomi_kongjuzhanma: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip4",
			distance: { globalFrom: -3 }, // -3（3 点 -1 马）
			skills: ["yomi_kongjuzhanma_skill"],
			// 【P4 修复 2026-10-16 · 亡语检测搬到卡牌级】
			//   原先挂在**装备技能**的 `loseAfter` 上：装备离场时 `removeEquipTrigger` 会先摘掉
			//   装备技能的 trigger（player.js:11728-11734），那个挂点根本收不到事件
			//   （与埃辛诺斯/世界之树同一条根因）。卡牌级 `onLose` 与技能无关，稳。
			clearLose: true,
			async onLose(event, trigger, player) {
				// 【V0.13.3 · 回合归属修复（创作者 2026-10-18 定案）】
				//   卡面「在回合结束时」= **丢马当时正在进行的那一个回合**，不是一个"玩家自己的回合"。
				//   旧实现只有一个钩子：`trigger: { player: "phaseEnd" }`（角色型）。角色型钩子的键是
				//   `<playerid>_player_<事件>`、且准入要求 `event.player === 该角色`（player.js:11096-11106；
				//   gameEvent.ts:596），而 `phaseEnd` 的 `player` 是**本回合行动者** ⇒
				//   马在别人回合被拆掉时，这个钩子整个回合都轮不到它，要等丢马者自己的回合末（= 拖一个回合）。
				//   现在改成两层，**当前回合**结束就一定结算：
				//     ① `yomi_kongjuzhanma_revive` 改为 **global** 型 `phaseEnd`，由它判"牌还没回来就去拿"；
				//     ② 关键补丁：把 `yomi_kongjuzhanma_revive` 也**临时挂到本回合行动者身上**。
				//        原因——全局型技能只有在「某个持有者仍在候选集里」时才会被派发：
				//        `game.addGlobalSkill` 把技能写进 `lib.hook.globalskill[global_<事件>]`
				//        （game/index.js:6339-6342），派发时的准入是 `player !== event[role]`
				//        （gameEvent.ts:596），而 `phaseEnd.player` 是行动者本人，行动者身上没有本技能
				//        ⇒ 光靠 global 也打不中。所以行动者身上必须有这一份。
				//        · 行动者**是**摸马者：挂一次就够，结算完由 content 自己摘。
				//        · 行动者**不是**摸马者（马在别人回合被拆）：行动者身上那份负责"本回合末"结算，
				//          摸马者身上那份留着 —— 万一本回合那次因故没结算（例如行动者是 AI 且该回合
				//          被整体取消），摸马者自己的回合末还能兜住（filter 里判 pending，永不重复结算）。
				//   两个相关引擎事实（都已核实，不是推断）：
				//     · `createTrigger` 对**已阵亡**角色的普通技能直接 return（game/index.js:6004-6006），
				//       本技能声明了 `forceDie: true` 才能让"本回合内摸马者阵亡、马仍应在回合末回来"这条成立；
				//     · `phaseJieshu` 被跳过时 `phaseEnd` **照样触发**（content.ts:4907-4914，阶段表跑完即发），
				//       所以「乐不思蜀（跳过出牌）/ 兵粮寸断」都不影响亡语。
				const card = event.card;
				if (!card) {
					return;
				}
				// 亡语词条口径（创作者定义）：**只有被弃置才触发**；被【顺手牵羊】之类拿走不算。
				// 判据同世界之树（显式白名单）：undefined / "equip"（顶替）/ "discard"（过河拆桥等）才算弃置。
				const loseType = event.getParent("lose")?.type;
				const discarded = loseType === undefined || loseType === "equip" || loseType === "discard";
				if (!discarded) {
					game.log(card, "被拿走/其它（" + loseType + "）⇒ 不触发亡语（恐惧战马）");
					return;
				}
				// 【2026-11-03 G9 ①】排除「本牌自己装进装备区」的那一次 lose：
				//   `player.equip()` 内部**就是** `owner.lose(cards, ui.special).set("type", "equip")`
				//   （content.ts:1059），而上面白名单把 `"equip"` 当作「被顶替 ⇒ 触发」
				//   ⇒ **每次把恐惧战马装备上去都会登记一次幻影亡语**（实测 5/8 例失败的根因）。
				//   判据：这次 lose 的祖先 equip 事件的 `card` 就是本牌自己 ⇒ 不是「被顶替」，是「自己装上去」。
				const yomiEquipEvt = event.getParent("equip");
				const yomiEquipCard = yomiEquipEvt && yomiEquipEvt.card;
				if (yomiEquipCard && (yomiEquipCard.cards?.[0] || yomiEquipCard) === (card.cards?.[0] || card)) {
					return;
				}
				// 【2026-11-03 lead 修 · K3/K4】登记：单槽 → **队列**。
				//   旧实现 `yomi_kongjuzhanma_card` 是单槽 ⇒ 同一回合丢两匹马时后登记的覆盖先登记的，
				//   先登记那张**永远不结算**。实测（10 局必打验收）：370 次登记里 **201 次一条结算日志都没有**。
				//   现在改成数组队列 + 按牌实例去重（同一次 lose 若被 onLose 命中两次，不会重复登记）。
				let maQueue = player.storage.yomi_kongjuzhanma_queue;
				if (!Array.isArray(maQueue)) {
					maQueue = [];
					player.storage.yomi_kongjuzhanma_queue = maQueue;
				}
				// 【2026-11-03 G9 · 去重失效修复】必须按**实体牌**比对，不能按对象身份：
				//   同一张牌会以**两个不同对象**进 onLose —— 装备区条目可能是 VCard 包装，
				//   实体牌在 `.cards[0]`（本包 revive 里早就有 `card.cards?.[0] || card` 的先例）。
				//   旧写法 `maQueue.includes(card)` 按对象身份判 ⇒ 同一张牌被登记两次
				//   （实测 09:47:34 同一秒两行「亡语登记（队列 1 张）」，紧接着就被换马风波重铸掉）。
				//   ⇒ 队列里**存实体牌**，并按实体牌去重（顺带让 revive 的 `real` 解析天然一致）。
				const maReal = card.cards?.[0] || card;
				if (!maQueue.some(c => (c.cards?.[0] || c) === maReal)) {
					maQueue.push(maReal);
				}
				player.storage.yomi_kongjuzhanma_pending = maQueue.length > 0;
				// 【P5 修复（采纳 ECNU 复查·blocker）】**不能**用 `addTempSkill(..., { player: "phaseEnd" })`：
				//   引擎在派发某个事件时**先**跑临时技能的到期循环（`delete player.tempSkills[skill];`
				//   `player.removeSkill(skill);`，gameEvent.ts:585-621），**然后**才把钩子放进执行队列（:623-626）
				//   ⇒ 到期点与技能自己的触发点是同一个 `phaseEnd` 时，技能**先被卸掉**，它自己的 content
				//   永远轮不到执行（"说了却做不到"）。
				//   改为**常驻挂上**（addSkill），由 `yomi_kongjuzhanma_revive` 结算完自行 removeSkill
				//   （`removeSkill` 会连带把它从所有 `lib.hook` 桶里摘干净，player.js:11840 → 11771-11785）。
				player.addSkill("yomi_kongjuzhanma_revive");
				// ② 本回合行动者也挂一份（见上面 ② 的说明），保证"本回合"的 `phaseEnd` 一定能命中。
				const actor = _status.currentPhase;
				if (actor && actor !== player && actor.isIn()) {
					actor.addSkill("yomi_kongjuzhanma_revive");
				}
				// 【2026-11-03 G1】统一观测量：登记一律带【已生效】前缀 + 队列长度（原来只有一句散文，无法统计闭环率）

				game.log(card, "【已生效】恐惧战马·亡语登记（将在本回合结束时回装；队列", maQueue.length, "张）");
			},
			// 【2026-10-26 · 只加 ai】坐骑（亡语回装）：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 8.5 },
			},
		},
		// 世界之树的嫩枝：CSV id=14。防具，CSV 耐久 5（无攻击范围）。
		// 卡面：登场技:弃掉你的2张手牌。亡语:摸五张牌。每回合失去1点耐久度。(在任意你指定的时刻)
		// 耐久实现同 id=10：`hp` 仅元数据，计数在 `card.storage.hp`，归零弃置该装备。
		yomi_shijiezhishu_nenzhi: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip2",
			hp: 5, // 耐久 5：仅元数据，引擎不消费，真实计数见 storage.hp
			skills: ["yomi_shijiezhishu_nenzhi_skill"],
			// 【P3 修复 2026-10-16】同埃辛诺斯：离场改用**卡牌自带 `onLose`**（player.js:11736-11741），
			//   不依赖技能是否还挂着 —— 被顶替/过河拆桥/耐久归零/被拿走 全部会走到这里。
			clearLose: true,
			async onLose(event, trigger, player) {
				const card = event.card;
				if (!card) {
					game.log(player, "【未生效】世界之树的嫩枝 → 离开装备区时取不到牌对象，亡语不结算");
					return;
				}
				// ① 耐久标记无条件清除（任何离场方式）
				yomi_clearHpDisplay(card, card.storage?.yomi_hp_owner || player);
				// ② 亡语（摸五张）——创作者口径：**只有被弃置才触发**；被【顺手牵羊】之类"拿走/获得"不算。
				//    【判据修订（采纳 ECNU 复查）】沿事件链向上找这次流失的 `lose` 事件，看它的 `type`：
				//      · `"gain"` —— 被别人**拿走/获得**的形态。引擎在 gain 的内部流程里就是
				//        `owner.lose(cards, ui.special).set("type", "gain")`（**content.ts:11273**），
				//        此时链上是 `lose`（type=gain）、**根本没有 `loseAsync`** ⇒ 不触发亡语；
				//      · `"equip"` —— 被其它装备**顶替**（content.ts:1059 / 1215）⇒ 属于弃置 ⇒ 触发；
				//      · 其余（普通弃置、耐久归零弃置）⇒ 触发。
				//    ⚠️ 上一版曾用 `getParent("loseAsync")` 当判据，**两头都错**：顺手牵羊拦不住、
				//       而 loseAsync 表示的是"多源批量流失"，与"被拿走"无对应关系（复查已证伪）。
				//    `getParent` 是精确名匹配（gameEvent.ts：`evt.name === level`）✓。
				//    `trigger` 参数恒为 undefined（引擎创建 lose_<name> 时未设 _trigger），故只用 event。
				// 注：牌若能以 viewAs/虚拟形式进装备区，onLose 可能被两条通道各触发一次（content.ts:11947-11974
				//     ～ player.js:11736-11741）；亡语用 `yomi_fromEquip` 做单次保护，且清标发生在 await 之前（同步完成），
				//     所以即便被触发两次也不会重复摸牌。
				if (!card.storage?.yomi_fromEquip) {
					game.log(player, "【未生效】世界之树的嫩枝 → 本牌不是从装备区离开的，亡语不结算");
					card.storage.yomi_fromEquip = false;
					delete card.storage.hp; // 顺手清掉耐久计数，避免"0 耐久"的牌被洗回复用
					return;
				}
				// 判据（**显式白名单**，采纳 ECNU 复查建议）：只有"被弃置"才触发亡语 ——
				//   `undefined`（引擎未设 type 的普通 lose，如耐久归零弃置）、
				//   `"equip"`（被其它装备顶替，content.ts:1059）、
				//   `"discard"`（content.discard 里 `event.done.type = "discard"`，content.ts:10906，过河拆桥等走这条）。
				// 其余一律不触发：`"gain"`＝被【顺手牵羊】之类拿走（content.ts:11273）、`"use"`＝被使用后离开。
				const loseType = event.getParent("lose")?.type;
				const discarded = loseType === undefined || loseType === "equip" || loseType === "discard";
				game.log(card, "离开装备区（" + (discarded ? "被弃置" : "被拿走/其它：" + loseType) + "）");
				// 【2026-11-03 G1】亡语分水岭：只有「被弃置」这一支才真摸牌（卡面口径）。
				if (discarded) {
					game.log(player, "【已生效】世界之树的嫩枝 → 亡语触发（被弃置）");
				} else {
					game.log(player, "【未生效】世界之树的嫩枝 → 非弃置离场（" + loseType + "），亡语不触发");
				}
				if (!discarded) {
					return;
				}
				card.storage.yomi_fromEquip = false; // 亡语只结算一次（清标在 await 之前，防重复）
				delete card.storage.hp;
				await player.draw(5);
				game.log(player, "【已生效】世界之树的嫩枝 → 亡语结算：摸 5 张牌");
			},
			// 【2026-10-26 · 只加 ai】防具（耐久 + 亡语摸五张，强）：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: {
					equipValue(card, player) {
						// 已在装备区 => 0（它没有任何防御力，只是一颗待爆的地雷）
						if (get.position(card) === "e") {
							return 0;
						}
						if (!player) {
							return 6;
						}
						// 手里另有防具 => 10：先埋雷；登场弃牌时保住那些防具，之后用它们顶掉触发亡语摸 5（3 牌换 5 牌）
						const other = player.countCards("h", c => c !== card && (get.subtypes(c, false) || []).includes("equip2"));
						return other > 0 ? 10 : 6;
					},
				},
			},
		},
		yomi_shouhuzhe_liliang: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			enable: true,
			// 【P10 · 真根因修复（玩家三轮"完全没效果"的答案）】
			//   本卡**不需要任何目标**（效果只作用于自己与"下一张摸到的锦囊"），
			//   但**必须显式声明 `notarget: true`**，否则引擎在"零目标"时会直接跳过整张牌的结算：
			//     content.ts:10329  `if (targets.length == 0 && !info.notarget) { return; }`
			//     content.ts:10344  `const next = game.createEvent(event.card.name);`  ← 卡的结算事件（content）在这里才创建
			//   ⇒ 没写 notarget 的后果：这张牌可以被"使用"，但**content 永远不执行**
			//     （现象：既没有日志、也没有标记、效果完全不存在；同包其它卡都带 `selectTarget: 1`
			//       —— 魔能爆 / 蝙蝠亦然 —— 所以只有本卡中招）。
			//   `notarget` 同时让引擎跳过"选择目标"提示（content.ts:2635 / :2647）。
			//   本体先例：【闪】`{ type: "basic", notarget: true, async content(...) }`（standard.js:538-546）。
			// 【V0.13.3 · 目标改法统一】由 `notarget: true` 改为「只对自己」。
			//   卡面效果全部作用于使用者自身（下一张摸到的锦囊 +1 伤害），
			//   按本项目规范统一写成 `selectTarget: 1` + 「只选自己」。
			//   ⚠️ 零目标且无 `notarget` 时引擎会跳过整张牌的结算
			//      （content.ts:10329），故**必须**给出至少一个可达目标 —— 这就是本改动的用意。
			toself: true,
			selectTarget: 1,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 设计：「使用它后，在你**通过摸牌方式得到**下一张锦囊牌时，打上标记」——
				//   这里只置"待生效"标记，真正的打标记由观察器在 `drawAfter`/`gainAfter` 完成
				//   （`yomi_shouhuzhe_liliang_skill`）。
				// 【2026-11-03 G1】先读旧值再写：判据必须在赋值之前取，否则恒为 true（差点写成假日志）。
				const alreadyPending = !!player.storage.yomi_guard_pending;
				player.storage.yomi_guard_pending = true;
				game.log(player, alreadyPending ? "【未生效】守护者的力量 → 已有一张待生效的锦囊，本次不叠加" : "【已生效】守护者的力量 → 下一张摸到的锦囊牌获得【伤害+1】");
				// 观察器（打标记 + 链式继承）与伤害+1 落地体都是**常驻**技能，挂给使用者
				player.addSkill("yomi_shouhuzhe_liliang_skill");
				player.addSkill("yomi_shouhuzhe_liliang_damage");
			},
			// 【2026-10-26 · 只加 ai，卡面/效果/content 一字不动（六张基线卡，创作者授权仅碰 ai）】
			//   零代价自增益（下一张摸到的锦囊伤害 +1），原先缺 ai ⇒ get.order = -1 ⇒ AI 从不用。
			ai: {
				order(card, player) {
					if (!player) {
						return 0;
					}
					// 已在等「下一张锦囊」，再用一张就是浪费
					if (player.storage.yomi_guard_pending) {
						return 0;
					}
					// 手里还有牌可继续出 => 能立即造出摸牌、有机会当场摸到锦囊兑现（8.5）；否则只是挂着（3）
					return player.countCards("h") >= 1 ? 8.5 : 3;
				},
				result: { player: 1 },
				// 免得 AI 把它当废牌弃掉（get.useful 读这里）
				basic: { useful: 3.5, value: 8 },
			},
		},
		// 索瑞森大帝之锤：CSV id=13。武器，攻击范围 1。
		// 卡面：每个玩家的回合结束时，你可使其额外摸一张牌。（注：该武器具有"嘲讽"）
		// 实现：「嘲讽」在无名杀里没有对应概念（方案 §4.3 建议略去），只实现摸牌部分。
		yomi_suoruisendadi_chui: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip1",
			distance: { attackFrom: 0 }, // 攻击范围 1 → -(1-1) = 0
			skills: ["yomi_suoruisendadi_chui_skill"],
			// 【2026-10-26 · 只加 ai】武器：本体装备都写 ai.basic.equipValue，
			//   不写时 get.equipValue 直接 return 0（get/index.js:6712 起）⇒ AI 几乎不主动装备。
			ai: {
				basic: { equipValue: 14 },
			},
		},
		yomi_yigenuosi_zhiyi: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "equip",
			subtype: "equip2",
			// 声明式挂载装备技能（装到谁身上谁生效，离场由引擎自动卸下）
			skills: ["yomi_yigenuosi_zhiyi_skill"],
			ai: {
				// 装备牌必须给 equipValue（get/index.js:6712 起）
				basic: {
					equipValue(card, player) {
						if (!player) {
							return 5;
						}
						let value = 5;
						// 手里有普通【杀】=> 免费把「回复 1」换成「指定必中打 1」（伤害比回复贵）=> +2
						if (player.countCards("h", c => get.name(c) === "sha" && !get.nature(c))) {
							value += 2;
						}
						if (player.hp <= 2) {
							// 残血时它几乎封死自己的回复路 => -3
							value -= 3;
						} else if (player.countCards("h", c => get.name(c) === "tao")) {
							// 健康且有【桃】=> 把回 1 转成必中伤害是升级 => +1
							value += 1;
						}
						return Math.max(0.5, value);
					},
				},
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_hearthstone": "炉石传说",
		yomi_aixinnuosi_bilei: "埃辛诺斯壁垒",
		yomi_aixinnuosi_bilei_info: "攻击范围1，耐久2。每当你的武将将要受到伤害，改为该武器失去1点耐久度。",
		yomi_kongjuzhanma: "恐惧战马",
		yomi_kongjuzhanma_info: "-3。亡语:在回合结束时，再次装备该坐骑。",
		yomi_shijiezhishu_nenzhi: "世界之树的嫩枝",
		yomi_shijiezhishu_nenzhi_info:
			"耐久5。登场技:弃掉你的2张手牌。亡语:摸五张牌。结束阶段，你失去1点耐久度。",
		yomi_shouhuzhe_liliang: "守护者的力量",
		yomi_shouhuzhe_liliang_info:
			"使你抽到的下一张锦囊牌获得伤害+1，以及“你使用该牌后，你抽到的下一张锦囊牌会继承这些能力”。",
		yomi_suoruisendadi_chui: "索瑞森大帝之锤",
		yomi_suoruisendadi_chui_info: "攻击范围1。每个玩家的回合结束时，你可以令其额外摸一张牌。",
		yomi_yigenuosi_zhiyi: "伊格诺斯之翼",
		yomi_yigenuosi_zhiyi_info:
			"每当你的武将回复体力时，将其改为对一名其他角色造成等量的伤害。你的普通【杀】具有吸血。",
	},
	list: [
		["diamond", 3, "yomi_aixinnuosi_bilei"], // 方块 3（CSV 原值）
		["spade", 6, "yomi_kongjuzhanma"], // 黑桃 6（CSV 原值）
		["heart", 13, "yomi_shijiezhishu_nenzhi"], // 红桃 K(13)（CSV 原值）
		["club", 2, "yomi_shouhuzhe_liliang"], // 梅花 2（CSV 原值）
		["spade", 1, "yomi_suoruisendadi_chui"], // 黑桃 A(1)（CSV 原值）
		["spade", 7, "yomi_yigenuosi_zhiyi"], // 黑桃 7（CSV 原值；与【倾城而出】同花数，已登记 KNOWN_DUP）
	],
};
