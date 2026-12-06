import { lib, game, ui, get, ai, _status } from "noname";

/**
 * 自制武将包「BA」（包名 yomi_char_ba）—— 技能实现
 *
 * ============================================================
 * 【本包最大特点：同一技能名会在很多武将身上重复出现】
 * ============================================================
 * 用户要求（2026-10-05）：
 *   1. 同名 + 同效果 的技能，**游戏内显示（技能名 / 描述）与效果处理完全一致**；
 *   2. 但代码层面必须**逐武将区分**：首次出现用 `yomi_ba_xxx`，第二个武将开始
 *      依次加后缀 `2`、`3`、`4`……（如 `yomi_ba_qianpai` / `yomi_ba_qianpai2` / …），
 *      这样日后想单独调整某个武将不会牵连其他武将；
 *   3. 同名但**不同效果**的技能，同样用独立 id 区分，并在 `名称登记表.md` 里注明差异。
 *
 * 实现方式（重要）：同名技能一律走**工厂函数**，例如 `makeQianpai("yomi_ba_qianpai2")`。
 *   工厂每次都返回**全新对象**（引擎载入技能时会往 info 上写 `_priority` 等字段，
 *   共用同一个对象会互相污染），因此「显示一致、实现独立」两不误。
 *   子技能 id 由主 id 派生（`<主id>_force` / `<主id>_ban` / `<主id>_heal`），天然跟着后缀走。
 *
 * ============================================================
 * 通用约定（与其它自制包一致）
 * ============================================================
 * 1. 一切自定义命名实体加 `yomi_` 前缀（技能 id / 子技能 id / 标记名 / storage 键）。
 * 2. 每个技能（含 sub 子技能）都要在 translate.js 里给中文名，否则弹窗显示英文 id。
 * 3. 必发 / 锁定 / 载体技能一律 `forced: true` + `silent: true`（引擎对 yomi_ 前缀 + trigger + forced
 *    的技能会自动补 silent，显式写是双保险）；「可以选择」的技能**绝不能**写 silent。
 * 4. 判断 useCard 的牌不要用 `get.itemtype(card) === "card"`，直接用 `get.name/get.tag/get.nature`。
 * 5. 跨回合窗口用 `player.storage.X = player.phaseNumber`，filter 里判 `===`。
 */

/** @type { importCharacterConfig["skill"] } */
const skills = {
	// ================================================================
	// 技能工厂们（同名技能重复出现时调用，返回「全新」的技能表片段）
	// ================================================================

	...makeQianpai("yomi_ba_qianpai"),
	...makeTuijin("yomi_ba_tuijin"),
	...makeHuanjiu("yomi_ba_huanjiu"),

	// ================================================================
	// 批次 01（2026-10-05）—— 8 个新武将
	//   同名技能：前排/后排走工厂加后缀；破甲/钻弹/终幕同名不同效果各写一份
	// ================================================================
	...makeQianpai("yomi_ba_qianpai2"), // 星野（临战）防御
	...makeHoupai("yomi_ba_houpai"), // 日奈（礼服）
	...makeHoupai("yomi_ba_houpai2"), // 日奈（泳装）
	...makeHoupai("yomi_ba_houpai3"), // 日奈
	...makeChonglang("yomi_ba_chonglang"), // 星野（泳装）
	...makeYanti("yomi_ba_yanti"), // 星野（防御）掩体
	...makeYashe("yomi_ba_yashe"), // 星野（攻击）压射

	// —— 临时护甲（「临」标记）系统载体：用户 2026-10-05 设计 ——
	yomi_ba_temp_hujia: {
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		marktext: "临",
		intro: {
			name: "临",
			content(storage, player) {
				return `临时护甲 ${(player.storage.yomi_ba_temp_hujia || []).length} 点`;
			},
		},
		// 护甲减少 → 同步扣除等量的「临」（先进先出）
		trigger: { player: "changeHujiaAfter" },
		filter(event) {
			return event.num < 0 && !event.yomi_ba_temp_removing;
		},
		async content(event, trigger, player) {
			const list = player.storage.yomi_ba_temp_hujia || [];
			list.splice(0, Math.min(-trigger.num, list.length));
			refreshTempHujia(player);
		},
		group: ["yomi_ba_temp_hujia_expire"],
	},
	// 到点清除：每个「临」都记着它被生成时技能规定的清除时限
	yomi_ba_temp_hujia_expire: {
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { player: "phaseBegin" },
		filter(event, player) {
			return (player.storage.yomi_ba_temp_hujia || []).some(i => i.expire === "phaseBegin");
		},
		async content(event, trigger, player) {
			expireTempHujia(player, "phaseBegin");
		},
	},

	// —— 星野（泳装）：衍生技 ——
	yomi_ba_huixue: {
		forced: true,
		locked: true,
		sub: true,
		charlotte: true,
		trigger: { player: "phaseJieshuBegin" },
		async content(event, trigger, player) {
			await player.recover(1);
		},
	},
	yomi_ba_hongke: {
		forced: true,
		locked: true,
		sub: true,
		charlotte: true,
		trigger: { player: "changeSkillsAfter" },
		filter(event, player) {
			return !player.storage.yomi_ba_hongke_done;
		},
		async content(event, trigger, player) {
			player.storage.yomi_ba_hongke_done = true;
			const { targets } = await player
				.chooseTarget({
					prompt: "红克：指定至多三名角色，其造成的超过一点的火焰伤害翻倍",
					selectTarget: [0, 3],
					ai: aiAlly(player), // 增益：优先自己与队友
				})
				.forResult();
			for (const target of targets || []) {
				target.addSkill("yomi_ba_hongke_buff");
				// ★ 记录来源：同名 buff 是**公共技能**，两个「星野（泳装）」可能给同一目标上 buff，
				//   不分来源地 removeSkill 会把别人的一起摘掉（子代理复核 low 项）
				if (!target.storage.yomi_ba_hongke_sources) target.storage.yomi_ba_hongke_sources = [];
				target.storage.yomi_ba_hongke_sources.add(player);
				if (!player.storage.yomi_ba_hongke_targets) player.storage.yomi_ba_hongke_targets = [];
				player.storage.yomi_ba_hongke_targets.push(target);
			}
		},
		onremove(player) {
			for (const target of player.storage.yomi_ba_hongke_targets || []) {
				// 只摘「自己这一份」：其它来源还在就没收 buff
				if (target.storage.yomi_ba_hongke_sources) target.storage.yomi_ba_hongke_sources.remove(player);
				if (!(target.storage.yomi_ba_hongke_sources || []).length) {
					delete target.storage.yomi_ba_hongke_sources;
					target.removeSkill("yomi_ba_hongke_buff");
				}
			}
			delete player.storage.yomi_ba_hongke_targets;
			delete player.storage.yomi_ba_hongke_done;
		},
	},
	yomi_ba_jiagong: {
		forced: true,
		locked: true,
		sub: true,
		charlotte: true,
		trigger: { player: "changeSkillsAfter" },
		filter(event, player) {
			return !player.storage.yomi_ba_jiagong_done;
		},
		async content(event, trigger, player) {
			player.storage.yomi_ba_jiagong_done = true;
			const { targets } = await player
				.chooseTarget({
					prompt: "加攻：指定至多三名角色，其使用的伤害牌伤害+1",
					selectTarget: [0, 3],
					ai: aiAlly(player), // 增益：优先自己与队友
				})
				.forResult();
			for (const target of targets || []) {
				target.addSkill("yomi_ba_jiagong_buff");
				if (!target.storage.yomi_ba_jiagong_sources) target.storage.yomi_ba_jiagong_sources = [];
				target.storage.yomi_ba_jiagong_sources.add(player);
				if (!player.storage.yomi_ba_jiagong_targets) player.storage.yomi_ba_jiagong_targets = [];
				player.storage.yomi_ba_jiagong_targets.push(target);
			}
		},
		onremove(player) {
			for (const target of player.storage.yomi_ba_jiagong_targets || []) {
				if (target.storage.yomi_ba_jiagong_sources) target.storage.yomi_ba_jiagong_sources.remove(player);
				if (!(target.storage.yomi_ba_jiagong_sources || []).length) {
					delete target.storage.yomi_ba_jiagong_sources;
					target.removeSkill("yomi_ba_jiagong_buff");
				}
			}
			delete player.storage.yomi_ba_jiagong_targets;
			delete player.storage.yomi_ba_jiagong_done;
		},
	},
	yomi_ba_hongke_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
			// 【Patch3-b · 乘除区】damageBegin3 → damageBegin4，并用负 priority 排在同阶段的「加减」（priority 0）之后。
			//   排序证据：gameEvent.ts:424/426/573 降序 ⇒ priority 越大越先跑。
			priority: -1,
			trigger: { source: "damageBegin4" },
		filter(event, player) {
			// 来源全部阵亡后失效（死亡不会触发 onremove，这里按存活来源判断，子代理复核 medium 项）
			if (!(player.storage.yomi_ba_hongke_sources || []).some(s => s.isAlive())) return false;
			return event.nature === "fire" && event.num > 1 && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			trigger.num *= 2;
		},
	},
	yomi_ba_jiagong_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { source: "damageBegin1" },
		filter(event, player) {
			if (!(player.storage.yomi_ba_jiagong_sources || []).some(s => s.isAlive())) return false;
			return event.card && get.tag(event.card, "damage") && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			trigger.num += 1;
		},
	},

	// —— 星野（临战）攻击 ——
	yomi_ba_yuanshe: {
		forced: true,
		locked: true,
		// 锁定技：其它角色计算与你间距离时+1（本体「飞影」feiying 同款 mod）
		mod: {
			globalTo(from, to, distance) {
				return distance + 1;
			},
		},
		group: ["yomi_ba_yuanshe_reduce"],
	},
	yomi_ba_yuanshe_reduce: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { player: "damageBegin3" },
		filter(event, player) {
			return event.source && event.source !== player && !event.source.inRange(player);
		},
		async content(event, trigger, player) {
			trigger.num--;
		},
	},
	yomi_ba_sushe: {
		trigger: { player: "useCardAfter" },
		filter(event, player) {
			return !!event.card && get.name(event.card) === "sha" && event.targets && event.targets.length;
		},
		// ★ AI：手里还有【杀】就别发动 —— 展示手牌等于把信息白给对手，而且本来就没有额外收益
		check(event, player) {
			return !player.countCards("h", c => get.name(c) === "sha");
		},
		async content(event, trigger, player) {
			const target = trigger.targets[0];
			await player.showHandcards("速射");
			if (player.countCards("h", card => get.name(card) === "sha")) return;
			await target.damage(1, player);
			await player.draw(1);
		},
	},
	yomi_ba_jishe: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3;
		},
		prompt: "弃置三张牌，对一名其它角色及其相邻角色中的任意名各使用一张【杀】",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "集射：选择一名其它角色",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai: aiEnemy(player), // 伤害技能：优先打敌人
				})
				.forResult();
			if (!targets || !targets.length) return;
			const center = targets[0];
			const list = [center.previous, center, center.next].filter(i => i && i !== player);
			const choose = await player
				.chooseTarget({
					prompt: "集射：选择要使用【杀】的目标",
					filterTarget(card, p, t) {
						return list.includes(t);
					},
					selectTarget: [1, list.length],
					forced: true,
					ai: aiEnemy(player), // 伤害技能：优先打敌人（否则默认按好感度会先打队友）
				})
				.forResult();
			for (const target of choose.targets || []) {
				await player.useCard({ name: "sha" }, target).set("addCount", false);
			}
		},
		ai: { order: 1, result: { player: 1 } },
	},

	// —— 星野（临战）防御：掩体 / 护板 / 降防 ——
	yomi_ba_huban: {
		forced: true,
		locked: true,
		trigger: { player: "phaseJieshuBegin" },
		async content(event, trigger, player) {
			gainTempHujia(player, 1, "phaseBegin", "yomi_ba_huban");
		},
	},
	yomi_ba_jiangfang: {
		// 2026-10-31 创作者要求：询问弹窗放在**伤害动画与音效之后**（damageAfter），
		//   而不是伤害计算前（damageBegin3）。
		//   副作用正好也是想要的：buff 在本次伤害结算完之后才挂上 ⇒ 触发降防的那张杀
		//   自己吃不到 +1，只影响**此后**的杀（原来的 bug 就是这样产生的）。
		trigger: { source: "damageAfter" },
		filter(event, player) {
			if (!event.card || get.name(event.card) !== "sha" || !event.player) return false;
			// 「本技能不可与自己叠加」：目标身上已经有本技能给的标记时不再询问
			return !event.player.hasSkill("yomi_ba_jiangfang_buff");
		},
		// ★ AI：默认发动没问题，但**只对非队友**（负面标记）
		check(event, player) {
			const target = event.player;
			return !!target && (target === player || get.attitude(player, target) < 0);
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			if (target.isDead()) return; // 伤害动画结束后可能已经阵亡，没必要再挂降防
			// 2026-10-31（防御性保留）：现在时机已改到 damageAfter，本次伤害早已结算完，
			//   这张跳过标记其实用不上了；留着是为了万一将来有人把时机改回 damageBegin3 ——
			//   那种情况下 buff 会连「触发它的那张杀」一起 +1（原来的 bug），
			//   buff 的 filter 靠这个对象身份比对就能挡住。
			target.storage.yomi_ba_jiangfang_skip = trigger;
			await target.addSkill("yomi_ba_jiangfang_buff");
			if (!player.storage.yomi_ba_jiangfang_list) player.storage.yomi_ba_jiangfang_list = [];
			player.storage.yomi_ba_jiangfang_list.push(target);
		},
		group: ["yomi_ba_jiangfang_clear"],
	},
	yomi_ba_jiangfang_buff: {
		sub: true,
		mark: true,
		intro: {
			name: "降防",
			content: "直到对方的回合开始前，你受到【杀】的伤害+1。",
		},
		trigger: { player: "damageBegin3" },
		filter(event, player) {
			if (!event.card || get.name(event.card) !== "sha") return false;
			// 2026-10-31：跳过「触发降防的那张杀」——只对**此后**的杀生效
			if (player.storage.yomi_ba_jiangfang_skip === event) return false;
			return true;
		},
		async content(event, trigger, player) {
			trigger.num++;
		},
	},
	yomi_ba_jiangfang_clear: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { player: "phaseBegin" },
		filter(event, player) {
			return (player.storage.yomi_ba_jiangfang_list || []).length > 0;
		},
		async content(event, trigger, player) {
			for (const target of player.storage.yomi_ba_jiangfang_list) {
				target.removeSkill("yomi_ba_jiangfang_buff");
				delete target.storage.yomi_ba_jiangfang_skip; // 顺带清掉跳过标记
			}
			player.storage.yomi_ba_jiangfang_list = [];
		},
	},

	// —— 梓 / 梓（泳装）——
	yomi_ba_pojia: {
		trigger: { player: "phaseZhunbeiBegin" },
		filter(event, player) {
			return game.hasPlayer(current => current !== player);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "破甲：选择一名其它角色，令其受到的下一次伤害+1",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai(target) {
						if (target === player) return -1;
						const base = 1 - get.attitude(player, target); // 越敌对越高
						// ★ 反贼视角（2026-10-05 用户指定）：优先把"下一次伤害+1"给主公（加速击杀）；
						//   但主公**太健康**（比血最少的忠臣还高出 2 点以上）时，改给忠臣削主公羽翼。
						if (player.identity === "fan" && target.identity === "zhu") return base + 4;
						if (player.identity === "fan" && target.identity === "zhong") {
							const zhu = game.findPlayer(p => p.identity === "zhu");
							const zhong = game.filterPlayer(p => p.identity === "zhong");
							const lowest = zhong.length ? Math.min(...zhong.map(p => p.hp)) : -99;
							if (zhu && lowest > -99 && zhu.hp >= lowest + 2) return base + 3;
						}
						return base;
					}, // 负面标记：只给敌人
				})
				.forResult();
			if (targets && targets.length) await targets[0].addSkill("yomi_ba_pojia_buff");
		},
	},
	yomi_ba_pojia2: {
		// ⚠️ 必须是 damageAfter（伤害结算**之后**）而不是 damageBegin1：
		//   若在伤害前判定，判出来的"下一次伤害+1"会立刻作用在**正在结算的这次伤害**上
		//   （实机 2026-10-05：一判定成功就当次伤害立刻 +1，与设计"下一次"不符）
		trigger: { source: "damageAfter" },
		filter(event, player) {
			// 卡面：你的回合中，你对其它角色造成伤害时 —— 且要真的造成了伤害
			return _status.currentPhase === player && event.player && event.player !== player && event.num > 0;
		},
		async content(event, trigger, player) {
			const judge = await player.judge(card => (get.suit(card) === "club" ? 1 : 0)).forResult();
			if (judge.bool) await trigger.player.addSkill("yomi_ba_pojia_buff");
		},
	},
	yomi_ba_pojia_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { player: "damageBegin3" },
		async content(event, trigger, player) {
			trigger.num++;
			player.removeSkill("yomi_ba_pojia_buff");
		},
	},
	yomi_ba_zuandan: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(current => current !== player);
		},
		prompt: "弃置两张牌，对一名其它角色依次使用两张不计入次数的【杀】",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "钻弹：选择目标",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai: aiEnemy(player), // 伤害技能：优先打敌人
				})
				.forResult();
			if (!targets || !targets.length) return;
			for (let i = 0; i < 2; i++) await player.useCard({ name: "sha" }, targets[0]).set("addCount", false);
		},
		ai: { order: 1, result: { player: 1 } },
	},
	yomi_ba_zuandan2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(current => current !== player);
		},
		prompt: "弃置两张牌，对一名其它角色使用一张不计入次数的【杀】，其获得「寒」标记",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "钻弹：选择目标",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					// ★「寒」是负面标记 → AI 不该给队友挂
					ai(target) {
						if (target === player) return 0;
						return 1 - get.attitude(player, target);
					},
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// ⚠️ 目标可能被别的技能改写（如星野【前排】把单目标【杀】改成"以星野为唯一目标"），
			//   所以「寒」必须挂给**实际被打到的人**，而不是玩家最初选的那个人（2026-10-06 实机 BUG）。
			const evt = player.useCard({ name: "sha" }, target).set("addCount", false);
			await evt;
			let victims = (evt.targets || []).filter(t => t !== player && t.isAlive());
			if (!victims.length) victims = [target];
			for (const victim of victims) {
				// 「寒」标记上限为一个
				if (victim.hasSkill("yomi_ba_han_buff")) continue;
				victim.addSkill("yomi_ba_han_buff");
				victim.storage.yomi_ba_han_count = 0;
				victim.markSkill("yomi_ba_han_buff");
				game.log(victim, "获得了「寒」标记");
			}
		},
		ai: { order: 5, result: { player: 1 } },
	},
	yomi_ba_han_buff: {
		sub: true,
		mark: true,
		marktext: "寒",
		// ★ 计数存在 storage[技能id]（= storage.yomi_ba_han_buff），并用 intro.markcount 读出——
		//   引擎 updateMark 只认 intro.markcount / storage[技能id]，旧版把数字写在
		//   storage.yomi_ba_han_count 上 → 角标永远显示不出数字（2026-10-09 修复）
		intro: {
			name: "寒",
			// 用函数读自己传入的 storage（= storage["yomi_ba_han_buff"] 的值），
			// 不要写 "expansion"（那是「按 gaintag 数牌」的专用值，与数字计数无关）
			markcount: storage => storage || 0,
			content(storage, player) {
				return `已判定 ${storage || 0}/4 次`;
			},
		},
		trigger: { player: "phaseJieshuBegin" },
		forced: true,
		async content(event, trigger, player) {
			player.storage.yomi_ba_han_buff = (player.storage.yomi_ba_han_buff || 0) + 1;
			player.markSkill("yomi_ba_han_buff");
			const judge = await player.judge(card => (get.color(card) === "black" ? 1 : 0)).forResult();
			if (judge.bool) await player.damage(1);
			if (player.storage.yomi_ba_han_buff >= 4) {
				// removeSkill 内部走 unmarkSkill，会一并删掉 storage["yomi_ba_han_buff"]
				player.removeSkill("yomi_ba_han_buff", true);
			}
		},
	},

	// —— 日奈（礼服）：周备 / 开幕 / 终射 ——
	// 周备：锁定技，你造成的火焰伤害翻倍，其数值不受你与目标以外效果的影响
	//   双保险：主技能与载体都挂 source: damageBegin3/4（幂等，只翻一次），避免单条路径没注册而失效
	yomi_ba_zhoubei: {
		forced: true,
		locked: true,
		// 载体（本包同款写法）：与主技能一起挂 damageBegin3/4，幂等函数保证只翻一次
		group: ["yomi_ba_zhoubei_lock"],
			// 【Patch4 · 乘除区】×2 用 priority -1：加减类全在 priority 0，降序排序（gameEvent.ts:424/426/573）
			//   ⇒ 值大先跑，故乘区用负值才能「先加后乘」。
			priority: -1,
			trigger: { source: ["damageBegin3", "damageBegin4"] },
		filter(event, player) {
			return event.nature === "fire" && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			// ⚠️ 判断「哪一步」必须用 event.triggername：damage 类触发的 trigger.name 恒为 "damage"
			zhoubeiDamage(event.triggername, trigger, player);
		},
	},
	yomi_ba_zhoubei_lock: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
			// 【Patch4 · 乘除区】同主技能：与 yomi_ba_zhoubei 保持在同一个 tier（幂等函数只翻一次）
			priority: -1,
			trigger: { source: ["damageBegin3", "damageBegin4"] },
		filter(event, player) {
			return event.nature === "fire";
		},
		async content(event, trigger, player) {
			zhoubeiDamage(event.triggername, trigger, player);
		},
	},
	yomi_ba_kaimu: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3;
		},
		prompt: "弃置三张牌，直到本阶段结束获得「终射」并进入集中状态",
		derivation: ["yomi_ba_zhongshe", "yomi_ba_jizhong"],
		async content(event, trigger, player) {
			// ⚠️ 必须先把「终射」的全部运行时状态清干净：终射是临时技能，
			//   上一阶段结束时技能被摘掉，但它留在 player.storage 上的 lock / lock_at / count / third / pending
			//   不会自动清 —— 尤其 lock_at 记的是**上一回合**的已用牌数，新回合 getHistory 归零后
			//   自愈解锁永远不成立，于是再次开幕也不会再给终射（2026-10-05 用户实机踩到）。
			delete player.storage.yomi_ba_zhongshe_lock;
			delete player.storage.yomi_ba_zhongshe_lock_at;
			delete player.storage.yomi_ba_zhongshe_own;
			delete player.storage.yomi_ba_zhongshe_third;
			delete player.storage.yomi_ba_zhongshe_pending;
			player.storage.yomi_ba_zhongshe_count = 0;
			player.addTempSkill("yomi_ba_zhongshe", { player: ["phaseUseEnd", "phaseAfter"] });
			player.addTempSkill("yomi_ba_jizhong", { player: ["phaseUseEnd", "phaseAfter"] });
		},
			ai: {
				// 手牌越多越值得（弃 3 张 → 最多 3 张伤害翻倍的火杀 + 溅射）：≥5 张时高优先
				order(card, player) {
					if (!player) return 1;
					const n = player.countCards("h");
					return n >= 5 ? 8 : n >= 4 ? 3 : 0;
				},
				result: () => ({ player: 1 }),
			},
	},
	yomi_ba_jizhong: {
		sub: true,
		mark: true,
		intro: { name: "集中", content: "你处于集中状态：不受嘲讽类效果影响。" },
	},
	yomi_ba_zhongshe: {
		enable: "phaseUse",
		derivation: [],
		filter(event, player) {
			if (player.storage.yomi_ba_zhongshe_lock) {
				// ★ 自愈解锁：发动终射后只要**再使用过任意一张牌**（含装备）即可再次发动。
				//   不依赖 useCardAfter 钩子是否生效 —— 用「本回合已使用牌数」直接比大小。
				//   lock_at 记的是「发动那一刻的已用牌数 + 1」（+1 ＝下面那张火杀自己），
				//   所以火杀本身不算「使用牌后」，必须**额外**再用一张牌才解锁。
				const count = player.getHistory("useCard").length;
				if (count > (player.storage.yomi_ba_zhongshe_lock_at || 0)) {
					delete player.storage.yomi_ba_zhongshe_lock;
					delete player.storage.yomi_ba_zhongshe_own;
				}
			}
			return (player.storage.yomi_ba_zhongshe_count || 0) < 3 && !player.storage.yomi_ba_zhongshe_lock && game.hasPlayer(c => c !== player);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "终射：选择一名其它角色",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai: aiEnemy(player), // 伤害技能：优先打敌人
				})
				.forResult();
			if (!targets || !targets.length) return;
			// ⚠️ 次数必须在**确认目标之后**才 +1：否则玩家取消会白烧一次（第 3 次取消更会导致本阶段再也发不出）
			player.storage.yomi_ba_zhongshe_count = (player.storage.yomi_ba_zhongshe_count || 0) + 1;
			const third = player.storage.yomi_ba_zhongshe_count === 3;
			const target = targets[0];
			player.storage.yomi_ba_zhongshe_lock = true; // 使用牌后才可再次发动
			// 记下「已用牌数 + 1」（+1 是下面那张火杀自己）→ 之后 filter 用它可以自愈解锁
			player.storage.yomi_ba_zhongshe_lock_at = player.getHistory("useCard").length + 1;
			player.storage.yomi_ba_zhongshe_own = true; // 下一次 useCardAfter 是自己这张火杀，不算「使用牌后」
			player.addTempSkill("yomi_ba_zhongshe_watch", { player: ["phaseUseEnd", "phaseAfter"] });
			// 第三次发动：本阶段内造成的所有伤害翻倍
			// ★ 终射语音（用户 2026-10-05 设定）：第 3 次发动播「（3）」那一组，否则播普通组
			//   导入时普通音频排在 1~3，带（3）的排在 4~6（见 tools/voice_auto_import.py）
			{
				const base = third ? 4 : 1;
				const idx = [base, base + 1, base + 2].randomGet();
				if (lib.config.background_speak) game.playAudio("skill", `yomi_ba_zhongshe${idx}.ogg`);
				const text = lib.translate[`#yomi_ba_zhongshe${idx}`];
				if (text) player.say(text);
			}
			if (third) {
				// 第三次发动：本次火杀造成的一切伤害翻倍（载体 filter 读的就是这个键）
				player.storage.yomi_ba_zhongshe_third = true;
				player.addTempSkill("yomi_ba_zhongshe_double", { player: ["phaseUseEnd", "phaseAfter"] });
			}
			player.storage.yomi_ba_zhongshe_pending = { target, third };
			await player.useCard({ name: "sha", nature: "fire" }, target).set("addCount", false);
		},
		ai: { order: 1, result: { player: 1 } },
	},
	yomi_ba_zhongshe_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		// ⚠️ damageAfter 必须用 **source** 角色（本体同理，见 character/diy/skill.js:9020）：
		//   用 player 的话只会捕获「自己受到伤害」，根本等不到自己造成的伤害 → 判定/邻家伤害永远不触发。
		trigger: { player: "useCardAfter", source: "damageAfter" },
		filter(event, player, triggername) {
			// ⚠️ 触发技 filter 第一参是「被触发的事件」（没有 triggername 字段），触发名在**第三参**
			//   这里写错 → useCardAfter 分支从未生效（实机"终射不刷新"的元凶之一）
			if (triggername === "useCardAfter") return true;
			return !!player.storage.yomi_ba_zhongshe_pending;
		},
		async content(event, trigger, player) {
			if (event.triggername === "useCardAfter") {
				if (player.storage.yomi_ba_zhongshe_own) {
					// 自己这张火杀结算完：它不算「使用牌后」，但要作废挂起（避免判定延后到下一次伤害）
					delete player.storage.yomi_ba_zhongshe_own;
				} else if (trigger.player === player) {
					// 真正又使用了一张牌 → 刷新，允许再次发动
					delete player.storage.yomi_ba_zhongshe_lock;
				}
				delete player.storage.yomi_ba_zhongshe_pending;
				delete player.storage.yomi_ba_zhongshe_third; // 翻倍只作用于本次火杀
				return;
			}
			const pending = player.storage.yomi_ba_zhongshe_pending;
			// 只认「那一张火杀」造成的、且真的造成了（num>0）的伤害
			if (!pending) {
				// 窗口内没有「那张火杀」的伤害（如被闪）→ 清旗兜底，避免翻倍载体残留到本阶段其它伤害上
				delete player.storage.yomi_ba_zhongshe_third;
				player.removeSkill("yomi_ba_zhongshe_double");
				return;
			}
			if (trigger.source !== player) return;
			if (!trigger.card || get.name(trigger.card) !== "sha") return;
			if (!(trigger.num > 0)) return;
			delete player.storage.yomi_ba_zhongshe_pending;
			// ★ 以**实际受伤者**为基准（目标可能被【前排】之类的技能改写，2026-10-06）
			const target = (trigger.player && trigger.player.isAlive() ? trigger.player : null) || pending.target;
			const { bool } = await player
				.chooseBool("终射：进行一次判定，若为红色，对目标的上家或下家造成0.5点火焰伤害？")
				// ★ AI：上家与下家**都是队友**时不做这个判定（避免误伤）
				.set("ai", () => {
					const list = [target.previous, target.next].filter(i => i && i !== player);
					if (!list.length) return false;
					return list.some(i => get.attitude(player, i) < 0);
				})
				.forResult();
			if (!bool) {
				clearZhongsheDouble(player);
				return;
			}
			const judge = await player.judge(card => (get.color(card) === "red" ? 1 : 0)).forResult();
			if (!judge.bool) {
				clearZhongsheDouble(player);
				return;
			}
			const list = [target.previous, target.next].filter(i => i && i !== player);
			if (!list.length) {
				clearZhongsheDouble(player);
				return;
			}
			const { targets } = await player
				.chooseTarget({
					prompt: "终射：选择目标的上家或下家",
					filterTarget(card, p, t) {
						return list.includes(t);
					},
					selectTarget: 1,
					forced: true,
					ai: aiEnemy(player), // 溅射也优先打敌人
				})
				.forResult();
			if (targets && targets.length) {
				player.storage.yomi_ba_zhongshe_neighbor = true;
				await targets[0].damage(0.5, player, "fire");
				delete player.storage.yomi_ba_zhongshe_neighbor;
			}
			clearZhongsheDouble(player);
		},
	},
	yomi_ba_xuanyun: {
		round: 1,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return game.hasPlayer(current => current !== player);
		},
		// ★ AI：只有此刻确实存在敌人可指时才发动（否则选出 0 人＝白烧「每轮一次」）
		check(event, player) {
			return game.hasPlayer(t => t !== player && get.attitude(player, t) < 0);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "眩晕：指定至多三名其它角色，其在本回合使用的第一张牌会被抵消",
					filterTarget: lib.filter.notMe,
					selectTarget: [0, 3],
					// ★ 眩晕只给敌人，且威胁越大（手牌越多）越优先
					ai(target) {
						if (target === player) return -1;
						if (get.attitude(player, target) >= 0) return -1;
						return 1 + target.countCards("h") * 0.5;
					},
				})
				.forResult();
			for (const target of targets || []) {
				target.addTempSkill("yomi_ba_xuanyun_buff", { global: "phaseAfter" });
				target.storage.yomi_ba_xuanyun_used = false;
				target.markSkill("yomi_ba_xuanyun_buff");
			}
		},
	},
	yomi_ba_xuanyun_buff: {
		sub: true,
		marktext: "眩",
		intro: { name: "眩晕", content: "你本回合使用的第一张牌会被抵消。" },
		trigger: { player: "useCard" },
		forced: true,
		silent: true,
		firstDo: true,
		filter(event, player) {
			return !player.storage.yomi_ba_xuanyun_used;
		},
		async content(event, trigger, player) {
			player.storage.yomi_ba_xuanyun_used = true;
			yomiEnsureNeutralizeTarget(trigger);
			trigger.neutralize();
			// 抵消后必须让这张牌进弃牌堆（否则会滞留在手里 —— 与「应对」同一类 BUG）
			await yomiDiscardNeutralizedCards(trigger);
			game.log(player, "被【眩晕】抵消了", trigger.card);
		},
	},
	yomi_ba_zhongmu: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2;
		},
		prompt: "弃置两张牌，对至多三名与你距离2以内的角色各使用一张不计入次数的火【杀】",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "终幕：选择至多三名与你距离2以内的角色",
					filterTarget(card, p, t) {
						return t !== p && get.distance(p, t) <= 2;
					},
					selectTarget: [1, 3],
					forced: true,
					ai: aiEnemy(player),
				})
				.forResult();
			for (const target of targets || []) {
				await player.useCard({ name: "sha", nature: "fire" }, target).set("addCount", false);
			}
		},
		ai: {
			// 距离 2 以内的残血敌人越多越值得
			order(card, player) {
				if (!player) return 1;
				const weak = game
					.filterPlayer(t => t !== player && get.attitude(player, t) < 0)
					.filter(t => t.hp <= 2 && get.distance(player, t) <= 2).length;
				return 1 + weak * 3;
			},
			result: () => ({ player: 1 }),
		},
	},
	yomi_ba_huandan: {
		round: 1,
		trigger: { player: "useCardAfter" },
		filter(event, player) {
			return !!event.card && get.name(event.card) === "sha" && event.targets && event.targets.length;
		},
		// ★ AI：手里有【杀】就不发动，避免手牌信息泄露
		check(event, player) {
			return !player.countCards("h", c => get.name(c) === "sha");
		},
		async content(event, trigger, player) {
			const target = trigger.targets[0];
			await player.showHandcards("换弹");
			if (player.countCards("h", card => get.name(card) === "sha")) return;
			await player.draw(1);
			player.storage.yomi_ba_huandan_target = target;
			player.addSkill("yomi_ba_huandan_buff");
		},
	},
	yomi_ba_zhongmu2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3;
		},
		prompt: "弃置三张牌，对一名或两名相邻的角色各依次使用两张不计入次数的火【杀】",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "终幕：选择一名或两名相邻的角色",
					filterTarget(card, p, t) {
						return t !== p;
					},
					selectTarget: [1, 2],
					forced: true,
					ai: aiEnemy(player),
				})
				.forResult();
			let list = targets || [];
			if (list.length === 2 && list[0].next !== list[1] && list[0].previous !== list[1]) {
				list.length = 1; // 两名必须相邻（环形相邻也算）→ 不相邻时只对第一位生效
			}
			for (const target of list) {
				for (let i = 0; i < 2; i++) {
					await player.useCard({ name: "sha", nature: "fire" }, target).set("addCount", false);
				}
			}
		},
		ai: {
			// 衡量「弃 3 张牌」与「2 张火杀收益」：手上用不出去的牌（价值 ≤4）够 3 张才划算
			order(card, player) {
				if (!player) return 1;
				const low = player.getCards("h").filter(c => (get.value(c, player) || 1) <= 4).length;
				return low >= 3 ? 5 : 1;
			},
			result: () => ({ player: 1 }),
		},
	},
	yomi_ba_huandan_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		trigger: { source: "damageBegin1" },
		filter(event, player) {
			return player.storage.yomi_ba_huandan_target && event.player === player.storage.yomi_ba_huandan_target;
		},
		async content(event, trigger, player) {
			trigger.num++;
			delete player.storage.yomi_ba_huandan_target;
			player.removeSkill("yomi_ba_huandan_buff");
		},
	},

};

/** 通用 AI：越敌对越优先（伤害/负面技能用；自己不给分） */
function aiEnemy(player) {
	return function (target) {
		if (target === player) return -1;
		return 1 - get.attitude(player, target);
	};
}

/** 通用 AI：越友方越优先、**自己永远最高**（增益/回复类技能用） */
function aiAlly(player) {
	return function (target) {
		if (target === player) return 4; // 比任何队友都高，保证 AI 先给自己
		return 1 + get.attitude(player, target) / 2;
	};
}

