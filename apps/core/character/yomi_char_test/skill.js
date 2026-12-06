import { lib, game, ui, get, ai, _status } from "noname";

/**
 * 自制武将包「测试」（包名 yomi_char_test）—— 测试专用武将
 *   - 测试专员一（神/10）：看破、调度、无限 + 测试工具（授牌 / 挂应对 / 指挥 / 伤害）
 *
 * 通用约定：
 * 1. 【命名规范】开发者代号 yomi —— 包内一切自定义命名实体一律加 `yomi_` 前缀
 *    （技能 id、子技能 id、标记名、player.storage 键、音频文件名）。
 *    否则会与本体或其他扩展重名被**静默覆盖**（曾踩坑：wushen / tianxing / shenyan）。
 *    新增前先查：D:\Documents\dsh-YMCG003.online-agent\名称登记表.md
 * 2. 【翻译】每个技能（含 sub 子技能）都要在 translate.js 里给中文名，否则弹窗会显示英文 id。
 * 3. 子技能一律 `sub: true`（隐藏）；不想被「获得技能」类效果看到的用 `charlotte: true`。
 * 4. 必发/锁定效果必须写 `forced: true`，否则引擎会弹「是否发动」确认框。
 * 5. 【重要】判断 useCard 的牌不要用 `get.itemtype(card) === "card"`：
 *    引擎会把 event.card 由实体牌转为虚拟牌，该判断恒为假导致技能不触发。
 * 6. 测试工具技能不限次数（不写 usable），用于把对局快速摆到指定局面。
 * 7. 跨包依赖：`测试·挂应对` 依赖卡包 `yomi_pack_reactive` 暴露的 `lib.yomiRespond`。
 */