// ================================================================
// 前排 —— 本包第一个「会重复出现很多次」的技能
//   卡面：游戏开始时，你选择一名其它角色，只要你存活，其使用伤害牌时必须尽可能包括你为目标。
//   实现要点：
//     · 主技能在 gameStart（以及自己复活时）让玩家强制选一名其他角色，记入 `storage[<id>_target]`；
//     · 载体子技能挂在**自己**身上做全局观察：被盯的人使用伤害牌、且你不在目标里、
//       且你能被合法指定（含攻击范围）时，把你加进目标列表（`trigger.targets.add(player)`）。
//       先例：character/jsrg/skill.js:186（`trigger.targets.add(player)` + `lib.filter.targetEnabled`）。
//     · 「只要你存活」：载体只在自己身上，自己不存活就不会触发。
// ================================================================
function makeQianpai(id) {
	const force = `${id}_force`;
	return {
		[id]: {
			forced: true,
			locked: true,
			// 专属台词 2 条（.ogg）：#<技能id>1/2 ↔ audio/skill/<技能id>1|2.ogg
			audio: "2:ogg",
			// 【设计确认 2026-10-05】选择时机 = **开局（游戏开始时）**，卡面原文即如此（不是自己第一个回合）。
			//   三个时机一起挂、谁先到谁选，选完用 `_chosen` 占位，后续时机自动跳过：
			//     · global:"gameStart"   —— 身份模式开局时 mode 会 trigger("gameStart")（mode/identity.js:416）
			//     · player:"enterGame"   —— 引擎为角色建的 enterGame 事件（game/index.js:9985 triggerEnter）
			//     · player:"phaseBegin"  —— 兜底：万一前两个时机都没赶上，至少自己第一个回合能选上
			//   触发时会在战斗日志里打印「触发时机」，便于确认究竟是哪个时机生效。
			trigger: { global: ["gameStart"], player: ["enterGame", "phaseBegin"] },
			filter(event, player) {
				return !player.storage[`${id}_chosen`];
			},
			async content(event, trigger, player) {
				if (player.storage[`${id}_chosen`]) {
					return;
				}
				// 先占位：同一次开局里多个时机不会重复弹窗
				player.storage[`${id}_chosen`] = true;
				const timing = event.triggername || trigger.triggername || trigger.name || "?";
				const { bool, targets } = await player
					.chooseTarget({
						prompt: "前排：选择一名其他角色（只要你存活，其使用伤害牌时必须尽可能以你为目标）",
						filterTarget: lib.filter.notMe,
						selectTarget: 1,
						forced: true,
						ai(target) {
							// 优先盯住敌对角色
							return -get.attitude(player, target);
						},
					})
					.forResult();
				if (!bool || !targets || !targets.length) {
					// 没选上（forced 理论上不会发生）→ 解除占位，留给下一个时机再问
					delete player.storage[`${id}_chosen`];
					game.log(player, "的【前排】选择目标失败（触发时机：" + timing + "），将在下个时机重试");
					return;
				}
				player.storage[`${id}_target`] = targets[0];
				player.addSkill(force);
				game.log(player, "的【前排】在【" + timing + "】时机紧盯", targets[0]);
			},
		},
		[force]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { global: "useCard" },
			filter(event, player) {
				// 集中状态（日奈礼服【开幕】）：不受嘲讽类效果影响 —— 注意要看**被强制的一方**
				//   （event.player 就是被前排盯住的那名角色）；写成技能持有者（星野）是死代码（子代理复核指出）
				if (event.player && event.player.hasSkill("yomi_ba_jizhong")) {
					return false;
				}
				// 「被要求使用/响应」的牌不改目标（如借刀杀人目标被 filterTarget 锁死，改了会自相矛盾）
				if (event.respondTo) {
					return false;
				}
				const target = player.storage[`${id}_target`];
				if (!target || !player.isAlive()) {
					return false;
				}
				// 只盯「被选定那名角色」使用的牌
				if (event.player !== target) {
					return false;
				}
				if (!event.card || !get.tag(event.card, "damage")) {
					return false;
				}
				if ((event.targets || []).includes(player)) {
					return false;
				}
				// 已被排除的牌不再把你加回去（否则可能出现"唯一目标是被排除的你"→ 谁都不结算）
				if (event.all_excluded || (event.excluded || []).includes(player)) {
					return false;
				}
				if (!event.targets || !event.targets.length) {
					return false;
				}
				// 「尽可能」= 你在合法目标之内（含攻击范围）才强制加入
				// 用 targetEnabled2（本体"追加目标"类技能的统一用法，覆盖 mod.targetEnabled / modTarget 等）
				return lib.filter.targetEnabled2(event.card, event.player, player) && lib.filter.targetInRange(event.card, event.player, player);
			},
			async content(event, trigger, player) {
				// ★ 「必须尽可能包括你为目标」的落地（2026-10-05 用户实机纠正）：
				//   「尽可能」= 在能选多目标时**把你加进去**；但**单目标**伤害牌（如普通【杀】）
				//   必须以你为**唯一**目标 —— 不能让他去打别人，然后再把你补进来。
				//   判定方式用「实际目标数 === 1」而不是卡的 selectTarget：这样方天画戟这类
				//   临时扩目标的情况仍然只是「把你加进去」，不会被强制清空。
				//   ⚠️ 必须**重新赋值数组**：useCard 常常直接引用调用方的 targets 数组
				//   （player.useCard 对 players 数组是引用赋值），就地清空会污染调用方（子代理复核指出）。
				if (trigger.targets.length === 1) {
					trigger.targets = [player];
					game.log(player, "因【前排】成为了", trigger.card, "的唯一目标");
					return;
				}
				trigger.targets = trigger.targets.concat(player);
				game.log(player, "因【前排】成为了", trigger.card, "的目标");
			},
		},
	};
}

// ================================================================
// 推进（id 保持 yomi_ba_tuijin：推近/推进 拼音相同，不动 id）
//   卡面：每轮限一次，其它角色的回合，当其使用一张牌时，你可弃两张牌，令该使用无效，
//         该牌回到手牌且直到其下个回合开始时不可使用。那之后，你获得一点护甲值。
//   实现要点：
//     · `round: 1` = 引擎原生「每轮限一次」。
//     · 「令该使用无效」= `trigger.neutralize()`（引擎标准：untrigger + finish，见 gameEvent.ts:692）。
//     · 「该牌回到手牌」= 无效后立刻 `user.gain(cards, "gain2")`。
//     · 「直到其下个回合开始时不可使用」= 在牌实例上记 `storage[<id>_ban] = user.phaseNumber`，
//       并给使用者挂载体子技能：`mod.cardEnabled` 判「标记 === user.phaseNumber」时禁用；
//       使用者下个回合开始时 `phaseNumber` 自增 → 标记自然失效（无需额外清理）。
//     · 「你获得一点护甲值」= `player.changeHujia(1)`。
// ================================================================
function makeTuijin(id) {
	const ban = `${id}_ban`;
	return {
		[id]: {
			round: 1,
			// 专属台词 2 条（.ogg）
			audio: "2:ogg",
			trigger: { global: "useCard" },
			// ★ AI 开关（触发技只有 check 能控）：推进=弃 2 张换「一张牌失效」+1 护甲，
			//   弃掉的牌对手之后仍可能用，所以只有**关键时机**才值得（2026-10-05 用户指定的三种情形）
			check(event, player) {
				const user = event.player;
				const card = event.card;
				if (!user || !card || user === player) return false;
				const name = get.name(card);
				const targets = event.targets || [];
				// ① 被拆/被顺、且自己手牌 ≤2：既保住之后的出牌能力，又顺手拿 1 护甲
				if ((name === "guohe" || name === "shunshou") && targets.includes(player) && player.countCards("h") <= 2) {
					return true;
				}
				// ② 敌人要用【酒】/【桃】（自救或救队友）：打断关键回复，可能直接送走一个敌人
				if ((name === "tao" || name === "jiu") && get.attitude(player, user) < 0) {
					return true;
				}
				// ③ 敌人对己方残血角色（含主公）使用伤害牌：保护
				if (get.tag(card, "damage") && get.attitude(player, user) < 0) {
					if (targets.some(t => t.hp <= 2 && (t === player || get.attitude(player, t) > 0))) return true;
				}
				return false;
			},
			filter(event, player) {
				// 只在自己以外的角色回合、其使用一张**实体牌**时可用（虚拟牌无法「回到手牌」）
				if (event.player === player) {
					return false;
				}
				if (_status.currentPhase === player) {
					return false;
				}
				if (!event.card || !event.cards || !event.cards.length) {
					return false;
				}
				// 代价是弃两张牌
				return player.countCards("he") >= 2;
			},
			async content(event, trigger, player) {
				const user = trigger.player;
				const cards = trigger.cards.slice();
				const discard = await player
					.chooseToDiscard({
						position: "he",
						selectCard: 2,
						forced: true,
						prompt: "推进：弃两张牌，令此牌的使用无效并回到其手牌",
					})
					.forResult();
				if (!discard.bool || !discard.cards || discard.cards.length < 2) {
					return;
				}
				game.log(player, "发动【推进】，令", user, "使用的", trigger.card, "无效");
				// ① 令该使用无效（先补 target，见 helper 注释）
				yomiEnsureNeutralizeTarget(trigger);
				trigger.neutralize();
				// ② 该牌回到使用者手牌
				if (cards.length) {
					await user.gain(cards, "gain2");
					// ③ 直到其下个回合开始时不可使用
					for (const card of cards) {
						card.storage[`${id}_ban`] = user.phaseNumber;
					}
					if (!user.hasSkill(ban)) {
						user.addSkill(ban);
					}
				}
				// ④ 你获得一点护甲值
				await player.changeHujia(1);
			},
		},
		[ban]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			// 自己的回合开始 → 清掉过期标记，身上再没有被禁的牌就摘掉载体（避免残留技能）
			trigger: { player: "phaseBegin" },
			async content(event, trigger, player) {
				let still = false;
				for (const card of player.getCards("hej")) {
					const mark = card.storage[`${id}_ban`];
					if (mark === undefined) {
						continue;
					}
					if (mark < player.phaseNumber) {
						// 已过期（使用者回合已翻页）→ 删除标记
						delete card.storage[`${id}_ban`];
					} else {
						still = true;
					}
				}
				if (!still) {
					player.removeSkill(ban);
				}
			},
			mod: {
				// ⚠️ 必须用 `cardEnabled2` 而不是 `cardEnabled`（2026-10-05 实机踩坑：被禁的【桃】马上又被用掉）：
				//   · 引擎的 `cardEnabled` 会先把实体牌 `get.autoViewAs` 成虚拟牌再查 mod → 牌实例上的标记丢了；
				//   · `cardEnabled2` 只在「传入的是实体牌」时被调用（library/index.js:11320 / 11370），
				//     且 **cardEnabled 与 cardRespondable 都会优先查 cardEnabled2**；
				//   · 濒死时用【桃】自救走的是 respond 通道（cardRespondable），只有 cardEnabled2 拦得住。
				//   标记里存的是「被禁当时」使用者的 phaseNumber；到其下个回合开始时自增 → 自动解禁。
				cardEnabled2(card, player) {
					if (card.storage[`${id}_ban`] === player.phaseNumber) {
						return false;
					}
				},
			},
		},
	};
}

// ================================================================
// 缓救
//   卡面：觉醒技，任意角色回合结束时，若你的体力为1，你觉醒并回复一点体力，
//         之后的四个回合结束时，你均会回复一点体力。
//   实现要点：
//     · 主技能 `unique: true` + `forced: true`，触发时机 `global: "phaseJieshuBegin"`（回合结束时）。
//     · 觉醒后挂载体子技能：之后每个回合结束时回复 1 点，共 4 次；用 `game.phaseNumber`
//       跳过觉醒当下的那一次（否则同一次回合结束会回两次）。
// ================================================================
function makeHuanjiu(id) {
	const heal = `${id}_heal`;
	return {
		[id]: {
			unique: true,
			forced: true,
			locked: true,
			// 专属台词 2 条（.ogg）
			audio: "2:ogg",
			skillAnimation: true,
			animationColor: "legend",
			trigger: { global: "phaseJieshuBegin" },
			filter(event, player) {
				return !player.storage[id] && player.hp === 1;
			},
			async content(event, trigger, player) {
				player.awakenSkill(id);
				player.storage[id] = true;
				game.log(player, "觉醒【缓救】");
				// 觉醒当下先回复 1 点
				await player.recover(1);
				// 之后的四个回合结束时各回复 1 点（跳过本次）
				player.storage[`${id}_count`] = 4;
				player.storage[`${id}_skip`] = game.phaseNumber;
				if (!player.hasSkill(heal)) {
					player.addSkill(heal);
				}
			},
		},
		[heal]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			trigger: { global: "phaseJieshuBegin" },
			filter(event, player) {
				if (!player.storage[`${id}_count`]) {
					return false;
				}
				// 觉醒当下的那个回合不再重复回复
				return player.storage[`${id}_skip`] !== game.phaseNumber;
			},
			async content(event, trigger, player) {
				player.storage[`${id}_count`]--;
				await player.recover(1);
				if (!player.storage[`${id}_count`]) {
					player.removeSkill(heal);
				}
			},
		},
	};
}

// ================================================================
// 工厂函数（同名技能；每次返回全新对象）
// ================================================================
function makeHoupai(id) {
	return {
		[id]: {
			forced: true,
			locked: true,
			// 锁定技：其它角色计算与你间距离时+1（对照本体「马术」mashu 的 distance 写法）
			mod: {
				globalTo(from, to, distance) {
					return distance + 1;
				},
			},
		},
	};
}

// 冲浪：每轮开始时，弃一张牌，以此具有「英姿」「回血」「红克」「加攻」直到本技能再次发动
function makeChonglang(id) {
	return {
		[id]: {
			// 卡面没有「可以」→ **必发**：每轮开始必定弃一张牌（拿不出牌则无效果），不询问是否发动（2026-10-05 用户要求）
			forced: true,
			// 不显式写 silent：引擎对 yomi_+trigger+forced 会自动补 silent，
			// 而显式 silent 会让 popup 变 false → 自动语音播放被跳过（复查 high 项）
			trigger: { global: "roundStart" },
			filter(event, player) {
				return player.countCards("he") > 0;
			},
			derivation: ["yingzi", "yomi_ba_huixue", "yomi_ba_hongke", "yomi_ba_jiagong"],
			async content(event, trigger, player) {
				const discard = await player
					.chooseToDiscard({ position: "he", selectCard: 1, forced: true, prompt: "冲浪：弃置一张牌" })
					.forResult();
				if (!discard.bool || !discard.cards || !discard.cards.length) return;
				// ★ 重新获得衍生技之前，先清掉「已选过目标」的旗标：
				//   红克/加攻 的效果是「获得本技能时指定至多三名角色」，
				//   第二轮及以后重新获得它们时，必须**重新弹窗选人**（2026-10-05 用户要求）。
				delete player.storage.yomi_ba_hongke_done;
				delete player.storage.yomi_ba_jiagong_done;
				// 衍生技：先失去先前获得的，再获得新的（addAdditionalSkills 的 keep=false 语义）
				//   → 失去时会触发各自的 onremove（撤掉旧目标身上的 buff），获得时触发
				//     changeSkillsAfter → 红克/加攻 重新询问目标
				// ★ 重新授予衍生技：必须走引擎 API（它负责 additionalSkills 记账 + game.broadcast），
				//   并且**先显式移除旧的**——只有真正 removeSkill 才会触发各自 onremove
				//   （撤掉上一轮给目标挂的 buff），随后 changeSkillsAfter 再让 红克/加攻 重新弹窗选人。
				//   ⚠️ 不要手拼 changeSkills：那样技能会被写进 player.skills，之后再也回收不掉（曾踩）。
				const grant = ["yingzi", "yomi_ba_huixue", "yomi_ba_hongke", "yomi_ba_jiagong"];
				if (player.additionalSkills[id]) {
					await player.removeAdditionalSkills(id);
				}
				// keep 传 true：上面已显式移除；传 false 会因同名同时出现在 add/remove 而被去重成空操作
				await player.addAdditionalSkills(id, grant, true).set("popup", false);
				game.log(player, "的【冲浪】开始生效");
			},
		},
	};
}

// 掩体：出牌阶段限一次，弃两张牌，直到你下次发动本技能，获得两点临时护甲；有护甲时受到的属性伤害减半
function makeYanti(id) {
	const half = `${id}_half`;
	return {
		[id]: {
			enable: "phaseUse",
			usable: 1,
			position: "he",
			filterCard: true,
			selectCard: 2,
			filter(event, player) {
				return player.countCards("he") >= 2;
			},
			prompt: "弃置两张牌，获得两点临时护甲值（直到本技能下次发动）",
			async content(event, trigger, player) {
				// 「直到你下次发动本技能」→ 先清掉本技能上一次给的临时护甲
				clearTempHujiaByKey(player, id);
				gainTempHujia(player, 2, null, id);
				player.addSkill(half);
			},
			ai: {
				// 换来的护甲是**临时**的：满血（≥5）时不想用，除非手上有两张低价值牌顺便换
				order(card, player) {
					if (!player) return 1;
					if (player.hp >= 3) { // [AB-001 已批准转正 2026-11-13 18:10 创作者] 门槛 3 = 正式参数（确认集 ΔE=+0.352679、折算胜场差=+3.5）；⚠ low_power 仍保留至 zhu/nei 任一格累计 n≥4（薄格单局 ±0.09~0.125 可翻转判读）
						const low = player.getCards("h").filter(c => (get.value(c, player) || 1) <= 4).length;
						return low >= 2 ? 2 : 0;
					}
					return 2;
				},
				result: () => ({ player: 1 }),
			},
		},
		[half]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			// 【Patch3-b · 乘除区】同上：÷2 搬到 damageBegin4，priority -1（speed 在加减之后）
			priority: -1,
			trigger: { player: "damageBegin4" },
			filter(event, player) {
				return player.hujia > 0 && !!event.nature;
			},
			async content(event, trigger, player) {
				trigger.num = Math.floor(trigger.num / 2);
			},
			onremove(player) {
				// 临时护甲由「临」标记统一管理，这里不额外处理
			},
		},
	};
}

// 压射：真伤 —— ① 基础 ② 增益 ③ 大于1则-1 ④ 拆成若干 1 点 ⑤ 每点不可被归零；无视护甲；结束阶段摸两张
function makeYashe(id) {
	const guard = `${id}_guard`;
	const draw = `${id}_draw`;
	return {
		[id]: {
			forced: true,
			locked: true,
			group: [guard, `${id}_true`, draw],
		},
		[guard]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			trigger: { source: "damageBegin4" },
			filter(event, player) {
				return event.num > 0 && !event[`${id}_point`];
			},
			// ⚠️ 必须是 async：同步 content 会被引擎的 StepCompiler 重新编译成独立函数，
			//   工厂闭包里的 `id` 在编译后就丢了 → 运行期报 `id is not defined`（2026-10-05 实机踩到）。
			//   凡是引用工厂闭包变量的 content 一律写成 async。
			async content(event, trigger, player) {
				// 压射是纯容器技能（自身没有触发时机）→ 语音在这里手动播，只播一次
				game.trySkillAudio("yomi_ba_yashe", player, true, true);
				// ③ 大于 1 则 -1
				let num = trigger.num;
				if (num < 1) return; // 不足 1 点的小数伤害不拆分（避免 for 循环多打一次）
				if (num > 1) num -= 1;
				if (num <= 0) return;
				// ④ 取消原伤害，拆成 num 个 1 点
				trigger.cancel();
				for (let i = 0; i < num; i++) {
					const next = trigger.player.damage(1, player, trigger.nature, trigger.card);
					next.set(`${id}_point`, true); // ⑤ 标记「拆分出的 1 点」
					next.set("nohujia", true); // 无视护甲值
				}
				game.log(player, "的【压射】把", get.cnNumber(trigger.num), "点伤害拆成", get.cnNumber(num), "次 1 点");
			},
		},
		[`${id}_true`]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			trigger: { source: ["damageBegin2", "damageBegin3"] },
			filter(event, player) {
				// 拆分点：无条件归一到 1（既保证"不为 0"，也防止加攻/破甲等对拆分点二次加成）
				return !!event[`${id}_point`];
			},
			async content(event, trigger, player) {
				trigger.num = 1; // ⑤ 每一点不会因任何情况变为 0
			},
		},
		[draw]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			trigger: { player: "phaseJieshuBegin" },
			filter(event, player) {
				// getHistory 的文档明确是「当前回合内该玩家指定类型的历史事件」
				return player.getHistory("useCard").length >= 2;
			},
			async content(event, trigger, player) {
				await player.draw(2);
			},
		},
	};
}
// ================================================================
// 临时护甲（「临」标记）—— 用户 2026-10-05 设计
//   · 临时护甲直接加进 player.hujia（等价护甲，优先被消耗）
//   · 同时在 storage 里为「每一点」记一条 {key, expire}，标记显示「临」
//   · 护甲减少时先进先出扣除；到 expire 时限若标记仍在 → 扣掉对应护甲（不算受伤/失去体力）
// ================================================================
function refreshTempHujia(player) {
	const list = player.storage.yomi_ba_temp_hujia || [];
	if (!list.length) {
		delete player.storage.yomi_ba_temp_hujia;
		player.removeSkill("yomi_ba_temp_hujia");
		return;
	}
	player.addSkill("yomi_ba_temp_hujia");
	player.markSkill("yomi_ba_temp_hujia");
}

/** 获得 n 点临时护甲；expire 为清除时限键（"phaseBegin"＝自己下个回合开始；null＝只靠 key 清除） */
function gainTempHujia(player, num, expire, key) {
	if (!player.storage.yomi_ba_temp_hujia) player.storage.yomi_ba_temp_hujia = [];
	for (let i = 0; i < num; i++) player.storage.yomi_ba_temp_hujia.push({ key, expire });
	player.changeHujia(num);
	refreshTempHujia(player);
	game.log(player, "获得了", get.cnNumber(num), "点临时护甲");
}

/** 按来源 key 清除（例如「掩体」下次发动时清掉上次给的） */
function clearTempHujiaByKey(player, key) {
	const list = player.storage.yomi_ba_temp_hujia || [];
	let n = 0;
	for (let i = list.length - 1; i >= 0; i--) {
		if (list[i].key === key) {
			list.splice(i, 1);
			n++;
		}
	}
	if (n) reduceTempHujia(player, n);
	refreshTempHujia(player);
}

/** 到点清除 */
function expireTempHujia(player, expire) {
	const list = player.storage.yomi_ba_temp_hujia || [];
	let n = 0;
	for (let i = list.length - 1; i >= 0; i--) {
		if (list[i].expire === expire) {
			list.splice(i, 1);
			n++;
		}
	}
	if (n) reduceTempHujia(player, n);
	refreshTempHujia(player);
}

/** 扣护甲但不触发「临」标记的连带扣除（用 locked 旗标防重入） */
function reduceTempHujia(player, n) {
	// ⚠️ 不能用 storage 旗标：changeHujia 只把事件推进队列，真正执行在下一个 tick，
	//   旗标会在同一个同步块里就被删掉 → 到期清除会被误当成"被伤害消耗"而重复扣条目。
	//   正确做法：标记挂在**事件对象**上，随事件一起排队。
	const ev = player.changeHujia(-n);
	ev.yomi_ba_temp_removing = true;
}
/** 清掉「终射第 3 次」的翻倍状态（旗标 + 载体）：所有分支（含提前 return）都必须调用 */
function clearZhongsheDouble(player) {
	delete player.storage.yomi_ba_zhongshe_third;
	player.removeSkill("yomi_ba_zhongshe_double");
}

// ================================================================
// 周备：你造成的火焰伤害翻倍 + 数值锁定（第三方增/减无效，只有"取消"能影响）
//   · damageBegin3（增益结算完、且 awaited）：先加后乘 → 翻倍并记下锁定值
//   · damageBegin4（伤害真正打出前最后一步）：把数值拉回锁定值（除非这次伤害被 cancel）
//   · 幂等：同一伤害事件只翻一次（主技能与载体都挂此函数，互为双保险）
// ================================================================
function zhoubeiDamage(step, trigger, player) {
	// step 来自 event.triggername（"damageBegin3" / "damageBegin4"）——
	//   ⚠️ 不能看 trigger.name：damage 类触发传进来的是**伤害事件本身**，其 name 恒为 "damage"，
	//   这正是之前「周备不翻倍」的真因（代码永远走了 damageBegin4 分支）。
	//   语义（2026-10-05 用户选定 A 案）：翻倍后的数值**不再被任何后续效果修改**（第三方加/减都无效）。
	if (step === "damageBegin3") {
		if (trigger.yomi_ba_zhoubei_doubled) return;
		trigger.yomi_ba_zhoubei_doubled = true;
		trigger.num *= 2;
		trigger.set("yomi_ba_zhoubei_lock", trigger.num);
		return;
	}
	if (trigger._cancelled || trigger.cancelled) return;
	const lock = trigger.yomi_ba_zhoubei_lock;
	if (typeof lock === "number" && lock > 0) trigger.num = lock;
}

// ================================================================
// 每位武将的专属受伤 / 回复配音（**数据驱动**：条数由 audio/ 下实际存在的文件决定）
//   · hurt   ：受到伤害 / 失去体力 → 只出声、无台词（纯音效）
//   · recover：回复体力 → 出声 + 弹出与该音频一一对应的台词气泡
//   · 文件命名：audio/skill/<武将id>_hurt<序号>.<ext> / _recover<序号>.<ext>
//   · 生成方式：tools/voice_auto_import.py 按 VoiceLines 目录结构导入
// ================================================================
const VOICE_TABLE = {
	yomi_ba_azusa: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_azusa_swim: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hina: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hina_dress: { hurt: 2, recover: 2, ext: "ogg" },
	yomi_ba_hina_swim: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hoshino: { hurt: 2, recover: 2, ext: "ogg" },
	yomi_ba_hoshino_atk: { hurt: 2, recover: 2, ext: "ogg" },
	yomi_ba_hoshino_def: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hoshino_swim: { hurt: 2, recover: 2, ext: "ogg" },
	// —— 批次 02（2026-10-07 用户放好音频）：星野（临战）没有受伤/回复音频，故不在表内 ——
	yomi_ba_alice_maid: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_alice: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_alice_battle: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_key: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_ako: { hurt: 2, recover: 2, ext: "ogg" },
	yomi_ba_ako_dress: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_yuuka: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_yuuka_gym: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_yuuka_pajama: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hanako: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_hanako_swim: { hurt: 3, recover: 2, ext: "ogg" },
	// —— 批次 04（2026-10-18 用户放好音频）——
	//   · ext        ：单一扩展名，用模板串拼 <id>_hurt<序号>.<ext>
	//   · hurtFiles  ：逐文件列表（混合 ogg/mp3 必须逐个写，否则 404）
	//   · recoverFiles：同上
	yomi_ba_shiroko: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_shiroko_ride: { hurt: 3, recover: 2, ext: "ogg" },
	// 白子（泳装）：回复第 2 条是 .mp3 → 逐文件列表
	yomi_ba_shiroko_swim: {
		hurt: 2,
		recoverFiles: ["yomi_ba_shiroko_swim_recover1.ogg", "yomi_ba_shiroko_swim_recover2.mp3"],
		ext: "ogg",
	},
	yomi_ba_mika: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_mika_swim: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_wakamo: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_wakamo_swim: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_neru: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_neru_uniform: { hurt: 3, recover: 2, ext: "ogg" },
	yomi_ba_neru_bunny: { hurt: 3, recover: 2, ext: "ogg" },
	// 莉音：受伤第 2 条是 .mp3 → 逐文件列表
	yomi_ba_rio: {
		hurtFiles: [
			"yomi_ba_rio_hurt1.ogg",
			"yomi_ba_rio_hurt2.mp3",
			"yomi_ba_rio_hurt3.ogg",
			"yomi_ba_rio_hurt4.ogg",
		],
		recover: 2,
		ext: "ogg",
	},
	yomi_ba_rio_battle: { hurt: 3, recover: 3, ext: "ogg" },
	// 白子（恐怖）：受伤分两组（见文末 HURT_SPLIT_TABLE），这里只生成回复载体
	yomi_ba_shiroko_terror: { recover: 2, ext: "ogg" },
};

for (const cid of Object.keys(VOICE_TABLE)) {
	const v = VOICE_TABLE[cid];
	// hurtFiles（混合扩展名逐文件列表）也要生成载体
	if (v.hurt || v.hurtFiles) {
		skills[`${cid}_hurt`] = {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			sub: true,
			audio: v.hurtFiles ? v.hurtFiles : `${v.hurt}:${v.ext}`,
			audioNoText: true, // 自检工具用：只出声、不显示台词
			trigger: { player: ["damageEnd", "loseHpEnd"] },
			async content(event, trigger, player) {
				// 节流：压射会把一次伤害拆成多次 1 点 → 避免受伤语音叠播（复查 low 项）
				// 节流改用时间戳：无定时器、存档/联机后自动过期（setTimeout 一旦丢失会永久静音）
				const _cd = `${cid}_hurt_at`;
				const _now = Date.now();
				if (_now - (player.storage[_cd] || 0) < 800) return;
				player.storage[_cd] = _now;
				game.trySkillAudio(`${cid}_hurt`, player, true, true);
			},
		};
	}
	// recoverFiles（混合扩展名逐文件列表）也要生成载体
	if (v.recover || v.recoverFiles) {
		skills[`${cid}_recover`] = {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			sub: true,
			audio: v.recoverFiles ? v.recoverFiles : `${v.recover}:${v.ext}`,
			trigger: { player: "recoverEnd" },
			async content(event, trigger, player) {
				// 音频与台词一一对应：先定随机序号，再用同序号的文本
				// （有 recoverFiles 时用真实文件名，混合扩展名不会 404）
				const _n = v.recoverFiles ? v.recoverFiles.length : v.recover;
				const idx = Array.from({ length: _n }, (_, i) => i + 1).randomGet();
				if (lib.config.background_speak) {
					const _file = v.recoverFiles ? v.recoverFiles[idx - 1] : `${cid}_recover${idx}.${v.ext}`;
					game.playAudio("skill", _file);
				}
				const text = lib.translate[`#${cid}_recover${idx}`];
				if (text) player.say(text);
			},
		};
	}
}


// ================================================================
// 技能语音：按实际存在的音频文件补 audio 字段
//   （引擎里不写 audio 就完全不播 —— 复查 high 项）
//   · 冲浪：不能显式写 silent（见上），引擎护栏补的 silent 不会关 popup，故可自动播
//   · 压射：纯容器技能无触发时机，语音在 yomi_ba_yashe_guard 里手动播
//   · 终射：语音在其 content 里按「第几次发动」手动播，这里必须跳过（否则双播）
// ================================================================
const SKILL_VOICE = {
	chonglang: 2, huandan: 2, huban: 2, jiangfang: 2, jishe: 2, kaimu: 6, pojia: 2, pojia2: 2,
	sushe: 2, xuanyun: 2, yanti: 2, zhongmu: 2, zhongmu2: 2, zuandan: 3, zuandan2: 3,
};
for (const key of Object.keys(SKILL_VOICE)) {
	const skill = skills[`yomi_ba_${key}`];
	if (skill) skill.audio = `${SKILL_VOICE[key]}:ogg`;
}


// ================================================================
// 批次 02（2026-10-06）：12 武将 / 35 技能 + 内部载体
//   卡面转录与设计确认见工作区 `武将批次_02.md`（用户 2026-10-06 逐条拍板）
//   · 同名同效果 → 工厂加后缀：支援 ×3（makeZhiyuan）、前排 复用 makeQianpai
//   · 同名不同效果 → 独立实现：充能 / 光炮 / 换弹 / 暴击 / 补水 / 破甲
//   · 「独立乘区」类伤害（新星）＝ damageBegin3 先加后乘、damageBegin4 锁值（同周备）
//   · 「需要 N 张闪」＝ customArgs[目标id].shanRequired（本体【无双】的做法）
// ================================================================

/** 是否为「伤害牌」（引擎原生判断；自制伤害牌已补 ai.tag.damage） */
function isDamageCard(card) {
	return !!get.is.damageCard(card);
}

/** 伤害事件对应的 useCard 事件（没有则 null） */
function parentUseCard(event) {
	// ⚠️ 入口防御：实机报过 `evt.getParent is not a function`（yomi_char_ba/skill.js:1625 ，
	//    事件链 arrangeTrigger ← damage）—— 入参不一定是事件对象，直接调会抛 TypeError ✗
	if (!event || typeof event.getParent !== "function") return null;
	return event.getParent("useCard") || null;
}

/** 伤害是否来自「仅指定一名角色为目标」的伤害牌 */
function fromSingleTargetCard(event) {
	const evt = parentUseCard(event);
	return !!evt && (evt.targets || []).length === 1;
}

/** 是否是「铁索连环」传导出来的伤害（本项目统一：**传导伤害不重复吃加成**）。
 *  ✅ 用引擎自带的 `event.notLink()`：它判断本事件的父事件是不是 `_lianhuan`/`_lianhuan2`
 *  （即铁索连环的传导事件），摩拉克斯·【武神】本来就在用它。
 *  ⚠️ 这是**本项目自定义取舍**（偏离本体：本体对传导伤害会重新触发加成类技能），
 *  目的是让数值符合直觉 —— 同一张【杀】打连环角色时，被传导者不该比原目标多挨几点。 */
function isChainedDamage(event) {
	return typeof event.notLink === "function" && !event.notLink();
}

/** 向上找最近一个带 targets 的祖先事件（用于判断「多目标效果」） */
function nearestTargetsEvent(event) {
	// ⚠️ 入口防御（2026-10-08 实机 bug：evt.getParent is not a function）
	if (!event || typeof event.getParent !== "function") return null;
	let evt = event.getParent();
	for (let i = 0; i < 6 && evt; i++) {
		if (evt.targets) return evt;
		if (typeof evt.getParent !== "function") break;
		evt = evt.getParent();
	}
	return null;
}

/** 向上找最近一个带数字 shanRequired 的祖先事件（本体【杀】的每目标事件，名字＝卡名 "sha"）
 *  ⚠️ 不能用 getParent("useCardToPlayered")：那是 useCard 的**兄弟**事件，不在 damage 的祖先链上
 *  （祖先链是 damage → sha（卡名事件）→ useCard，见 content.ts:10343 与 10368-10375） */
function shanRequiredEvent(event) {
	let evt = event.getParent();
	for (let i = 0; i < 6 && evt; i++) {
		if (typeof evt.shanRequired === "number") return evt;
		evt = evt.getParent();
	}
	return null;
}

/** 造成「技能伤害」：0 点伤害会被引擎的 filterStop 直接 finish（damageBegin1~4 根本不触发），
 *  所以若来源拥有本包【解放】，必须在 damage() 返回后、await 之前把 num 抬到 1，并打标记让解放跳过二次 +1。 */
function damageSkill(target, num, source, nature) {
	let n = num;
	let pre = false;
	if (source && source.hasSkill("yomi_ba_jiefang")) {
		n += 1;
		pre = true;
	}
	const evt = target.damage(n, source, nature);
	if (pre) evt.set("yomi_ba_jiefang_pre", true);
	return evt;
}

/** 该次伤害是否来自「本回合使用的第一张牌」 */
function isFirstCardDamage(event, player) {
	const evt = parentUseCard(event);
	return !!evt && player.getHistory("useCard").indexOf(evt) === 0;
}

/** 支援：锁定技，包括多名角色为目标的效果对你造成的伤害-1（同名同效果 ×3 → 工厂） */
function makeZhiyuan(id) {
	return {
		[id]: {
			forced: true,
			locked: true,
			trigger: { player: "damageBegin3" },
			filter(event, player) {
				if (event.num <= 0) return false;
				const evt = nearestTargetsEvent(event);
				return !!evt && evt.targets.length > 1 && evt.targets.includes(player);
			},
			async content(event, trigger, player) {
				trigger.num--;
				game.log(player, "因【支援】受到的伤害-1");
			},
		},
	};
}

/** 共用：给某个技能做「锁定数值」的内部载体（先记后还原，本技能伤害不受其它效果影响） */
function makeDamageLock(id, flag) {
	return {
		[`${id}_lock`]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { source: ["damageBegin3", "damageBegin4"] },
			filter(event, player, triggername) {
				if (triggername === "damageBegin4") return typeof event[`${flag}_locked`] === "number";
				return !!event[flag];
			},
			async content(event, trigger, player) {
				if (event.triggername === "damageBegin4") {
					trigger.num = trigger[`${flag}_locked`];
					delete trigger[`${flag}_locked`];
					return;
				}
				trigger[`${flag}_locked`] = trigger.num;
			},
		},
	};
}

/** ===== 爱丽丝（临战）出牌计划评分（【光剑】/【新星】共用；只影响 AI） ===== */
// 可调参数（改数值不用动逻辑）
const YOMI_ALICE_KEEP = 3; // 手牌下限：打完只剩 < 3 张且杀不死人 ⇒ 罚分（不空手过回合）
const YOMI_ALICE_WOUNDED_E = 4; // 「残血」阈值（有效血量 hp+hujia）
const YOMI_ALICE_SWORD_BASE = 4.0; // 光剑基础分（每攒一档的价值）
const yomiAliceCache = new Map();

/** 对方有效血量：护甲先吃伤害 ⇒ E = hp + hujia */
function yomiAliceEffHp(target) {
	return (target.hp || 0) + (target.hujia || 0);
}

/** 计算【光剑】/【新星】当前该不该打、各值多少分。
 *  @returns {{guangjian:number, xinxing:number, st:object}}
 */
function yomiAliceAI(player) {
	try {
		const H = player.countCards("he"); // 两个技能都是 position:"he" 弃牌
		const L = player.countMark("yomi_ba_guang");
		const key = [player.playerid, player.phaseNumber, H, L, player.hp].join("|");
		const hit = yomiAliceCache.get(key);
		if (hit) return hit;

		const enemies = game.filterPlayer(cur => cur !== player && cur.isIn() && get.attitude(player, cur) < 0);
		const dmgNow = 2 * (L + 1); // 现在打新星的实打伤害
		const dmgNext = 2 * (L + 2); // 再攒一档之后的实打伤害
		const seals = L + 1;
		const killNow = enemies.some(cur => yomiAliceEffHp(cur) <= dmgNow);
		const killNext = L < 2 && enemies.some(cur => yomiAliceEffHp(cur) <= dmgNext);
		const wounded = enemies.some(cur => yomiAliceEffHp(cur) <= YOMI_ALICE_WOUNDED_E);
		// 真闪不足：对方手牌数 < 需闪数 ⇒ 基本挡不住
		const hardNow = enemies.some(cur => cur.countCards("h") < seals);
		const hardNext = L < 2 && enemies.some(cur => cur.countCards("h") < seals + 1);

		// 代价：引擎会挑手里最低价值的 2 张；若手里"非伤害牌"不足 2 张，等于要弃伤害牌（解放让伤害牌更值钱）
		const vals = player
			.getCards("he")
			.map(c => get.value(c))
			.sort((a, b) => a - b);
		let cost = 0.15 * ((vals[0] || 0) + (vals[1] || 0));
		if (player.countCards("he", c => get.tag(c, "damage") <= 0) < 2) cost += 1;

		const after = H - 2; // 弃 2 张后剩多少
		const keepGap = after < YOMI_ALICE_KEEP ? YOMI_ALICE_KEEP - after : 0;

		// ===== 新星 =====
		let xinxing = 0;
		if (enemies.length && H >= 2) {
			xinxing += 0.9 * dmgNow; // 伤害
			xinxing += 1.5 * (seals - 1); // 越难挡越值
			if (L >= 2) xinxing += 2; // 双光溅射（至多 3 人各 1 点）
			if (hardNow) xinxing += 2; // 对面真闪不足
			if (killNow) xinxing += 3; // 能一击致死
			else if (wounded) xinxing += 1;
			if (L === 0 && H <= 3) xinxing += 2.5; // 手牌很少：裸新星赌一刀
			xinxing -= cost;
			// KEEP：只有"已经在攒光（L≥1）"时才为留防御牌而收敛；裸打（L=0）不受此限
			if (L >= 1 && !killNow && H < 4) xinxing -= 2 * keepGap; // 只有凑不齐连招才为留牌收敛
		} else {
			xinxing = 0;
		}

		// ===== 光剑 =====
		let guangjian = 0;
		if (L < 2 && H >= 2) {
			guangjian = YOMI_ALICE_SWORD_BASE;
			if (L === 1) guangjian += 2; // 攒满这一档最贵（创作者：光=1 时光剑期望应更高）
			if (H >= 6) guangjian += 2; // 够凑"双光剑+新星"三连击
			if (killNext) guangjian += 2; // 攒完下一刀能杀死
			else if (wounded) guangjian += 1;
			if (hardNext) guangjian += 1;
			guangjian -= cost;
			if (!killNext && !killNow && H < 4) guangjian -= 2 * keepGap; // 同上：H≥4 时不罚（够光剑+新星）
			if (H < 4 && !killNext) guangjian -= 1; // 攒不起连招，别浪费
		}

		const st = { H, L, cost: +cost.toFixed(2), seals, killNow, killNext, wounded, hardNow, hardNext, dmgNow, dmgNext };
		const out = { guangjian: +guangjian.toFixed(2), xinxing: +xinxing.toFixed(2), st };
		if (yomiAliceCache.size > 128) yomiAliceCache.clear();
		yomiAliceCache.set(key, out);
		try {
			player.storage.yomi_alice_ai = out; // 供探针/调试读取
		} catch (e) {}
		return out;
	} catch (e) {
		return { guangjian: 0, xinxing: 0, st: {} };
	}
}

const skillsBatch02 = {
	// ---------- 工厂：支援 ×3 / 前排 复用 ----------
	...makeZhiyuan("yomi_ba_zhiyuan"),
	...makeZhiyuan("yomi_ba_zhiyuan2"),
	...makeZhiyuan("yomi_ba_zhiyuan3"),
	...makeQianpai("yomi_ba_qianpai3"),
	...makeDamageLock("yomi_ba_renu", "yomi_ba_renu"),

	// ---------- 标记载体：光 / 水 ----------
	yomi_ba_guang: {
		sub: true,
		mark: true,
		intro: {
			name: "光",
			content: "mark",
		},
	},
	yomi_ba_shui: {
		sub: true,
		mark: true,
		intro: {
			name: "水",
			content: "mark",
		},
	},

	// ================================================================
	// 0017 爱丽丝（女仆）：充能 / 瞄准 / 光炮
	// ================================================================
	// 充能：锁定技，你使用【杀】后，直到你的下个回合结束，你造成的雷电伤害+1（不可叠加）
	yomi_ba_chongneng: {
		forced: true,
		locked: true,
		// ⚠️ 必须是 useCardAfter（「使用【杀】**后**」）：用 useCard 会在【杀】结算过程中就生效，
		// 导致这张杀自己造成的雷电伤害也被 +1（实测日志里 3 点应为 2 点）。本体「使用牌后」技能都用这个事件。
		trigger: { player: "useCardAfter" },
		filter(event, player) {
			return !!event.card && get.name(event.card) === "sha";
		},
		async content(event, trigger, player) {
			// 跨回合窗口用回合号（坑 3）：end = 自己下个回合
			player.storage.yomi_ba_chongneng_end = player.phaseNumber + 1;
			game.log(player, "的【充能】生效：直到其下个回合结束，雷电伤害+1");
		},
		group: ["yomi_ba_chongneng_buff"],
	},
	yomi_ba_chongneng_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3", player: "phaseAfter" },
		filter(event, player, triggername) {
			const end = player.storage.yomi_ba_chongneng_end;
			if (typeof end !== "number") return false;
			// ★ 触发名必须取**第三参**（规范第 2 条）：filter 第一参是「源事件」——
			//   phaseAfter 的源事件是 name="phase" 的阶段事件（没有 hasNature），
			//   在 filter 里读 event.triggername 恒为 undefined → 会掉进伤害分支 →
			//   `event.hasNature is not a function`（2026-10-08 实机报错，行号 1768）。
			if (triggername === "phaseAfter") return player.phaseNumber >= end;
			// ★ 兜底：非伤害事件不在这里处理（ECNU 审查：原写法会误删 end 值，让加成提前消失 ✗）
			//   过期只由上面的 phaseAfter 分支负责 ✓
			if (typeof event.hasNature !== "function") return false;
			// 传导伤害不重复加成（本项目自定义，见 isChainedDamage 注释）
			return player.phaseNumber <= end && event.num > 0 && event.hasNature("thunder") && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			// content 里 event.triggername 是有效的（规范第 1 条）；再留一道「非伤害事件」兜底
			// 只有 phaseAfter 才负责过期清理 ✓（非伤害事件已被 filter 挡掉）
			if (event.triggername === "phaseAfter") {
				delete player.storage.yomi_ba_chongneng_end;
				return;
			}
			trigger.num++;
			game.log(player, "的【充能】使雷电伤害+1");
		},
	},
	// 瞄准：锁定技（南蛮/万箭只可一名目标 + 单目标伤害牌伤害+1）
	yomi_ba_miaozhun: {
		forced: true,
		locked: true,
		mod: {
			selectTarget(card, player, range) {
				const name = get.name(card);
				// 只可选定一名其它角色：range[0] 也要改，否则南蛮/万箭可以 0 目标使用（复查 medium）
				if (name === "nanman" || name === "wanjian") {
					range[0] = 1;
					range[1] = 1;
				}
			},
		},
		group: ["yomi_ba_miaozhun_dmg"],
	},
	yomi_ba_miaozhun_dmg: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			// 传导伤害不重复加成（本项目自定义，见 isChainedDamage 注释）
			return event.num > 0 && fromSingleTargetCard(event) && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "的【瞄准】使伤害+1");
		},
	},
	// 光炮：出牌阶段限一次，弃两张牌 → 雷【杀】，需要两张【闪】响应
	yomi_ba_guangpao: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(current => current !== player);
		},
		prompt: "弃置两张牌，视为对一名其它角色使用一张雷【杀】（此【杀】需要两张【闪】响应）",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "光炮：选择目标",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			// 标记「本次这张杀来自光炮」→ 由 yomi_ba_guangpao_watch 给它登记 shanRequired = 2
			player.storage.yomi_ba_guangpao_active = true;
			try {
				await player.useCard({ name: "sha", nature: "thunder" }, targets[0]).set("addCount", false);
			} finally {
				delete player.storage.yomi_ba_guangpao_active;
			}
		},
		ai: { order: 5, result: { player: 1 } },
		group: ["yomi_ba_guangpao_watch"],
	},
	yomi_ba_guangpao_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// 本体【无双】的做法：在 useCardToPlayered 上给该目标登记 shanRequired
		trigger: { player: "useCardToPlayered" },
		filter(event, player) {
			return !!player.storage.yomi_ba_guangpao_active && !!event.card && get.name(event.card) === "sha" && !(event.getParent()?.directHit || []).includes(event.target);
		},
		logTarget: "target",
		async content(event, trigger, player) {
			const id = trigger.target.playerid;
			const map = trigger.getParent()?.customArgs;
			if (id == null || !map) return;
			if (!map[id]) map[id] = {};
			// ★ 必须**累加**而非赋值（本体【无双】同款写法 ✓）：
			//   customArgs[playerid] 是跨技能共享的同一张表，若另有【无双】等来源也要求多张闪，
			//   赋值会把总数覆盖回 2 ✗（ECNU 审查发现）
			if (typeof map[id].shanRequired === "number") {
				map[id].shanRequired++;
			} else {
				map[id].shanRequired = 2;
			}
			game.log(trigger.target, "需要两张【闪】才能抵消此【杀】");
		},
	},

	// ================================================================
	// 0018 爱丽丝：充能 / 光炮
	// ================================================================
	// 充能（第二份，效果不同）：每轮开始时，摸一张牌，获得一个「光」（上限 2）
	yomi_ba_chongneng2: {
		forced: true,
		locked: true,
		trigger: { global: "roundStart" },
		filter(event, player) {
			return player.isIn();
		},
		async content(event, trigger, player) {
			await player.draw(1);
			player.setMark("yomi_ba_guang", Math.min(2, player.countMark("yomi_ba_guang") + 1));
			game.log(player, "获得了「光」标记");
		},
	},
	// 光炮（第二份，效果不同）：弃三张牌 → 连续相邻的任意名其它角色各 1 点雷电伤害，消耗所有「光」每点 +1
	yomi_ba_guangpao2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3 && game.hasPlayer(current => current !== player);
		},
		prompt: "弃置三张牌，对连续相邻的任意名其它角色各造成1点雷电伤害；消耗所有「光」，每消耗一个此伤害+1",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "光炮：选择连续相邻的任意名其它角色（中间不得断开；已死亡的角色自动略过）",
					filterTarget(card, p, target) {
						if (target === p || !target.isIn()) return false;
						const selected = ui.selected.targets || [];
						if (!selected.length) return true;
						// 连续：必须与已选角色的某一端相邻（getNext/getPrevious 会自动跳过死亡角色）
						// ★ 本体同款：【间计】dcjianji（xianding/skill.js:36144）/【硝引】dcxiaoyin（30769）用的就是这个形状
						return selected.some(t => t.getNext() === target || t.getPrevious() === target);
					},
					selectTarget: [1, Infinity],
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const num = player.countMark("yomi_ba_guang");
			if (num > 0) {
				player.removeMark("yomi_ba_guang", num);
				game.log(player, "消耗了", get.cnNumber(num), "个「光」标记");
			}
			for (const target of targets) await target.damage(1 + num, player, "thunder");
		},
		ai: { order: 1, result: { player: 1 } },
	},

	// ================================================================
	// 0019 爱丽丝（临战）：解放 / 换弹 / 光剑 / 新星
	// ================================================================
	// 解放：锁定技，你造成的所有伤害视为技能伤害，你的技能伤害+1
	yomi_ba_jiefang: {
		forced: true,
		locked: true,
		trigger: { source: ["damageBegin1", "damageBegin2"] },
		filter(event, player) {
			return true;
		},
		async content(event, trigger, player) {
			if (event.triggername === "damageBegin1") {
				// ① 视为技能伤害：清掉**牌来源 card**（护甲/藤甲等按「牌造成的伤害」判定的效果不再适用）
				//    注意只删 card、保留 cards —— 寒冰剑/麒麟弓等武器效果会读 cards，删了会静默失效（复查 low）
				if (trigger.card) {
					// ★ 2026-11-12 → 方案 A：删 card 前**留痕**。应对类伤害修正（`yomi_pack_reactive.js`
					//   的 `yomi_respond_damage`，在 damageBegin4 结算）靠 `event.card` 认牌；
					//   这里一删它恒为 undefined ⇒ 【吓退】【等价交换】【泡沫幻影】的减半与
					//   【当头棒喝】的三倍全部**静默失效**（实机案：爱丽丝的杀 2 点，应为 1 点）。
					//   ⇒ 保留原牌引用供乘区判据识破（只动 card，cards 照旧保留）。
					trigger.yomi_orig_card = trigger.card;
					delete trigger.card;
					game.log(player, "的【解放】使此伤害视为技能伤害");
				}
				return;
			}
			// ② 你的技能伤害+1（此时所有伤害都已视为技能伤害）
			//    damageSkill() 已经替 0 点伤害 +1 过（0 点会被引擎 filterStop 直接 finish）→ 跳过
			if (trigger.yomi_ba_jiefang_pre) {
				delete trigger.yomi_ba_jiefang_pre;
				return;
			}
			if (!trigger.card && trigger.num >= 0) {
				trigger.num++;
				game.log(player, "的【解放】使技能伤害+1");
			}
		},
	},
	// 换弹（第二份，效果不同）：使用【杀】并结算后，展示手牌，无【杀】则对该目标造成 0 点伤害并摸一张牌
	yomi_ba_huandan2: {
		trigger: { player: "useCardAfter" },
		filter(event, player) {
			if (!event.card || get.name(event.card) !== "sha") return false;
			const targets = (event.targets || []).filter(t => t.isIn());
			return targets.length > 0;
		},
		async content(event, trigger, player) {
			const targets = (trigger.targets || []).filter(t => t.isIn());
			await player.showCards(player.getCards("h"), "【换弹】：展示手牌");
			if (player.countCards("h", { name: "sha" })) return;
			await player.draw(1);
			// 0 点伤害也要真的结算（临战爱丽丝的【解放】会把它变成 1 点）
			for (const target of targets) await damageSkill(target, 0, player);
		},
		check(event, player) {
			return !player.countCards("h", { name: "sha" });
		},
		ai: {
			// 手里没有【杀】才发动（避免泄露手牌）
		},
	},
	// 光剑：出牌阶段限两次，弃两张牌，获得一个「光」（上限 2）
	yomi_ba_guangjian: {
		enable: "phaseUse",
		usable: 2,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && !player.hasSkill("yomi_ba_guangjian_ban");
		},
		prompt: "弃置两张牌，获得一个「光」标记（上限为两个）",
		async content(event, trigger, player) {
			player.setMark("yomi_ba_guang", Math.min(2, player.countMark("yomi_ba_guang") + 1));
			game.log(player, "获得了「光」标记");
		},
		// yomiAI-2026-10-25（创作者口径）：光剑是【新星】的资源，评分必须与【新星】同一把尺。
		//   细节见 yomiAliceAI()：光标记跨回合保留 ⇒ 手牌不够时"这回合只打一次、下回合光剑+新星"。
		ai: {
			// ★ 决定 AI 选不选它的是 order（不是 result）：见 yomiAliceAI 顶部注释
			order(item, player) {
				const s = yomiAliceAI(player).guangjian;
				return s > 0 ? 4 + Math.min(2, s / 6) : 0; // >0 才出手；否则 0 = 本回合不做
			},
			result: {
				player(player) {
					return yomiAliceAI(player).guangjian;
				},
			},
		},
	},
	yomi_ba_guangjian_ban: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
	},
	// 新星：弃两张牌 → 无限制雷【杀】，消耗所有「光」；每消耗一个独立乘区 +1、需要一张闪抵消一倍
	yomi_ba_xinxing: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(current => current !== player);
		},
		prompt: "弃置两张牌，视为对一名其它角色使用一张无限制的雷【杀】；消耗所有「光」，每消耗一个伤害增加一倍、并需要一张【闪】抵消一倍",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "新星：选择目标",
					filterTarget: lib.filter.notMe,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			const num = player.countMark("yomi_ba_guang");
			// ★【新星】语音特殊设定（用户 2026-10-07）：按**发动时身上的「光」标记数**选组随机播一条
			//   0 个 → 下标 1~2；1 个 → 3~4；2 个 → 5~6（分组由 tools/voice_auto_import.py 保证）
			{
				const base = num === 0 ? 1 : num === 1 ? 3 : 5;
				const idx = [base, base + 1].randomGet();
				if (lib.config.background_speak) game.playAudio("skill", `yomi_ba_xinxing${idx}.ogg`);
				const text = lib.translate[`#yomi_ba_xinxing${idx}`];
				if (text) player.say(text);
			}
			if (num > 0) {
				player.removeMark("yomi_ba_guang", num);
				game.log(player, "消耗了", get.cnNumber(num), "个「光」标记");
				// 2026-10-25（创作者口径）：只有**真的消耗了「光」**才封「光剑」本阶段。
				//   没光时打新星不封 ⇒ 可以「先打一下，再光剑蓄力，下一轮再打」，玩法更丰富；
				//   新星自身 usable:1（每阶段一次），不存在「新星→光剑→新星」的循环。
				player.addTempSkill("yomi_ba_guangjian_ban", { player: "phaseUseEnd" });
			}
			player.storage.yomi_ba_xinxing_ctx = { n: num };
			try {
				await player.useCard({ name: "sha", nature: "thunder" }, target).set("addCount", false);
			} finally {
				delete player.storage.yomi_ba_xinxing_ctx;
			}
			if (num >= 2) {
				const cand = [target, target.getPrevious(), target.getNext()].filter(i => i && i.isIn() && i !== player);
				if (cand.length) {
					const choose = await player
						.chooseTarget({
							prompt: "新星：你可以再对目标及其上家与下家中的任意名角色造成0点伤害",
							filterTarget: (card, p, t) => cand.includes(t),
							selectTarget: [1, cand.length],
							ai: aiEnemy(player),
						})
						.forResult();
					for (const t of choose.targets || []) await damageSkill(t, 0, player, "thunder");
				}
			}
		},
		mod: {
			targetInRange(card, player, target) {
				if (player.storage.yomi_ba_xinxing_ctx && get.name(card) === "sha") return true;
			},
		},
		// yomiAI-2026-10-25（创作者口径）：与【光剑】共用 yomiAliceAI 的评分（含解放 +1、护甲并入血线、真闪不足）
		ai: {
			order(item, player) {
				const s = yomiAliceAI(player).xinxing;
				return s > 0 ? 4 + Math.min(2, s / 6) : 0;
			},
			result: {
				player(player) {
					return yomiAliceAI(player).xinxing;
				},
			},
		},
		group: ["yomi_ba_xinxing_watch", "yomi_ba_xinxing_mul"],
	},
	yomi_ba_xinxing_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: "useCardToPlayered" },
		filter(event, player) {
			const ctx = player.storage.yomi_ba_xinxing_ctx;
			return !!ctx && ctx.n > 0 && !!event.card && get.name(event.card) === "sha" && !(event.getParent()?.directHit || []).includes(event.target);
		},
		logTarget: "target",
		async content(event, trigger, player) {
			const id = trigger.target.playerid;
			const map = trigger.getParent()?.customArgs;
			if (id == null || !map) return;
			if (!map[id]) map[id] = {};
			// 乘区 = 1 + n ⇒ 完全抵消需要 n+1 张【闪】（每张闪使乘区 -1）
			map[id].shanRequired = player.storage.yomi_ba_xinxing_ctx.n + 1;
			game.log(trigger.target, "需要", get.cnNumber(map[id].shanRequired), "张【闪】才能完全抵消此【杀】");
		},
	},
	yomi_ba_xinxing_mul: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
			// 【Patch3-c · 乘除区】用 priority -1 让「先加后乘」生效：加减类全在 priority 0，降序排序（gameEvent.ts:424/426/573）
			//   ⇒ 值大先跑，故乘区用负值排在加减之后。
			//   ⚠ 故意仍留在 Begin3 而不是搬去 Begin4 —— 它自带的「先记后锁」机制
			//   （Begin3 记 locked、Begin4 拉回）就是「乘除 → 绝对覆写」两段式，保留更稳。
			priority: -1,
			trigger: { source: ["damageBegin3", "damageBegin4"] },
		filter(event, player, triggername) {
			if (triggername === "damageBegin4") return typeof event.yomi_ba_xinxing_locked === "number";
			const ctx = player.storage.yomi_ba_xinxing_ctx;
			// ⚠️ 不能用 event.card 判断：同角色【解放】已在 damageBegin1 把牌来源清掉
			return !!ctx && ctx.n > 0 && !!shanRequiredEvent(event) && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			if (event.triggername === "damageBegin4") {
				trigger.num = trigger.yomi_ba_xinxing_locked;
				delete trigger.yomi_ba_xinxing_locked;
				return;
			}
			const ctx = player.storage.yomi_ba_xinxing_ctx;
			const evt = shanRequiredEvent(trigger);
			if (!ctx || !evt) return;
			// 独立乘区 = 剩余所需【闪】数（初始 n+1，每张闪 -1；减到 0 时整张杀被抵消，不会走到这里）
			const mul = Math.max(0, evt.shanRequired);
			if (mul <= 1) return;
			trigger.num *= mul;
			trigger.yomi_ba_xinxing_locked = trigger.num;
			game.log(player, "的【新星】独立乘区 ×" + mul);
		},
	},

	// ================================================================
	// 0020 凯伊：支援 / 增幅 / 并肩 / 惹怒
	// ================================================================
	// 增幅：弃一张牌，至多两名角色直到你的下个出牌阶段开始时，雷电伤害+1 且每回合首张牌伤害+1
	yomi_ba_zengfu: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		// yomiJietouTestMode：测试期免牌，保证 AI 一定会发动姐头（跑完由 revert 脚本还原）
		filterCard: true,
		selectCard: 1,
		filter(event, player) {
			return player.countCards("he") >= 1 && game.hasPlayer(current => current.isIn());
		},
		prompt: "弃置一张牌，选择至多两名角色：直到你的下个出牌阶段开始时，其雷电伤害+1、每回合使用的第一张牌伤害+1",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "增幅：选择至多两名角色",
					filterTarget: (card, p, t) => t.isIn(),
					selectTarget: [1, 2],
					ai: aiAlly(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			// ★ 防御性重置：清掉上一窗口可能残留的「已结束」旗标（防旧值污染新一轮）
			delete player.storage.yomi_ba_zengfu_ended;
			player.storage.yomi_ba_zengfu_targets = targets.slice();
			player.storage.yomi_ba_zengfu_end = player.phaseNumber + 1;
			for (const t of targets) {
				t.addSkill("yomi_ba_zengfu_buff");
				t.storage.yomi_ba_zengfu_caster = player;
			}
			player.addSkill("yomi_ba_zengfu_expire");
			game.log(player, "对", targets, "发动了【增幅】");
		},
		ai: { order: 2, result: { player: 1 } },
	},
	yomi_ba_zengfu_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			const caster = player.storage.yomi_ba_zengfu_caster;
			if (!caster || !caster.isIn() || event.num <= 0) return false;
			return (event.hasNature("thunder") || isFirstCardDamage(event, player)) && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			let n = 0;
			if (trigger.hasNature("thunder")) n++;
			if (isFirstCardDamage(trigger, player)) n++;
			if (!n) return;
			trigger.num += n;
			game.log(player, "的【增幅】使伤害+" + n);
		},
	},
	yomi_ba_zengfu_expire: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// ⚠️ 跳过出牌阶段时 phaseUseBegin 不触发（坑 6）→ 加 phaseAfter 兜底
		trigger: { player: ["phaseUseBegin", "phaseAfter"] },
		filter(event, player) {
			const end = player.storage.yomi_ba_zengfu_end;
			return typeof end === "number" && player.phaseNumber >= end;
		},
		async content(event, trigger, player) {
			for (const t of player.storage.yomi_ba_zengfu_targets || []) {
				if (t.isIn()) {
					t.removeSkill("yomi_ba_zengfu_buff");
					delete t.storage.yomi_ba_zengfu_caster;
				}
			}
			// ★ 关键：**不在这里删** targets / end（旧版在这里删，导致【惹怒】被连带丢掉）
			//   引擎事实（content.ts:4026 每轮循环重算 filterTrigger → library/index.js:11095 调 info.filter）：
			//   arrangeTrigger 相同优先级时**优先执行 silent 的那个**（content.ts:4035-4045），
			//   expire 带 silent、renu 不带 → expire 先跑并删掉 end → renu 的 filter 重算为 false
			//   → renu 被从 todoList 剔除，**永不发动** ✗（本包真实高危 bug，2026-10-09 查出）
			//   现改为：只置「已结束」旗标，数据留给 renu 用完再清。
			player.storage.yomi_ba_zengfu_ended = true;
			player.removeSkill("yomi_ba_zengfu_expire");
			game.log(player, "的【增幅】已结束");
		},
	},
	// 并肩：锁定技，发动「增幅」后，累积这几名角色造成伤害的 1/5（上限 5）
	yomi_ba_bingjian: {
		forced: true,
		locked: true,
		trigger: { global: "damageEnd" },
		filter(event, player) {
			const list = player.storage.yomi_ba_zengfu_targets;
			const end = player.storage.yomi_ba_zengfu_end;
			if (!list || !list.length || typeof end !== "number") return false;
			// ★ 窗口已关（expire 已跑）→ 不再累积（卡面是「增幅结束后」结算，此后的伤害不计入）
			if (player.storage.yomi_ba_zengfu_ended) return false;
			if (player.phaseNumber > end) return false;
			return event.num > 0 && list.includes(event.source);
		},
		async content(event, trigger, player) {
			const now = Math.min(5, (player.storage.yomi_ba_bingjian || 0) + trigger.num / 5);
			player.storage.yomi_ba_bingjian = now;
			game.log(player, "的【并肩】累积至", Math.round(now * 100) / 100);
		},
	},
	// 惹怒：锁定技，「增幅」结束后，你选择**你和累积角色以外**的一名角色，对其造成 (1+X) 点雷电伤害（数值锁定）
	yomi_ba_renu: {
		forced: true,
		locked: true,
		trigger: { player: ["phaseUseBegin", "phaseAfter"] },
		filter(event, player) {
			// ★ 读「已结束」旗标，**不再读 zengfu_end**。
			//   旧版 filter = `typeof end === "number" && phaseNumber >= end`，与 expire
			//   完全同构 → 被 expire 先跑后重算为 false → 永不发动 ✗（2026-10-09 修复）
			return player.storage.yomi_ba_zengfu_ended === true;
		},
		async content(event, trigger, player) {
			// ★ 幂等门：进门先摘旗标，杜绝同一回合 phaseAfter 再次发动
			if (!player.storage.yomi_ba_zengfu_ended) return;
			delete player.storage.yomi_ba_zengfu_ended;

			const list = player.storage.yomi_ba_zengfu_targets || [];
			const x = Math.floor(player.storage.yomi_ba_bingjian || 0);
			// ★ 清理：targets / end 用完即清（expire 已不再删）。
			//   bingjian（「并肩」累积值）**不在这里清**：无合法目标时若把它清零，
			//   玩家攒的 X 会凭空蒸发（卡面未写「未造成伤害则清空累积」）→ 改到实际结算后清。
			delete player.storage.yomi_ba_zengfu_targets;
			delete player.storage.yomi_ba_zengfu_end;
			// ★ 「你和累积角色以外」（用户 2026-10-09 确认）：排除自己 + 排除累积角色
			if (!game.hasPlayer(t => t.isIn() && t !== player && !list.includes(t))) {
				// 没有合法目标：不弹强制空框，直接结束（expire 会照常清窗口）
				game.log(player, "的【惹怒】没有合法目标");
				return;
			}
			const { targets } = await player
				.chooseTarget({
					prompt: "惹怒：选择一名你和累积角色以外的角色，对其造成" + (1 + x) + "点雷电伤害",
					filterTarget: (card, p, t) => t.isIn() && t !== player && !list.includes(t),
					selectTarget: 1,
					forced: true,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const evt = targets[0].damage(1 + x, player, "thunder");
			evt.set("yomi_ba_renu", true);
			await evt;
			// ★ 只有真的造成伤害后才清「并肩」累积（无目标 / 玩家取消时保留）
			delete player.storage.yomi_ba_bingjian;
		},
		group: ["yomi_ba_renu_lock"],
	},

	// ================================================================
	// 0021 星野（临战）：切换
	// ================================================================
	// 切换：游戏开始前，选择装备防御武装或攻击武装（技能组 + 体力上限/体力值随之调整）
	yomi_ba_qiehuan: {
		forced: true,
		locked: true,
		trigger: { global: ["gameStart"], player: ["enterGame", "phaseBegin"] },
		filter(event, player) {
			return !player.storage.yomi_ba_qiehuan_done;
		},
		async content(event, trigger, player) {
			if (player.storage.yomi_ba_qiehuan_done) return;
			player.storage.yomi_ba_qiehuan_done = true;
			// ★【切换】语音特殊设定（用户 2026-10-07）：发动时**固定**播「无括号」那条（下标 1）
			if (lib.config.background_speak) game.playAudio("skill", "yomi_ba_qiehuan1.ogg");
			const { control } = await player
				.chooseControl("防御武装", "攻击武装")
				.set("prompt", "切换：选择要装备的武装")
				.set("ai", () => (player.hp <= 3 ? "防御武装" : "攻击武装"))
				.forResult();
			const isDef = control === "防御武装";
			// 【换装后语音】（2026-10-18 用户要求）：星野（临战）本体不带 hurt/recover，
			//   换到哪套武装，就把**那套武装的受伤/回复载体技能**一并换上，
			//   否则换装后受伤/回复永远静音。
			//   同时卸下另一套的载体，避免两套都挂（会双播）。
			const skills = isDef
				? [
						"yomi_ba_qianpai",
						"yomi_ba_yanti",
						"yomi_ba_huban",
						"yomi_ba_jiangfang",
						"yomi_ba_hoshino_def_hurt",
						"yomi_ba_hoshino_def_recover",
					]
				: [
						"yomi_ba_yuanshe",
						"yomi_ba_sushe",
						"yomi_ba_yashe",
						"yomi_ba_jishe",
						"yomi_ba_hoshino_atk_hurt",
						"yomi_ba_hoshino_atk_recover",
					];
			// 【换装后阵亡语音】（2026-10-31 创作者裁定）：星野（临战）本体没有 dieAudios，
			//   引擎按 audio/die/yomi_ba_hoshino_battle.* 扫描（文件不存在 ⇒ 阵亡静音）。
			//   这里把阵亡语音换成**所选武装的显式文件名**（DieAudio 认带点的字符串）。
			const dieFiles = isDef
				? ["yomi_ba_hoshino_def1.ogg", "yomi_ba_hoshino_def2.ogg"]
				: ["yomi_ba_hoshino_atk1.ogg", "yomi_ba_hoshino_atk2.ogg"];
			player.dieAudios = dieFiles.slice();
			const _hbChr = lib.character && lib.character.yomi_ba_hoshino_battle;
			if (_hbChr && typeof _hbChr === "object" && !Array.isArray(_hbChr)) {
				_hbChr.dieAudios = dieFiles.slice();
			}
			const dropSkills = isDef
				? ["yomi_ba_hoshino_atk_hurt", "yomi_ba_hoshino_atk_recover"]
				: ["yomi_ba_hoshino_def_hurt", "yomi_ba_hoshino_def_recover"];
			await player.addSkills(skills);
			for (const ds of dropSkills) {
				if (player.hasSkill(ds)) player.removeSkill(ds);
			}
			// 体力上限/体力值：走**引擎 API**（本体【若愚】ruoyu / 【珍宝】yui_takaramono 同款：
			//   `gainMaxHp + recover`；减少时 `loseMaxHp + loseHp`）——比手改 maxHp/hp 更稳（日志/刷新/体力上限事件都对）。
			//   仍按「差值」而非直接赋值 → 主公/地主等已有加成原样保留（用户 2026-10-06 指定）。
			const delta = (isDef ? 5 : 3) - 4;
			if (delta > 0) {
				await player.gainMaxHp(delta);
				await player.recover(delta);
			} else if (delta < 0) {
				await player.loseMaxHp(-delta);
				if (player.hp > player.maxHp) await player.loseHp(player.hp - player.maxHp);
			}
			game.log(player, "的【切换】装备了", isDef ? "防御武装" : "攻击武装");
			// ★【切换】语音特殊设定（续）：选完形态后播括号里对应形态那条（攻击＝下标 2 / 防御＝下标 3）
			if (lib.config.background_speak) game.playAudio("skill", `yomi_ba_qiehuan${isDef ? 3 : 2}.mp3`);
			// 防御武装的【前排】必须能立刻选人（不能等到自己第一个回合）
			if (isDef && !player.storage.yomi_ba_qianpai_chosen) {
				// ★ 先让形态语音播完（用户 2026-10-07：两条语音不要重叠），再喊【前排】台词、然后选人
				await game.delay(4);
				// 直接调 content 不走 logSkill → 【前排】语音要手动播（读它的 audio 字段随机一条）
				if (lib.config.background_speak) game.trySkillAudio("yomi_ba_qianpai", player, true, true);
				const skill = lib.skill.yomi_ba_qianpai;
				if (skill && typeof skill.content === "function") {
					await skill.content({ triggername: "切换" }, {}, player);
				}
			}
		},
	},

	// ================================================================
	// 0022 亚子：支援 / 治愈 / 暴击
	// ================================================================
	// 治愈：每轮结束时，你可选择一名角色，为其回复一点体力
	yomi_ba_zhiyu: {
		trigger: { global: "roundEnd" },
		filter(event, player) {
			return game.hasPlayer(current => current.isIn() && current.hp < current.maxHp);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "治愈：选择一名角色，为其回复一点体力",
					filterTarget: (card, p, t) => t.isIn() && t.hp < t.maxHp,
					selectTarget: 1,
					ai(target) {
						if (target === player) return 2;
						return get.attitude(player, target) >= 0 ? 1 + (target.maxHp - target.hp) * 0.1 : -1;
					},
				})
				.forResult();
			if (!targets || !targets.length) return;
			await targets[0].recover();
		},
		check(event, player) {
			return game.hasPlayer(current => current.isIn() && current.hp < current.maxHp && (current === player || get.attitude(player, current) > 0));
		},
	},
	// 暴击（第一份）：每轮限一次，一名角色回合开始时弃一张牌，其本回合内判定黑色则伤害翻倍
	yomi_ba_baoji: {
		round: 1,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return event.player.isIn() && player.countCards("he") > 0;
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			const { bool } = await player
				.chooseToDiscard({
					prompt: "暴击：弃一张牌，令其本回合造成伤害时判定，黑色则翻倍",
					position: "he",
					selectCard: 1,
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			target.storage.yomi_ba_baoji_caster = player;
			// ⚠️ 不能先 addSkill 再 addTempSkill：引擎 addTempSkill 见「已有该技能且 tempSkills 未登记」会直接早退
			//    → 过期时间永远写不进去 → buff 永不过期（子代理复查 high）
			target.addTempSkill("yomi_ba_baoji_buff", { player: "phaseAfter" });
			game.log(player, "对", target, "发动了【暴击】");
		},
		check(event, player) {
			// 只给「本回合可能造成伤害」的自己人或自己
			const target = event.player;
			return (target === player || get.attitude(player, target) > 0) && player.countCards("he") > 0;
		},
	},
	yomi_ba_baoji_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
			// 【Patch3-c · 乘除区】只加 priority -1（排在加减之后），阶段仍留 Begin3：
			//   content 里有 await player.judge(...) —— content.ts:12059 的 damageBegin4 没有 await，
			//   带判定的乘除搬过去会冒着「判定回来时伤害已结算」的风险，故就地靠 priority 整治顺序。
			priority: -1,
			trigger: { source: "damageBegin3" },
		filter(event, player) {
			const caster = player.storage.yomi_ba_baoji_caster;
			return !!caster && caster.isIn() && event.num > 0 && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.color(card) === "black" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num *= 2;
			game.log(player, "的【暴击】判定为黑色，伤害翻倍");
		},
	},
	// 暴击（第二份，效果不同）：出牌阶段限一次，弃三张牌，至多四名角色直到你下个回合开始，黑桃则翻倍
	yomi_ba_baoji2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3 && game.hasPlayer(current => current.isIn());
		},
		prompt: "弃置三张牌，令至多四名角色直到你的下个回合开始：造成伤害时判定，黑桃则翻倍",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "暴击：选择至多四名角色",
					filterTarget: (card, p, t) => t.isIn(),
					selectTarget: [1, 4],
					ai: aiAlly(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			for (const t of targets) {
				t.addSkill("yomi_ba_baoji2_buff");
				t.storage.yomi_ba_baoji2_caster = player;
				t.storage.yomi_ba_baoji2_end = player.phaseNumber + 1;
			}
			game.log(player, "对", targets, "发动了【暴击】");
		},
		ai: { order: 2, result: { player: 1 } },
	},
	yomi_ba_baoji2_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
			// 【Patch3-c · 乘除区】同【暴击】：靠 priority -1 排在加减之后；因 content 带 await judge，不搬 Begin4。
			priority: -1,
			trigger: { source: "damageBegin3", global: ["phaseBegin", "dieAfter"] },
		filter(event, player, triggername) {
			const caster = player.storage.yomi_ba_baoji2_caster;
			if (!caster) return false;
			// ★ 触发名取第三参（规范第 2 条），同【破甲3】：在 filter 里读 event.triggername 恒为 undefined
			if (triggername === "phaseBegin") {
				return event.player === caster && caster.phaseNumber >= (player.storage.yomi_ba_baoji2_end ?? Infinity);
			}
			if (triggername === "dieAfter") {
				return event.player === caster || event.player === player;
			}
			if (typeof event.hasNature !== "function") return false; // 兜底
			return event.num > 0 && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			// content 里 event.triggername 有效；再加「非伤害事件」兜底（阶段/死亡 → 清理）
			if (event.triggername !== "damageBegin3" || typeof trigger.hasNature !== "function") {
				player.removeSkill("yomi_ba_baoji2_buff");
				delete player.storage.yomi_ba_baoji2_caster;
				delete player.storage.yomi_ba_baoji2_end;
				game.log(player, "的【暴击】效果已移除");
				return;
			}
			const { bool } = await player.judge(card => (get.suit(card) === "spade" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num *= 2;
			game.log(player, "的【暴击】判定为黑桃，伤害翻倍");
		},
	},

	// ================================================================
	// 0023 亚子（礼服）：碎甲 / 暴击（第二份已在上方）
	// ================================================================
	// 碎甲：准备阶段，你可弃一张牌，使一名其它角色受到的下一次伤害+1
	...makeSuijia("yomi_ba_suijia"),

	// ================================================================
	// 0024 优香：前排（工厂已在上方）/ 完盾 / 心算
	// ================================================================
	// 完盾：出牌阶段限一次，弃两张牌，获得两点护甲值
	yomi_ba_wandun: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2;
		},
		prompt: "弃置两张牌，获得两点护甲值",
		async content(event, trigger, player) {
			await player.changeHujia(2);
		},
		ai: {
			// 2026-11-10 AI-Tune：护甲只在「快死」时值钱；原固定 order 2 导致濒死也不留牌换甲
			order(item, player) {
				return player.hp <= 2 ? 6 : 2;
			},
			result: { player: 1 },
		},
	},
	// 心算：每回合一次，你打出牌响应时，可以回复一点体力
	yomi_ba_xinsuan: {
		usable: 1,
		// ★ 本体同款：【奔战】shizuru_benzhan（key/skill.js:7744）＝ `global: respond` + filter 判断响应者
		trigger: { global: "respond" },
		filter(event, player) {
			return event.player === player && player.hp < player.maxHp;
		},
		async content(event, trigger, player) {
			await player.recover();
		},
		check(event, player) {
			return player.hp < player.maxHp;
		},
	},

	// ================================================================
	// 0025 优香（体操）：群盾 / 补水 / 捷径
	// ================================================================
	// 群盾：出牌阶段限一次，弃两张牌，至多两名角色直到你的下个回合开始时获得两点临时护甲，其依次可立即使用一张牌
	yomi_ba_qundun: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(current => current.isIn());
		},
		prompt: "弃置两张牌，至多两名角色直到你的下个回合开始时获得两点临时护甲，其依次可立即使用一张牌",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "群盾：选择至多两名角色",
					filterTarget: (card, p, t) => t.isIn(),
					selectTarget: [1, 2],
					ai: aiAlly(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			if (!player.storage.yomi_ba_qundun_list) player.storage.yomi_ba_qundun_list = [];
			for (const target of targets) {
				const key = `yomi_ba_qundun_${player.playerid}_${target.playerid}`;
				// expire 传 "none"：由本技能的载体在「你的下个回合开始时」统一清除（不是目标的回合）
				gainTempHujia(target, 2, "none", key);
				player.storage.yomi_ba_qundun_list.push({ player: target, key });
			}
			player.addSkill("yomi_ba_qundun_expire");
			for (const target of targets) {
				// 「不受出牌阶段次数限制」：addCount:false（用户 2026-10-06 确认）
				const next = target.chooseToUse("群盾：你可以立即使用一张牌（不计入出牌阶段次数）");
				// 【2026-11-02 修·避坑】字符串形式创建的事件没有 `filterTarget` 字段，官方 lib.filter 会直接调用它
				//   （实测崩点：一将成名 yijiang/skill.js:14698 `event.filterTarget(...)`）⇒ 恒真函数兜底，不影响用牌语义。
				next.set("filterTarget", () => true);
				next.set("addCount", false);
				await next.forResult();
			}
		},
		ai: { order: 2, result: { player: 1 } },
	},
	yomi_ba_qundun_expire: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// ★ forceDie：否则「持有者自己阵亡 → 清护甲」这一支不会被引擎调用（isDead 拦，2026-10-08 复查指出）
		forceDie: true,
		trigger: { player: "phaseBegin", global: "dieAfter" },
		filter(event, player, triggername) {
			if (!(player.storage.yomi_ba_qundun_list || []).length) return false;
			// ★ 触发名取第三参（规范第 2 条）：否则 dieAfter 判断恒假 → 任何角色阵亡都会清掉本人护甲
			if (triggername === "dieAfter") return event.player === player;
			return true;
		},
		async content(event, trigger, player) {
			for (const item of player.storage.yomi_ba_qundun_list || []) {
				if (item.player && item.player.isIn()) clearTempHujiaByKey(item.player, item.key);
			}
			delete player.storage.yomi_ba_qundun_list;
			player.removeSkill("yomi_ba_qundun_expire");
			game.log(player, "的【群盾】临时护甲已到期");
		},
	},
	// 补水（第一份）：锁定技，准备阶段，若你没有护甲值，获得一点护甲值；否则回复一点体力
	yomi_ba_bushui: {
		forced: true,
		locked: true,
		trigger: { player: "phaseZhunbeiBegin" },
		async content(event, trigger, player) {
			if (player.hujia <= 0) await player.changeHujia(1);
			else await player.recover();
		},
	},
	// 捷径：每回合一次，若你本回合未使用过非伤害牌，你使用伤害牌时，可使其具有伤害+1
	yomi_ba_jiejing: {
		usable: 1,
		trigger: { player: "useCard" },
		filter(event, player) {
			if (!isDamageCard(event.card)) return false;
			// 本回合未使用过非伤害牌（不含当前这张）
			return player.getHistory("useCard", evt => evt !== event && evt.card && !isDamageCard(evt.card)).length === 0;
		},
		async content(event, trigger, player) {
			// 标记挂在 useCard 事件上（不要写进牌对象的 storage：实体牌日后被再次使用会白拿 +1）
			trigger.yomi_ba_jiejing = true;
			player.addTempSkill("yomi_ba_jiejing_buff", { player: "phaseAfter" });
			game.log(player, "的【捷径】使此牌伤害+1");
		},
		check(event, player) {
			return isDamageCard(event.card);
		},
	},
	yomi_ba_jiejing_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return event.num > 0 && !!parentUseCard(event)?.yomi_ba_jiejing;
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "的【捷径】使伤害+1");
		},
	},

	// ================================================================
	// 0026 优香（睡衣）：破甲（第三份）/ 补水（第二份）/ 懒觉
	// ================================================================
	// 破甲（第三份，效果不同）：你对一名其它角色造成伤害后，可弃一张牌，令其直到你下个回合开始
	//   将要受到伤害时判定，红色则 +1（火焰伤害判两次）
	yomi_ba_pojia3: {
		usable: 1,
		trigger: { source: "damageEnd" },
		filter(event, player) {
			if (!player.isPhaseUsing()) return false;
			if (event.num <= 0) return false;
			const target = event.player;
			return target && target !== player && target.isIn() && player.countCards("he") > 0 && !target.hasSkill("yomi_ba_pojia3_buff");
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			const { bool } = await player
				.chooseToDiscard({
					prompt: "破甲：弃一张牌，令其受到伤害时判定，红色则伤害+1",
					position: "he",
					selectCard: 1,
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			target.addSkill("yomi_ba_pojia3_buff");
			target.storage.yomi_ba_pojia3_caster = player;
			target.storage.yomi_ba_pojia3_end = player.phaseNumber + 1;
			game.log(player, "对", target, "发动了【破甲】");
		},
		check(event, player) {
			return get.attitude(player, event.player) < 0;
		},
	},
	yomi_ba_pojia3_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// ★ forceDie：否则「施法者/自己阵亡 → 清理」这一支不会被引擎调用（isDead 拦，2026-10-08 复查指出）
		forceDie: true,
		trigger: { player: "damageBegin3", global: ["phaseBegin", "dieAfter"] },
		filter(event, player, triggername) {
			const caster = player.storage.yomi_ba_pojia3_caster;
			if (!caster) return false;
			// ★ 触发名取第三参（规范第 2 条）：filter 第一参是源事件（phaseBegin 的源事件是
			//   name="phase" 的阶段事件、dieAfter 是死亡事件），读 event.triggername 恒为 undefined
			//   → 会让「施法者下个回合开始才清理」这一支**永远不可达**（复查 high）。
			if (triggername === "phaseBegin") {
				return event.player === caster && caster.phaseNumber >= (player.storage.yomi_ba_pojia3_end ?? Infinity);
			}
			if (triggername === "dieAfter") {
				return event.player === caster || event.player === player;
			}
			if (typeof event.hasNature !== "function") return false; // 兜底：非伤害事件不该走到这里
			return event.num > 0 && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			// content 里 event.triggername 有效；再加「非伤害事件」兜底（阶段/死亡 → 清理）
			if (event.triggername !== "damageBegin3" || typeof trigger.hasNature !== "function") {
				player.removeSkill("yomi_ba_pojia3_buff");
				delete player.storage.yomi_ba_pojia3_caster;
				delete player.storage.yomi_ba_pojia3_end;
				return;
			}
			// ★ 本体同款：【孤影】shiroha_guying（key/skill.js:6095-6135）＝ damageBegin3 + judge + num±
			const times = trigger.hasNature("fire") ? 2 : 1;
			let red = 0;
			for (let i = 0; i < times; i++) {
				const { bool } = await player.judge(card => (get.color(card) === "red" ? 1 : 0)).forResult();
				if (bool) red++;
			}
			if (red) {
				trigger.num += red;
				game.log(player, "因【破甲】受到的伤害+" + red);
			}
		},
	},
	// 补水（第二份，效果不同）：锁定技，准备阶段，你回复一点体力
	yomi_ba_bushui2: {
		forced: true,
		locked: true,
		trigger: { player: "phaseZhunbeiBegin" },
		async content(event, trigger, player) {
			await player.recover();
		},
	},
	// 懒觉：每回合一次，你本回合累计回复 ≥2 点体力时，可获得一点护甲值
	yomi_ba_lanjiao: {
		// YUXIANG_LANJIAO_ONCE_20261204
		// 最终口径：本回合累计回复**点数** ≥2 时弹窗询问；选「是」⇒ +1 护甲并本回合封顶（此后不再判定/弹窗）；
		// 选「取消」⇒ 不占额度，下次回复继续问。未满 2 点完全静默：popup:false（content.ts:4271）+ forced。
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: "recoverEnd" },
		filter(event, player) {
			return event.num > 0;
		},
		async content(event, trigger, player) {
			// 回合键 game.phaseNumber（每回合自增、回合内恒定，content.ts:4670）⇒ 跨回合清零。
			const turnKey = `t${game.phaseNumber}`;
			const store = player.storage.yomi_ba_lanjiao_store;
			const total = trigger.num + (store && store.turn === turnKey ? store.num : 0);
			player.storage.yomi_ba_lanjiao_store = { turn: turnKey, num: total };
			if (total < 2) return;
			if (player.storage.yomi_ba_lanjiao_done === turnKey) return;
			const { bool } = await player
				.chooseBool(`懒觉：你本回合累计回复${get.cnNumber(total)}点体力，是否获得一点护甲？`)
				.set("ai", () => true)
				.forResult();
			if (!bool) {
				game.log(player, "的【懒觉】放弃获得护甲");
				return;
			}
			player.storage.yomi_ba_lanjiao_done = turnKey;
			game.log(player, `的【懒觉】本回合累计回复${get.cnNumber(total)}点体力，获得一点护甲`);
			await player.changeHujia(1);
		},
	},

	// ================================================================
	// 0027 花子：支援（工厂已在上方）/ 大奶 / 硬硬
	// ================================================================
	// 大奶：出牌阶段限一次，弃三张牌，至多三名角色在你的本个与下个结束阶段回复一点体力
	yomi_ba_danai: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		filter(event, player) {
			return player.countCards("he") >= 3 && !player.storage.yomi_ba_danai_active && game.hasPlayer(current => current.isIn());
		},
		prompt: "弃置三张牌，至多三名角色在你的本个与下个结束阶段回复一点体力",
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "大奶：选择至多三名角色",
					filterTarget: (card, p, t) => t.isIn(),
					selectTarget: [1, 3],
					ai: aiAlly(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			player.storage.yomi_ba_danai_active = true;
			for (const t of targets) {
				t.addSkill("yomi_ba_danai_buff");
				t.storage.yomi_ba_danai_caster = player;
				t.storage.yomi_ba_danai_count = 2;
			}
			game.log(player, "对", targets, "发动了【大奶】");
		},
		ai: { order: 2, result: { player: 1 } },
	},
	yomi_ba_danai_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: ["phaseJieshuBegin", "dieAfter"] },
		filter(event, player, triggername) {
			const caster = player.storage.yomi_ba_danai_caster;
			if (!caster) return false;
			// ★ 触发名取第三参（规范第 2 条）：否则 dieAfter 这一支恒不可达 →
			//   施法者/自己中途死亡时清理不掉，大奶会永久不可再发动（复查 high）。
			if (triggername === "dieAfter") return event.player === caster || event.player === player;
			return caster.isIn() && event.player === caster && (player.storage.yomi_ba_danai_count || 0) > 0;
		},
		async content(event, trigger, player) {
			if (event.triggername === "dieAfter") {
				// 施法者或自己中途死亡 → 直接清干净（否则大奶会永久不可再发动）
				const caster = player.storage.yomi_ba_danai_caster;
				player.removeSkill("yomi_ba_danai_buff");
				delete player.storage.yomi_ba_danai_caster;
				delete player.storage.yomi_ba_danai_count;
				if (caster && caster.isIn() && !game.hasPlayer(current => current.hasSkill("yomi_ba_danai_buff"))) {
					delete caster.storage.yomi_ba_danai_active;
				}
				return;
			}
			await player.recover();
			player.storage.yomi_ba_danai_count--;
			if (player.storage.yomi_ba_danai_count <= 0) {
				const caster = player.storage.yomi_ba_danai_caster;
				player.removeSkill("yomi_ba_danai_buff");
				delete player.storage.yomi_ba_danai_caster;
				delete player.storage.yomi_ba_danai_count;
				// 最后一个目标收尾 → 解除「本效果持续期间不可再次发动」
				if (caster && caster.isIn() && !game.hasPlayer(current => current.hasSkill("yomi_ba_danai_buff"))) {
					delete caster.storage.yomi_ba_danai_active;
				}
			}
		},
	},
	// 硬硬：每轮限一次，任意角色回合开始时，令场上体力最低（或并列最低）的一名角色获得一点护甲值
	yomi_ba_yingying: {
		round: 1,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return game.hasPlayer(current => current.isIn());
		},
		async content(event, trigger, player) {
			const min = Math.min(...game.filterPlayer(current => current.isIn()).map(current => current.hp));
			const { targets } = await player
				.chooseTarget({
					prompt: "硬硬：令一名当前体力最低的角色获得一点护甲值",
					filterTarget: (card, p, t) => t.isIn() && t.hp === min,
					selectTarget: 1,
					forced: true,
					ai(target) {
						if (target === player) return 2;
						return get.attitude(player, target) > 0 ? 1 : -1;
					},
				})
				.forResult();
			if (!targets || !targets.length) return;
			await targets[0].changeHujia(1);
		},
		check(event, player) {
			return game.hasPlayer(current => current.isIn());
		},
	},

	// ================================================================
	// 0028 花子（泳装）：玩水 / 漏水 / 出水 / 喷水
	// ================================================================
	// 玩水：锁定技，你免疫火属性伤害，改为摸等量的牌
	//   【用户 2026-10-06 拍板·方案 A】挂在 **damageBegin4**（伤害结算的最后一步）：
	//     · 此时 event.num 已经是**所有加成/翻倍之后**的最终数值 —— 礼服日奈【周备】的翻倍
	//       （damageBegin3 翻倍 + damageBegin4 锁值）也会被计入 → 摸牌数＝最终数值，贴合卡面「等量的牌」。
	//     · 免疫依然成立：trigger.cancel() 会 finish 事件，而引擎 ArrayCompiler 用
	//       `while (!event.finished)` 执行剩余步骤（GameEvent/compilers/ArrayCompiler.ts:23）
	//       → 后面的「消耗护甲 / damage / changeHp」全部跳过，不扣血。
	//   （早先版本挂在 damageBegin2，能最早免疫但只能摸到翻倍前的数值。）
	//   ★ 调研确认：本体【水泳】clbshuiyong（collab/skill.js:9797）同样是 damageBegin4 + cancel —— 本实现即本体稳定写法。
	yomi_ba_wanshui: {
		forced: true,
		locked: true,
		trigger: { player: "damageBegin4" },
		filter(event, player) {
			return event.hasNature("fire") && event.num > 0;
		},
		async content(event, trigger, player) {
			const num = trigger.num;
			trigger.cancel();
			game.log(player, "的【玩水】免疫了", get.cnNumber(num), "点火焰伤害");
			if (num > 0) await player.draw(num);
		},
	},
	// 漏水：每轮限一次，任意角色回合开始时，你可以视为使用一张【万箭齐发】
	yomi_ba_loushui: {
		round: 1,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return game.hasPlayer(current => current !== player && current.isIn());
		},
		async content(event, trigger, player) {
			// 本体【据峻】jujun 同款：交给引擎解析目标（会正确处理帷幕/前排等目标侧限制），不要手搓目标列表
			await player.chooseUseTarget({ name: "wanjian", isCard: true }, true, "漏水：请选择【万箭齐发】的目标");
		},
		check(event, player) {
			return game.hasPlayer(current => current !== player && current.isIn() && get.attitude(player, current) < 0);
		},
	},
	// 出水：锁定技，其它角色以多个角色为目标时你获得两个「水」（上限 10）；每持有五个，【万箭齐发】伤害+1
	//	2026-10-09 扩充（用户需求）：原来只监听 useCard（用牌），
	//	现补上 useSkill（技能）—— 典型场景：界鲁肃【缔盟】oldimeng 令两名角色交换手牌，
	//	它走的是 useSkill 而非 useCard（见 refresh/skill.js:6171，selectTarget:2 + multitarget）。
	//	引擎侧依据：useSkill 事件同样携带 targets（player.js:7781 `next.targets = arg`），
	//	且 useSkill 的 content 里会画多目标连线（content.ts:10563 `player.line(targets, config)`，
	//	该函数接受数组 → 逐个目标画线，见 player.js:5023）。
	//	★ 去重：同一次结算只能得一次。标记挂在**事件对象**上（不是 player.storage）——
	//	  引擎的事件只是入队，storage 旗标在同一同步块就被删，做不了防重入（已踩过）。
	yomi_ba_chushui: {
		forced: true,
		locked: true,
		trigger: { global: ["useCard", "useSkill"] },
		filter(event, player, name) {
			if (event.player === player) return false;
			if ((event.targets || []).length <= 1) return false;
			if (name === "useSkill") {
				// 技能名要走 get.sourceSkillFor（本体【精羽】jingyu 同款，xianding/skill.js:6212）：
				// 直接读 event.skill 在“衍生技/子技能”场景下可能拿到 sub 载体。
				const skill = get.sourceSkillFor(event);
				if (!skill || skill === "yomi_ba_chushui") return false;
				const info = get.info(skill);
				if (!info) return false;
				// 内部载体不算“以多个角色为目标”的真实技能（本包载体一律 charlotte+sub）
				if (info.charlotte || info.sub) return false;
				return true;
			}
			// ── name === "useCard" ──
			// ★ 2026-10-09 独立复查指出：只把旗标挂在事件对象上，挡不住“同一次技能结算
			//   产生两个事件”的重复计数 ——
			//   例如某技能以≥2名角色为目标（useSkill 事件 → +2），其 content 内又用
			//   chooseUseTarget/useCard 使用了多目标牌（useCard 事件 → 再 +2）。
			//   两个事件对象不同，各写各的旗标 ⇒ 一共 +4，与用户要求「同一次结算只 +2」相违。
			//   → 若这张牌的发起者正是「刚刚那次多目标 useSkill」，则本事件不再计数。
			// ⚠️ 判据必须是「内层技能自身的 targets > 1」，不能写成「存在 useSkill 祖先」：
			//   喷水/漏水这类技能自身 targets 为 0、靠内部 useCard 计数，用后者会被误杀。
			// ⚠️ 还要限定同一使用者，避免误伤【借刀杀人】→对方用多目标【杀】这种**他人**的独立结算。
			const skillEvt = event.getParent("useSkill");
			if (skillEvt && skillEvt.player === event.player && (skillEvt.targets || []).length > 1) return false;
			return true;
		},
		async content(event, trigger, player) {
			// ★ 防重入：同一次结算只给一次。
			//   标记挂在触发事件对象上，而不是 player 身上 —— 同一事件若被重新评估
			//   （例如引擎重跑 filter）也不会重复发放。
			if (trigger._yomiChushuiDone) return;
			trigger._yomiChushuiDone = true;
			player.setMark("yomi_ba_shui", Math.min(10, player.countMark("yomi_ba_shui") + 2));
			game.log(player, "获得了两个「水」标记");
		},
		group: ["yomi_ba_chushui_dmg"],
	},
	yomi_ba_chushui_dmg: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return event.num > 0 && !!event.card && get.name(event.card) === "wanjian" && !isChainedDamage(event);
		},
		async content(event, trigger, player) {
			const add = Math.floor(player.countMark("yomi_ba_shui") / 5);
			if (!add) return;
			trigger.num += add;
			game.log(player, "的【出水】使【万箭齐发】伤害+" + add);
		},
	},
	// 喷水：出牌阶段限一次，可将一张牌当【万箭齐发】使用；之后可失去五个「水」令本回合本技能可额外发动一次
	yomi_ba_penshui: {
		enable: "phaseUse",
		usable: 2,
		position: "he",
		filterCard: true,
		selectCard: 1,
		filter(event, player) {
			if (player.countCards("he") < 1) return false;
			if (player.getStat("skill").yomi_ba_penshui >= 1 && !player.hasSkill("yomi_ba_penshui_extra")) return false;
			return true;
		},
		prompt: "将一张牌当作【万箭齐发】使用",
		async content(event, trigger, player) {
			// 本体【据峻】jujun 同款：由引擎解析目标（正确处理帷幕/前排等目标侧限制）
			await player.chooseUseTarget({ name: "wanjian", isCard: true }, true, "喷水：请选择【万箭齐发】的目标");
			if (player.countMark("yomi_ba_shui") < 5) return;
			const { bool } = await player
				.chooseBool("喷水：是否失去五个「水」标记，令本回合本技能可额外发动一次？")
				.set("ai", () => true)
				.forResult();
			if (!bool) return;
			player.removeMark("yomi_ba_shui", 5);
			player.addTempSkill("yomi_ba_penshui_extra", { player: "phaseUseEnd" });
			game.log(player, "失去了五个「水」标记，【喷水】可额外发动一次");
		},
		ai: { order: 2, result: { player: 1 } },
	},
	yomi_ba_penshui_extra: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
	},
};