/** @type { importCharacterConfig["skill"] } */
const skills = {
	// ================================================================
	// 测试专员一（测试专用武将）
	// ================================================================

	// 看破：锁定技，所有其他角色的手牌对你明示。
	// 实现参照本体「捷悟」（character/clan/skill.js:3178-3280 的 clanjiewu / clanjiewu_view）：
	//   给**其他角色**逐个挂上 `yomi_ceshi_kanpo_view` 技能并 `markSkill` 点亮 ——
	//   该技能的 `intro.mark` 会把「该角色自己的手牌」画进技能标记的弹窗里，
	//   而技能标记是全桌可见的，于是这些手牌对你（以及所有人）就"明示"了。
	yomi_ceshi_kanpo: {
		forced: true,
		locked: true,
		charlotte: true,
		// ★ 2026-10-04 修正：不再在**每个角色**的回合开始都重挂一次（那会在你回合开始弹出「看破」之类
		//   无用提示），改为「游戏开始 + 自己回合开始」；同时关掉 popup / 置 silent，避免弹无用提示。
		popup: false,
		silent: true,
		trigger: { global: ["gameStart", "phaseBegin"] },
		filter(event, player, triggername) {
			// ★ 2026-10-08 实测确证：改用**第三参** triggername（规范第 2 条）。
			//   探针输出（见 _yomi_errors.log）：
			//     event.name=game    triggername=gameStart
			//     event.name=phase   triggername=phaseBegin
			//   → filter 第一参是「源事件」：gameStart 的源事件是 game 事件的 content（name 为 "game"）、
			//     phaseBegin 的源事件 name 为 "phase"。所以原来 `event.name === "gameStart"` **恒假**，
			//     开局那次「看破」从未生效（只有自己回合那半条在工作）。
			return triggername === "gameStart" || event.player === player;
		},
		async content(event, trigger, player) {
			for (const target of game.filterPlayer(current => current !== player)) {
				target.addSkill("yomi_ceshi_kanpo_view");
				target.markSkill("yomi_ceshi_kanpo_view", null, null, true);
			}
		},
	},

	// 看破的显示载体（挂在**其他角色**身上，展示他们自己的手牌）
	yomi_ceshi_kanpo_view: {
		charlotte: true,
		intro: {
			markcount: (content, player) => player.countCards("h").toString(),
			mark(dialog, content, player) {
				const hs = player.getCards("h");
				if (hs.length) {
					dialog.addSmall(hs);
				} else {
					dialog.addText("没有手牌");
				}
			},
		},
	},

	// 调度：出牌阶段，**无限次数**，从牌堆 / 弃牌堆 / 其他角色区域内选一张牌置入你的手牌。
	yomi_ceshi_diaodu: {
		enable: "phaseUse",
		// 不写 usable = 不限次数
		filter(event, player) {
			// ★ 测试工具**只给玩家手动用**：AI 掌管该角色时直接不给发动。
			//   否则 AI 会把「调度」当成无限取牌技，循环拿【无中生有】反复打出，
			//   配合【限一锁鸟】摸不了牌 → 无限空转，表现为「卡死」。
			return player.isMine();
		},
		async content(event, trigger, player) {
			// ── 第一步：选择要取牌的**区域**（该区域没有牌时，不出现这个选项）──
			const choices = [];
			if (ui.cardPile.childNodes.length) {
				choices.push("牌堆");
			}
			if (ui.discardPile.childNodes.length) {
				choices.push("弃牌堆");
			}
			if (game.hasPlayer(current => current !== player && current.getCards("hej").length)) {
				choices.push("其他角色区域");
			}
			if (!choices.length) {
				return;
			}
			const first = await player
				.chooseControl(choices)
				.set("prompt", "调度：选择要取牌的区域")
				.set("ai", () => "牌堆")
				.forResult();
			const choice = first.control;
			// ── 第二步：在你选择的区域里挑一张牌 ──
			const cards = [];
			if (choice === "牌堆") {
				// 牌堆：全部（测试武将，不做张数限制）
				cards.addArray(Array.from(ui.cardPile.childNodes));
			} else if (choice === "弃牌堆") {
				cards.addArray(Array.from(ui.discardPile.childNodes));
			} else {
				// 其他角色区域：所有其他角色的手牌 / 装备区 / 判定区
				for (const target of game.filterPlayer(current => current !== player)) {
					cards.addArray(target.getCards("hej"));
				}
			}
			if (!cards.length) {
				return;
			}
			// ★ chooseButton 的第二个参数必须是**纯牌数组**（本体实例：character/sp/skill.js:31650 的「印卡」）。
			//   ⚠️ 踩坑记录（两次都报「button不合法」，library/element/button.js:51）：
			//     ① 把「一组牌」当作单个按钮 item 传；② 把「[[文本, 牌组], ...]」整体当第二个参数传。
			// ★ 牌多时同样难找 → 挂一个搜索框（与武将选择器同款做法：ui/create/index.js:1722-1838）。
			//   引擎的 chooseButton 本身**没有**搜索能力，搜索框只在 characterDialog 里；
			//   所以这里自己建 dialog + 自己插 Searcher，再 .set("dialog", ...) 交给 chooseButton。
			const dialog = ui.create.dialog("调度：选择一张牌置入你的手牌", "hidden");
			dialog.add(cards);
			yomiCeshiAttachCardSearcher(dialog);
			const second = await player
				.chooseButton(true)
				.set("dialog", dialog)
				// ⚠️ 同上：不置 closeDialog 会让选牌框残留在 ui.dialog，之后每次操作闪一下
				.set("closeDialog", true)
				.set("selectButton", 1)
				.set("filterButton", button => cards.includes(button.link))
				.set("ai", button => 1 + get.value(button.link))
				.forResult();
			try {
				dialog.close();
			} catch (e) {
				/* 已关闭则忽略 */
			}
			if (!second.bool || !second.links || !second.links.length) {
				return;
			}
			const card = second.links[0];
			await player.gain(card, "gain2");
			game.log(player, "调用了", card);
		},
		ai: {
			order: 10,
			result: {
				player: 1,
			},
		},
	},

	// 无限：锁定技，你没有手牌上限。
	// 实现：用引擎的「手牌上限修正」钩子 mod.maxHandcard 返回一个很大的值（本体先例：
	//   character/offline/skill/offline_yongjian.js:444 的 `maxHandcard: () => 1`）。
	//   这里取 99 —— 对测试而言与「无限」等价，同时避免界面显示 `Infinity` 之类的异常值。
	yomi_ceshi_wuxian: {
		forced: true,
		locked: true,
		mod: {
			maxHandcard(player, num) {
				return 99;
			},
		},
	},

	// ================================================================
	// 测试工具（测试专员一专用 · v0.28）：把对局快速摆到指定局面
	//   目的是让「应对 / 奥秘 / 濒死 / AI 使用指定牌」这些回归场景 2 次点击即可复现，
	//   从而不再靠运气或联机双开。不限次数（不写 usable）。
	// ================================================================

	// 测试·授牌：把你的一张牌（手牌/装备）直接交给任意角色（**含对手**）
	yomi_ceshi_shoupai: {
		enable: "phaseUse",
		filter(event, player) {
			return player.countCards("he") > 0 && game.hasPlayer(current => current !== player);
		},
		async content(event, trigger, player) {
			const t = await player
				.chooseTarget({
					prompt: "测试·授牌：选择牌要交给谁",
					filterTarget: (card, p, t) => t !== p,
					selectTarget: 1,
				})
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) {
				return;
			}
			const target = t.targets[0];
			const c = await player
				.chooseCard({ prompt: "测试·授牌：选择要交出的牌", position: "he", selectCard: 1 })
				.forResult();
			if (!c.bool || !c.cards || !c.cards.length) {
				return;
			}
			await player.give(c.cards, target);
			game.log(player, "【测试·授牌】把", c.cards, "交给了", target);
		},
		ai: { order: 0, result: { player: 0 } },
	},

	// 测试·挂应对：从牌堆/弃牌堆/场上挑一张「应对牌」，直接令任意角色暗置（绕过其 AI 决策）
	yomi_ceshi_gua: {
		enable: "phaseUse",
		filter(event, player) {
			return game.hasPlayer(current => current !== player);
		},
		async content(event, trigger, player) {
			const api = lib.yomiRespond;
			if (!api) {
				game.log(player, "【测试·挂应对】未能执行：游戏内未加载 yomi_pack_reactive（应对/奥秘包）");
				return;
			}
			const t = await player
				.chooseTarget({
					prompt: "测试·挂应对：选择要挂上应对牌的角色",
					// ★ v0.30：允许选自己（测试时需要给「自己」挂应对，例如验证自身镜像场景）
					filterTarget: () => true,
					selectTarget: 1,
				})
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) {
				return;
			}
			const target = t.targets[0];
			if ((target.storage.yomi_respond_cards || []).length) {
				game.log(player, "【测试·挂应对】", target, "已经挂了一张应对牌，先等它结算或刷新重开");
				return;
			}
			// 收集所有可见区域的牌（牌堆 / 弃牌堆 / 各角色的手牌、装备、判定区）
			const pool = [];
			pool.addArray(Array.from(ui.cardPile.childNodes));
			pool.addArray(Array.from(ui.discardPile.childNodes));
			for (const cur of game.filterPlayer()) {
				pool.addArray(cur.getCards("hej"));
			}
			const respondCards = pool.filter(card => api.isRespondCard(card));
			if (!respondCards.length) {
				game.log(player, "【测试·挂应对】牌堆/弃牌堆/场上没有可用的应对牌");
				return;
			}
			// ⚠ chooseButton 第二个参数必须是**纯牌数组**（踩过两次：传一组牌 / 传 [[文本,牌组],…] 都会报 button 不合法）
			const b = await player.chooseButton(["测试·挂应对：选择一张应对牌", respondCards], true).forResult();
			if (!b.bool || !b.links || !b.links.length) {
				return;
			}
			const card = b.links[0];
			if (get.owner(card) !== target) {
				await target.gain(card, "gain2");
			}
			// 登记 + 移入特殊区（与正常暗置完全同款）
			api.register(target, card);
			await target.lose(card, ui.special);
			game.log(player, "【测试·挂应对】令", target, "暗置了", card);
		},
		ai: { order: 0, result: { player: 0 } },
	},

	// 测试·指挥：令任意角色立即对任意角色使用一张你指定牌名的牌
	yomi_ceshi_zhihui: {
		enable: "phaseUse",
		filter(event, player) {
			// 测试工具只给玩家手动用：AI 掌管该角色时不给发动
			return player.isMine();
		},
		async content(event, trigger, player) {
			const t1 = await player
				.chooseTarget({ prompt: "测试·指挥：选择要指使的角色", filterTarget: () => true, selectTarget: 1 })
				.forResult();
			if (!t1.bool || !t1.targets || !t1.targets.length) {
				return;
			}
			const actor = t1.targets[0];
			const list = lib.inpile.filter(name => lib.card[name]);
			const b = await player.chooseButton(["测试·指挥：选择要令其使用的牌名", [list, "vcard"]], true).forResult();
			if (!b.bool || !b.links || !b.links.length) {
				return;
			}
			// ★ 修正（v0.28.2）：`chooseButton` 的 "vcard" 按钮，其 `link` 是**数组** `[类型, 花色, 牌名]`
			//   （本体写法：`button.link[2]`，见 character/onlyOL/skill.js:9206）。
			//   之前当成字符串 → `get.translation` 显示成「锦囊、顺手牵羊」，塞进 `useCard` 后
			//   `get.info` 取不到 → `player.js:7730 info.changeTarget` 报错（已踩两次）。
			const link = b.links[0];
			let name;
			if (Array.isArray(link)) {
				name = link[2];
			} else if (typeof link === "string") {
				name = link;
			} else if (link && typeof link === "object") {
				name = link.name;
			}
			if (typeof name !== "string" || !lib.card[name]) {
				game.log(player, "【测试·指挥】未能解析牌名：", name, "（原始 link：）", link);
				return;
			}
			// ★ 2026-10-08：应对/奥秘牌**不能直接使用**（卡面 enable:false、content 是空占位），
			//   用 useCard 强制使用等于「什么都没发生」（用户实机反馈「让其他角色使用应对牌失败了」）。
			//   测试时真正想要的是「让某人暗置这张应对」→ 直接走暗置流程（与「测试·挂应对」同款）。
			if (lib.card[name].yomi_respond) {
				const api = lib.yomiRespond;
				if (!api) {
					game.log(player, "【测试·指挥】无法暗置应对牌：本局未加载 yomi_pack_reactive（应对/奥秘包）");
					return;
				}
				if ((actor.storage.yomi_respond_cards || []).length) {
					game.log(player, "【测试·指挥】", actor, "已经挂了一张应对牌，先等它结算或刷新重开");
					return;
				}
				const rcard = game.createCard(name);
				if (get.owner(rcard) !== actor) {
					await actor.gain(rcard, "gain2");
				}
				api.register(actor, rcard);
				await actor.lose(rcard, ui.special);
				game.log(player, "【测试·指挥】令", actor, "暗置了", rcard);
				return;
			}
			if (lib.card[name].yomi_aomi) {
				// ★ 2026-10-08：与应对同理 —— 奥秘牌 enable:false、content 为空占位，不能"使用"，
				//   测试要的是「让某人暗置这张奥秘」→ 直接走暗置流程（与 yomi_aomi_use 的正式流程一致）。
				const aomi = lib.yomiAomi;
				if (!aomi) {
					game.log(player, "【测试·指挥】无法暗置奥秘牌：本局未加载 yomi_pack_reactive（应对/奥秘包）");
					return;
				}
				const acard = game.createCard(name);
				if (get.owner(acard) !== actor) {
					await actor.gain(acard, "gain2");
				}
				aomi.register(actor, acard);
				await actor.lose(acard, ui.special);
				game.log(player, "【测试·指挥】令", actor, "暗置了奥秘", acard);
				return;
			}
			const t2 = await player
				.chooseTarget({
					prompt: `测试·指挥：选择【${get.translation(name)}】的目标`,
					filterTarget: () => true,
					selectTarget: 1,
				})
				.forResult();
			if (!t2.bool || !t2.targets || !t2.targets.length) {
				return;
			}
			const target = t2.targets[0];
			game.log(player, "【测试·指挥】令", actor, "对", target, "使用了", get.translation(name));
			await actor.useCard({ name }, target).set("addCount", false);
		},
		ai: { order: 0, result: { player: 0 } },
	},

	// 测试·伤害：对任意角色造成 1/2/3 点伤害，或直接令其进入濒死
	yomi_ceshi_shanghai: {
		enable: "phaseUse",
		filter(event, player) {
			// 测试工具只给玩家手动用：AI 掌管该角色时不给发动
			return player.isMine();
		},
		async content(event, trigger, player) {
			const t = await player
				.chooseTarget({ prompt: "测试·伤害：选择目标", filterTarget: () => true, selectTarget: 1 })
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) {
				return;
			}
			const target = t.targets[0];
			const c = await player
				.chooseControl(["1点伤害", "2点伤害", "3点伤害", "令其濒死"])
				.set("prompt", "测试·伤害：选择效果")
				.set("ai", () => "1点伤害")
				.forResult();
			const choice = c.control;
			game.log(player, "【测试·伤害】对", target, "执行：", choice);
			if (choice === "令其濒死") {
				// 造成等同于其当前体力的伤害 → 体力归 0 → 进入濒死
				await target.damage(Math.max(1, target.hp), player);
			} else {
				await target.damage(parseInt(choice), player);
			}
		},
		ai: { order: 0, result: { player: 0 } },
	},
	// ================================================================
	// 测试工具 v0.29：场面控制（换将 / 挂技能）
	//   目的：测试时无法摆出「目标武将 + 恰好带某个技能的陪练 AI」这种组合，
	//   用这两个技能可以任意指定场上每个角色是谁、身上挂着什么技能。
	//   不限次数（不写 usable）。
	// ================================================================

	// 测试·换将：把任意角色换成任意武将（引擎原生 player.changeCharacter）。
	//   设计确认（用户 2026-10-19）：
	//     ① 体力上限按新武将卡重置，当前体力钳制到 [1, maxHp]；
	//     ② 换将前清掉该角色身上本扩展的内部载体与 storage 键，防止测试串味；
	//     ③ 不补手牌、不动装备（摆什么场面就是什么场面）。
	yomi_ceshi_huajiang: {
		enable: "phaseUse",
		filter(event, player) {
			// 测试工具只给玩家手动用：AI 掌管该角色时不给发动
			if (!player.isMine()) return false;
			return game.hasPlayer(() => true);
		},
		async content(event, trigger, player) {
			// ── ① 选角色（含自己）──
			const t = await player
				.chooseTarget({
					prompt: "测试·换将：选择要更换武将牌的角色",
					filterTarget: () => true,
					selectTarget: 1,
				})
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) return;
			const target = t.targets[0];

			// ── ② 选武将（全武将库；"character" 按钮的 link 是武将 id 字符串）──
			if (!_status.characterlist) game.initCharacterList();
			// 过滤掉不存在的条目；不要把自己排除，允许换成同一个人（用于重置）
			const list = (_status.characterlist || []).filter(name => !!lib.character[name]);
			if (!list.length) {
				game.log(player, "【测试·换将】武将库为空，无法换将");
				return;
			}
			// ⚠️ 不用 chooseButton(["...", [list,"character"]])：那走的是**普通对话框**，
			//   没有搜索框（武将几百个，翻起来极痛苦）。
			//   改用引擎的武将专属对话框 ui.create.characterDialog() ——
			//   它自带【搜索框】（ui/create/index.js:1722-1838 的 Searcher）、势力分组与分页，
			//   按钮的 link 就是武将 id 字符串，与 chooseButton 完全兼容。
			const dialog = ui.create.characterDialog("heightset");
			const b = await player
				.chooseButton(true)
				.set("dialog", dialog)
				// ⚠️ 必须置 closeDialog，否则 chooseButton 结算后**不关闭**对话框
				//   （content.ts:7581 `if (event.closeDialog) event.dialog.close()`），
				//   选将框会残留在全局 ui.dialog 里，之后每次发动技能都闪一下又消失。
				.set("closeDialog", true)
				.set("selectButton", 1)
				.set("filterButton", button => typeof button.link === "string" && !!lib.character[button.link])
				.set("ai", () => {
					// 测试技：AI 不该乱换将，给最低倾向
					return 0.01;
				})
				.forResult();
			// 双保险：即使走的不是领 closeDialog 的分支，也手动关掉
			try {
				dialog.close();
			} catch (e) {
				/* 已关闭则忽略 */
			}
			if (!b.bool || !b.links || !b.links.length) return;
			const newName = b.links[0];
			if (typeof newName !== "string" || !lib.character[newName]) {
				game.log(player, "【测试·换将】未能解析武将 id：", newName);
				return;
			}

			const oldName = target.name1;
			// ── ③ 清残留：本扩展的内部载体 + storage 键（换将前清，避免旧武将状态污染新武将）──
			yomiCeshiClearResidue(target);

			// ── ④ 执行换将：单将→单将；关掉势力重选，避免 AI 卡在「选择势力」弹窗 ──
			const evt = target.changeCharacter([newName]);
			// ⚠️ changeCharacter 的「势力变更」会在双势力武将时弹 chooseControl，
			//    测试场景不需要势力，直接关掉（content.ts:388 判 event.changeGroup !== false）
			evt.changeGroup = false;
			evt.log = true;
			await evt;

			// ── ⑤ 体力上限按新武将卡重置，当前体力钳制到 [1, maxHp] ──
			//   注：get.character(name, 2) = 该武将卡的 hp 字段
			const rawHp = Number(get.character(newName, 2));
			if (Number.isFinite(rawHp) && rawHp > 0) {
				target.maxHp = rawHp;
				if (target.hp > target.maxHp) target.hp = target.maxHp;
				if (target.hp < 1) target.hp = 1;
				target.update();
			}

			game.log(player, `【测试·换将】把${get.translation(target)}从「${get.translation(oldName)}」换成了「${get.translation(newName)}」（上限重置为 ${target.maxHp}）`);
		},
		ai: { order: 0, result: { player: 0 } },
	},

	// 测试·挂技能：给任意角色**临时获得**一个你指定的技能（不换将）。
	//   用途：测「我的技能被对手触发时」的行为，例如给陪练 AI 挂上【无虚】看伤害倍率。
	//   范围：全技能库（lib.skill），排除标记类/内部载体以外的噪音，但**不强制**——
	//   测试就是要能挂任意技能，包括本包的内部载体。
	yomi_ceshi_guajineng: {
		enable: "phaseUse",
		filter(event, player) {
			// 测试工具只给玩家手动用：AI 掌管该角色时不给发动
			if (!player.isMine()) return false;
			return game.hasPlayer(() => true);
		},
		async content(event, trigger, player) {
			// ── ① 选角色（含自己）──
			const t = await player
				.chooseTarget({
					prompt: "测试·挂技能：选择要获得技能的角色",
					filterTarget: () => true,
					selectTarget: 1,
				})
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) return;
			const target = t.targets[0];

			// ── ② 第一步：先选武将（带搜索框） ──
			//   用户反馈：直接从几千个技能里翻，几乎找不到。
			//   改成「先选武将 → 再选它的技能」，搜索框一次就能定位到人。
			if (!_status.characterlist) game.initCharacterList();
			const charList = (_status.characterlist || []).filter(name => {
				// 只保留真的有技能的武将（没技能的点进去是空列表）
				const skills = get.character(name, 3);
				return !!lib.character[name] && Array.isArray(skills) && skills.length > 0;
			});
			if (!charList.length) {
				game.log(player, "【测试·挂技能】武将库为空");
				return;
			}
			const charDialog = ui.create.characterDialog("heightset");
			const cb = await player
				.chooseButton(true)
				.set("dialog", charDialog)
				.set("closeDialog", true)
				.set("selectButton", 1)
				.set("filterButton", button => typeof button.link === "string" && charList.includes(button.link))
				.set("ai", () => 0.01)
				.forResult();
			try {
				charDialog.close();
			} catch (e) {
				/* 已关闭则忽略 */
			}
			if (!cb.bool || !cb.links || !cb.links.length) return;
			const charName = cb.links[0];
			if (typeof charName !== "string" || !lib.character[charName]) {
				game.log(player, "【测试·挂技能】未能解析武将 id：", charName);
				return;
			}

			// ── ③ 第二步：选该武将拥有的一个技能 ──
			//   get.character(name, 3) = 该武将卡的 skills 数组。
			//   ⚠️ 卡面 skills 里混着**音频载体**（<武将id>_hurt / _recover 等运行时生成的
			//      sub 技能，见 yomi_char_ba/skill.js:1566「for (const cid of ...)」），
			//      它们带 charlotte/silent/sub/nopop 标记，是纯配音触发器，挂上去毫无意义。
			//      这里统一按「引擎认为不可见」的口径过滤掉。
			const rawSkills = (get.character(charName, 3) || []).filter(id => typeof id === "string" && id);
			const dropReason = [];
			const charSkills = rawSkills
				.filter((id, i, arr) => arr.indexOf(id) === i)
				.filter(id => {
					// ⚠️ 只用 lib.skill 直查，**不要**用 get.info(id)：
					//   get.info 对不存在的技能会返回 {}（truthy）并往控制台刷警告
					//   （get/index.js:3790 `if (!info) { console.warn(...); return {}; }`），
					//   会让 !info 判据永远不成立，未加载技能被当成空对象放行。
					const info = lib.skill[id];
					// 本局未加载的技能：保留（可能是衍生技），挂载前会再校验
					if (!info) return true;
					// ── 真正的内部载体判据 ──
					//   charlotte / sub / nopop：隐藏载体、子技能、不弹技能名
					if (info.charlotte) return dropReason.push(`${id}:charlotte`), false;
					if (info.sub) return dropReason.push(`${id}:sub`), false;
					if (info.nopop) return dropReason.push(`${id}:nopop`), false;
					if (info.hiddenSkill) return dropReason.push(`${id}:hiddenSkill`), false;
					if (info.audioNoText) return dropReason.push(`${id}:audioNoText`), false;
					// 没有中文名的一律视为内部载体（正式技能必有 translate）
					if (!lib.translate[id]) return dropReason.push(`${id}:无translate`), false;
					// ⚠️ **绝不能用 silent 判内部载体**（2026-10-22 实机踩坑）：
					//   本项目有「自制技能自动静默护栏」（game/index.js:8847）——
					//   凡 yomi_ 前缀 + 带 trigger + forced:true 的技能，运行时会被自动补 `silent`，
					//   目的是避免多技能同优先级触发时弹「选择下一个触发的技能」。
					//   于是【无虚】这类**正式锁定技**也带上了 silent，被误判成内部载体而消失。
					//   silent 只影响「不弹发动确认/不弹技能名」，与可见性、能否挂载无关。
					return true;
				})
				.sort();
			if (!charSkills.length) {
				game.log(player, "【测试·挂技能】该武将没有可挂载的正式技能（可能全是音频载体）");
				return;
			}
			// ⚠️ "skill" 按钮预设的 item 期望 **数组 [技能id, 武将名]**（ui/create/index.js:3543）：
			//   它用 `item[1] || _status.skillOwner[[item[0]]] || "shibing"` 决定背景图。
			//   只传字符串会全部退化成「士兵」背景，看起来像同一张图。
			// 打印过滤结果，方便排查「某个技能为什么没出现」
			game.log(player, `【测试·挂技能】「${get.translation(charName)}」可选技能：${charSkills.map(id => get.translation(id)).join(" / ")}`);
			if (dropReason.length) {
				game.log(player, `【测试·挂技能】（已过滤：${dropReason.join("、")}）`);
			}
			const skillItems = charSkills.map(id => [id, charName]);
			const sb = await player
				.chooseButton([`测试·挂技能：选择「${get.translation(charName)}」的哪个技能`, [skillItems, "skill"]], true)
				.set("prompt", `测试·挂技能：令${get.translation(target)}获得……`)
				.set("ai", () => 0.01)
				.forResult();
			if (!sb.bool || !sb.links || !sb.links.length) return;
			// link 现在是 [技能id, 武将名] 数组，取第 0 项
			const link = sb.links[0];
			const skillId = Array.isArray(link) ? link[0] : link;
			if (typeof skillId !== "string" || !lib.skill[skillId]) {
				game.log(player, "【测试·挂技能】该技能未在本局加载，无法挂载：", skillId);
				return;
			}

			target.addSkill(skillId);
			// 标记类技能（有 intro.mark）需要 markSkill 才会在武将牌上显示
			if (get.info(skillId) && get.info(skillId).intro && get.info(skillId).intro.mark) {
				target.markSkill(skillId);
			}
			game.log(player, `【测试·挂技能】令${get.translation(target)}获得了「${get.translation(charName)}」的【${get.translation(skillId)}】（${skillId}）`);
		},
		ai: { order: 0, result: { player: 0 } },
	},


	// 测试·回血：给任意角色回 1/2/3 点体力，或直接回至上限（与【测试·伤害】对齐）。
	yomi_ceshi_huixue: {
		enable: "phaseUse",
		filter(event, player) {
			// 测试工具只给玩家手动用：AI 掌管该角色时不给发动
			return player.isMine();
		},
		async content(event, trigger, player) {
			const t = await player
				.chooseTarget({ prompt: "测试·回血：选择目标", filterTarget: () => true, selectTarget: 1 })
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) return;
			const target = t.targets[0];
			const c = await player
				.chooseControl(["1点回复", "2点回复", "3点回复", "回复至上限"])
				.set("prompt", "测试·回血：选择效果")
				.set("ai", () => "回复至上限")
				.forResult();
			const choice = c.control;
			game.log(player, "【测试·回血】对", target, "执行：", choice);
			if (choice === "回复至上限") {
				// 体力上限与实际体力之差；已满则不动
				const num = target.maxHp - target.hp;
				if (num > 0) await target.recover(num);
			} else {
				await target.recover(parseInt(choice));
			}
		},
		ai: { order: 0, result: { player: 0 } },
	},

	// 测试·交换视角：把**整体视角**切到任意存活角色，接管控制权并进入其出牌阶段。
	//   用途：测「对手视角下的某个技能」——例如想亲手操作陪练 AI 打出它的技能。
	//   实现要点（都经引擎源码核实 + 实机验证）：
	//     ① 视角切换必须用 game.swapPlayer(player)（game/index.js:7634）：
	//        它按座位差值轮转所有 dataset.position，把目标角色移到屏幕正下方，并搬 handcards。
	//        ✗ game.swapControl 只搬手牌、不重排座位 → 手牌变了但视角没变。
	//     ② 必须清 _status.auto：player.isMine() 含 `!_status.auto`（player.js:13347），
	//        不清它新角色仍归 AI 托管（会无限自循环发动测试工具，表现为卡死）。
	//     ③ 必须重建 ui.skills：否则新视角角色看不到自己的技能，也就发不动。
	//     ④ 「立刻进入出牌阶段」用 player.insertPhase().set("phaseList", ["phaseUse"])
	//        —— 官方同款（character/jsrg/skill.js:2175）；
	//        phase 的 content 按 phaseList 逐项执行（content.ts:4862），只给一项就只跑该阶段。
	yomi_ceshi_jiaohuan: {
		enable: "phaseUse",
		filter(event, player) {
			return game.hasPlayer(cur => cur !== player && cur.isAlive());
		},
		async content(event, trigger, player) {
			// ── ① 选要切过去的角色（只能选其他人：切给自己没有意义）──
			const t = await player
				.chooseTarget({
					prompt: "测试·交换视角：选择要切换到谁（并立刻进入其出牌阶段）",
					filterTarget: (card, p, target) => target !== p && target.isAlive(),
					selectTarget: 1,
				})
				.forResult();
			if (!t.bool || !t.targets || !t.targets.length) return;
			const target = t.targets[0];

			const oldMe = game.me;
			// ── (2) 切换整体视角 ──
			//   实测教训（2026-10-22）：
			//     · game.swapControl 只搬运 handcards1/2，**不重排座位**
			//       → 手牌变成对方的，但屏幕上的座位和视角仍是原来的你，看着像「没切过去」。
			//     · game.swapPlayer 才会重排 dataset.position，把目标角色移动到屏幕正下方
			//       （game/index.js:7630 swapPlayer：按 pos 差值轮转所有座位），同时搬手牌。
			//   → 所以这里必须用 swapPlayer。
			//   ⚠️ 绝不能套 game.broadcastAll：swapPlayer 内部已 addVideo 同步，
			//      再包一层会让 DOM 搬运执行两遍 → 事件循环卡死。
			try {
				game.swapPlayer(target);
			} catch (e) {
				// 兜底：手写同款逻辑（仅在 swapPlayer 不可用时）
				try {
					if (game.me && game.me.node && game.me.node.handcards1) game.me.node.handcards1.remove();
					if (game.me && game.me.node && game.me.node.handcards2) game.me.node.handcards2.remove();
					game.me = target;
					ui.handcards1 = target.node.handcards1.addTempClass("start").fix();
					ui.handcards2 = target.node.handcards2.addTempClass("start").fix();
					ui.handcards1Container.appendChild(ui.handcards1);
					ui.handcards2Container.appendChild(ui.handcards2);
					ui.updatehl();
				} catch (e2) {
					console.warn("测试·交换视角：视角切换失败", e, e2);
				}
			}

			// ── (3) 强制接管控制权：关掉托管与观战锁 ──
			//   player.isMine() = `this == game.me && !_status.auto && !this.isMad() && !game.notMe`
			//   （player.js:13347）。只改 game.me 不够 —— 若 _status.auto 为真，
			//   新角色仍由 AI 操作，测试武将就会无限自循环【调度】拿无中生有，表现成「卡死」。
			game.broadcastAll(() => {
				_status.auto = false;
				if (ui.auto) {
					ui.auto.classList.remove("glow");
				}
				if (ui.arena) {
					ui.arena.classList.remove("auto");
				}
				// 观战锁同样会让 isMine() 恒假，一并解除
				if (game.notMe) {
					game.notMe = false;
				}
			});

			// ── (4) 刷新技能栏 ──
			//   swapPlayer 不会重建 ui.skills：不刷新的话，新视角角色**看不到自己的技能**，
			//   也就没法发动（这是「换过去却用不了对方技能」的直接原因）。
			//   只重建技能栏 UI，**不调 game.check()** —— 那个函数依赖 _status.event 的当前选择态，
			//   在技能 content 里调用会读到错误的事件，反而更糟。
			game.broadcastAll(tgt => {
				try {
					for (const key of ["skills", "skills2", "skills3"]) {
						if (ui[key]) {
							ui[key].close();
							delete ui[key];
						}
					}
					// 列出该角色当前**可见**的技能（含装备技），排除不可见的内部载体
					const list = tgt
						.getSkills(true, false, false)
						.filter(skill => {
							if (typeof skill !== "string") return false;
							const info = get.info(skill);
							if (!info) return false;
							// 内部载体 / 隐藏技不显示。
							// ⚠️ 判据里**不能**含 silent：本项目有「自制技能自动静默护栏」
							//   （game/index.js:8847，yomi_ + trigger + forced 会自动补 silent），
							//   锁定技全都带 silent，若据此过滤会把「无虚」「前排」「护板」等正式技隐藏掉。
							if (info.charlotte || info.sub || info.nopop || info.hiddenSkill) return false;
							// 纯音频载体（无中文名）也不显示
							if (!lib.translate[skill]) return false;
							return true;
						})
						.unique();
					if (list.length && ui.create && typeof ui.create.skills === "function") {
						// ⚠️ ui.create.skills 内部会判 `_status.event.isMine()`（ui/create/index.js:2087），
						//   这里 _status.event 是技能的 useSkill，其 player 是**原视角角色**（此时已不是 game.me）
						//   → 判定为假 → 技能栏被 display:none 隐藏掉，等于白建。
						//   做法：临时把该事件的 player 指向新视角角色，建完立刻还原。
						const evt = _status.event;
						const savedPlayer = evt ? evt.player : undefined;
						try {
							if (evt) evt.player = tgt;
							ui.create.skills(list);
						} finally {
							if (evt) evt.player = savedPlayer;
						}
					}
					ui.updatehl();
				} catch (e) {
					console.warn("测试·交换视角：技能栏刷新失败", e);
				}
			}, target);

			game.log(player, "【测试·交换视角】主视角从", oldMe, "切换到", target, "（托管已关闭，由你操作）");

			// ── (5) 硬切换回合：中断当前回合，直接进入新角色的**准备阶段** ──
			//   用户要求（2026-10-22 定稿）：发动后不要等原角色 AI 把剩余的
			//   出牌/弃牌阶段跑完，而是**立即**切到新角色，并从「准备阶段」开始一个新回合。
			//
			//   做法（官方同款中断手法，见 character/shiji/skill.js:1740-1752）：
			//     ① 找到当前回合的 phase 事件；
			//     ② phase.finish() + phase._triggered = 5 → 终止本回合剩余阶段；
			//     ③ 给新角色排一个**全新的 phase**（不限定 phaseList = 完整回合，
			//        从「准备阶段」起：准备/判定/摸牌/出牌/弃牌/结束）；
			//     ④ **把 phaseLoop.player 改成新角色** ← 不做这步前面全白费（见下方 ⑥）。
			//
			//   ⚠️ 顺序很重要：必须先 finish 当前 phase，再 insertPhase，
			//      否则新 phase 会挂在旧回合的 next 里、被一起中断掉。
			const curPhase = event.getParent("phase");
			if (curPhase && typeof curPhase.finish === "function") {
				// ⚠️⚠️ 光 finish 掉 phase 是不够的（2026-10-22 二次修复）：
				//   phaseUse 的 content 是一个**循环**（content.ts:5083-5087）——
				//       if (result.bool && !event.skipped) { event.goto(3); }   // 回到第 3 步继续出牌
				//   即使 finish 了外层 phase，只要 phaseUse 事件本身没结束，
				//   玩家/AI 用完技能后仍会回到 chooseToUse 继续出牌。
				//
				//   ★ 正规解法：把当前**阶段事件**的 `skipped` 置真 ——
				//     该字段正是引擎为「本阶段不再继续」预留的判据（content.ts:5084），
				//     循环会因此跳过 goto(3)，自然流向 phaseUseEnd，而不是硬改 finished 状态。
				let walk = event.getParent();
				let guard = 0;
				while (walk && walk !== curPhase && guard++ < 12) {
					if (typeof walk.name === "string" && walk.name.indexOf("phase") === 0) {
						walk.skipped = true;
					}
					walk = walk.parent;
				}
				curPhase.finish();
				curPhase._triggered = 5;
			}
			//   不 await：createEvent 会自动入队（game/index.js:6028 parent.next.push）；
			//   await 会在本技能事件链里递归执行新 phase 而卡死。
			const phaseEvt = target.insertPhase();
			// 不设 phaseList = 完整回合（引擎默认值 content.ts:4672 即从准备阶段开始）

			// ── ⑥ 关键一步：把 phaseLoop 的「当前回合角色」改成新角色 ──
			//   ⚠️ 这是之前硬切失败的真因：
			//   phaseLoop 的 content 里有这么两行（content.ts:3847-3848）——
			//       const phase = event.player.phase();
			//       event.next.remove(phase);
			//   它会**自己**用 event.player 造一个 phase、并把我 insertPhase 排进去的那个删掉。
			//   所以只做 finish + insertPhase 是无效的：新 phase 被丢弃，
			//   phaseLoop 仍然按原顺序跑 → 原角色 AI 照样把出牌/弃牌跑完。
			//   必须把 phaseLoop.player 指向新角色（官方同款：character/shiji/skill.js:1746-1749）。
			const loop = curPhase ? curPhase.getParent("phaseLoop", true) : null;
			if (loop && loop.name === "phaseLoop" && loop._isStandardLoop) {
				loop.player = target;
			}

			game.log(player, "【测试·交换视角】已中断原回合，", target, "从准备阶段开始新回合");
		},
		ai: { order: 0, result: { player: 0 } },
	},
};