Object.assign(skills, skillsBatch02);

// 批次 02 的语音尚未录入：先摘掉「前排3」继承自工厂的 audio 字段
// （否则 check_pack 会报「缺少 audio/skill/yomi_ba_qianpai31.ogg」；语音接入时再补回）
if (skills.yomi_ba_qianpai3) delete skills.yomi_ba_qianpai3.audio;
// ================================================================
// 批次 02 语音（2026-10-07 用户放好音频）
//   · 普通技能：写 audio 字段 → 引擎自动随机播一条 + 显示台词
//   · 【新星】【切换】是**特殊设定**，在各自 content 里手动播（写 audio 会双播）
// ================================================================
const SKILL_VOICE_BATCH02 = {
	chongneng: 2,
	guangpao: 4,
	chongneng2: 2,
	guangpao2: 3,
	guangjian: 3,
	huandan2: 3,
	zengfu: 2,
	renu: 2,
	zhiyu: 1,
	baoji: 2,
	suijia: 2,
	baoji2: 2,
	qianpai3: 2,
	wandun: 3,
	xinsuan: 2,
	qundun: 4,
	bushui: 2,
	jiejing: 2,
	pojia3: 2,
	bushui2: 2,
	lanjiao: 2,
	danai: 3,
	yingying: 2,
	wanshui: 3,
	loushui: 3,
	chushui: 2,
	penshui: 3,
};
for (const key of Object.keys(SKILL_VOICE_BATCH02)) {
	const skill = skills[`yomi_ba_${key}`];
	if (skill) skill.audio = `${SKILL_VOICE_BATCH02[key]}:ogg`;
}




// ================================================================
// 批次 03（2026-10-10）：阿拜多斯 —— 白子（0029）/ 白子（骑行）（0030）
//   卡面经用户 2026-10-10 审核确认：0029 体力 4「柔女悍匪」/ 0030 体力 4「骑行少女」
//   【2026-10-10 ECNU 复查后修订】
//     · 环陆②「发动后必须移至下家」改在 phaseUseEnd 统一结算（与立即移动等价且更稳）
//       ⚠️ 注意：`useSkillAfter` **是**真时机（gameEvent.ts:248-292 对每个事件通用 fire `<名>After`），
//          此处只是选了「不依赖扣置效果结算时序」的更保险方案，不是因为它不存在
//     · 救济「每回合一次」改由 reset 载体在 phaseBegin 清标记
//       （原用 _status.currentPhase.phaseNumber 当回合 ID 会撞号：同一轮内各角色都是 1）
//     · 抢劫补 bool 判据：弃牌点「取消」即中止，不再把「取消」当「弃了 0 张」继续结算
//     · 环陆改为 phaseUseBegin 快照 → phaseUseEnd 结算，不依赖未验证的触发时机
//       （卡面②「发动后必须移至下家」在阶段结束时统一执行：木牛流马①本身是出牌阶段限一次，
//         同一阶段内不会再被使用，因此与「立即移动」等价；若角色自己把它移走也一并纠正到其下家）
// ================================================================

/** 取某角色装备区里的【木牛流马】虚拟牌（没有则返回 null） */
function yomiMuniuOf(target) {
	if (!target) return null;
	return target.getVCards("e").find(card => get.name(card) === "muniu") || null;
}

/** 场上装备着【木牛流马】的角色（没有则 null） */
function yomiFindMuniuOwner() {
	return game.filterPlayer(cur => !!yomiMuniuOf(cur))[0] || null;
}

/** 把 holder 的【木牛流马】移到 target 的宝物区（取不出实体牌 / 不能装备则不动） */
async function yomiMuniuMoveTo(target, holder) {
	if (!target || !target.isIn()) return false;
	holder = holder || yomiFindMuniuOwner();
	if (!holder || !holder.isIn() || holder === target) return false;
	const muniu = yomiMuniuOf(holder);
	if (!muniu || !target.canEquip(muniu)) return false;
	// 本体做法（apps/core/card/extra.js:911）：虚拟牌要取出装备区里的**实体牌**再 equip
	const card = holder.getCards("e", c => c[c.cardSymbol] === muniu)[0];
	if (!card) return false;
	await target.equip(card);
	holder.$give(card, target);
	holder.line(target, "green");
	game.log(holder, "的【木牛流马】移至", target, "的宝物区");
	return true;
}

/** 把 from 的【木牛流马】移到其下家的宝物区 */
async function yomiMuniuMoveToNext(from) {
	if (!from) return false;
	return yomiMuniuMoveTo(from.getNext(), from);
}

/** 必暴用的四个花色（chooseControl 的控件名带 2 后缀，本体 standard/skill.js:1744 同款） */
const YOMI_SUITS = ["heart", "diamond", "club", "spade"];
/** 花色中文（get.translation("heart") 只给符号 ♥︎，日志里不好读） */
const YOMI_SUIT_CN = { heart: "红桃", diamond: "方块", club: "梅花", spade: "黑桃" };

/** 必暴（**同名同效果**：0033 未花 / 0034 未花（泳装）→ 工厂函数）
 *  卡面：影响你造成伤害的判定牌生效前，你可修改其花色。
 *  判据：判定事件的父链上存在「来源是你」的伤害事件（即该判定服务于你造成的伤害）。
 */
function makeBibao(id) {
	return {
		[id]: {
			trigger: { global: "judge" },
			filter(event, player) {
				const damage = event.getParent("damage");
				if (!damage || damage.source !== player) return false;
				return !!(event.player && event.player.judging && event.player.judging[0]);
			},
			check(event, player) {
				const card = event.player.judging[0];
				if (!card) return false;
				const cur = event.judge(card);
				const old = card.suit;
				let better = false;
				for (const suit of YOMI_SUITS) {
					card.suit = suit;
					if (event.judge(card) > cur) better = true;
				}
				card.suit = old;
				return better;
			},
			async content(event, trigger, player) {
				const card = trigger.player.judging[0];
				const old = card.suit;
				// 先算出最有利的花色（临时改花色试算，最后还原）
				let best = old;
				let bestVal = -Infinity;
				for (const suit of YOMI_SUITS) {
					card.suit = suit;
					const val = trigger.judge(card);
					if (val > bestVal) {
						bestVal = val;
						best = suit;
					}
				}
				card.suit = old;
				const { control } = await player
					.chooseControl({
						controls: ["heart2", "diamond2", "club2", "spade2"],
						prompt: `必暴：修改${get.translation(trigger.player)}判定牌的花色`,
						ai: () => `${best}2`,
					})
					.forResult();
				const suit = String(control).replace(/2$/, "");
				card.suit = suit;
				game.log(player, "发动【必暴】将该判定牌花色改为", YOMI_SUIT_CN[suit] || suit);
			},
		},
	};
}
/** 隐藏（**同名同效果**：0037 妮露 / 0041 妮露（邦尼）→ 工厂函数）
 *  卡面：首轮，你使用或打出牌前，你不会受到伤害。
 *  判据：game.roundNumber <= 1 且本局首轮内自己还没使用/打出过牌。
 */
function makeYincang(id) {
	const watch = `${id}_watch`;
	return {
		[id]: {
			forced: true,
			locked: true,
			trigger: { player: "damageBegin3" },
			filter(event, player) {
				return event.num > 0 && game.roundNumber <= 1 && !player.storage[`${watch}_used`];
			},
			async content(event, trigger, player) {
				// 归零即可：引擎在 num == 0 时走 damageZero 分支，不会实际扣血（content.ts:12147）
				const before = trigger.num;
				trigger.num = 0;
				game.log(player, `的【隐藏】令 ${before} 点伤害无效（首轮、尚未出牌）`);
			},
			group: [watch],
		},
		[watch]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { player: ["useCard", "respond"] },
			filter(event, player) {
				return game.roundNumber <= 1 && !player.storage[`${watch}_used`];
			},
			async content(event, trigger, player) {
				player.storage[`${watch}_used`] = true;
				game.log(player, "的【隐藏】结束（已使用或打出牌）");
			},
		},
	};
}

/** 解除「对决」状态（双方都清）：发牌方在自己回合开始判定到期，或任一方死亡时调用 */
function yomiClearDuijue(player) {
	if (!player) return;
	const partner = player.storage.yomi_ba_duijue_partner;
	for (const cur of [player, partner]) {
		if (!cur) continue;
		delete cur.storage.yomi_ba_duijue_partner;
		delete cur.storage.yomi_ba_duijue_until;
		delete cur.storage.yomi_ba_duijue_initiator;
		cur.removeSkill("yomi_ba_duijue_watch");
		cur.removeSkill("yomi_ba_duijue_sha");
	}
	// 霸气第 2 句：到期时失去所有「霸」标记，并重置计数
	player.setMark("yomi_ba_ba", 0);
	player.removeSkill("yomi_ba_ba");
	delete player.storage.yomi_ba_baqi_gained;
}
/** 碎甲（**同名同效果**：0023 亚子（礼服）/ 0039 莉音 → 工厂函数）
 *  卡面：准备阶段，你可弃一张牌，以使一名其它角色受到的下一次伤害+1。 */