/**
 * 清掉某角色身上**本扩展产生的残留**（换将 / 重置场面用）。
 *   为什么需要：引擎的 player.changeCharacter **不清 storage**，
 *   旧武将的 yomi_ba_* 标记、对决 partner 指针、蓄标记等会原样留在新武将身上，
 *   测试时会出现「换成白子却仍带着妮露的霸标记」这类假象。
 *   只清 yomi_ 前缀，绝不碰引擎/其他扩展的数据。
 */
function yomiCeshiClearResidue(target) {
	if (!target) return;
	// ① 摘掉本扩展的**载体/子技能**（正式技能由 changeCharacter 的 changeSkills 正常处理，
	//    提前摘会让 onremove 钩子重复触发）。
	//    ⚠️ removeSkill 对 fixed 技能默认**拒绝**（player.js:11835 `if (info?.fixed && arguments[1] !== true) return`），
	//       所以第二个参数必须传 true，否则 fixed 载体摘不掉。
	const all = target.getSkills(true, false, false);
	const carriers = all.filter(id => {
		if (typeof id !== "string" || id.indexOf("yomi_") !== 0) return false;
		const info = get.info(id);
		return !!info && !!(info.sub || info.charlotte || info.fixed);
	});
	if (carriers.length) target.removeSkill(carriers, true);
	// ② 清 storage 里本扩展的键
	if (target.storage) {
		for (const key of Object.keys(target.storage)) {
			if (key.indexOf("yomi_") === 0) delete target.storage[key];
		}
	}
	// ③ 清临时技能表里本扩展的键（防止 addTempSkill 的到期回调带着旧状态）
	if (target.tempSkills) {
		for (const key of Object.keys(target.tempSkills)) {
			if (key.indexOf("yomi_") === 0) delete target.tempSkills[key];
		}
	}
}