function makeSuijia(id) {
	const buff = `${id}_buff`;
	return {
		[id]: {
			trigger: { player: "phaseZhunbeiBegin" },
			filter(event, player) {
				return player.countCards("he") > 0 && game.hasPlayer(current => current !== player && current.isIn());
			},
			async content(event, trigger, player) {
				const { targets } = await player
					.chooseTarget({
						prompt: "碎甲：选择一名其它角色，令其受到的下一次伤害+1",
						filterTarget: lib.filter.notMe,
						selectTarget: 1,
						ai: aiEnemy(player),
					})
					.forResult();
				if (!targets || !targets.length) return;
				const target = targets[0];
				const { bool } = await player
					.chooseToDiscard({ prompt: "碎甲：弃一张牌", position: "he", selectCard: 1 })
					.set("ai", card => 6 - get.value(card))
					.forResult();
				if (!bool) return;
				target.addSkill(buff);
				game.log(player, "令", target, "受到的下一次伤害+1");
			},
			check(event, player) {
				return (
					player.countCards("he") > 0 &&
					game.hasPlayer(current => current !== player && current.isIn() && get.attitude(player, current) < 0)
				);
			},
		},
		[buff]: {
			sub: true,
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { player: "damageBegin3" },
			filter(event, player) {
				return event.num > 0;
			},
			async content(event, trigger, player) {
				trigger.num++;
				game.log(player, "因【碎甲】受到的伤害+1");
				player.removeSkill(buff);
			},
		},
	};
}

/** 操控用的四个基本牌名 */
const YOMI_CAOKONG_NAMES = ["sha", "shan", "tao", "jiu"];

/** 操控：本回合该牌名是否已用过 */
function yomiCaokongUsed(player, name) {
	const map = player.storage.yomi_ba_caokong_names;
	return !!(map && map[name]);
}

/** 操控：标记本回合该牌名已用 */
function yomiCaokongMark(player, name) {
	if (!player.storage.yomi_ba_caokong_names) player.storage.yomi_ba_caokong_names = {};
	player.storage.yomi_ba_caokong_names[name] = true;
}

/** neutralize 前给事件补 target：本体【青龙偃月刀】的 filter 会直接读 event.target.isIn()，
 *  而「无目标」的牌被 neutralize 时该事件没有 target → 本体那边抛 TypeError 崩整局。
 *  （本体那行缺守卫，见 card/standard.js:3734；不改本体源码的前提下由我们这边兜住） */
/** ===== 抵消类技能的统一收尾：让「被抵消的那张牌」的实体牌进弃牌堆 =====
 *  为什么需要（2026-10-31 与 应对「彗星」BUG 同一类）：
 *    `neutralize()` = `untrigger() + finish()`（gameEvent.ts:709），会把 useCard 的后续 step 整体跳过，
 *    而"把实体牌送进弃牌堆"正属于后续 step ⇒ 牌滞留在手里/处理区，看起来像"没被打出去"。
 *    引擎自带的【无懈可击】路径由引擎负责弃置，但技能自己调 neutralize() 时没人管。
 *  幂等：已经在弃牌堆（位置 "d"）的牌不动。故意把牌收回手的技能（如【推进】）**不要**调本函数。
 */
async function yomiDiscardNeutralizedCards(event) {
	if (!event) {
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
	push(event.cards);
	if (event.card) {
		push(event.card.isCard ? [event.card] : event.card.cards);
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
		game.log("（被抵消的牌进入弃牌堆）");
	}
}

function yomiEnsureNeutralizeTarget(event) {
	if (event && !event.target) {
		const list = event.targets;
		event.target = (list && list.length ? list[0] : null) || event.player;
	}
}
/** ===== 姐头：把「被复制技能」装到壳上，用代理 player 跑（数据=原主，选择=你） ===== */


/** 装配时要从被复制技能照抄到壳上的字段（触发时机 / 发动条件 / 花费与目标选择） */
// yomiJietouV40：主动技（enable）复制**默认关闭**。
//   原因：引擎侧没有「让 A 用自己的主动技、由引擎收代价并按原主结算」的通用路径，
//   经 18 轮子代理复查与 15 版迭代仍有静默漏代价/错误主体的风险；为避免给出坏按钮或错误结算，
//   先只提供**已验证可用**的触发类复制。置 true 可重新启用实验路径。
const YOMI_JIETOU_ALLOW_ENABLE = true;
// yomiJietouV41：打开主动技复制（v38 的「壳保留原生声明 + 引擎原生收代价 + content 只把处理交给原主」
//   是历轮复查结论最收敛的一版）。若体验仍不成立，请把日志里那行 [姐头·诊断] enable 分支进入 发我。

const YOMI_SHIM_KEYS = [
	"trigger",
	"filter",
	"check",
	"logTarget",
	"prompt",
	"prompt2",
	"usable",
	"round",
	"direct",
	"forced",
	"silent",
	"enable",
	"filterCard",
	"selectCard",
	"position",
	"filterTarget",
	"selectTarget",
	"filterTargetCards",
	"filterOk", // v18：离间等技能靠它约束「已选牌数/目标数」
	"line",
	"complexCard",
	"selectCard2",
	"complexSelect",
	// yomiJietouV58（2026-10-25 · P0）：`ai` 必须进清单 —— 壳缺 ai ⇒ get.order() 读不到
	//   ai.order / ai.basic.order → `return -1`（noname/get/index.js:6797-6813）⇒ 主动技壳的 AI
	//   优先级恒 -1 ⇒ 托管 AI 永不主动选它（20 局实测 0 命中）。照抄后由 yomiJietouWrapAi 按
	//   白名单重装：只取 order / result / basic，函数按**原主**求值；effect / skillTagFilter 等
	//   tag 类字段一律不挂（它们会改变全局伤害/响应判定）。
	"ai",
];

/** 让「你」临时接管某个角色的选择：引擎原生的 `game.me._trueMe` 机制
 * （player.js:13311 → isUnderControl 为真 → 引擎自己 swapPlayerAuto 把控制权切给他） */
// v9：兜底载体注册为全局技能（引擎 getSkills 会 concat lib.skill.global）
try {
	if (Array.isArray(lib.skill.global) && !lib.skill.global.includes("yomi_ba_jietou_viewguard")) {
		lib.skill.global.push("yomi_ba_jietou_viewguard");
	}
} catch (e) {
	console.error("[姐头] 注册兜底载体失败：", e);
}

// yomiJietouV13（P0）：复制技能「发动并结算后失去」的**唯一**落点。
// 不依赖事件归属（trigger 类结算事件的 player 是原主）与 event.skill 名字，直接按持有者的 storage 摘。
function yomiJietouLoseCopy(player) {
	if (!player || !player.storage) return;
	const ids = [player.storage.yomi_ba_jietou_shim, player.storage.yomi_ba_jietou_entry].filter(Boolean);
	for (const id of ids) {
		try {
			if (player.hasSkill(id)) player.removeSkill(id);
		} catch (e) {
			console.error("[姐头] 摘壳失败（已忽略）：", id, e);
		}
	}
	for (const g of player.storage.yomi_ba_jietou_subs || []) {
		try {
			if (player.hasSkill(g)) player.removeSkill(g);
		} catch (e) {
			console.error("[姐头] 摘衍生载体失败（已忽略）：", g, e);
		}
	}
	for (const id of ["yomi_ba_jietou_discount", "yomi_ba_jietou_watch"]) {
		try {
			if (player.hasSkill(id)) player.removeSkill(id);
		} catch (e) {}
	}
	// yomiJietouV14（A）：**不再**删除 lib.skill / lib.translate。
	//   键是按技能名固定的，重复装配会覆盖；而同局复制同一技能两次时，
	//   先失去的那份若把键删掉，会让仍在生效的那份入口壳读不到元数据（点了没反应）。
	player.storage.yomi_ba_jietou_shim = null;
	player.storage.yomi_ba_jietou_entry = null;
	player.storage.yomi_ba_jietou_subs = [];
	player.storage.yomi_ba_jietou_copied = null;
	player.storage.yomi_ba_jietou_owner = null;
	if (lib.config.debug) console.error("[姐头] 复制技能已失去（发动并结算后）");
}

// yomiJietouV21（①）：这两个模块级变量必须**显式声明** —— v20 只赋值没声明，
//   模块作用域下读未声明标识符会抛 ReferenceError（node --check 查不出这类问题）。
let yomiJietouSwapDepth = 0;
let yomiJietouSwapPrev = null;
// yomiJietouV32：改用**会话栈**，嵌套/异常都不会读错还原目标
let yomiJietouSwapStack = [];

// yomiJietouV20：握权会话（带深度计数）。
//   cost 阶段 enter(owner) 后**保持**握权（若 cost 被取消则 leave(true) 立即归位）；
//   content 阶段再次 enter 时发现已在握权 → 不重复切换；结束时 leave(true) 归位。
//   这样一次发动只切一次/归位一次（复查指出旧写法会切 4 次、画面抖动，且嵌套会互相抹记号）。
async function yomiJietouRunAs(owner, fn, keep) {
	if (yomiJietouSwapDepth > 0 && game.me === owner) {
		// yomiJietouV56（修泄漏）：已在握权会话中就直接跑 —— 绝不重复切换、也绝不中途还原。
		return await fn();
	}
	if (_status.auto || !game.swapPlayer || game.me === owner) {
		// yomiJietouV30：不再静默 —— 外部要能区分「没切」与「不需要切」
		if (lib.config.debug) console.error("[姐头·诊断] 不切操作权：",
			"auto=", !!_status.auto, "hasSwap=", !!game.swapPlayer, "alreadyOwner=", game.me === owner,
			"game.me=", game.me && game.me.name, "owner=", owner && owner.name);
		return await fn();
	}
	yomiJietouSwapDepth = (yomiJietouSwapDepth || 0) + 1;
	const first = yomiJietouSwapDepth === 1;
	if (first) {
		yomiJietouSwapPrev = game.me;
		yomiJietouSwapStack.push(game.me); // v32：栈式记录
		_status.yomiJietouSwapFrom = game.me;
		game.swapPlayer(owner);
	}
	let yomiOk = false; // yomiJietouV51：只有正常完成才允许 keep 保持会话，异常一律归位
	try {
		const yomiRet = await fn();
		yomiOk = true;
		return yomiRet;
	} finally {
		// yomiJietouV31：keep=true 表示「本次调用结束后继续握权」——此时**不能**减 depth，
		//   否则下一阶段（content）会误判为新会话，把「当前已是原主的视角」当成还原目标，
		//   导致结算后视角停在原主、且引擎把莉音当托管自动出牌（2026-10-11 实机）。
		{ // yomiJietouV56：会话**一律在本层归位**（keep 语义废弃；再入已由上面的 depth+owner 判据拦截）
			yomiJietouSwapDepth--;
			yomiJietouSwapStack.pop(); // v32：只弹自己这一层
			if (yomiJietouSwapDepth <= 0) {
				yomiJietouSwapDepth = 0;
				yomiJietouSwapStack = [];
				yomiJietouSwapRestore();
			}
		}
	}
}

/**
 * yomiJietouV21（②）：同一时机下复制技能优先 —— 需要时临时禁掉**原主的那一个原技能**。
 *   · 必发技：复制件存在期间就禁（用户规则「必发技只会有莉音发动」）
 *   · 可选技：复制件发动并结算后再禁（莉音不发动则不禁，原主照常）
 * 用引擎原生 player.tempBanSkill(skill, expire, log)（player.js:11999）。
 */
function yomiJietouSuppressOriginal(owner, copied, durative) {
	if (!owner || !copied || typeof owner.tempBanSkill !== "function") return;
	if (!owner.hasSkill(copied)) return; // 原主身上没有这个技能就不用管
	try {
		owner.tempBanSkill(copied, { player: "phaseBegin" }, false); // yomiJietouV56：压制期限与复制件同寿（到该角色下个回合开始），不再用只活一个阶段的 global:"phaseAfter"
		if (lib.config.debug) console.error("[姐头] 已抑制原主的原技能：", copied, owner.name, durative ? "(必发:长期)" : "(可选:本次时机)");
	} catch (e) {
		console.error("[姐头] 抑制原技能失败：", e);
	}
}

/** 归位（只由最外层会话或显式调用） */
function yomiJietouSwapRestore() {
	// yomiJietouV32：还原目标优先取栈顶（嵌套时才是「我这一层的上一层」）
	const prev = yomiJietouSwapStack.length ? yomiJietouSwapStack[yomiJietouSwapStack.length - 1] : yomiJietouSwapPrev;
	// yomiJietouV56（修泄漏 · 权威复位）：归位＝**整体复位会话**。旧版只清 prev/标记、不减 depth 不弹栈，
	//   于是「归位之后 depth 仍为 1」→ 下一次 yomiJietouRunAs 会认为仍在握权而**不再切换操作权**
	//   （实机症状：代价与结算都留在莉音、画面不切回）。此处用 prev 已取到的值，随后清空栈。
	yomiJietouSwapDepth = 0;
	yomiJietouSwapStack = [];
	yomiJietouSwapPrev = null;
	if (prev && prev.isIn && prev.isIn() && game.me !== prev && game.swapPlayer) game.swapPlayer(prev);
	// ⚠️ 顺序很重要：先归位、再删标记（否则 viewguard 失去判据）
	delete _status.yomiJietouSwapFrom;
	// yomiJietouV32：引擎的**超时托管**会把 _status.auto 置真且永不复位（game/index.js:2035 → ui.click.auto()），
	//   导致之后莉音被当 AI 自动出牌。归位时一并复位（对齐 ui/click/index.js:4474 的做法）。
	let yomiAutoBatch = !!_status.yomiAutoMatch;
	if (!yomiAutoBatch) {
		try {
			const yomiAutoSt = JSON.parse(sessionStorage.getItem("_yomi_auto_batch") || "null");
			yomiAutoBatch = !!(yomiAutoSt && yomiAutoSt.total && (yomiAutoSt.done || 0) < yomiAutoSt.total);
		} catch (e) {}
	}
	// yomiJietouV57（2026-10-25）：自动跑局批次进行中 ⇒ **跳过复位**（跑局脚本靠 _status.auto 驱动，此处复位会漏拍/卡死）
	if (_status.auto && !yomiAutoBatch) {
		_status.auto = false;
		try {
			// yomiJietouV35：与 ui/click/index.js:4474-4476 的三连复位对齐
			if (ui.auto) ui.auto.classList.remove("glow");
			if (ui.arena) ui.arena.classList.remove("auto");
		} catch (e) {}
		if (lib.config.debug) console.error("[姐头] 已复位超时托管标记（_status.auto=false）");
	}
}


/** 玩家代理：数据读原主，选择给你 */
function yomiJietouProxy(owner, operator) {
	return new Proxy(owner, {
		get(target, prop) {
			if (typeof prop === "string" && prop.startsWith("choose")) {
				// 所有交互选择交给操作者（莉音），所以「由你操作」
				return (...args) => operator[prop](...args);
			}
			const value = Reflect.get(target, prop, target);
			// constructor 不能 bind：bind 会返回新函数，破坏 `proxy.constructor === Player` 这类比较
			if (prop === "constructor") return value;
			return typeof value === "function" ? value.bind(target) : value;
		},
		set(target, prop, value) {
			target[prop] = value;
			return true;
		},
	});
}

/** yomiJietouV8：只做「以原主为 player 转发」，不再用 Proxy 放宽。
 *  「少弃一张」由完整壳的 selectCard 各减 1 实现（卡面说的就是弃牌量）；
 *  旧版 Proxy 加 countCards 既不是同一个量、对 event.player 路径也不生效，已删除。
 *  filter 抛错时打日志再判否——避免把「没跑」和「跑了但本来就否」混为一谈。 */
function yomiJietouPassFilter(origFilter) {
	return function (event, player, ...rest) {
		try {
			return !!origFilter.call(this, event, player, ...rest);
		} catch (e) {
			console.error("[姐头] 复制技能的 filter 抛错：", e);
			return false;
		}
	};
}

/** yomiJietouV58（2026-10-25 · P0）：跑批态判定（只读、幂等）。
 *  跑批脚本开跑时写 sessionStorage["_yomi_auto_batch"] = {total, done}（_yomi_devtools.js:1102），
 *  与 yomiJietouSwapRestore 里 :3560-3567 的判据同源（那边是「批次未跑完」）。
 *  取不到 sessionStorage（隐私模式/非浏览器端）一律按「非跑批态」→ 宁可不发动，也不误改人类对局。 */
function yomiJietouAutoBatchActive() {
	try {
		if (typeof _status !== "undefined" && _status.yomiAutoMatch) return true;
		const st = JSON.parse(sessionStorage.getItem("_yomi_auto_batch") || "null");
		return !!(st && st.total && (st.done || 0) < st.total);
	} catch (e) {
		return false;
	}
}

/** yomiJietouV59：诊断开关 —— `lib.config.debug` **或** 跑批态。
 *  2026-10-25 实测：跑批脚本以 `lib.config.debug = false` 运行，于是本轮新加的诊断全部静默，
 *  只能靠「抛错」这种没被门挡住的路径间接看出问题 ⇒ 跑批态也必须能打（量已按壳/类型去重，不会刷屏）。 */
function yomiJietouDiagOn() {
	try {
		return !!(lib.config && lib.config.debug) || yomiJietouAutoBatchActive();
	} catch (e) {
		return false;
	}
}
function yomiJietouDiag(...args) {
	if (!yomiJietouDiagOn()) return;
	try {
		console.error(...args);
	} catch (e) {}
}

/** yomiJietouV58（2026-10-25 · P0 主体）：把原技能的 `ai` **白名单子树**装到壳上，并让函数按**原主**求值。
 *
 *  ── 为什么必须做 ──
 *  `get.order(item, player)`（noname/get/index.js:6797-6813）先读 `info.ai.order`、再读 `info.ai.basic.order`，
 *  两个都没有就 `return -1` ⇒ 主动技壳的 AI 优先级恒 -1 ⇒ 托管 AI 永不主动选它。
 *  创作者口径（2026-10-25）：**直接套用「对方发动那个技能时用的模板」**。
 *
 *  ── 为什么只取白名单（order / result / basic）──
 *  ai 树里其余字段（effect / skillTagFilter / threaten / damageBonus / fireAttack / respondSha / maixie /
 *  directHit_ai / unequip2 …）是**全局 tag 判定**的入参（player.hasSkillTag / get.tag 打分），
 *  照抄到壳上会在复制存续期改变莉音的伤害加成与响应判定 —— 超出「让 AI 会用这个技能」的目标，一律不复制。
 *
 *  ── 求值主体：实参替换（不是位置盲替）──
 *  把「=== 壳持有者 holder」的实参换成原主 owner（原主不在场则原样）：
 *   · 完整壳（sid）由原主持有 ⇒ holder === owner ⇒ 天然 no-op；
 *   · 入口壳（bid）挂在莉音身上 ⇒ `order(item, 莉音)` → `order(item, 原主)`。
 *  不做位置盲替，是因为 `result.target(player, target)` 里 target 也是 Player 对象，按位置换会打错人。
 *  已知盲区（复核清单 C 类）：函数内部用 `get.player()` / `_status.event.player` **自取**主体的写法
 *  （全库 91 处）拿到的仍是「当前询问者」，实参替换拦不住 —— 诊断日志会把两侧都打出来。
 *
 *  ── ai.check 不复制 ──
 *  引擎只读**顶层** `info.check`（content.ts:4184/4200），`ai.check` 是死代码（全库 grep 0 命中），
 *  复制了也不会被调用；这里只打一行 debug 提示，避免下次再被误读成「AI 不发动的原因」。
 *
 *  @param {object} origAi 原技能的 ai（**只读**：本函数绝不写回原对象）
 *  @param {object} holder 壳当前持有者（入口壳＝莉音，完整壳＝原主）
 *  @param {object} owner  原主
 *  @param {string} shimId 壳 id（仅用于诊断日志去重）
 *  @returns {object|undefined}
 */
const YOMI_JIETOU_AI_LOGGED = new Set();
function yomiJietouWrapAi(origAi, holder, owner, shimId) {
	if (!origAi || typeof origAi !== "object") return undefined;
	const who = () => (owner && typeof owner.isIn === "function" && owner.isIn() ? owner : null);
	const nm = p => (p && p.name ? String(p.name) : "无");
	const emit = (kind, args, got, ret) => {
		try {
			if (!yomiJietouDiagOn()) return;
			const key = shimId + "|" + kind;
			if (YOMI_JIETOU_AI_LOGGED.has(key)) return;
			YOMI_JIETOU_AI_LOGGED.add(key);
			const argP = (args || []).find(a => a && typeof a === "object" && typeof a.getSkills === "function");
			console.error(
				"[姐头·ai诊断] 壳=", shimId,
				"类型=", kind,
				"持有人在位=", nm(holder),
				"实参主体=", nm(argP),
				"求值主体=", nm(got),
				"返回=", ret,
			);
		} catch (e) {}
	};
	const wrapFn = (orig, kind) =>
		function (...args) {
			const ow = who();
			const real = ow ? args.map(a => (a === holder && holder !== ow ? ow : a)) : args;
			// yomiJietouV59（P0 真因）：**无实参求值**保护。
			//   引擎在「本次使用无需目标」时会用**一个实参都不带**的方式求 ai：
			//     ai/basic.js:175 `if (event.filterTarget == undefined) return check() > 0;`
			//     ai/basic.js:202 `else if (range[1] == 0) return check() > 0;`（check 默认 = get.effect_use）
			//   ⇒ get.effect_use 把 undefined 当 target 传给原技能的 `ai.result.target(player, target)`
			//   ⇒ standard.js:1036 `target.hasSkillTag(...)` / yijiang:12100 `target.countCards(...)` 直接抛 ReferenceError。
			//   实测 20 局：rende / rejunxing / old_anxu 三个入口壳 **3/3** 在此抛错 → 兜底成 0 →
			//   引擎判定「不值得发动」⇒ 复制来的主动技从不发动（补了 ai.order 之后仍 0 命中的真因）。
			//   口径：缺必需实参时不调用原函数，按「值得发动」给 1（与本体 `result: { player: 1 }` 同量级）；
			//   有真实目标时照旧走原模板。
			if (/^result/.test(kind)) {
				const need = Math.min(typeof orig.length === "number" ? orig.length : 0, 2);
				for (let i = 0; i < need; i++) {
					if (real[i] == null) {
						emit(kind + "(缺实参→1)", args, null, 1);
						return 1;
					}
				}
			}
			let ret;
			try {
				ret = orig.apply(this, real);
			} catch (e) {
				console.error("[姐头·ai诊断] ai 求值抛错（按原实参重试一次）：", kind, shimId, e);
				try {
					ret = orig.apply(this, args);
				} catch (e2) {
					ret = /order/.test(kind) ? 0 : undefined;
				}
			}
			emit(kind, real, ow || null, ret);
			return ret;
		};
	const clone = (val, kind, depth) => {
		if (typeof val === "function") return wrapFn(val, kind);
		if (val && typeof val === "object" && !Array.isArray(val) && depth < 3) {
			const inner = {};
			for (const k of Object.keys(val)) inner[k] = clone(val[k], kind + "." + k, depth + 1);
			return inner;
		}
		return val;
	};
	const out = {};
	if (origAi.order !== undefined) out.order = clone(origAi.order, "order", 0);
	if (origAi.result !== undefined) out.result = clone(origAi.result, "result", 0);
	if (origAi.basic && typeof origAi.basic === "object") out.basic = clone(origAi.basic, "basic", 0);
	if (origAi.check !== undefined) {
		try {
			if (lib.config && lib.config.debug) {
				console.error("[姐头·ai诊断] 原技能的 ai.check 是死代码（引擎只读顶层 check），壳上不复制：", shimId);
			}
		} catch (e) {}
	}
	return Object.keys(out).length ? out : undefined;
}

/** 壳技能的 cost：以**真原主**为 player 跑「被复制技能」的 cost（v6b：不用代理）
 *  没有 cost 的触发技 → 切到原主身份问一次「是否发动」，由你来答（AI 沿用原技能的 check） */
const YOMI_JIETOU_COST = async function (event, trigger, player) {
	const self = lib.skill[event.skill] || {};
	const meta = player.storage.yomi_ba_jietou_meta || {};
	const copied = self._yomiCopied || meta.copied || player.storage.yomi_ba_jietou_copied;
	const owner = self._yomiOwner || meta.owner || player.storage.yomi_ba_jietou_owner;
	const info = copied ? lib.skill[copied] : null;
	let yomiEnablePaid = []; // yomiJietouV49：enable 路径由原主支付的牌（供 runContent 转交）
	if (!info || !owner || !owner.isIn()) {
		event.result = { bool: false };
		return;
	}
	if (typeof info.cost === "function") {
		// yomiJietouV19：cost 也必须切操作权 —— 否则「是否发动/选谁」会交给原主的 AI 去答，
		//   像【放逐】这种 cost 里带可选择 chooseTarget 的技能，AI 一取消就整条没了（玩家看不到任何提示）。
		// v20：cost 阶段**保持**握权（keep=true），由 content 阶段结束时统一归位；
		//   若 cost 结果是否（玩家取消/无目标），这里立刻归位，避免视角卡在原主身上。
		event.result = await yomiJietouRunAs(owner, async () => {
			const next = game.createEvent(`${copied}_cost`);
			next.player = owner; // v6b：真 Player，避免引擎同一性判定静默失配
			next._trigger = trigger;
			next.triggername = event.triggername;
			next.skill = copied;
			if ("indexedData" in event) next.indexedData = event.indexedData; // v8
			next.setContent(info.cost);
			return await next.forResult();
		}, true);
		if (!event.result || !event.result.bool) yomiJietouSwapRestore(); // cost 未通过 → 立即归位
	} else {
		const check = typeof info.check === "function" ? info.check : null;
		const { bool } = await yomiJietouRunAs(owner, () =>
			owner
				.chooseBool(get.prompt(copied, trigger && trigger.player, owner), get.translation(copied))
				// yomiJietouV34：询问的 AI 判据要以**壳持有者（莉音）**为 player 求值 ——
				//   原来传 owner（原主）会让 AI 用原主视角判否（实机：暴击不能发动）。
				.set("ai", () => !check || check(trigger, player, event.triggername))
				.forResult(),
		);
		event.result = { bool };
	}
};
/** 壳技能的 content（v6b）：enable 类由原主本人使用；触发类切控制权后以**真原主**为 player 跑原实现 */
const YOMI_JIETOU_CONTENT = async function (event, trigger, player) {
	const self = lib.skill[event.skill] || {};
	const meta = player.storage.yomi_ba_jietou_meta || {};
	const copied = self._yomiCopied || meta.copied || player.storage.yomi_ba_jietou_copied;
	const owner = self._yomiOwner || meta.owner || player.storage.yomi_ba_jietou_owner;
	const info = copied ? lib.skill[copied] : null;
	// yomiJietouV42：这里原来是**裸 return**（点了没反应时无从判断）——补日志，区分「没跑」与「跑了但条件不满足」
	if (!info || !owner || !owner.isIn() || typeof info.content !== "function") {
		if (lib.config.debug) console.error("[姐头·诊断] content 前置校验失败：", copied,
			"hasInfo=", !!info, "ownerIn=", !!(owner && owner.isIn()),
			"hasContent=", !!(info && typeof info.content === "function"));
		return;
	}

	const runContent = async who => {
		game.log(who, "发动了", `【${get.translation(copied)}】`, "（由姐头复制而来）");
		// yomiJietouV20（C）：壳诊断 —— 区分「引擎没派发（hookmap 未登记）」与「壳没挂上」
		if (lib.config.debug)
		console.error(
			"[姐头·壳诊断]", copied,
			"hookmap=", !!lib.hookmap && !!lib.hookmap["damageEnd"],
			"inSkills=", player.getSkills().includes(event.skill),
			"inTemp=", event.skill in (player.tempSkills || {}),
			"hasTrigger=", !!(lib.skill[event.skill] && lib.skill[event.skill].trigger),
		);
		// yomiJietouV13（P1）：把「谁触发/谁是结算主体/触发事件的两个角色」一次打全，才能证明「处理看原主」
		if (lib.config.debug)
		console.error(
			"[姐头·结算诊断] 复制技=", copied,
			"壳持有者=", player && player.name,
			"结算player=", who && who.name,
			"trigger.player=", trigger && trigger.player && trigger.player.name,
			"trigger.source=", trigger && trigger.source && trigger.source.name,
			"triggername=", event.triggername,
		);
		const next = game.createEvent(copied);
		next.player = who; // v6b：真 Player
		next._trigger = trigger;
		next.triggername = event.triggername;
		// yomiJietouV44（按复查最小改动）：补齐引擎两条链都会设置的字段，避免技能 content 读到 undefined。
		//   关键差异：**主动技链**在 content.ts:10309-10332 会设 player/targets/cards/skill/num/multitarget/target，
		//   而**触发技链**（content.ts:4262-4305）**不设 target** —— 手写事件时必须自己补。
		next.skill = copied;
		next.num = (typeof event.num === "number" ? event.num : 0);
		next.multitarget = !!info.multitarget;
		if (info.forceDie) next.forceDie = true;
		if (info.forceOut) next.includeOut = true;
		// yomiJietouV45（按复查补充）：type/baseDamage/preResult 在引擎的主动技链里也会设，
		//   缺失时改伤/重算链路会读到 undefined（content.ts:10353 / 10752-10753）。
		// yomiJietouV48：**不要设 next.type = "card"** —— 它会让引擎把「出牌类」触发器
		//   （如 card/standard.js 的 _wuxie：trigger 为 useCardToBegin/phaseJudge）安排到这个**技能事件**上，
		//   而技能事件没有 .card → 实机崩溃：standard.js:4231 Cannot read 'storage' of undefined。
		//   （v45 按复查「type 不会崩」的建议加过，实测会崩，撤掉。）
		next.baseDamage = event.baseDamage;
		next.preResult = event.preResult;
		// yomiJietouV46（复查的可选加固）：母事件带 customArgs/directHit 时不复制会丢效果
		//   （如「无距离限制」「不可被响应」这类目标特化）。
		if (event.customArgs) next.customArgs = event.customArgs;
		if (event.directHit) next.directHit = event.directHit.slice(0);
		next.setContent(info.content);
		if (get.itemtype(event.targets) == "players") {
			next.targets = event.targets.slice(0);
			// yomiJietouV43：引擎原生流程会顺带设 `event.target`（单目标技能尤其依赖它），
			//   我方手动建事件时漏了 → 实机崩溃：sb/skill.js:6456 Cannot read 'canUse' of undefined（离间）。
			// yomiJietouV47：targets 为空时不要设 target（否则仍会是 undefined 并在技能里崩）
			next.target = event.target || next.targets[next.num || 0] || undefined;
			if (!next.target) delete next.target;
		}
		if (get.itemtype(event.cards) === "cards" && event.cards.length) next.cards = event.cards.slice(0);
		// yomiJietouV50：enable 路径的代价牌由原主在 content 里支付，事件上没有 cards —— 这里补上
		else if (typeof yomiEnablePaid !== "undefined" && yomiEnablePaid.length) next.cards = yomiEnablePaid.slice(0);
		if ("cost_data" in event) next.cost_data = event.cost_data;
		if ("indexedData" in event) next.indexedData = event.indexedData; // v8
		await next;
		// yomiJietouV33：抑制只对**触发类**生效（同一时机才需要抢发）；enable 路径跳过，
		//   否则原主原件被封印 → 以他为主体重跑原实现时门禁不过（实机：开幕没人弃牌）。
		if (!self._yomiEnablePath) yomiJietouSuppressOriginal(owner, copied, false);
		// yomiJietouV13（P0）：结算完成 → 无条件失去（此前靠 watch 监听，因事件归属换成原主而永不命中）
		yomiJietouLoseCopy(player);
	};

	// enable 类：完整壳的持有者**就是原主**（按钮壳临时授予）→ 直接按他跑
	// yomiJietouV29c：enable 类 —— 壳由**莉音**使用（她的出牌阶段，按钮正常）；代价向原主收、效果以原主跑。
	// yomiJietouV38：enable 类 —— 壳由莉音原生使用（她的阶段、按钮正常）；
	//   代价由引擎原生流程按其声明收取（莉音支付），此处只把「处理」交给原主。
	// yomiJietouV49：enable 类 —— 壳由莉音使用（按钮正常），但**代价向原主收、效果以原主跑**，
	//   并在收取与结算期间把操作权切给原主（人类模式），这样玩家看到的就是原主的界面。
	if (self._yomiEnablePath) {
		const info2 = lib.skill[copied] || {};
		if (lib.config.debug) console.error("[姐头·诊断] enable 分支进入：", copied, "cost=", typeof info2.cost,
			"filterCard=", info2.filterCard, "selectCard=", info2.selectCard, "position=", info2.position);
		try { // yomiJietouV51：归位放进 finally —— 提前 return/异常都不会漏
		await yomiJietouRunAs(owner, async () => {
			const selfCost = info2.discard === false || info2.lose === false || !!info2.viewAs;
			if (!selfCost && typeof info2.cost === "function") {
				const costEvent = game.createEvent(`${copied}_cost`);
				costEvent.player = owner;
				costEvent.triggername = event.triggername;
				costEvent.skill = copied;
				costEvent.setContent(info2.cost);
				const r = await costEvent.forResult();
				if (lib.config.debug) console.error("[姐头·诊断] enable：原技能 cost 结果 =", r && r.bool);
				if (!r || !r.bool) return;
			} else if (!selfCost && (info2.filterCard !== undefined || info2.selectCard !== undefined || info2.position !== undefined)) {
				const r = await owner
					.chooseToDiscard({
						prompt: `视为${get.translation(owner)}发动【${get.translation(copied)}】：选择要弃置的牌`,
						position: info2.position || "he",
						selectCard: info2.selectCard !== undefined ? info2.selectCard : 1,
						filterCard: typeof info2.filterCard === "function" ? info2.filterCard : undefined,
						forced: true,
					})
					.forResult();
				if (lib.config.debug) console.error("[姐头·诊断] enable：原主选牌结果 =", r && r.bool, (r && r.cards && r.cards.length) || 0);
				if (!r || !r.bool || !r.cards || !r.cards.length) return;
				yomiEnablePaid = r.cards.slice(0);
			}
			await runContent(owner);
		}, true); // yomiJietouV50：keep=true —— 切权保持到「代价收完 + content 跑完」
		} finally {
			yomiJietouSwapRestore(); // yomiJietouV51：正常/异常/提前 return 都归位
		}
		return;
	}
	// 触发类：触发时机跟莉音，但结算以原主为主体、选择由你来做
	// yomiJietouTestMode：把「谁触发、以谁为主体」落盘，便于逐条核对设计口径
	if (lib.config.debug)
	console.error(
		"[姐头·触发诊断] 复制技=", copied,
		"触发者(莉音)=", player && player.name,
		"主体(原主)=", owner && owner.name,
		"triggername=", event.triggername,
		"事件链=", trigger && trigger.name,
	);
	await yomiJietouRunAs(owner, () => runContent(owner));
};
/** 按钮壳的 content：把控制权临时切给原主，让他原生发动「完整壳」，由你来点 */
const yomiJietouEntryContent = async function (event, trigger, player) {
	const self = lib.skill[event.skill] || {};
	const meta = player.storage.yomi_ba_jietou_meta || {};
	// yomiJietouV14（B）：优先读 storage，lib.skill 丢了也能工作
	let copied = self._yomiCopied || meta.copied;
	let owner = self._yomiOwner || meta.owner;
	let useId = self._yomiUseId || meta.useId;
	// yomiJietouV11：**不再静默返回** —— 每种失败都打日志（会落进 _yomi_errors.log），便于外部区分
	//   「没跑」与「跑了但条件不满足」。
	if (!copied || !useId) {
		console.error("[姐头] 入口壳缺 copied/useId（多为 v14 之前装配的过期副本）：", event.skill);
		// yomiJietouV19：这样的按钮点了也没用，直接摘掉，别让它一直留在技能栏
		try {
			if (player.hasSkill(event.skill)) player.removeSkill(event.skill);
			if (player.storage.yomi_ba_jietou_entry === event.skill) player.storage.yomi_ba_jietou_entry = null;
		} catch (e) {
			console.error("[姐头] 摘除过期入口壳失败：", e);
		}
		return;
	}
	if (!owner) {
		console.error("[姐头] 入口壳没有记录原主：", event.skill, copied);
		player.removeSkill(event.skill);
		return;
	}
	if (!owner.isIn()) {
		// 原主已离场 → 复制技能失去（否则会留一个点了没反应的按钮）
		console.error("[姐头] 原主已离场，复制技能【" + get.translation(copied) + "】失去：" + owner.name);
		if (player.hasSkill(event.skill)) player.removeSkill(event.skill);
		return;
	}
	// yomiJietouV14（C）：库键被热重载清空时，按 storage 现场重装一次
	if (!lib.skill[useId] && typeof yomiJietouArm === "function") {
		if (lib.config.debug) console.error("[姐头·诊断] 壳在 lib.skill 里缺失（热重载/键删除），按 storage 现场重装：", copied);
		yomiJietouArm(player, owner, copied);
		const m2 = player.storage.yomi_ba_jietou_meta || {};
		if (m2.useId) useId = m2.useId;
	}
	yomiJietouDiag("[姐头] 入口壳发动：视为", owner.name, "发动【" + get.translation(copied) + "】，切换操作权", "auto=", !!_status.auto, "game.me=", game.me && game.me.name);
	// yomiJietouV12（A1）：折扣是**可选**的（卡面「你可以令此弃牌量减少一张」）→ 先问玩家
	const shimInfo = lib.skill[useId];
	// yomiJietouV56：折扣（卡面「该技能若需要弃牌，你可以令此弃牌量减少一张」）必须落到**本次收牌张数**上；
	//   v55 只写 shim._yomiDiscount 却无人读 → 实机完全不生效。
	let yomiDiscountWant = false;
	const yomiNeedsCards = typeof shimInfo.cost !== "function" && (shimInfo.filterCard !== undefined || shimInfo.selectCard !== undefined || shimInfo.position !== undefined); // yomiJietouV56：与 cost 函数互斥（引擎 content.ts:4090 同理）
	if (shimInfo && (yomiNeedsCards || /chooseToDiscard|\.discard\(/.test(String((lib.skill[copied] || {}).content || "")))) {
		const want = await player
			.chooseBool("姐头：是否令该技能的弃牌量减少一张？", `【${get.translation(copied)}】需要弃牌`)
			.set("ai", () => true)
			.forResult();
		yomiDiscountWant = !!want.bool; // yomiJietouV56：真正生效的折扣标记（下方按张数 -1）
			player.storage.yomi_ba_jietou_discount_want = yomiDiscountWant; // 交给折扣载体：处理 content 内部的弃牌
			if (lib.config.debug) console.error("[姐头·诊断] 本次折扣 =", yomiDiscountWant); // yomiJietouV56：真正生效的折扣标记（下方按张数 -1）
		if (lib.config.debug) console.error("[姐头·诊断] 折扣问询完毕");
	}
	await yomiJietouRunAs(owner, async () => {
		const granted = !owner.hasSkill(useId);
		if (granted) owner.addSkill(useId);
		// A2：AI 常把技能自己禁掉（disabledSkills）→ 无条件清除，否则 chooseToUse 里看不到这个壳
		if (owner.disabledSkills && owner.disabledSkills[useId]) {
			delete owner.disabledSkills[useId];
			if (lib.config.debug) console.error("[姐头·诊断] 已清除原主对该壳的禁用：", useId);
		}
		// yomiJietouV18（B）：v17 的「临时禁用原主其它技能」已删除 ——
		//   复查确认它无效且危险（disabledSkills 是 {技能:[禁用者…]}，写 true 会让 enableSkill 抛错；
		//   且 getSkills(null,false,false) 未过滤，会误禁锁定技/觉醒技）。
		try {
			// A1：把「壳是否真可见 / 谁在操作 / 会不会走 AI」全部落盘
			const visible = owner.getSkills("invisible").concat(lib.skill.global).includes(useId);
			if (lib.config.debug)
			console.error(
				"[姐头·诊断] 壳可见=", visible,
				"被禁用=", !!(owner.disabledSkills && owner.disabledSkills[useId]),
				"owner.isMine=", typeof owner.isMine === "function" ? owner.isMine() : "n/a",
				"_status.auto=", !!_status.auto,
				"game.me=", game.me && game.me.name,
				"owner=", owner.name,
			);
			// yomiJietouV18（A）：绝不能给 chooseToUse 传 skill —— 引擎 check.js:158 里
			//   `if (event.skill || …) return;` 会让**整个技能按钮区不生成**（玩家只会看到牌）。
			// yomiJietouV18（C）：用 filterCard 挡住「未选技能就直接出牌」，选中技能后放行，
			//   这样复制来的主动技自己的选牌流程照常工作。
			// yomiJietouV22（A）：清掉会让 check.js:158 短路的三类拦截态，
			//   否则引擎**不会生成技能按钮**（截图里整个按钮区为空就是这个原因）。
			try {
				delete _status.noconfirm;
				if (ui.selected) {
					ui.selected.cards = [];
					ui.selected.targets = [];
				}
				if (typeof game.uncheck === "function") game.uncheck();
			} catch (e) {
				console.error("[姐头·诊断] 清理前置态失败：", e);
			}
			// yomiJietouV24：直接走「指定技能」这条路 —— 它**不依赖技能按钮区**，
			//   并且把被复制技能自己的选牌/选目标要求原样挂到这次调用上，
			//   否则引擎会按「普通出牌」处理（用户实测：只能一张张出牌且没有效果）。
			try {
				delete _status.noconfirm;
				if (ui.selected) {
					ui.selected.cards = [];
					ui.selected.targets = [];
				}
				if (typeof game.uncheck === "function") game.uncheck();
			} catch (e) {
				console.error("[姐头·诊断] 清理前置态失败：", e);
			}
			// yomiJietouV27：不再用 chooseToUse（它在「原主非当前回合玩家」时给不出选牌/选目标界面，
			//   挂上去的字段也不被消费）—— 改为按技能自身信息**手动收齐**，再交回引擎按该技能结算。
			const shimInfo = lib.skill[useId] || {};
			const yomiPos = shimInfo.position || "he";
			let yomiSelectCard = shimInfo.selectCard !== undefined ? shimInfo.selectCard : 1;
			if (yomiDiscountWant && typeof yomiSelectCard === "number") yomiSelectCard = Math.max(0, yomiSelectCard - 1);
			if (yomiDiscountWant && Array.isArray(yomiSelectCard) && yomiSelectCard.length === 2) yomiSelectCard = [Math.max(0, yomiSelectCard[0] - 1), Math.max(0, yomiSelectCard[1] - 1)];
			// ① 选牌（从原主的区域里选，张数/过滤按技能）
			const cardRes = await owner
				.chooseCard({
					prompt: `视为${get.translation(owner)}发动【${get.translation(copied)}】：选择要弃置/给予的牌`,
					position: yomiPos,
					selectCard: yomiNeedsCards ? yomiSelectCard : 0,
					filterCard: typeof shimInfo.filterCard === "function" ? shimInfo.filterCard : undefined,
					// yomiJietouV58：原写法 `ai: shimInfo.check` **签名不符** —— chooseCard 的 ai 是 `card => number`，
					//   而 check 是 `(event, player, name) => bool`；人类点按钮时不影响（人自己选），但本轮打开 AI
					//   入口后它会变成主路径（AI 会按「牌当 event」求值 → 恒 0/抛错 → 永远选不出牌）。
					//   换成本包标准弃牌估值（同 :2473 / :2749 等 10 余处）。
					ai: card => 6 - get.value(card),
				})
				.forResult();
			if (!cardRes || !cardRes.bool || (yomiNeedsCards && (!cardRes.cards || !cardRes.cards.length))) {
				if (lib.config.debug) console.error("[姐头·诊断] 选牌阶段取消/未选到：", cardRes && cardRes.bool);
				return;
			}
			const yomiCards = (cardRes && cardRes.cards ? cardRes.cards : []).slice(0);
			// ② 选目标（技能声明了 filterTarget/selectTarget 才问）
			let yomiTargets = [];
			if (shimInfo.filterTarget !== undefined || shimInfo.selectTarget !== undefined) {
				try {
					ui.selected.cards = yomiCards.slice(0); // 兼容 selectTarget = 已选牌数+1 这类联动
				} catch (e) {}
				let yomiSt = shimInfo.selectTarget;
				if (typeof yomiSt === "function") {
					try {
						yomiSt = yomiSt();
					} catch (e) {
						yomiSt = 1;
					}
				}
				if (yomiSt === undefined) yomiSt = 1;
				// yomiJietouV59（P0 真因·第二处）：目标上限为 0 时**绝不发起 chooseTarget**。
				//   否则引擎会用「无实参」的方式求 check（ai/basic.js:202），拿 undefined 当 target 调
				//   原技能的 ai.result.target ⇒ 抛错 ⇒ 兜底 0 ⇒ 判定「不值得发动」⇒ 技能永不发动。
				//   语义等价：上限 0 本来就是「不要目标」，直接跳过即可。
				let yomiRange = null;
				try {
					yomiRange = get.select(yomiSt);
				} catch (e) {
					yomiRange = null;
				}
				if (yomiRange && !(yomiRange[1] > 0)) {
					yomiJietouDiag("[姐头·ai诊断] 目标上限为 0 → 跳过 chooseTarget：", copied, "selectTarget=", JSON.stringify(yomiSt));
				} else {
					// yomiJietouV59：filterTarget **必须给函数** —— 传 undefined 会命中 ai/basic.js:175
					//   的「无 filterTarget」分支，同样用无实参求 ai（同一类崩溃）。
					const yomiFT =
						typeof shimInfo.filterTarget === "function"
							? (card, player, target) => !!shimInfo.filterTarget(card, owner, target)
							: (card, player, target) => !!target && !(typeof target.isDead === "function" && target.isDead());
					const targetRes = await owner
						.chooseTarget({
							prompt: `视为${get.translation(owner)}发动【${get.translation(copied)}】：选择目标`,
							filterTarget: yomiFT,
							selectTarget: yomiSt,
							forced: true,
						})
						.forResult();
					yomiTargets = (targetRes && targetRes.targets) || [];
				}
				try {
					ui.selected.cards = [];
				} catch (e) {}
			}
			yomiJietouDiag(
				"[姐头·诊断] 手动收齐：", useId,
				"position=", yomiPos,
				"selectCard=", yomiSelectCard,
				"cards=", yomiCards.length,
				"targets=", yomiTargets.length,
			);
			// ③ 交回引擎按该技能结算（cost 弃牌 + 跑 content + 之后由壳 content 摘除自己）
			// yomiJietouV56：`player.useSkill()` **不会**跑 info.cost（cost 只在出牌链 content.ts:4090/4150-4176 跑），
			//   所以「cost 函数式代价」必须在这里以原主为 player 补跑一次，否则技能等于免费。
			if (typeof (lib.skill[copied] || {}).cost === "function") {
				const yomiCostEvent = game.createEvent(`${copied}_cost`);
				yomiCostEvent.player = owner;
				yomiCostEvent.skill = copied;
				yomiCostEvent.triggername = event.triggername;
				const yomiRealCost = (lib.skill[copied] || {}).cost; // yomiJietouV56：只跑**原技能**的 cost（绝不能跑到壳自己的 YOMI_JIETOU_COST）
				yomiCostEvent.setContent(yomiRealCost);
				const costRes = await yomiCostEvent.forResult();
				if (lib.config.debug) console.error("[姐头·诊断] 原主 cost 函数结果：", copied, costRes && costRes.bool);
				if (!costRes || !costRes.bool) return;
			}
			const res = await owner.useSkill(useId, yomiCards, yomiTargets);
			yomiJietouDiag("[姐头·ai诊断] 入口壳 useSkill 返回：", copied, "bool=", res && res.bool, "cards=", yomiCards.length, "targets=", yomiTargets.length);
			if (lib.config.debug) console.error("[姐头] 原主侧 chooseToUse 结果：", res && res.bool, res && res.skill);
		} finally {
			if (granted && owner.hasSkill(useId) && lib.skill[useId]) {
				try {
					owner.removeSkill(useId);
				} catch (e) {
					console.error("[姐头] 回收完整壳失败（已忽略）：", e);
				}
			}
		}
	});
};

/**
 * 把 copied 装配成一个**可用的壳技能**（动态 id），返回壳 id（失败返回 null）。
 * 关键：壳必须是**正常技能**（不能带 sub / charlotte / nopop），否则引擎不会把它列进
 * 出牌阶段的可用技能表 → `enable` 类技能就点不了（用户 2026-10-11 实机反馈）。
 */
function yomiJietouArm(operator, owner, copied) {
	const info = lib.skill[copied];
	if (!info) return null;
	const sid = `${copied}_yomiJietou`;
	const shim = {};
	for (const key of YOMI_SHIM_KEYS) {
		if (info[key] !== undefined) shim[key] = info[key];
	}
	shim._yomiViewAs = !!info.viewAs;
	// yomiJietouV12（B·甲案）：不改 selectCard（否则会破坏「selectTarget = 已选牌数 + 1」这类联动，
	//   例如【离间】会退化成一牌不弃）。折扣改为「判定时按多一张牌算」：
	//   · selectTarget 结果 +1（本次接受折扣时）
	//   · filterOk 用一个幽灵牌让原判等式成立（只影响计数，不参与结算）
	// yomiJietouV17（B1）：折扣**默认关闭**（卡面是「你可以令…减少一张」，本就可选）；
	//   只有玩家在询问里选「减」时才置 true —— 否则会给不弃牌的技能也塞幽灵牌/加目标数，把技能搞坏。
	shim._yomiDiscount = false;
	// yomiJietouV18（D）：删除 selectTarget / filterOk 折扣包装（幽灵牌可能破坏
	//   原技能拿 ui.selected 做真题判断的逻辑）；「少弃一张」统一交给载体
	//   yomi_ba_jietou_discount（chooseToDiscardBegin）。对「选牌即花费」的技能本包暂不减量。
	// yomiJietouV18（D）：filterOk 折扣包装已删除
	if (typeof info.filter === "function") {
		// yomiJietouV11（总纲：触发看莉音 / 主动技条件看原主）
		//   · enable 类：条件按**原主**求值（莉音只是发起人）
		//   · 触发类  ：触发条件按**壳的持有者**（莉音）求值（受伤/结束阶段/觉醒条件都看莉音）
		const origFilter = info.filter;
		const ownerEval = !!info.enable;
		shim.filter = function (event, player, ...rest) {
			const ow = shim._yomiOwner;
			const who = ownerEval && ow && ow.isIn() ? ow : player;
			// yomiJietouV42：启用分支下打一行，区分「壳没进 filter」与「判据主体错位」
			if (ownerEval && lib.config.debug) console.error("[姐头·filter] enable=", ownerEval, "holder=", player && player.name, "who=", who && who.name);
			return yomiJietouPassFilter(origFilter).call(this, event, who, ...rest);
		};
	}
	// yomiJietouV11：filterCard / filterTarget 同理——只有 enable 类才按原主求值
	if (info.enable) {
		for (const key of ["filterCard", "filterTarget"]) {
			if (typeof info[key] === "function") {
				const orig = info[key];
				shim[key] = function (a, b, ...rest) {
					const ow = shim._yomiOwner;
					const who = ow && ow.isIn() ? ow : b;
					return orig.call(this, a, who, ...rest);
				};
			}
		}
	}
	shim._yomiEnablePath = !!info.enable;
	shim._yomiCopied = copied;
	shim._yomiOwner = owner;
	// yomiJietouV58（P0）：覆盖上面逐字段照抄来的 ai —— 只留白名单子树，函数按**原主**求值。
	//   完整壳由原主本人持有 ⇒ holder === owner ⇒ 实参替换天然 no-op（口径与 enable 类 filter 一致）。
	//   若原技能 ai 里只有 effect/skillTagFilter 之类 tag 字段 ⇒ 整块不挂（挂了会改全局判定）。
	const yomiShimAi = yomiJietouWrapAi(info.ai, owner, owner, sid);
	if (yomiShimAi) shim.ai = yomiShimAi;
	else delete shim.ai;
	shim.cost = YOMI_JIETOU_COST;
	// yomiJietouV21（②A）：必发技 —— 复制件存在期间就压住原主的原件（用户规则：必发只由莉音发动）
	if (info.forced && info.trigger) yomiJietouSuppressOriginal(owner, copied, true);
	// yomiJietouV21（③）：让复制件在同时机里优先被询问（引擎支持 priority 时生效）
	// yomiJietouV47：只有当**原技能自己没写 priority** 时才补 —— 否则会静默覆盖本体的优先级设定。
	if (info.trigger && info.priority === undefined) shim.priority = 5;
	if (typeof info.content === "function") shim.content = YOMI_JIETOU_CONTENT;
	// 名字与描述沿用原技能（运行时写键，不污染 translate.js）
		// yomiJietouV56（修 P7 + 实机崩溃根因）：主动技壳改由**原主**经 player.useSkill() 原生发动 ——
	//   因此把上面为「莉音自己点完整壳」而删掉/覆盖的声明全部按原技能还原。引擎会：
	//   · content.ts:10501 用 event.player（=原主）弃牌收代价；
	//   · content.ts:10738-10744 / 10755 原生设置 cards/targets/target —— 不再手搓事件，
	//     也就不会出现「技能 content 读到 cards=undefined」的实机崩溃（yijiang/skill.js:4179 忠鉴）。
	if (info.enable && !info.viewAs) {
		if (info.filterCard !== undefined) shim.filterCard = info.filterCard;
		if (info.selectCard !== undefined) shim.selectCard = info.selectCard;
		if (info.position !== undefined) shim.position = info.position;
		shim.discard = info.discard;
		shim.lose = info.lose;
		if (typeof info.cost === "function") shim.cost = info.cost;
		if (typeof info.content === "function") shim.content = info.content;
	} else if (typeof info.cost !== "function") {
		// 触发类且原技能没有 cost：不要塞我们的 cost —— 否则引擎会改走 cost 分支、
		// 跳过标准的 check/chooseBool 询问（复查 P12-15：污染触发链）。
		delete shim.cost;
	}
	lib.skill[sid] = shim;
	lib.translate[sid] = lib.translate[copied] || copied;
	if (lib.translate[`${copied}_info`]) lib.translate[`${sid}_info`] = lib.translate[`${copied}_info`];
	shim._yomiUseId = sid;
	// yomiJietouV16：meta 必须在 enable 分支**之前**建好（v14 顺序写反会导致 meta.entryId 抛错）
	operator.storage.yomi_ba_jietou_meta = { copied: copied, owner: owner, useId: sid };
	// enable 类：再生成一个「按钮壳」给莉音点（不带任何牌/目标要求）
	if (info.enable) {
		// yomiJietouV29：完整壳由**莉音本人**使用（她的阶段天然通过 enable:phaseUse 判定），
		//   引擎不再自动扣代价（代价改在 content 里向原主收取），也不在莉音的出牌栏要求她自己的牌。
		// yomiJietouV37（复查最小改法）：**不再无条件声明免代价** —— 壳写 discard:false/lose:false
		//   等于告诉引擎「这个技能不用付代价」，于是【光炮】这类用 position/filterCard/selectCard
		//   声明代价的技能**没人弃牌**（实机）。只有原技能自带 `cost` 函数（代价自付）时才免掉引擎弃牌。
		if (typeof info.cost === "function") {
		// yomiJietouV50：enable 壳不要 cost —— 原 cost 已在 content 里以原主为 player 跑过，
		//   否则 runContent 建同名事件时引擎会再跑一次 → 原主被收两次代价。
		delete shim.cost;
			shim.discard = false;
			shim.lose = false;
		}
		// yomiJietouV49：enable 壳**不声明任何代价**，也不让引擎收 —— 因为壳挂在莉音身上，
		//   引擎原生收代价会算到**莉音**头上（实机：莉音也弃了牌、视角没切到原主）。
		//   代价改由壳的 content **向原主收取**（用户口径：处理看原主、操作看莉音）。
		shim.discard = false;
		shim.lose = false;
		/* yomiJietouV54 · 姐头壳装配「字段保底清单」（按引擎读取点，逐条不可删）
		 * 引擎读法：gameEvent.ts:763 backup(skill) ← ui/click/index.js:3045
		 * ── 目标链 ──
		 *  filterTarget → 必须保留（check.js:151 驱动 Check.target；缺 → targets 空 → event.target undefined
		 *                 → 实机崩过两次：离间 sb/skill.js:6456、宴诛 yijiang/skill.js:8010）
		 *  selectTarget  → 必须保留（get.select 范围；缺 → 目标数失控）
		 *  filterOk      → 必须保留（gameEvent.ts:823-838；缺 → 原技能「已选牌数=目标数」等式失效）
		 * ── 代价链（代价消化在 content，不靠删声明）──
		 *  filterCard    → 保留（check.js:113）；免代价只靠 shim.discard=false（content.ts:10501）
		 *  selectCard    → 保留（check.js:108 的 range[0] 约束）；缺 → 选牌数不受约束
		 *  position      → 保留（check.js:113 的 player.getCards(position)）；缺 → 退化为全位置
		 * ── 手搓内层事件必须补 ──
		 *  target/targets/cards/num/multitarget/forceDie/includeOut（引擎原生见 content.ts:10738-10768）
		 * ── 严禁 ──
		 *  event.type = "card" → 实测崩（v48：会让出牌类触发器_如无懈可击_挂到技能事件上，standard.js:4231）
		 */
		// yomiJietouV55（关键组合，勿再改动）：
		//   · **删「代价」类字段**（filterCard/selectCard/position）→ 引擎**不再向莉音要牌**（否则玩家会在
		//     自己视角里选牌、却不弃、且视角不会切 —— 实机 2026-10-11）；
		//   · **保留「目标」类字段**（filterTarget/selectTarget/filterOk）→ 引擎仍会问目标，
		//     技能 content 读到的 event.target 才不是 undefined（实机崩过：离间 6456 / 宴诛 8010）；
		//   · 代价改由壳的 content 切权到原主后向**原主**收；免代价另由上面的 discard/lose=false 兜底。
		// ⚠️ yomiJietouV56 警告：下面这几行删除 + 上面的 discard/lose=false 都是 **v55 的旧做法**，
		//   且已被本函数末尾的「yomiJietouV56 还原块」按**原技能声明全部还原**——
		//   因为主动技壳（enable）现在改由**原主**经 player.useSkill() 原生发动：
		//   引擎必须按原声明向原主收代价（content.ts:10501）、按原声明收集目标、并原生设置
		//   event.cards/targets/target（content.ts:10738-10744/10755）。
		//   要改装配规则请改末尾的还原块，不要在这里加删除。
		delete shim.filterCard;
		delete shim.selectCard;
		delete shim.position;
		const bid = `${copied}_yomiJietou_entry`;
		lib.skill[bid] = {
			enable: "phaseUse",
			direct: true,
			filter: () => true,
			_yomiCopied: copied,
			_yomiOwner: owner,
			_yomiUseId: sid,
			_yomiEntry: true,
			// yomiJietouV56：入口壳必须**显式声明免代价**，否则 chooseToUse 的缺省值是 selectCard=[1,1]、
			//   filterCard=lib.filter.filterCard（player.js:5858-5868）→ 引擎会向**莉音**要 1 张牌并真的弃掉。
			filterCard: false, // yomiJietouV56：入口壳不向莉音要牌（必须是 false；写成 true 会被引擎当函数调用 → v24 教训）
			selectCard: 0, // 同上：莉音只点按钮，代价由原主付
			position: "he",
			// yomiJietouV58（P0）：**入口壳才是挂在莉音身上、参与她出牌阶段技能排序的那个** —— ai 必须挂这里，
			//   只挂完整壳（sid）等于没挂（sid 只在切权到原主时短暂存在）。holder=莉音 ⇒ order(item, 莉音) 按原主求值。
			ai: yomiJietouWrapAi(info.ai, operator, owner, bid),
			// yomiJietouV10（中②）：入口只能由人类本人点；自动对局/托管下 AI 不该自己发动复制来的技能
			filter: (event, player) => {
				// yomiJietouV56：入口按钮给**莉音**点（她的出牌阶段才自然通过），但**条件按原主求值**
				//   —— 卡面「视为是其发动的」，例如【忠鉴】要求原主有手牌才算可用。
				// yomiJietouV58（2026-10-25 · 创作者选定「跑批态专用放开」）：
				//   V10 的「托管下 AI 不主动发动复制技」在**跑批态**必须让路 —— 跑批脚本靠 _status.auto 驱动
				//   （:3565-3566 自己就写着），入口壳若继续硬挡 auto，20 局里复制技恒 0 命中，P0 无法验收。
				//   人类对局保持原口径：托管时仍不自动发动（宁可不发动，也不改人类体验）。
				if (!game.me || player !== game.me) return false;
				if (_status.auto && !yomiJietouAutoBatchActive()) {
					if (lib.config.debug && !YOMI_JIETOU_AI_LOGGED.has(bid + "|autogate")) {
						YOMI_JIETOU_AI_LOGGED.add(bid + "|autogate");
						console.error("[姐头·ai诊断] 入口壳被托管门挡下（非跑批态）：", copied);
					}
					return false;
				}
				const _ow = owner;
				const _inf = copied ? lib.skill[copied] : null;
				if (!_ow || !_ow.isIn() || !_inf) return false;
				if (typeof _inf.filter === "function") {
					try {
						return !!_inf.filter(event, _ow);
					} catch (e) {
						console.error("[姐头] 入口 filter 求值异常：", copied, e);
						return false;
					}
				}
				return true;
			},
			content: yomiJietouEntryContent,
		};
		lib.translate[bid] = lib.translate[copied] || copied;
		if (lib.translate[`${copied}_info`]) lib.translate[`${bid}_info`] = lib.translate[`${copied}_info`];
		shim._yomiEntryId = bid;
		operator.storage.yomi_ba_jietou_entry = bid;
		operator.storage.yomi_ba_jietou_meta.entryId = bid;
	}
	// yomiJietouV56（最终还原块 · 权威）—— 必须放在 enable 分支**之后**：
	//   enable 分支里 v55 的 delete filterCard/selectCard/position 与 discard/lose=false 会覆盖前面的赋值，
	//   所以在这里按**原技能声明**统一还原。主动技壳由**原主**经 player.useSkill() 原生发动：
	//   · content.ts:10501 用 event.player（=原主）弃牌收代价；
	//   · content.ts:10738-10744 / 10755 原生设置 cards/targets/target（不再手搓事件 →
	//     不再出现技能 content 读到 cards=undefined 的实机崩溃：yijiang/skill.js:4179【忠鉴】）。
	if (info.enable && !info.viewAs) {
		if (info.filterCard !== undefined) shim.filterCard = info.filterCard;
		if (info.selectCard !== undefined) shim.selectCard = info.selectCard;
		if (info.position !== undefined) shim.position = info.position;
		shim.discard = info.discard;
		shim.lose = info.lose;
		if (typeof info.cost === "function") shim.cost = info.cost;
		if (typeof info.content === "function") shim.content = info.content;
	} else if (typeof info.cost !== "function") {
		delete shim.cost; // 触发类且原技能没有 cost：不要塞我们的 cost（否则引擎改走 cost 分支、跳过标准 check/chooseBool）
	}
	if (info.enable && !info.viewAs && typeof info.cost !== "function") delete shim.cost; // yomiJietouV56：主动技壳绝不留 YOMI_JIETOU_COST（入口用 lib.skill[copied].cost 跑真实代价）
	operator.storage.yomi_ba_jietou_shim = sid;

	operator.storage.yomi_ba_jietou_copied = copied;
	operator.storage.yomi_ba_jietou_owner = owner;
	return sid;
}
/** 姐头：目标**当前实际拥有且能用**的技能清单
 *  用户口径：内部载体不算技能（不能复制）；限定技不可复制；觉醒技可复制
 *  （觉醒后自动替换掉的技能会自然从清单里消失）；对方没获得的衍生技取不到。 */
function yomiJietouSkills(player, target) {
	if (!target) return [];
	// 用户 2026-10-11 反馈：莉音竟能复制「装备牌的效果」→ 装备牌提供的技能不算可复制技能。
	//   ① 先收集目标当前装备区每张牌声明的技能（本体装备技能 id 就是写在牌的 skills 里）
	//   ② 再叠一层引擎的通用标记 equipSkill
	const equipSkills = new Set();
	try {
		for (const card of target.getVCards("e")) {
			if (!card) continue;
			if (card.skills) for (const s of card.skills) equipSkills.add(s);
			const name = get.name(card);
			const def = name ? lib.card[name] : null;
			if (def && def.skills) for (const s of def.skills) equipSkills.add(s);
		}
	} catch (e) {}
	return (target.getSkills(false) || []).filter(id => {
		const info = lib.skill[id];
		if (!info) return false;
		if (info.sub || info.charlotte || info.nopop) return false;
		if (info.limited) return false;
		// yomiJietouV56（用户 2026-10-10 结论 #12）：主公技——莉音自己不是主公就不能发动 → 不列入可复制清单
		if (info.zhuSkill && !(typeof player.isZhu2 === "function" && player.isZhu2())) return false;
		// yomiJietouV40：主动技暂不复制（见 YOMI_JIETOU_ALLOW_ENABLE 注释）
		if (!YOMI_JIETOU_ALLOW_ENABLE && info.enable) return false;
		// yomiJietouV56：只有「普通主动技」（enable === "phaseUse"）才能在「视为原主发动」下原生重放；
		//   转换/视为/响应类（enable 为数组或 chooseToUse/chooseToRespond，或带 chooseButton/viewAs）
		//   无法可靠还原原主语义 → **不列入复制清单**（用户结论 #12 只承诺「普通主动技可」）。
		if (info.enable !== undefined && info.enable !== "phaseUse") return false;
		if (info.chooseButton || info.viewAs) return false;
		if (info.equipSkill) return false; // 装备牌技能
		if (equipSkills.has(id)) return false; // 目标当前装备提供的技能
		return true;
	});
}
const skillsBatch03 = {
	// ————————————————————————————————————————————————
	// 0029 白子（hp 4）—— 救济 / 抢劫
	// ————————————————————————————————————————————————
	// 救济：每回合一次，其它角色陷入濒死时，你可以弃一张牌，以令其回复体力至1。
	yomi_ba_jiuji: {
		trigger: { global: "dying" },
		filter(event, player) {
			const target = event.player;
			if (!target || target === player || target.hp >= 1) return false;
			if (!player.countCards("he")) return false;
			// 「每回合一次」由 yomi_ba_jiuji_reset 在 phaseBegin 清标记
			return !player.storage.yomi_ba_jiuji_used;
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			const { bool } = await player
				.chooseToDiscard({
					prompt: `救济：弃一张牌，令${get.translation(target)}回复体力至1`,
					position: "he",
					selectCard: 1,
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			player.storage.yomi_ba_jiuji_used = true;
			await target.recover(1 - target.hp);
			game.log(player, "发动【救济】令", target, "回复至 1 点体力");
		},
		check(event, player) {
			const target = event.player;
			return !!target && get.attitude(player, target) > 0 && player.countCards("he") > 0;
		},
		group: ["yomi_ba_jiuji_reset"],
	},
	yomi_ba_jiuji_reset: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return !!player.storage.yomi_ba_jiuji_used;
		},
		async content(event, trigger, player) {
			delete player.storage.yomi_ba_jiuji_used;
		},
	},
	// 抢劫：出牌阶段限一次，你可以选择一名其它角色，你弃置自己至多五张牌，
	//   其选择至多五张牌交给你，然后若其交给你的牌更少，其流失那个差值的体力；
	//   若其交给你的牌更多，其回复那个差值的体力。
	yomi_ba_qiangjie: {
		enable: "phaseUse",
		usable: 1,
		filter(event, player) {
			return player.countCards("he") > 0 && game.hasPlayer(cur => cur !== player && cur.countCards("h") > 0);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "抢劫：选择一名有手牌的其它角色",
					filterTarget: (card, p, target) => target !== p && target.countCards("h") > 0,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// ① 我弃置自己至多五张（选 0 张 = 点确定；点「取消」= 中止技能，见 bool 判据）
			const mine = await player
				.chooseToDiscard({
					prompt: "抢劫：弃置自己至多五张牌",
					position: "he",
					selectCard: [0, 5],
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!mine.bool) return;
			const myCount = (mine.cards || []).length;
			// ② 其选择至多五张牌交给我（本体用法：chooseToGive(forced, position, target)）
			const give = await target
				.chooseToGive(false, "h", player)
				.set("selectCard", [0, Math.min(5, target.countCards("h"))])
				.set("prompt", `抢劫：交给${get.translation(player)}至多五张牌`)
				.set("ai", card => 6 - get.value(card))
				.forResult();
			const theirCount = (give.cards || []).length;
			// ③ 按差值结算：交得少 → 流失体力；交得多 → 回复体力
			const diff = theirCount - myCount;
			if (diff < 0) await target.loseHp(-diff);
			else if (diff > 0) await target.recover(diff);
			game.log(player, `发动【抢劫】：自己弃 ${myCount} 张，${get.translation(target)}交出 ${theirCount} 张，差值 ${diff}`);
		},
		ai: { order: 3, result: { player: 1 } },
	},

	// ————————————————————————————————————————————————
	// 0030 白子（骑行）（hp 4）—— 动饮 / 环陆
	// ————————————————————————————————————————————————
	// 动饮：每轮限两次，你使用或打出【闪】后，可以回复一点体力。
	yomi_ba_dongyin: {
		round: 2,
		trigger: { global: ["useCard", "respond"] },
		filter(event, player) {
			return event.player === player && !!event.card && get.name(event.card) === "shan";
		},
		async content(event, trigger, player) {
			await player.recover(1);
			game.log(player, "发动【动饮】回复了 1 点体力");
		},
		check(event, player) {
			return player.hp < player.maxHp;
		},
	},
	// 环陆：锁定技，场上没有【木牛流马】时，将【木牛流马】置入你的宝物区。
	//   其它角色若发动【木牛流马】的扣置牌效果，则必须将其移至其下家的宝物区。
	//   其它角色若于其出牌阶段未发动过【木牛流马】的扣置牌效果，该阶段结束时，
	//   该【木牛流马】移至下家的宝物区并令你摸三张牌。
	yomi_ba_huanlu: {
		forced: true,
		locked: true,
		trigger: { global: "gameStart", player: "phaseBegin" },
		filter(event, player) {
			return !yomiFindMuniuOwner();
		},
		async content(event, trigger, player) {
			const card = game.createCard("muniu");
			if (!player.canEquip(card)) {
				// 宝物区被占：直接移除，等下一次时机再试（不再每回合弃牌刷屏）
				card.remove();
				return;
			}
			await player.equip(card);
			game.log(player, "发动【环陆】将【木牛流马】置入自己的宝物区");
		},
		group: ["yomi_ba_huanlu_watch"],
	},
	yomi_ba_huanlu_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: ["useSkill", "phaseUseBegin", "phaseUseEnd"] },
		filter(event, player, triggername) {
			// 只约束「其它角色」（卡面：「其它角色若……」）
			if (!event.player || event.player === player) return false;
			if (triggername === "useSkill") {
				// 木牛流马的扣置牌效果走 muniu_* 系列技能（本体 apps/core/card/extra.js）
				return typeof event.skill === "string" && event.skill.indexOf("muniu") === 0;
			}
			if (yomiMuniuOf(event.player)) return true;
			return !!event.player.storage.yomi_ba_huanlu_used || event.player.storage.yomi_ba_huanlu_snap !== undefined;
		},
		async content(event, trigger, player) {
			const actor = trigger.player;
			// 步名必须用 event.triggername：content 的 trigger 是**被触发的事件本身**，
			//   只有「触发名 == 事件名」时 trigger.name 才相等（content.ts:4273 传的是 event.triggername）
			if (event.triggername === "useSkill") {
				// 只打标记，**不在这里移牌**：useSkill 触发早于技能本体结算，
				// 此时移走木牛流马会让本体 content 找不到它（extra.js:884 会直接弃掉扣置牌）
				actor.storage.yomi_ba_huanlu_used = true;
				return;
			}
			if (event.triggername === "phaseUseBegin") {
				delete actor.storage.yomi_ba_huanlu_used;
				const muniu = yomiMuniuOf(actor);
				// 兜底信号：本体每次扣置成功都会 muniu.storage.used++（extra.js:888）
				actor.storage.yomi_ba_huanlu_snap = muniu && muniu.storage ? muniu.storage.used || 0 : 0;
				return;
			}
			// —— 其它角色的出牌阶段结束 ——
			const muniu = yomiMuniuOf(actor);
			const snap = actor.storage.yomi_ba_huanlu_snap || 0;
			const counterUsed = !!muniu && !!muniu.storage && (muniu.storage.used || 0) > snap;
			const used = !!actor.storage.yomi_ba_huanlu_used || counterUsed;
			delete actor.storage.yomi_ba_huanlu_used;
			delete actor.storage.yomi_ba_huanlu_snap;
			if (!yomiFindMuniuOwner()) return;
			// ② 发动过 → 必须在该角色下家的宝物区；③ 未发动过 → 同上并令白子（骑行）摸三张
			await yomiMuniuMoveTo(actor.getNext());
			if (!used) {
				await player.draw(3);
				game.log(player, "发动【环陆】令", actor, "的【木牛流马】移至下家，并摸了三张牌");
			}
		},
	},

	// ————————————————————————————————————————————————
	// 0031 白子（泳装）（hp 3）—— 支援 / 开钓 / 练钓 / 大钓
	// ————————————————————————————————————————————————
	// 支援：与既有 yomi_ba_zhiyuan / 2 / 3 卡面逐字相同 → 复用工厂
	...makeZhiyuan("yomi_ba_zhiyuan4"),
	// 开钓：游戏开始时，场上每有一名其它角色，你摸一张牌。（至多摸五张）
	yomi_ba_kaidiao: {
		forced: true,
		locked: true,
		trigger: { global: "gameStart" },
		async content(event, trigger, player) {
			const num = Math.min(5, game.countPlayer(cur => cur !== player));
			if (num <= 0) return;
			await player.draw(num);
			game.log(player, `发动【开钓】摸了 ${num} 张牌`);
		},
	},
	// 练钓：每轮限一次，任意角色的摸牌阶段，你可令其多摸一张牌。
	yomi_ba_liandiao: {
		round: 1,
		trigger: { global: "phaseDrawBegin2" },
		filter(event, player) {
			return !!event.player && typeof event.num === "number";
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "发动【练钓】令", trigger.player, "多摸一张牌");
		},
		check(event, player) {
			return event.player === player || get.attitude(player, event.player) > 0;
		},
	},
	// 大钓：每轮限一次，其它角色的出牌阶段开始时，你可以弃两张牌，以对一名其它角色造成一点伤害。
	//   那之后，令其本回合将要受到伤害时进行一次判定，若结果为黑色，此伤害+1。
	yomi_ba_dadiao: {
		round: 1,
		trigger: { global: "phaseUseBegin" },
		filter(event, player) {
			return event.player !== player && player.countCards("he") >= 2 && game.hasPlayer(cur => cur !== player);
		},
		async content(event, trigger, player) {
			const { bool } = await player
				.chooseToDiscard({ prompt: "大钓：弃两张牌", position: "he", selectCard: 2 })
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			const { targets } = await player
				.chooseTarget({
					prompt: "大钓：选择一名其它角色，对其造成 1 点伤害",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			await target.damage(1, player);
			// 「那之后」：其本回合将要受到伤害时判定，黑色则伤害+1
			//   持续到「本回合结束」→ 用 { global: "phaseAfter" }（本项目既定写法）
			target.addTempSkill("yomi_ba_dadiao_buff", { global: "phaseAfter" });
			game.log(player, "发动【大钓】：", target, "本回合内受到伤害时判定，黑色则伤害+1");
		},
		check(event, player) {
			return (
				player.countCards("he") >= 2 &&
				game.hasPlayer(cur => cur !== player && get.attitude(player, cur) < 0)
			);
		},
	},
	yomi_ba_dadiao_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: "damageBegin3" },
		filter(event, player) {
			return event.num > 0;
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.color(card) === "black" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num++;
			game.log(player, "的【大钓】判定为黑色，此伤害+1");
		},
	},

	// ————————————————————————————————————————————————
	// 0032 白子（恐怖）（hp 3）—— 召机 / 死雷 / 整机 / 炮火（衍生技）
	// ————————————————————————————————————————————————
	// 召机：出牌阶段限一次，你可以弃一张牌，流失一点体力，以直到你的下个回合开始，获得「炮火」。
	//   那之后，你可以选择一名其它角色，视为你对其使用一张无距离限制的雷【杀】。
	yomi_ba_zhaoji: {
		enable: "phaseUse",
		usable: 1,
		// 【炮火】是卡面写明的**衍生技** → 不进 character.skills，由本技能运行时发放；
		//   写 derivation 会让引擎技能浮窗列出「—— 衍生技能 ——」（本体原生做法）
		derivation: ["yomi_ba_paohuo"],
		filter(event, player) {
			return player.countCards("he") > 0;
		},
		async content(event, trigger, player) {
			const { bool } = await player
				.chooseToDiscard({
					prompt: "召机：弃一张牌并流失 1 点体力，以获得「炮火」",
					position: "he",
					selectCard: 1,
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			await player.loseHp(1);
			// 「直到你的下个回合开始」→ { player: "phaseBegin" } 正是「自己下个回合开始时摘掉」
			player.addTempSkill("yomi_ba_paohuo", { player: "phaseBegin" });
			game.log(player, "发动【召机】获得了衍生技【炮火】");
			// 那之后：可选，视为对一名其它角色使用一张无距离限制的雷【杀】
			const { targets } = await player
				.chooseTarget({
					prompt: "召机：是否视为对一名其它角色使用一张无距离限制的雷【杀】？",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			// 本体惯用写法（单目标杀）：**不写 isCard**，靠 addCount:false 免次数限制；
			//   自行指定目标即绕过攻击范围（无距离限制）
			await player.useCard({ name: "sha", nature: "thunder" }, targets[0]).set("addCount", false);
		},
		ai: { order: 3, result: { player: 1 } },
	},
	// 死雷：锁定技，你将要造成雷电属性伤害时，进行一次判定，若结果为黑色，此伤害+1。
	yomi_ba_silei: {
		forced: true,
		locked: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return event.num > 0 && event.nature === "thunder";
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.color(card) === "black" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num++;
			game.log(player, "的【死雷】判定为黑色，雷电伤害+1");
		},
	},
	// 炮火（**衍生技**，由【召机】发放）：你将要造成伤害时，可以进行一次判定，若结果为黑色，此伤害翻倍。
	yomi_ba_paohuo: {
			// 【Patch3-c · 乘除区】同【暴击】：priority -1 排在加减之后；content 带 await judge，故不搬 Begin4。
			priority: -1,
			trigger: { source: "damageBegin3" },
		filter(event, player) {
			return event.num > 0;
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.color(card) === "black" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num *= 2;
			game.log(player, "的【炮火】判定为黑色，此伤害翻倍");
		},
		check(event, player) {
			return event.player !== player && get.attitude(player, event.player) < 0;
		},
	},
	// 整机：你陷入濒死时，可以摸四张牌，使你的剩余体力变为0并继续游戏，其不会变为0以下。
	//   到你的下下个回合结束前，若你的体力回复至上限，解除此状态，
	//   本技能从那时起算直到你的下下个回合结束不可发动；否则在你的下下个回合结束时，你死亡。
	yomi_ba_zhengji: {
		trigger: { player: "dying" },
		filter(event, player) {
			return (
				event.player === player && !player.storage.yomi_ba_zhengji_active && !player.storage.yomi_ba_zhengji_ban
			);
		},
		async content(event, trigger, player) {
			// 濒死事件三步（content.ts:12396 起）：
			//   ① `await event.trigger("dying")` ← 本技能在这里
			//   ② `if (player.hp > 0 || event.nodying)` → 收尾并 event.finish()
			//   ③ 只有走到这里才 `await player.die()`（content.ts:12448）
			// 所以在这里置 `nodying = true` 就是原生「不死」开关（引擎自己的 player.nodying 同款）
			await player.draw(4);
			trigger.nodying = true;
			player.hp = 0;
			player.storage.yomi_ba_zhengji_active = true;
			player.storage.yomi_ba_zhengji_turns = 2; // 「下下个回合结束」倒计时
			game.log(player, "发动【整机】：体力变为 0 并继续游戏（不会低于 0）");
		},
		// 不发动＝必死，任何保命机会都更优
		ai: { check: () => true },
		group: ["yomi_ba_zhengji_alive", "yomi_ba_zhengji_exit"],
	},
	// 状态期间的「体力下限 0」——用户 2026-10-10 追加的硬要求
	yomi_ba_zhengji_alive: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: "dying" },
		filter(event, player) {
			return !!player.storage.yomi_ba_zhengji_active && event.player === player;
		},
		async content(event, trigger, player) {
			// 无论受了多少伤害 / 流失多少体力，一律拦在这里：
			//   nodying → 第二步直接 finish；再把体力钳回 0
			trigger.nodying = true;
			if (player.hp < 0) player.hp = 0;
			game.log(player, "的【整机】令其体力不会低于 0");
		},
	},
	yomi_ba_zhengji_exit: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// phaseBegin / phaseEnd 是**回合级**（content.ts:4841/4913：整个回合跑完才 fire 一次），
		//   不是每个小阶段一次 —— 已核对源码
		trigger: { player: ["phaseBegin", "phaseEnd", "changeHp"] },
		filter(event, player) {
			return !!player.storage.yomi_ba_zhengji_active || typeof player.storage.yomi_ba_zhengji_ban === "number";
		},
		async content(event, trigger, player) {
			const st = player.storage;
			if (event.triggername === "changeHp") {
				// 解除条件：到你的下下个回合结束**前**，体力回复至上限
				if (st.yomi_ba_zhengji_active && player.hp >= player.maxHp) {
					delete st.yomi_ba_zhengji_active;
					delete st.yomi_ba_zhengji_turns;
					// 「从此刻起算直到你的下下个回合结束不可发动」：
					//   自己回合内解除 → 还要过「本回合 + 下个回合 + 下下个回合」三次回合结束
					//   他人回合内解除 → 只需过「下个回合 + 下下个回合」两次
					st.yomi_ba_zhengji_ban = _status.currentPhase === player ? 3 : 2;
					game.log(player, "的【整机】状态解除（体力已回复至上限）");
				}
				return;
			}
			if (event.triggername === "phaseBegin") {
				if (st.yomi_ba_zhengji_active) st.yomi_ba_zhengji_turns--;
				// 倒计时已在上一回合结束归零 → 从本回合起可以再次发动（删键，避免 0 被当假值提前/滞后解禁）
				if (st.yomi_ba_zhengji_ban === 0) delete st.yomi_ba_zhengji_ban;
				return;
			}
			// phaseEnd：不可发动窗口按「自己回合结束」递减
			if (typeof st.yomi_ba_zhengji_ban === "number" && st.yomi_ba_zhengji_ban > 0) st.yomi_ba_zhengji_ban--;
			// phaseEnd：到点还没回复满 → 死亡（先摘状态，否则会被 alive 载体拦下）
			if (st.yomi_ba_zhengji_active && st.yomi_ba_zhengji_turns <= 0) {
				delete st.yomi_ba_zhengji_active;
				delete st.yomi_ba_zhengji_turns;
				delete st.yomi_ba_zhengji_ban;
				game.log(player, "的【整机】到期未回复至上限，死亡");
				await player.die();
				return;
			}
		},
	},


	// ————————————————————————————————————————————————
	// 0033 未花（hp 5）—— 前排 / 唤星 / 星坠 / 必暴
	// ————————————————————————————————————————————————
	// 前排：与既有 yomi_ba_qianpai ~ 3 卡面逐字相同 → 复用工厂
	...makeQianpai("yomi_ba_qianpai4"),
	// 必暴：与 0034 逐字相同 → 工厂（见文件上方 makeBibao）
	...makeBibao("yomi_ba_bibao"),
	// 唤星：每当你使用【杀】，你获得一个「星」标记。（上限为三个）
	//   那张【杀】结算之后，若你的「星」标记达到三个，可以失去三个「星」标记，
	//   视为你再对那张【杀】的目标使用一张无次数距离限制、无视护甲值的普通【杀】。
	yomi_ba_huanxing: {
		forced: true,
		locked: true,
		// MIKA-FIX01 2026-12-06 mark display: setMark only writes storage; icon needs intro (player.js:4866-4875)
		mark: true,
		marktext: "星",
		intro: {
			name: "星",
			markcount: storage => Math.min(3, storage || 0),
			content(storage) {
				return `当前「星」标记：${Math.min(3, storage || 0)}/3`;
			},
		},
		trigger: { player: "useCard" },
		filter(event, player) {
			return !!event.card && get.name(event.card) === "sha";
		},
		async content(event, trigger, player) {
			player.setMark("yomi_ba_huanxing", Math.min(3, player.countMark("yomi_ba_huanxing") + 1));
			game.log(player, `发动【唤星】获得一个「星」标记（${player.countMark("yomi_ba_huanxing")}/3）`);
		},
		group: ["yomi_ba_huanxing_extra"],
	},
	yomi_ba_huanxing_extra: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// 「那张【杀】结算之后」→ useCardAfter（引擎通用 After 时机，见 gameEvent.ts:248-292）
		trigger: { player: "useCardAfter" },
		// 「无视护甲值」的载体必须由本技能自己 group 上：顶层 sub:true 不会自动挂载，
		//   不能依赖「同角色上【星坠】也挂了它」这种隐式关系
		group: ["yomi_ba_nohujia_watch"],
		filter(event, player) {
			return (
				!!event.card &&
				get.name(event.card) === "sha" &&
				player.countMark("yomi_ba_huanxing") >= 3 &&
				!!(event.targets || []).length
			);
		},
		async content(event, trigger, player) {
			player.setMark("yomi_ba_huanxing", Math.max(0, player.countMark("yomi_ba_huanxing") - 3));
			const targets = (trigger.targets || []).filter(target => target.isIn());
			if (!targets.length) return;
			game.log(player, "发动【唤星】：失去三个「星」标记，再对目标使用一张【杀】");
			player.storage.yomi_ba_nohujia_active = true;
			try {
				for (const target of targets) {
					if (!target.isIn()) continue;
					await player.useCard({ name: "sha" }, target).set("addCount", false);
				}
			} finally {
				delete player.storage.yomi_ba_nohujia_active;
			}
		},
	},
	// 星坠：出牌阶段限一次，你可以弃三张牌，以视为对一名其它角色使用X张无次数距离限制、无视护甲值的普通【杀】。
	//   （若目标当前体力达到其体力上限，X为3；若目标当前体力不足其体力上限的一半，X为1；此外情况X为2）
	yomi_ba_xingzhui: {
		enable: "phaseUse",
		usable: 1,
		// MIKA-FIX01 2026-12-06: position/filterCard/selectCard are dead config without viewAs --
		// gameEvent.ts:793 only backups them when info.viewAs exists; discard is done inside content instead
		prompt: "星坠：弃三张牌，视为对一名其它角色使用 X 张无次数距离限制、无视护甲值的普通【杀】",
		filter(event, player) {
			return player.countCards("he") >= 3 && game.hasPlayer(cur => cur !== player);
		},
		async content(event, trigger, player) {
			// cost: discard 3 cards (cancel => refund usable:1 counter and abort)
			const discard = await player
				.chooseToDiscard({
					prompt: "星坠：弃三张牌",
					position: "he",
					selectCard: [3, 3],
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!discard.bool) {
				const stat = player.getStat();
				if (stat.skill && stat.skill[event.name] > 0) stat.skill[event.name]--;
				game.log(player, "取消了【星坠】的发动");
				return;
			}
			const { targets } = await player
				.chooseTarget({
					prompt: "星坠：选择目标（满血敌人 X 最大）",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					// 用户口径：优先满血敌人（此时 X=3）
					ai: target => {
						if (target === player) return -1;
						let num = 2;
						if (target.hp >= target.maxHp) num = 3;
						else if (target.hp * 2 < target.maxHp) num = 1;
						return (1 - get.attitude(player, target)) * num;
					},
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			let num = 2;
			if (target.hp >= target.maxHp) num = 3;
			else if (target.hp * 2 < target.maxHp) num = 1;
			player.storage.yomi_ba_nohujia_active = true;
			try {
				for (let i = 0; i < num; i++) {
					if (!target.isIn()) break;
					await player.useCard({ name: "sha" }, target).set("addCount", false);
				}
			} finally {
				delete player.storage.yomi_ba_nohujia_active;
			}
			game.log(player, `【星坠】X=${num}：将使用 ${num} 张无次数距离限制、无视护甲值的普通【杀】`);
			game.log(player, `发动【星坠】对`, target, `使用了 ${num} 张无次数距离限制的【杀】`);
		},
		ai: { order: 8, result: { player: 1 } },
		group: ["yomi_ba_nohujia_watch"],
	},
	// 「无视护甲值」的载体：本次【杀】造成的伤害跳过护甲吸收（content.ts changeHp 判 event.nohujia）
	yomi_ba_nohujia_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin1" },
		filter(event, player) {
			return !!player.storage.yomi_ba_nohujia_active;
		},
		async content(event, trigger, player) {
			trigger.nohujia = true;
		},
	},

	// ————————————————————————————————————————————————
	// 0034 未花（泳装）（hp 4）—— 星忆 / 唤星 / 星坠 / 必暴
	// ————————————————————————————————————————————————
	// 必暴：与 0033 逐字相同 → 工厂
	...makeBibao("yomi_ba_bibao2"),
	// 星忆：锁定技，你的【杀】造成伤害或你受到【杀】的伤害时，你摸一张牌。
	yomi_ba_xingyi: {
		forced: true,
		locked: true,
		trigger: { global: "damageEnd" },
		filter(event, player) {
			if (!event.card || get.name(event.card) !== "sha") return false;
			return event.source === player || event.player === player;
		},
		async content(event, trigger, player) {
			await player.draw(1);
			game.log(player, "发动【星忆】摸了一张牌");
		},
	},
	// 唤星：出牌阶段限一次，你可以弃一张牌，以使直到本回合结束，「星坠」没有使用次数限制。
	yomi_ba_huanxing2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 1,
		prompt: "唤星：弃一张牌，令「星坠」直到本回合结束没有使用次数限制",
		filter(event, player) {
			return player.countCards("he") > 0;
		},
		async content(event, trigger, player) {
			// 本技能只在自己出牌阶段发动 → player.phaseNumber 就是「本回合」的稳定 ID
			player.storage.yomi_ba_xingzhui2_free = player.phaseNumber;
			game.log(player, "发动【唤星】：「星坠」本回合没有使用次数限制");
		},
		ai: {
			// 用户口径：唤星 + 星坠是「靠废物手牌堆伤害」的连招 → 手牌越多越值得
			order(item, player) {
				return Math.min(6, Math.floor(player.countCards("he") / 2));
			},
			result: { player: 0 },
		},
	},
	// 星坠：出牌阶段限一次，你可以弃X张牌，以视为对一名其它角色使用一张无距离次数限制、伤害+1的普通【杀】。
	//   （本回合本技能第一、二次发动时，X为2；第三、四次发动时，X为3；第五次及以上发动时，X为5）
	yomi_ba_xingzhui2: {
		enable: "phaseUse",
		// 不用 usable:1：要能被【唤星】解除次数限制 → 自己按「本回合」计数
		filter(event, player) {
			if (!game.hasPlayer(cur => cur !== player)) return false;
			const st = player.storage;
			const free = st.yomi_ba_xingzhui2_free === player.phaseNumber;
			if (!free && st.yomi_ba_xingzhui2_used === player.phaseNumber) return false;
			// ★ 2026-10-25 修「一次触发弹好多次」：必须用**同一套 X 表**算出这次要弃几张，
			//   手牌不够就直接不让它进候选。否则（尤其唤星解除限制的回合）会变成
			//   「filter 通过 → content 弃牌要不到 → 取消返回 → 技能仍可用 → 再被选中」的死循环。
			const n = (st.yomi_ba_xingzhui2_turn === player.phaseNumber ? st.yomi_ba_xingzhui2_n || 0 : 0) + 1;
			const need = n <= 2 ? 2 : n <= 4 ? 3 : 5;
			return player.countCards("he") >= need;
		},
		async content(event, trigger, player) {
			const st = player.storage;
			// 本回合内的发动序号（给 X 表用）
			if (st.yomi_ba_xingzhui2_turn !== player.phaseNumber) {
				st.yomi_ba_xingzhui2_turn = player.phaseNumber;
				st.yomi_ba_xingzhui2_n = 0;
			}
			st.yomi_ba_xingzhui2_n++;
			const n = st.yomi_ba_xingzhui2_n;
			const need = n <= 2 ? 2 : n <= 4 ? 3 : 5;
			// 弃 X 张
			const { bool } = await player
				.chooseToDiscard({
					prompt: `星坠：弃 ${need} 张牌（本回合第 ${n} 次发动）`,
					position: "he",
					selectCard: [need, need],
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) {
				// 点「取消」→ 回滚发动序号（否则下一次的 X 会被顶到下一档），且不消耗本回合次数
				st.yomi_ba_xingzhui2_n--;
				// ★ 2026-10-25：AI 取消后**别让它重试** —— 否则「尝试 → 取消 → 再尝试」会无限弹星坠
				//   （实测一批 20 局被用 214 次、单局 10 次以上；AI 取消的典型原因是手里牌价值都高，
				//    cost ai = 6 - get.value ≤ 0 ⇒ chooseCard 直接放弃）。
				//   人类玩家（非托管）仍可重试，卡面口径不变。
				try {
					const yomiAICtl = (typeof _status !== "undefined" && _status.auto) || !player.isMine();
					if (yomiAICtl) st.yomi_ba_xingzhui2_used = player.phaseNumber;
				} catch (e) {}
				return;
			}
			st.yomi_ba_xingzhui2_used = player.phaseNumber;
			const { targets } = await player
				.chooseTarget({
					prompt: "星坠：选择目标",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// 「伤害+1的普通【杀】」→ 用旗标 + 载体在 damageBegin3 上加 1
			player.storage.yomi_ba_xingzhui2_power = true;
			try {
				await player.useCard({ name: "sha" }, target).set("addCount", false);
			} finally {
				delete player.storage.yomi_ba_xingzhui2_power;
			}
			game.log(player, `发动【星坠】（本回合第 ${n} 次）弃 ${need} 张牌，对`, target, "使用了一张伤害+1的【杀】");
		},
		ai: {
			// 用户口径：按手牌数判断是否打得动这套连招
			order(item, player) {
				const st = player.storage;
				// ★ 2026-10-26 AI 专属闸门：本回合已成功发动 ≥3 次就收手。
				//   【唤星】令【星坠】「本回合没有使用次数限制」⇒ AI 会一路连发（实测 19 局 417 次、单局 22 次），
				//   每次都要弹一次技能播报并拖慢结算。只改 ai.order，不动 filter/content/卡面；
				//   人类玩家（非托管）仍可无限连发，卡面口径零变化。
				//   计数口径 = storage.yomi_ba_xingzhui2_n（content 成功发动才 ++，点取消会 -- 回滚）⇒ 取消不计入。
				const done = st.yomi_ba_xingzhui2_turn === player.phaseNumber ? st.yomi_ba_xingzhui2_n || 0 : 0;
				if (done >= 3) return 0;
				const n = done + 1;
				const need = n <= 2 ? 2 : n <= 4 ? 3 : 5;
				const free = st.yomi_ba_xingzhui2_free === player.phaseNumber;
				if (!free && st.yomi_ba_xingzhui2_used === player.phaseNumber) return 0;
				return player.countCards("he") >= need + 2 ? 5 : 0;
			},
			result: { player: 1 },
		},
		group: ["yomi_ba_xingzhui2_power"],
	},
	yomi_ba_xingzhui2_power: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return !!player.storage.yomi_ba_xingzhui2_power && event.num > 0;
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "的【星坠】令此伤害+1");
		},
	},


	// ————————————————————————————————————————————————
	// 0035 若藻（hp 3，百鬼夜行）—— 后排 / 花雪 / 花占 / 蓄积
	// ————————————————————————————————————————————————
	// 后排：与既有 yomi_ba_houpai ~ 3 卡面逐字相同 → 复用工厂
	...makeHoupai("yomi_ba_houpai4"),
	// 花雪：每轮限一次，其它角色的回合开始时，你可立即将一张手牌当作无距离限制的雷【杀】对其使用。
	yomi_ba_huaxue: {
		round: 1,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return event.player !== player && player.countCards("h") > 0;
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			const { bool } = await player
				.chooseToDiscard({
					prompt: `花雪：弃一张手牌，视为对${get.translation(target)}使用一张无距离限制的雷【杀】`,
					position: "h",
					selectCard: 1,
					// 外层引擎已确认「是否发动」→ 这里不该再给第二个取消层
					forced: true,
				})
				.set("ai", card => 6 - get.value(card))
				.forResult();
			if (!bool) return;
			// 视为使用单目标雷【杀】：本体惯用写法，不写 isCard；自行指定目标即绕过攻击范围
			await player.useCard({ name: "sha", nature: "thunder" }, target).set("addCount", false);
			game.log(player, "发动【花雪】将一张手牌当作雷【杀】对", target, "使用");
		},
		ai: {
			check(event, player) {
				return player.countCards("h") > 0 && get.attitude(player, event.player) < 0;
			},
		},
	},
	// 花占：出牌阶段限一次，你可以弃两张手牌，以视为你对一名其它角色使用一张无距离限制的雷【杀】，
	//   并给予其一个「蓄」标记。
	yomi_ba_huazhan: {
		enable: "phaseUse",
		usable: 1,
		position: "h",
		filterCard: true,
		selectCard: 2,
		prompt: "花占：弃两张手牌，视为对一名其它角色使用一张无距离限制的雷【杀】，并给予其一个「蓄」标记",
		filter(event, player) {
			return player.countCards("h") >= 2 && game.hasPlayer(cur => cur !== player);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "花占：选择目标",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// 卡面顺序：先用雷【杀】，再给「蓄」标记（所以这次伤害不会被蓄积加标记）
			await player.useCard({ name: "sha", nature: "thunder" }, target).set("addCount", false);
			target.addSkill("yomi_ba_xu");
			target.setMark("yomi_ba_xu", Math.min(5, target.countMark("yomi_ba_xu") + 1));
			game.log(player, "发动【花占】给予", target, `一个「蓄」标记（${target.countMark("yomi_ba_xu")}/5）`);
		},
		ai: { order: 3, result: { player: 1 } },
	},
	// 「蓄」标记的载体（挂到持有者身上，只为显示；逻辑在【蓄积】）
	yomi_ba_xu: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		intro: {
			name: "蓄",
			markcount: storage => storage || 0,
			content: "持有者受到伤害时再获得等量「蓄」标记；其回合结束时失去所有「蓄」并流失等量体力。（上限 5）",
		},
	},
	// 蓄积：锁定技，持有「蓄」标记的角色在受到伤害时，再获得与伤害等量的「蓄」标记。
	//   在其回合结束时，其失去所有「蓄」标记，流失等量体力。（「蓄」标记上限为五个）
	yomi_ba_xuji: {
		forced: true,
		locked: true,
		trigger: { global: ["damageEnd", "phaseEnd"] },
		filter(event, player, triggername) {
			const target = event.player;
			if (!target || target.countMark("yomi_ba_xu") <= 0) return false;
			// 受伤加标记；该角色回合结束时引爆（步名只能用第三参 triggername）
			return triggername === "damageEnd" ? event.num > 0 : true;
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			if (event.triggername === "damageEnd") {
				const num = Math.min(5, target.countMark("yomi_ba_xu") + Math.max(0, trigger.num));
				target.setMark("yomi_ba_xu", num);
				game.log(target, `的「蓄」标记增至 ${num}/5`);
				return;
			}
			// 其回合结束 → 失去所有「蓄」并流失等量体力
			const num = target.countMark("yomi_ba_xu");
			if (num > 0 && target.isIn()) {
				game.log(target, `的「蓄」标记爆发：失去 ${num} 个，流失 ${num} 点体力`);
				await target.loseHp(num);
			}
			target.setMark("yomi_ba_xu", 0);
			// removeSkill 内部会 unmarkSkill 并清掉 storage["yomi_ba_xu"]，避免残留
			target.removeSkill("yomi_ba_xu");
		},
	},

	// ————————————————————————————————————————————————
	// 0036 若藻（泳装）（hp 3，百鬼夜行）—— 后排 / 情热 / 花占
	// ————————————————————————————————————————————————
	// 后排：同上
	...makeHoupai("yomi_ba_houpai5"),
	// 情热：锁定技，你对当前体力值小于或等于其体力上限四分之一的角色造成伤害后，额外令其流失一点体力。
	yomi_ba_qingre: {
		forced: true,
		locked: true,
		trigger: { source: "damageEnd" },
		filter(event, player) {
			const target = event.player;
			return !!target && target !== player && target.isIn() && event.num > 0 && target.hp * 4 <= target.maxHp;
		},
		async content(event, trigger, player) {
			const target = trigger.player;
			await target.loseHp(1);
			game.log(player, "的【情热】令", target, "额外流失 1 点体力");
		},
	},
	// 花占：出牌阶段限一次，你可以弃三张牌，以对一名其它角色造成一点伤害。
	//   那之后，令你本阶段对其造成的下一次伤害+X。（X为你本局游戏中发动「花占」的次数，且至多为3）
	yomi_ba_huazhan2: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 3,
		prompt: "花占：弃三张牌，对一名其它角色造成 1 点伤害，并强化你本阶段对其的下一次伤害",
		filter(event, player) {
			return player.countCards("he") >= 3 && game.hasPlayer(cur => cur !== player);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "花占：选择目标",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			await target.damage(1, player);
			// X＝本局游戏中发动「花占」的次数（含本次），至多 3
			const st = player.storage;
			if (typeof st.yomi_ba_huazhan2_count !== "number") st.yomi_ba_huazhan2_count = 0;
			st.yomi_ba_huazhan2_count = Math.min(3, st.yomi_ba_huazhan2_count + 1);
			const boost = st.yomi_ba_huazhan2_count;
			// 本阶段（出牌阶段）对该目标的下一次伤害 +X
			st.yomi_ba_huazhan2_target = target;
			st.yomi_ba_huazhan2_boost = boost;
			// 「本阶段」用 phaseUseEnd；跳过出牌阶段时它不触发，所以补 phaseAfter（项目既定写法）
			player.addTempSkill("yomi_ba_huazhan2_buff", ["phaseUseEnd", "phaseAfter"]);
			game.log(player, `发动【花占】：本阶段对`, target, `的下一次伤害+${boost}`);
		},
		ai: { order: 3, result: { player: 1 } },
	},
	yomi_ba_huazhan2_buff: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return (
				!!player.storage.yomi_ba_huazhan2_target &&
				event.player === player.storage.yomi_ba_huazhan2_target &&
				player.storage.yomi_ba_huazhan2_boost > 0 &&
				event.num > 0
			);
		},
		async content(event, trigger, player) {
			const boost = player.storage.yomi_ba_huazhan2_boost;
			trigger.num += boost;
			game.log(player, `的【花占】令此伤害+${boost}`);
			// 只强化「下一次」→ 用掉即清
			delete player.storage.yomi_ba_huazhan2_target;
			delete player.storage.yomi_ba_huazhan2_boost;
			player.removeSkill("yomi_ba_huazhan2_buff");
		},
	},


	// ————————————————————————————————————————————————
	// 0037 妮露（hp 4，千禧年）—— 隐藏 / 给木 / 突袭
	// ————————————————————————————————————————————————
	...makeYincang("yomi_ba_yincang"),
	// 给木：出牌阶段限一次，你可以选择一名有手牌的其它角色，你与其拼点（本拼点中，你亮牌后其再选牌），
	//   若其没赢，你摸两张牌。
	yomi_ba_geimu: {
		enable: "phaseUse",
		usable: 1,
		filter(event, player) {
			return player.countCards("h") > 0 && game.hasPlayer(cur => cur !== player && cur.countCards("h") > 0);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "给木：选择一名有手牌的其它角色拼点",
					filterTarget: (card, p, target) => target !== p && target.countCards("h") > 0,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// GEIMU_PINDIAN_FIX_20261204
			// ① 我先亮牌（本体拼点没有「先亮」选项，故手写流程）
			//    必须用 showCards(..., true)（亮出）：引擎只在「亮出」时把牌移入处理区，
			//    并在本技能结算后经 orderingDiscard 进弃牌堆
			//    （content.ts:9247-9258 → content.ts:3034-3039）。只“展示”不“亮出”⇒ 牌留在手里。
			const mine = await player
				.chooseCard({ prompt: "给木：选择一张手牌亮出", position: "h", selectCard: 1 })
				.set("ai", card => get.number(card))
				.forResult();
			if (!mine.bool || !mine.cards || !mine.cards.length) return;
			const myNum = get.number(mine.cards[0]);
			await player.showCards(mine.cards, "给木", true);
			// ② 对方看到我的牌之后再选（引擎本体拼点是双方同时选牌，故这里手写两段）
			const theirs = await target
				.chooseCard({
					prompt: `给木：${get.translation(player)}亮出了【${get.translation(mine.cards[0])}】（点数 ${myNum}），请选择一张手牌拼点`,
					position: "h",
					selectCard: 1,
				})
				// 得分必须恒为正：旧写法「点数 > myNum ? 正 : -1」让「一张都赢不了」时每张牌得分 ≤0，
				// ai/basic.js:135-141 据此判定「不选牌」⇒ 整个技能静默中止（己方点数大时的“失效”）。
				.set("ai", card => get.number(card) - get.value(card) / 100)
				// 有手牌就必须出拼点牌（与引擎拼点一致），避免“我的牌已亮出、对方却取消”的白亏。
				.set("forced", true)
				.forResult();
			if (!theirs.bool || !theirs.cards || !theirs.cards.length) {
				// 静默失效最可怕：任何中止都必须留下玩家可见的日志。
				game.log(player, "的【给木】：对方未选择拼点牌，拼点取消");
				return;
			}
			const theirNum = get.number(theirs.cards[0]);
			await target.showCards(theirs.cards, "给木", true);
			game.log(player, `的【给木】拼点：${myNum} vs ${theirNum}`);
			// ③ 其没赢 → 我摸两张
			if (theirNum <= myNum) {
				await player.draw(2);
				game.log(player, "的【给木】拼点获胜，摸两张牌");
			} else {
				game.log(player, "的【给木】拼点失败，不摸牌");
			}
		},
		ai: { order: 5, result: { player: 1 } },
	},
	// 突袭：锁定技，若你于本回合中未造成伤害也未受到过伤害，你使用的伤害牌具有伤害+1。
	yomi_ba_tuxi: {
		forced: true,
		locked: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			if (event.num <= 0 || !event.card) return false;
			// 「伤害牌」：普通伤害牌走 get.tag；trick 类（【决斗】）的 tag 不一定带 damage，并列补牌名
			if (!get.tag(event.card, "damage") && get.name(event.card) !== "juedou") return false;
			// getHistory 只统计本回合
			return !player.getHistory("damage").length && !player.getHistory("sourceDamage").length;
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "的【突袭】令此伤害+1");
		},
	},

	// ————————————————————————————————————————————————
	// 0038 妮露（制服）（hp 4，千禧年）—— 无虚 / 对决 / 死决 / 霸气
	// ————————————————————————————————————————————————
	// 「霸」标记的载体（挂在妮露（制服）自己身上，只为显示；逻辑在无虚/霸气）
	yomi_ba_ba: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		intro: {
			name: "霸",
			markcount: storage => storage || 0,
			content: "【无虚】按「霸」的数量放大你造成的伤害；「对决」到期时全部失去。（上限 5）",
		},
	},
	// 无虚：锁定技，你造成的伤害加算提升(X+1)/3倍。（X为你持有的「霸」标记数，四舍五入）
	//   用户确认口径：独立乘区，基础值 1 → 最终伤害 = round(【1 + (X+1)/3】× Y)
	yomi_ba_wuxu: {
		forced: true,
		locked: true,
		// 加算类技能都在 damageBegin3 改 num；这里用更晚的 damageBegin4 做「独立乘区」
			// 【Patch3-b · 乘除区】已在 damageBegin4，补 priority -1：
			//   damageBegin4 里的顺序是「乘除(-1) → 绝对覆写(-2) → 归一化(-100)」，本技能属乘除。
			priority: -1,
			trigger: { source: "damageBegin4" },
		filter(event, player) {
			return event.num > 0;
		},
		async content(event, trigger, player) {
			const x = player.countMark("yomi_ba_ba");
			const before = trigger.num;
			trigger.num = Math.round(before * (1 + (x + 1) / 3));
			game.log(player, `的【无虚】以「霸」×${x} 结算伤害：${before} → ${trigger.num}`);
		},
	},
	// 对决：出牌阶段限一次，你可以弃一张牌，以获得一个「霸」标记（上限为五个），
	//   直到你的下下下个回合开始，与一名其它角色进入「对决」状态。
	//   「对决」状态下，你与其各自在出牌阶段结束时视为对对方使用一张【决斗】；
	//   进行【决斗】时，你可以将任意手牌当作【杀】打出。
	//   （有处于「对决」状态的角色死亡时，此状态解除；你处于「对决」状态时不能发动本技能）
	yomi_ba_duijue: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 1,
		prompt: "对决：弃一张牌，获得一个「霸」标记，并与一名其它角色进入「对决」状态",
		filter(event, player) {
			return (
				player.countCards("he") > 0 &&
				!player.storage.yomi_ba_duijue_partner &&
				game.hasPlayer(cur => cur !== player)
			);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "对决：选择对手",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			player.addSkill("yomi_ba_ba");
			player.setMark("yomi_ba_ba", Math.min(5, player.countMark("yomi_ba_ba") + 1));
			player.storage.yomi_ba_baqi_gained = player.phaseNumber;
			// 双方互记为对手；发起方记到期回合
			player.storage.yomi_ba_duijue_partner = target;
			target.storage.yomi_ba_duijue_partner = player;
			player.storage.yomi_ba_duijue_until = player.phaseNumber + 3;
			player.storage.yomi_ba_duijue_initiator = player;
			player.addSkill("yomi_ba_duijue_watch");
			target.addSkill("yomi_ba_duijue_watch");
			player.addSkill("yomi_ba_duijue_sha");
			game.log(player, "与", target, `进入「对决」状态（直到`, player, `的下下下个回合开始）`);
		},
		ai: { order: 1, result: { player: 1 } },
	},
	// 「对决」状态机：出牌阶段结束的决斗、死亡解除、到期解除（含霸气「失去所有霸标记」）
	yomi_ba_duijue_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: ["phaseUseEnd", "dieAfter"], player: "phaseBegin" },
		filter(event, player, triggername) {
			if (!player.storage.yomi_ba_duijue_partner) return false;
			if (triggername === "dieAfter") {
				// 任一方死亡 → 解除（注意：dieAfter 的事件名是 die，触发名只能取第三参）
				return event.player === player || event.player === player.storage.yomi_ba_duijue_partner;
			}
			return true;
		},
		async content(event, trigger, player) {
			const st = player.storage;
			const partner = st.yomi_ba_duijue_partner;
			// 到期（只有发起方持有 until）：无论是否到期都在这里收口，
			//   ⚠️ 不能往下穿透到「出牌阶段结束的决斗」分支（否则对方的载体会在别人回合开始时误触发决斗）
			if (event.triggername === "phaseBegin") {
				const until = player.storage.yomi_ba_duijue_until;
				if (typeof until === "number" && player.phaseNumber >= until) {
					game.log(player, "的「对决」状态到期解除");
					yomiClearDuijue(player);
				}
				return;
			}
			if (event.triggername === "dieAfter") {
				game.log(player, "的「对决」状态因", trigger.player, "死亡而解除");
				yomiClearDuijue(player);
				return;
			}
			// 出牌阶段结束：该角色视为对对方使用一张【决斗】
			const actor = trigger.player;
			const foe = actor.storage.yomi_ba_duijue_partner;
			if (!foe || !foe.isIn() || actor === player) return;
			// ⚠️ 这里**不能** addTempSkill + removeSkill：
			//   【对决】启动时已给**发起方** addSkill("yomi_ba_duijue_sha")（常驻到对决结束；对手不挂），
			//   addTempSkill 会因「技能已存在且未登记 tempSkills」早退，而随后的 removeSkill
			//   会把常驻的视为技直接摘掉 → 第一次决斗之后就再也「当作【杀】打出」不了。
			//   对决期间的挂载与摘除统一由 对决 启动 / yomiClearDuijue 负责。
			await actor.useCard({ name: "juedou" }, foe).set("addCount", false);
			game.log(actor, "的「对决」：视为对", foe, "使用一张【决斗】");
		},
	},
	// 「对决」期间：**发起方**可以把任意手牌当作【杀】打出（只在【决斗】结算中使用）
	yomi_ba_duijue_sha: {
		enable: ["chooseToRespond", "chooseToUse"],
		filterCard: () => true,
		position: "h",
		viewAs: { name: "sha" },
		prompt: "对决：将一张手牌当作【杀】打出",
		filter(event, player) {
			// 只有「对决」的发起方（妮露（制服）本人）可用：对手响应【决斗】时会重建一个
			//   juedou 视为事件的父链，光靠「在决斗里 + 有 partner」会让对手也能任意手牌当杀。
			//   判据用**角色对象身份**（initiator 指针），不可被复制/偷取技能伪造。
			if (!player.storage.yomi_ba_duijue_partner) return false;
			if (player !== player.storage.yomi_ba_duijue_initiator) return false;
			// 只在【决斗】结算中可用：向上找 useCard 事件且其牌名为 juedou
			let evt = event;
			while (evt) {
				if (evt.name === "useCard" && evt.card && get.name(evt.card) === "juedou") return true;
				evt = evt.parent;
			}
			return false;
		},
	},
	// 死决：若你处于「对决」状态下，你可以弃两张牌，以获得一个「霸」标记，视为你对对方使用一张【决斗】。
	//   你发动本技能后，只有再使用或打出三张牌后能再次发动本技能。
	yomi_ba_sijue: {
		enable: "phaseUse",
		position: "he",
		filterCard: true,
		selectCard: 2,
		prompt: "死决：弃两张牌，获得一个「霸」标记，视为你对对方使用一张【决斗】",
		filter(event, player) {
			return (
				!!player.storage.yomi_ba_duijue_partner &&
				player.storage.yomi_ba_duijue_partner.isIn() &&
				player.countCards("he") >= 2 &&
				!player.storage.yomi_ba_sijue_used
			);
		},
		async content(event, trigger, player) {
			const foe = player.storage.yomi_ba_duijue_partner;
			if (!foe || !foe.isIn()) return;
			player.addSkill("yomi_ba_ba");
			player.setMark("yomi_ba_ba", Math.min(5, player.countMark("yomi_ba_ba") + 1));
			player.storage.yomi_ba_baqi_gained = player.phaseNumber;
			player.storage.yomi_ba_sijue_used = true;
			player.storage.yomi_ba_sijue_cards = 0;
			await player.useCard({ name: "juedou" }, foe).set("addCount", false);
			game.log(player, "发动【死决】视为对", foe, "使用【决斗】");
		},
		ai: { order: 3, result: { player: 1 } },
		group: ["yomi_ba_sijue_watch"],
	},
	yomi_ba_sijue_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: ["useCard", "respond"] },
		filter(event, player) {
			return !!player.storage.yomi_ba_sijue_used;
		},
		async content(event, trigger, player) {
			player.storage.yomi_ba_sijue_cards = (player.storage.yomi_ba_sijue_cards || 0) + 1;
			if (player.storage.yomi_ba_sijue_cards >= 3) {
				delete player.storage.yomi_ba_sijue_used;
				delete player.storage.yomi_ba_sijue_cards;
				game.log(player, "的【死决】冷却结束（已再使用或打出三张牌）");
			}
		},
	},
	// 霸气：结束阶段，若本回合中你获得过「霸」标记，可以摸两张牌。
	//   你发动「对决」后你的下下下个回合开始时，你失去所有「霸」标记。那之后，重置该计数。
	yomi_ba_baqi: {
		audio: "2:ogg", // 2026-10-31：创作者补齐（哈哈！/说了没用！）
		trigger: { player: "phaseJieshu" },
		filter(event, player) {
			return player.storage.yomi_ba_baqi_gained === player.phaseNumber;
		},
		async content(event, trigger, player) {
			await player.draw(2);
			game.log(player, "发动【霸气】摸了两张牌");
		},
		ai: { check: () => true },
	},


	// ————————————————————————————————————————————————
	// 0039 莉音（hp 3，千禧年）—— 支援 / 姐头 / 碎甲 / 挪用
	// ————————————————————————————————————————————————
	// 支援：与既有 yomi_ba_zhiyuan ~ 4 卡面逐字相同 → 复用工厂
	...makeZhiyuan("yomi_ba_zhiyuan5"),
	// 碎甲：同上（工厂化后与 0023 亚子（礼服）共用实现）
	...makeSuijia("yomi_ba_suijia2"),
	// 姐头：出牌阶段限一次，你可以弃一张牌，以直到你的下个回合开始，复制场上一名其它角色的一个非限定技，
	//   你发动该技能时，视为是其发动的(由你操作)，该技能若需要弃牌，你可以令此弃牌量减少一张。
	//   你发动该技能并结算后，失去该技能。
	yomi_ba_jietou: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: false,
		selectCard: 0,
		// yomiJietouAi：主动技的 AI 由 ai.order（越大越优先）+ ai.result（收益估值）决定；
		// 不配的话 AI 基本不会主动发动，自动对局里就永远看不到复制技能的行为。
		ai: {
			order: 99, // [AB-001 第 1 方向已证否回滚] 100 → 99（2026-11-13，ΔE_AB=−0.046875）
			result: { player: 1 },
		},
		// yomiJietouV56（P2 修复 · 取消可回滚）：代价改由**引擎**在出牌链收（本行起覆盖上面的 filterCard:false/selectCard:0，
		//   对象字面量后写者生效）。好处：取消发生在 chooseToUse 阶段 → 根本不产生 useSkill →
		//   usable 计数不自增（content.ts:10963 只在真正 useSkill 时 +1）→ 未造成任何影响即可任意回滚。
		filterCard: () => true, // 必须是函数：布尔会被引擎当函数调用而崩（v24 教训）
		selectCard: 1,
		prompt: "姐头：弃一张牌，复制场上一名其它角色的一个非限定技（直到你的下个回合开始）",
		filter(event, player) {
			return (
				player.countCards("he") > 0 &&
				game.hasPlayer(cur => cur !== player && yomiJietouSkills(player, cur).length > 0)
			);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "姐头：选择要复制技能的角色",
					filterTarget: (card, p, target) => target !== p && yomiJietouSkills(p, target).length > 0,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			const list = yomiJietouSkills(player, target);
			if (false) { // yomiJietouV56：代价已改由**引擎**在出牌链收取（见 yomi_ba_jietou 的 filterCard/selectCard 声明）——此块停用，保留仅为历史可读
			// yomiJietouV56（P2 修复·卡面「你可以弃一张牌」）：本体必须真的收这张牌。
			//   v55 是 selectCard:0/filterCard:false → 免费发动（引擎按 0 张直接放行）。
			const yomiCost = await player
				.chooseToDiscard({ prompt: "姐头：弃一张牌以复制技能", position: "he", selectCard: 1 })
				.set("ai", () => true)
				.forResult();
			if (!yomiCost || !yomiCost.bool || !yomiCost.cards || !yomiCost.cards.length) return;
			game.log(player, "发动【姐头】弃置了一张牌");
			} // end if (false)：停用的内容侧代价块
			if (!list.length) return;
			const { control } = await player
				.chooseControl(list)
				.set("prompt", `姐头：复制${get.translation(target)}的哪个技能？`)
				.set("ai", () => list.find(id => !lib.skill[id].forced) || list[0])
				.forResult();
			const skill = control;
			if (!skill || !lib.skill[skill]) return;
			// 「直到你的下个回合开始」
			const copiedInfo = lib.skill[skill];
			if (copiedInfo && copiedInfo.viewAs) {
				// 视为技：壳跑不出正确语义（会把原主的手牌当牌用）→ 退化为「原样挂到你自己身上」
				player.addTempSkill(skill, { player: "phaseBegin" });
			} else if (copiedInfo && copiedInfo.enable) {
				// yomiJietouV29：enable 类不再用「按钮壳 + 切到原主 chooseToUse」（会撞 enable:phaseUse 的阶段判定 → 空按钮），
				//   改为：完整壳挂**莉音**，她自己在出牌阶段点它（按钮正常），代价在 content 里向原主收。
				game.broadcastAll((op, ow, id) => yomiJietouArm(op, ow, id), player, target, skill);
				const entryId2 = player.storage.yomi_ba_jietou_entry;
				if (entryId2) player.addTempSkill(entryId2, { player: "phaseBegin" });
			} else {
				// 触发类：装配一个**正常技能**壳（触发时机跟莉音、数据按原主），再挂到身上
				game.broadcastAll((op, ow, id) => yomiJietouArm(op, ow, id), player, target, skill);
				const shimId = player.storage.yomi_ba_jietou_shim;
				if (shimId) player.addTempSkill(shimId, { player: "phaseBegin" });
			}
			// ⚠️ 运行时 addSkill **不会**展开 `group`（引擎在包加载期处理 lib.skill[x].group）→
			//   手动把衍生载体一起挂上，否则复制到「带载体的技能」只会复制到半个
			//   （例：复制【唤星】却没有 `_huanxing_extra` ⇒ 永远只涨标记、不消耗）
			const subs = [];
			const info = lib.skill[skill];
			if (info && info.group) {
				for (const g of [].concat(info.group)) {
					if (typeof g === "string" && lib.skill[g]) {
						player.addTempSkill(g, { player: "phaseBegin" });
						subs.push(g);
					}
				}
			}
			player.storage.yomi_ba_jietou_subs = subs;
			player.storage.yomi_ba_jietou_copied = skill;
			player.addSkill("yomi_ba_jietou_watch");
			player.addSkill("yomi_ba_jietou_discount");
			game.log(player, `发动【姐头】复制了`, target, `的【${get.translation(skill)}】（视为其发动，由你操作）`);
		},
		ai: { order: 3, result: { player: 1 } },
	},
	// 复制的技能「发动一次并结算后」即失去
	yomi_ba_jietou_watch: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// ⚠️ 用户 2026-10-11 反馈「复制来的技能用一次不消失」：
		//   **触发技**不会产生 useSkill 事件 —— 它走的是 `game.createTrigger()` 建的事件
		//   （事件名就叫 `trigger`、带 `.skill`，见 game/index.js:5989），所以只听 useSkillAfter 会漏掉。
		//   这里把主动技 / 触发技 / 视为技（useCard / respond 通道）四条路径一起监听。
		trigger: { global: ["useSkillAfter", "triggerAfter", "useCardAfter", "respond"] }, // yomiJietouV56：主动技改由原主原生 useSkill 发动，事件落在**原主**身上，必须 global 才能摘壳
		filter(event, player) {
			const copied = player.storage.yomi_ba_jietou_copied;
			if (!copied) return false;
			// 复制来的技能跑在动态壳技能上，壳被触发同样算「发动了复制来的技能」
			const shim = player.storage.yomi_ba_jietou_shim;
			return event.skill === copied || (!!shim && event.skill === shim);
		},
		async content(event, trigger, player) {
			const copied = player.storage.yomi_ba_jietou_copied;
			const subs = player.storage.yomi_ba_jietou_subs || [];
			delete player.storage.yomi_ba_jietou_copied;
			delete player.storage.yomi_ba_jietou_subs;
			for (const g of subs) player.removeSkill(g);
			// v8：摘壳时顺手删掉运行时注册的键；v9：整段**幂等**（enable 路径下 watch 会先摘一次，
			//     随后按钮壳的 finally 还会再摘一次 → 第二次时库里已无该技能，必须安全跳过）
			// yomiJietouV15：统一走 yomiJietouLoseCopy（不再是旧的内联摘除 + delete lib.skill）
			yomiJietouLoseCopy(player);
			player.removeSkill(copied);
			player.removeSkill("yomi_ba_jietou_discount");
			delete player.storage.yomi_ba_jietou_shim;
			delete player.storage.yomi_ba_jietou_entry;
			game.log(player, "的【姐头】复制的技能已结算，失去该技能");
		},
	},
	// 复制来的技能「若需要弃牌，可以少弃一张」
	// v9 全局兜底：万一 game.swapPlayer 的还原被中途打断（例如莉音阵亡致技能内容被中止），
	//   每个角色阶段结束后检查一次：视角若仍停在非「切换前玩家」身上就还原。
	yomi_ba_jietou_viewguard: {
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		sub: true,
		trigger: { global: "phaseAfter" },
		filter() {
			return !!_status.yomiJietouSwapFrom && game.me !== _status.yomiJietouSwapFrom;
		},
		async content(event, trigger, player) {
			const from = _status.yomiJietouSwapFrom;
			delete _status.yomiJietouSwapFrom;
			if (lib.config.debug) console.error("[姐头] 兜底还原操作权 →", from && from.name);
			if (from && game.me !== from) game.swapPlayer(from);
		},
	},
	yomi_ba_jietou_discount: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		// chooseToDiscard 事件同样由引擎通用地 fire `<名>Begin`（gameEvent.ts:248-292）
		trigger: { global: "chooseToDiscardBegin" },
		filter(event, player) {
			const copied = player.storage.yomi_ba_jietou_copied;
			if (!copied) return false;
			// yomiJietouV56：主动技由原主原生发动 → 弃牌发生在**原主**身上，不能只认莉音
			const yomiDiscOwner = player.storage.yomi_ba_jietou_owner;
			if (event.player !== player && event.player !== yomiDiscOwner) return false;
			// 只作用于「复制来的那个技能」（含其 group 载体）内部发起的弃牌：父链上找带 .skill 的事件
			// yomiJietouV56：改为「入口询问 + 标记」判定 —— 父链启发式对 **content 内部**的弃牌
			//   （如【星坠】的 chooseToDiscard）实测没命中，导致「减一张」不生效（实机 2026-10-11）。
			if (player.storage.yomi_ba_jietou_discount_want && (!yomiDiscOwner || event.player === yomiDiscOwner)) return true;
			const ids = [copied].concat(player.storage.yomi_ba_jietou_subs || [], [player.storage.yomi_ba_jietou_shim, player.storage.yomi_ba_jietou_entry].filter(Boolean)); // yomiJietouV56：主动技走壳 id 的 useSkill 事件，父链上也要能命中
			let evt = event;
			while (evt) {
				if (ids.includes(evt.skill)) return true;
				evt = evt.parent;
			}
			return false;
		},
		async content(event, trigger, player) {
			const sc = trigger.selectCard;
			if (lib.config.debug) console.error("[姐头·诊断] 折扣载体命中：selectCard=", JSON.stringify(sc));
			if (typeof sc === "number") {
				trigger.selectCard = Math.max(0, sc - 1);
			} else if (Array.isArray(sc) && sc.length === 2) {
				trigger.selectCard = [Math.max(0, sc[0] - 1), Math.max(0, sc[1] - 1)];
			}
			player.storage.yomi_ba_jietou_discount_want = false; // yomiJietouV56：一次发动只减一次
			game.log(player, "的【姐头】令该技能弃牌量减少一张");
		},
	},
	// 挪用：每回合一次，当前回合角色将于摸牌阶段外摸牌时，你可以改为令其摸一张牌，你摸剩下的牌。
	yomi_ba_nuoyong: {
		trigger: { global: "drawBegin" },
		filter(event, player) {
			if (!event.player || event.player === player) return false;
			if (typeof event.num !== "number" || event.num < 2) return false;
			// 摸牌阶段内不算（父链上会有 phaseDraw）
			if (event.getParent("phaseDraw")) return false;
			// 「当前回合角色」才会被挪用
			if (_status.currentPhase && event.player !== _status.currentPhase) return false;
			return !player.storage.yomi_ba_nuoyong_used;
		},
		async content(event, trigger, player) {
			const actor = trigger.player;
			const num = trigger.num;
			player.storage.yomi_ba_nuoyong_used = true;
			trigger.num = 1;
			// 自己的这次摸牌不会回头触发本技能（filter 要求 event.player !== player）
			await player.draw(num - 1);
			game.log(player, `发动【挪用】：改为令`, actor, `摸一张，自己摸剩下的 ${num - 1} 张`);
		},
		ai: {
			check(event, player) {
				return get.attitude(player, event.player) < 0;
			},
		},
		group: ["yomi_ba_nuoyong_reset"],
	},
	yomi_ba_nuoyong_reset: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return !!player.storage.yomi_ba_nuoyong_used;
		},
		async content(event, trigger, player) {
			delete player.storage.yomi_ba_nuoyong_used;
		},
	},

	// ————————————————————————————————————————————————
	// 0040 莉音（临战）（hp 3，千禧年）—— 暴击 / 电杀 / 操控
	// ————————————————————————————————————————————————
	// 暴击：锁定技，你将要造成伤害时进行一次判定，若结果为黑桃，此伤害增加一倍。
	yomi_ba_baoji3: {
		forced: true,
		locked: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return event.num > 0;
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.suit(card) === "spade" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num *= 2;
			game.log(player, "的【暴击】判定为黑桃，伤害翻倍");
		},
	},
	// 电杀：出牌阶段限一次，弃两张牌，以视为你对一名其它角色使用一张无次数距离限制、伤害+1的雷【杀】。
	yomi_ba_diansha: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		prompt: "电杀：弃两张牌，视为对一名其它角色使用一张无次数距离限制、伤害+1的雷【杀】",
		filter(event, player) {
			return player.countCards("he") >= 2 && game.hasPlayer(cur => cur !== player);
		},
		async content(event, trigger, player) {
			const { targets } = await player
				.chooseTarget({
					prompt: "电杀：选择目标",
					filterTarget: (card, p, target) => target !== p,
					selectTarget: 1,
					ai: aiEnemy(player),
				})
				.forResult();
			if (!targets || !targets.length) return;
			const target = targets[0];
			// 「伤害+1的雷【杀】」→ 旗标 + 载体在 damageBegin3 加 1
			player.storage.yomi_ba_diansha_power = true;
			try {
				await player.useCard({ name: "sha", nature: "thunder" }, target).set("addCount", false);
			} finally {
				delete player.storage.yomi_ba_diansha_power;
			}
			game.log(player, "发动【电杀】对", target, "使用了一张伤害+1的雷【杀】");
		},
		ai: { order: 3, result: { player: 1 } },
		group: ["yomi_ba_diansha_power"],
	},
	yomi_ba_diansha_power: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { source: "damageBegin3" },
		filter(event, player) {
			return !!player.storage.yomi_ba_diansha_power && event.num > 0;
		},
		async content(event, trigger, player) {
			trigger.num++;
			game.log(player, "的【电杀】令此伤害+1");
		},
	},
	// 操控：每回合每种牌名限一次，你可以将任意基本牌当作任意基本牌使用或打出。
	yomi_ba_caokong: {
		enable: ["chooseToUse", "chooseToRespond"],
		filter(event, player) {
			if (!player.countCards("h")) return false;
			const cards = player.getCards("h");
			return YOMI_CAOKONG_NAMES.some(name => {
				if (yomiCaokongUsed(player, name)) return false;
				return event.filterCard(get.autoViewAs({ name }, cards), player, event);
			});
		},
		chooseButton: {
			dialog(event, player) {
				const list = [];
				for (const name of YOMI_CAOKONG_NAMES) {
					if (yomiCaokongUsed(player, name)) continue;
					list.push(["基本牌", "", name]);
				}
				return ui.create.dialog("操控：将一张手牌当作任意基本牌使用或打出", [list, "vcard"]);
			},
			filter(button, player) {
				const evt = _status.event.getParent();
				return evt.filterCard(get.autoViewAs({ name: button.link[2] }, player.getCards("h")), player, evt);
			},
			check(button) {
				const player = _status.event.player;
				return player.getUseValue(get.autoViewAs({ name: button.link[2] }, player.getCards("h")), null, true);
			},
			backup(links, player) {
				const name = links[0][2];
				// 选定牌名即视为本回合已用过该牌名
				yomiCaokongMark(player, name);
				return {
					filterCard: () => true,
					selectCard: 1,
					position: "h",
					viewAs: { name },
					prompt: `操控：将一张手牌当作【${get.translation(name)}】使用或打出`,
				};
			},
		},
		// ★ 2026-11-12 补 ai（AI 切片首秀发现）：本技能原先没有顶层 `ai`。
		//   引擎铁证：player.js:5873-5874 响应类 chooseToUse 未指定 ai1 时默认 get.cacheOrder
		//   → get/index.js:6797 order() → 无 ai.order 且无 ai.basic.order 时 **return -1**（:6810-6812）
		//   ⇒ AI 永不主动选择它。同包兄弟 yomi_ba_diansha(:6107) / yomi_ba_guangpao 均有 ai，唯本技漏。
		//   只补 order / result，不动 filter / chooseButton / backup / content / enable。
		//   注：chooseToRespond（如出【闪】）走另一条路径，不受 order 影响。
		ai: { order: 3, result: { player: 1 } },
		group: ["yomi_ba_caokong_reset"],
	},
	yomi_ba_caokong_reset: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: "phaseBegin" },
		filter(event, player) {
			return !!player.storage.yomi_ba_caokong_names;
		},
		async content(event, trigger, player) {
			delete player.storage.yomi_ba_caokong_names;
		},
	},

	// ————————————————————————————————————————————————
	// 0041 妮露（邦尼）（hp 4，千禧年）—— 隐藏 / 别看 / 别动
	// ————————————————————————————————————————————————
	// 隐藏：与 0037 妮露逐字相同 → 工厂
	...makeYincang("yomi_ba_yincang2"),
	// 别看：锁定技，你即将受到伤害时，可以进行一次判定，若结果为红色，防止此伤害。
	yomi_ba_biekan: {
		// 2026-10-10 用户指示：去掉「锁定技」→ 改为**可选发动**（外层引擎会问「是否发动」）
		trigger: { player: "damageBegin3" },
		filter(event, player) {
			return event.num > 0;
		},
		// 可选触发技的 AI 只认**顶层 check**（写进 ai.check 是死代码）
		//   用户口径：AI 一般情况下必定发动
		check(event, player) {
			return true;
		},
		async content(event, trigger, player) {
			const { bool } = await player.judge(card => (get.color(card) === "red" ? 1 : 0)).forResult();
			if (!bool) return;
			trigger.num = 0;
			game.log(player, "的【别看】判定为红色，防止了此伤害");
		},
	},
	// 别动：出牌阶段限一次，你可以弃两张牌，以和上家或下家交换位次，获得一点护甲值。
	//   你可以令现在的上家和下家中的任意名角色需打出一张【闪】，否则流失一点体力。
	//   那之后，直到你的下个出牌阶段开始，只要你存活，它们使用伤害牌时必须尽可能包括你为目标。
	yomi_ba_biedong: {
		enable: "phaseUse",
		usable: 1,
		position: "he",
		filterCard: true,
		selectCard: 2,
		prompt: "别动：弃两张牌，与上家或下家交换位次，获得一点护甲值",
		filter(event, player) {
			return player.countCards("he") >= 2 && !!player.getNext();
		},
		async content(event, trigger, player) {
			const prev = player.getPrevious();
			const next = player.getNext();
			const options = [];
			if (prev && prev !== player) options.push({ key: "prev", player: prev, label: `上家：${get.translation(prev)}` });
			if (next && next !== player && next !== prev) {
				options.push({ key: "next", player: next, label: `下家：${get.translation(next)}` });
			}
			if (!options.length) return;
			const { control } = await player
				.chooseControl(options.map(o => o.key))
				.set("choiceList", options.map(o => o.label))
				.set("prompt", "别动：选择要与谁交换位次")
				.forResult();
			const chosen = options.find(o => o.key === control) || options[0];
			const other = chosen.player;
			if (!other || other === player || !other.isIn()) return;
			// ① 交换位次（本项目既定写法：broadcastAll 里串 game.swapSeat）
			game.broadcastAll((a, b) => {
				game.swapSeat(a, b, false);
			}, player, other);
			game.log(player, "与", other, "交换了位次");
			// ② 获得一点护甲值
			await player.changeHujia(1);
			// ③ 现在的上家与下家中的任意名角色，需打出一张【闪】，否则流失 1 点体力
			const now = [player.getPrevious(), player.getNext()].filter((cur, i, arr) => {
				return cur && cur !== player && arr.indexOf(cur) === i;
			});
			let forced = [];
			if (now.length) {
				const { targets } = await player
					.chooseTarget({
						prompt: "别动：令现在的上家/下家中的任意名角色打出一张【闪】，否则流失 1 点体力",
						filterTarget: (card, p, target) => now.includes(target),
						selectTarget: [0, now.length],
						ai: target => (target.countCards("h") ? -1 : 1) * (1 - get.attitude(player, target)),
					})
					.forResult();
				forced = targets || [];
				for (const target of forced) {
					const { bool } = await target
						.chooseToRespond("别动：请打出一张【闪】，否则流失 1 点体力", { name: "shan" })
						// 【2026-11-02 修·避坑】同「群盾」：字符串事件缺 `filterTarget`，官方 filter 会直接调用 ⇒ 兜底
						.set("filterTarget", () => true)
						.forResult();
					if (!bool) {
						await target.loseHp(1);
						game.log(target, "未打出【闪】，流失 1 点体力");
					}
				}
			}
			// ④ 那之后：直到你的下个出牌阶段开始，只要你存活，它们使用伤害牌时必须尽可能包括你为目标
			const watch = now.slice();
			if (!watch.length) return;
			player.storage.yomi_ba_biedong_targets = watch;
			player.addSkill("yomi_ba_biedong_force");
			game.log(player, `的【别动】：`, watch, "本回合内使用伤害牌必须尽可能包括你为目标");
		},
		ai: { order: 3, result: { player: 1 } },
		group: ["yomi_ba_biedong_reset"],
	},
	yomi_ba_biedong_force: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { global: "useCard" },
		filter(event, player) {
			const list = player.storage.yomi_ba_biedong_targets;
			if (!list || !list.length || !player.isAlive()) return false;
			if (event.respondTo) return false;
			if (!event.player || !list.includes(event.player)) return false;
			if (!event.card || !get.tag(event.card, "damage")) return false;
			if ((event.targets || []).includes(player)) return false;
			return lib.filter.targetEnabled(event.card, event.player, player);
		},
		async content(event, trigger, player) {
			trigger.targets.add(player);
			game.log(player, "的【别动】令", trigger.player, "必须将", player, "包含为目标");
		},
	},
	yomi_ba_biedong_reset: {
		sub: true,
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		trigger: { player: "phaseUseBegin" },
		filter(event, player) {
			return !!player.storage.yomi_ba_biedong_targets;
		},
		async content(event, trigger, player) {
			delete player.storage.yomi_ba_biedong_targets;
			player.removeSkill("yomi_ba_biedong_force");
			game.log(player, "的【别动】效果结束（你的出牌阶段开始）");
		},
	},

};