/**
 * 给「牌选择对话框」插一个搜索框（引擎的 chooseButton 本身不带搜索）。
 *   做法照抄本体武将选择器的搜索框（ui/create/index.js:1722-1838）：
 *     - 容器 .searcher.caption 里放 input + 「搜索」按钮，prepend 到对话框顶部
 *     - 关键词按**牌名**（get.translation(牌名)）与**花色/点数**匹配
 *     - 命中 → 移除 nodisplay；未命中 → 加 nodisplay（引擎靠这个 class 隐藏按钮）
 *   ⚠️ 用 click 触发而不是 input 事件：input 事件在游戏里会撞上「按 a 键自动托管」的老问题
 *      （本体源码注释原话）。
 */
function yomiCeshiAttachCardSearcher(dialog) {
	try {
		// 对话框结构：.content-container > .content（与本体的 container 定位一致）
		const container = dialog.querySelector(".content-container>.content") || dialog.content;
		if (!container) return dialog;

		const Searcher = ui.create.div(".searcher.caption");
		const input = document.createElement("input").css({
			textAlign: "center",
			border: "solid 2px #294510",
			borderRadius: "6px",
			fontWeight: "bold",
			fontSize: "21px",
		});
		input.placeholder = "输入牌名搜索（如：杀 / 闪 / 桃）";
		// 阻止冒泡：否则拖动窗口时光标会被抢走，无法输入
		input.onmousedown = e => e.stopPropagation();
		input.onkeydown = function (e) {
			e.stopPropagation();
			if (e.key === "Enter") updateFind();
		};

		const find = ui.create.button(["find", "搜索"], "tdnodes");
		find.style.display = "inline";

		const updateFind = () => {
			const value = (input.value || "").trim();
			// 空关键词 = 全部显示
			let test = null;
			if (value) {
				let reg = null;
				try {
					reg = new RegExp(value);
				} catch (err) {
					// 用户输入的不是合法正则（如「+1」）→ 退化为纯文本包含
					reg = null;
				}
				test = reg ? text => reg.test(text) : text => text.indexOf(value) !== -1;
			}
			for (const button of dialog.buttons || []) {
				const card = button.link;
				if (!card) continue;
				if (!test) {
					button.style.display = "";
					button.classList.remove("nodisplay");
					continue;
				}
				// 匹配维度：牌名（中文）、花色、点数
				const name = get.name(card);
				const text = `${get.translation(name)} ${get.translation(card.suit || "")} ${get.number(card) || ""}`;
				if (test(text)) {
					button.style.display = "";
					button.classList.remove("nodisplay");
				} else {
					button.style.display = "none";
					button.classList.add("nodisplay");
				}
			}
			// 分页数据同步（启用分页时，不更新会显示错误的页数）
			try {
				if (dialog.paginationMaxCount && dialog.paginationMaxCount.get("character")) {
					const buttons = dialog.content.querySelector(".buttons");
					const array = dialog.buttons.filter(item => !item.classList.contains("nodisplay") && item.style.display !== "none");
					const p = dialog.paginationMap && dialog.paginationMap.get(buttons);
					if (p) {
						p.state.data = array;
						p.setTotalPageCount(Math.max(1, Math.ceil(array.length / dialog.paginationMaxCount.get("character"))));
					}
				}
			} catch (err2) {
				/* 分页对象结构变动时静默忽略，不影响搜索本身 */
			}
		};

		find.addEventListener("click", updateFind);
		Searcher.append(input, find);
		container.prepend(Searcher);
	} catch (e) {
		// 搜索框是「锦上添花」：任何异常都不能让技能本身用不了
		console.warn("测试·搜索框挂载失败（不影响选牌）:", e);
	}
	return dialog;
}
export default skills;