Object.assign(skills, skillsBatch03);

// 批次 04（2026-10-18）：未花【前排】语音已到位（yomi_ba_qianpai41/42.ogg）
//   → 补回工厂继承的 audio 字段（之前为了避开 404 而摘掉的）
if (skills.yomi_ba_qianpai4) skills.yomi_ba_qianpai4.audio = "2:ogg";

// ================================================================
// 批次 04：受伤语音「分两组」的武将（用户 2026-10-18 特殊要求）
//   · 白子（恐怖）：
//       已处于「濒死态」时再受伤/失去体力 → 播 A 组（1 条「（濒死）」）
//       否则                              → 播 B 组（其余 3 条）
//   命名：<id>_hurt_a<n>.<ext> / <id>_hurt_b<n>.<ext>
//
//   ★ 为何在 Begin 时快照，而不是直接在 End 判：
//       到 damageEnd 时引擎**已扣完体力**，读 hp 无法区分
//       「本来就在濒死」与「这一击才打进濒死」——用户要的是前者。
//   ★ 「濒死态」定义：已在濒死事件中（isDying），或体力已被打到 ≤0 仍存活
//       （她 hp=3；【整机】会把体力钳在 0 不死 → 该状态确实会出现）
//   ★ 摩拉克斯的同类需求写在**原神包**的 skill.js 里：
//       技能归属该包；写在 BA 里会跨包重名、被静默覆盖。
// ================================================================
const HURT_SPLIT_TABLE = {
	yomi_ba_shiroko_terror: {
		ext: "ogg",
		a: 1, // （濒死）那条
		b: 3, // 其余三条
		pre(event, trigger, player) {
			// 受伤/失去体力**之前**是否已在濒死态
			return player.isDying() || player.hp <= 0;
		},
		pick(event, trigger, player, cid) {
			return player.storage[`${cid}_hurt_dying`] ? "a" : "b";
		},
	},
};

for (const cid of Object.keys(HURT_SPLIT_TABLE)) {
	const v = HURT_SPLIT_TABLE[cid];
	const name = `${cid}_hurt`;
	const ends = ["damageEnd", "loseHpEnd"];
	// 需要预判的（如「濒死后再受伤」）额外挂 Begin 时机做快照。
	// damageBegin1 是引擎确实会派发的时机（content.ts:12047）；
	// 不带数字的 damageBegin 在本仓库里没有派发点，不要用。
	const begins = v.pre ? ["damageBegin1", "loseHpBegin"] : [];
	skills[name] = {
		charlotte: true,
		silent: true,
		forced: true,
		popup: false,
		nopop: true,
		sub: true,
		// audio 不写：两组条数不同、且要自定义选组（写了引擎会再随机播一条 → 双播）
		audioNoText: true,
		trigger: { player: begins.concat(ends) },
		async content(event, trigger, player) {
			const tn = (event && event.triggername) || ""; // 2026-10-25 修：钩子名只在 event.triggername；trigger.name 是基事件名（damage/loseHp），/Begin/ 恒假
			// ① Begin：快照「本次结算**之前**是否已在濒死态」
			if (v.pre && /Begin/.test(tn)) {
				player.storage[`${cid}_hurt_dying`] = v.pre(event, trigger, player);
				return;
			}
			// ② End：按快照选组发声
			const grp = v.pick(event, trigger, player, cid);
			if (!grp) return;
			// 节流：同一瞬间多段结算不叠播（与其余载体一致）
			const _cd = `${cid}_hurt_at`;
			const _now = Date.now();
			if (_now - (player.storage[_cd] || 0) < 800) return;
			player.storage[_cd] = _now;
			if (!lib.config.background_speak) return;
			const n = grp === "a" ? v.a : v.b;
			const idx = Array.from({ length: n }, (_, i) => i + 1).randomGet();
			game.playAudio("skill", `${cid}_hurt_${grp}${idx}.${v.ext}`);
		},
	};
}

// ★ 注意：本表必须放在文件**最末尾**（所有 Object.assign(skills, skillsBatchXX) 之后）。
//   放在前面的话，batch03/04 的技能此刻还不存在，`if (skill)` 会静默跳过、音频字段写不上。
// ================================================================
// 批次 04 技能语音（2026-10-18 用户放好音频）
//   条数 = audio/skill/ 下实际存在的 <技能id>1..N.ogg 连续文件数
//   注意：id 本身以数字结尾的（yincang2 / huanxing2 / huazhan2 …）
//         它们的文件是 <id>1.ogg、<id>2.ogg（例 yomi_ba_huanxing21.ogg = huanxing2 的第 1 条），
//         所以这里的条数必须按**去掉自身编号后的连续数**算，不能按文件名总数。
// ================================================================
const SKILL_VOICE_BATCH04 = {
	tuxi: 2,
	geimu: 2,
	yincang: 2,
	duijue: 4,
	wuxu: 2,
	sijue: 3,
	biedong: 4,
	biekan: 2,
	yincang2: 2,
	huanxing: 2,
	bibao: 1,
	xingzhui: 2,
	huanxing2: 2,
	bibao2: 2,
	xingzhui2: 2,
	xingyi: 3,
	qiangjie: 2,
	jiuji: 2,
	zhaoji: 5,
	zhengji: 4,
	paohuo: 4,
	dadiao: 2,
	kaidiao: 2,
	liandiao: 2,
	dongyin: 3,
	huanlu: 2,
	huazhan: 3,
	huaxue: 2,
	xuji: 2,
	qingre: 2,
	huazhan2: 4,
	jietou: 3,
	nuoyong: 2,
	suijia2: 2,
	caokong: 3,
	baoji3: 2,
	diansha: 2,
};
for (const key of Object.keys(SKILL_VOICE_BATCH04)) {
	const skill = skills[`yomi_ba_${key}`];
	if (skill) skill.audio = `${SKILL_VOICE_BATCH04[key]}:ogg`;
}


export default skills;