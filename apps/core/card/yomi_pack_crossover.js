// @ts-nocheck
/**
 * 自制游戏卡 · 主题包 2「跨界联动·异界来客」（包名 `yomi_pack_crossover`，56 张归属 11 张）
 *
 * 结构依据：`卡牌实现方案.md` §一、§七（勾选 / 单卡禁用）、§八（分包方案）。
 * 加载链路与「能看到 / 能勾选 / 能单卡禁用」的三项硬条件同 `yomi_pack_sanguo.js` 头部说明：
 *   ① `export const type = "card"` + `export default {...}`；
 *   ② 每张卡的 `translate[<卡id>_info]` 必须在（`init/loading.ts:17`，缺则该卡不进 `lib.cardPack`，界面看不到也无法禁用）；
 *   ③ `list` 正常填写 `[花色, 点数, 卡id]`（`init/loading.ts:40`、`:57`）。
 * 包名不带 `mode_` 前缀（`cardPackMenu.js:270-272`，否则失去单卡禁用能力）。
 *
 * 花色点数依据：
 *   - `yomi_shoupai_mosha` 在 CSV 中为「无色」，按轮转规则发放（全局第 1 位已发：红桃 A）；
 *   - `yomi_suoruisendadi_chui` 在 CSV 中为「黑桃 A」，属本来就有花色点数的卡，沿用原值、不参与轮转；
 *   - `yomi_monengbao` 在 CSV 中为「无色」，按轮转规则发放（全局第 12 位：梅花 Q）。
 *   规则与游标状态见工作区根目录 `花色点数分配记录.md`。本包不再使用引擎的 `"none"` 无色。
 *
 * 本包内容（累计 9 张）：
 *   A 档（第一批）：
 *   - `yomi_shoupai_mosha`       手牌抹杀       CSV id=22，由旧试点包 `yomi_cards` 迁入（游戏王「手札抹殺」系）。
 *   B 档（第二批）：
 *   - `yomi_suoruisendadi_chui`  索瑞森大帝之锤 CSV id=13，武器（攻击范围 1）；「嘲讽」无名杀无对应概念，按方案略去；
 *   - `yomi_monengbao`           魔能爆         CSV id=32，弃光手牌换伤害。
 *   C 档（第三批 · 已全部落地）：
 *   - `yomi_aixinnuosi_bilei`    埃辛诺斯壁垒   CSV id=10，耐久子系统（`card.storage.hp`）；
 *   - `yomi_kongjuzhanma`        恐惧战马       CSV id=12，-3 坐骑 + 亡语回场；
 *   - `yomi_shijiezhishu_nenzhi` 世界之树的嫩枝 CSV id=14，耐久子系统 + 亡语摸五张；
 *   - `yomi_shouhuzhe_liliang`   守护者的力量   CSV id=15，锦囊伤害+1 自续链。
 *   D 档（第四批 · 待实机验证）：
 *   - `yomi_xianyi_suoniao`      限一锁鸟       CSV id=21；
 *   - `yomi_huiliuli_zhixiao`    灰流丽之笑     CSV id=30。
 *   **批次 04（2026-10-27）**：
 *   - `yomi_yigenuosi_zhiyi`     伊格诺斯之翼   CSV id=11，防具 ♠7（CSV 原值；
 *     与【曹氏兵法：倾城而出】同花数，登记为已知重复）。
 *   ⚠ 原计划中的 `yomi_shengtu_zeruila`（圣徒泽瑞拉）+ 其衍生牌 `yomi_jinghua_suipian`（净化的碎片）
 *     已按创作者 2026-10-17 指令**整体删除**（不在计划内，系意外进入本包）。梅花 6 永久废弃。
 *
 * 命名依据：`名称登记表.md`（一律 `yomi_` 前缀）。本包暂无与本体重名的显示名，故不加「（改）」。
 */
import { lib, game, ui, get, ai, _status } from "noname";

export const type = "card";

/**
 * ——— 伊格诺斯之翼：为什么**不**做「实际回复量」夹算（创作者 2026-10-27 终定）———
 * 迁移按《炉石传说》原效果：把「这次效果**预期**回复的量」直接换成伤害，
 * **不经过**持有者的实际体力：体力满了也照样转化，3/4 体力回 3 点 ⇒ 就打 3 点。
 *   · 引擎的 `recover` content 确实会把 num 夹到 `maxHp - hp`（`content.ts:12229-12234`），
 *     但那是**结算回复**的时候；我们在 `recoverBegin` 就 `trigger.cancel()` 把它整个掐掉，
 *     所以这里用的是**原始请求量** `event.num` / `trigger.num`，不会被夹。
 *   · 曾经加过一次「min(请求量, 上限-当前)」的夹算 + 卡面「体力已满时不触发」，
 *     已按创作者要求**全部撤掉**（那是妥协产物，不是设计）。
 */


/**
 * ——— 自建「耐久」子系统（引擎无原生字段，手册 §二）———
 * 先例：`apps/core/card/extra.js:26` `card.storage.used = 0;`、
 *       `apps/core/card/extra.js:885-888` 计数递增、`:1043` 重置；
 *       卡定义字段被逐键透传见 `apps/core/noname/init/loading.ts:60-88`。
 * 约定：卡定义顶层 `hp` 只作可读元数据，真实计数在 `card.storage.hp`。
 *
 * 【A1 复审修正·耐久重置】`storage.hp` 只在**本张牌进入装备区时**由
 * `yomi_resetHp` 重置为卡定义上的 `hp`；`yomi_getHp` 只做**兜底懒初始化**，
 * 绝不在每次访问时复原（否则「消耗」语义会被抹掉）。
 * 重置时机取 `equipAfter`（装备进入装备区、且装备技能已挂好之后），见各装备技能的 `filter`/`content`。
 *   ⚠ 修复史（两跳，同一类错，2026-10-16 P2 终修）：
 *     ① 原写 `equipEnd` —— 全仓 grep 零命中，**引擎不存在该事件**；
 *     ② 中途改写成 `equip` —— 同样不成立：引擎只发 `<name>Before/Begin/End/After`
 *        （gameEvent.ts:247-292 `await this.trigger(this.name + trigger)`），
 *        **裸事件名不可触发**，全仓除本包注释外无任何技能这样用。
 *     两跳的后果相同：重置与显示分支**从未执行**，这才是「耐N」标记 60 局零出现的真根因。
 *   为何不用卡牌自带的 `onEquip`：`onEquip` 只在装备**首次**入场时按牌定义触发一次，
 *     而本需求要求「被弃置/替换后再装回也重置」，故用可反复触发的 `player: "equipAfter"` 技能触发器。
 *   为何不用 storage 哨兵位：卡牌对象可能被洗回牌堆后复用，靠时点重置比靠标记更稳。
 */
function yomi_resetHp(card) {
	if (!card) {
		return 0;
	}
	const max = get.info(card, false)?.hp;
	if (typeof max === "number" && max > 0) {
		card.storage.hp = max;
	}
	yomi_syncHpDisplay(card); // 重置后同步显示（装备者取 card.storage.yomi_hp_owner）
	return yomi_getHp(card);
}

/** 读当前耐久。仅在**从未初始化**时用卡定义 `hp` 兜底，不覆盖已消耗值。 */
export function yomi_getHp(card) {
	if (!card) {
		return 0;
	}
	if (typeof card.storage.hp !== "number") {
		card.storage.hp = get.info(card, false)?.hp || 0;
	}
	return card.storage.hp;
}

/**
 * ——— 耐久显示（共享给本包所有带 `hp` 的装备：id=10 埃辛诺斯壁垒、id=14 世界之树的嫩枝）———
 * 引擎无「耐久」原生字段，也没有装备牌角标机制（card.markimage 相关代码在本体 mark() 里是注释掉的，
 * 见 library/element/player.js:10668-10670），故改走**玩家标记（mark）体系**——这是引擎里
 * 唯一「角色旁『字 + 数字』且能随数值实时刷新」的现成显示通道：
 *   写值：player.storage[标记名] = 数字（player.js:4796 addMark / :4829 setMark / :4846 countMark）
 *   显示：由 player.updateMark(i) 渲染（player.js:4866-4915），数字取自 `this.storage[i]`
 *         （player.js:4891-4893 `else if (typeof this.storage[i] == "number") num = this.storage[i]`），
 *         字形取自 lib.translate[`${标记名}_bg`]（player.js:10703-10709 `let str = lib.translate[name + "_bg"]`），
 *         而 `_bg` 由技能字段 `marktext` 自动写入（game/index.js:8837-8839
 *         `if (info.marktext) { lib.translate[`${skillId}_bg`] = info.marktext; }`，
 *          先例：library/skill.js:84 `marktext: "🔥"`）。
 *   刷新：player.updateMarks()（player.js:4919-4934）重画每个标记的数字，数值变化即实时更新。
 *
 * ⚠ 为什么不用一个共享标记：标记名即「数字的存放位置」（player.storage[标记名]），
 *   若 id=10/id=14 共用同一标记，两张装备会写同一个 storage 键而互相覆盖。故按牌名分槽：
 *     标记名 = `yomi_hp_<card.name>`，storage 键各自独立 —— 多张耐久装备互不干扰。
 *   同一张牌重复装备也只有一条标记（键相同则覆盖），不会叠加出多份。
 * 移除：`removeMark` 会把 storage 值归 0，updateMark 随即删掉 .markcount 数字；再
 *   `unmarkSkill` 把整枚标记从角色旁移除（player.js:10578-10582 `player.marks[name].delete()`），
 *   即「装备离置 → 显示清除」。
 *
 * @param {*} card 装备牌
 * @param {*} player 装备者；`null` 或缺省 = 只做清除（离置场景）
 */
/**
 * 【P2 新增 · 让「右键卡牌」也能直接看到当前耐久】
 * 引擎的卡牌详情面板是**显示时现场读** `lib.translate[<卡id>_info]` 的
 * （`get/index.js:5465` `lib.translate[es[i].name + "_info"]`，另见 :188 / :214-215），
 * 所以只要把这一条文案随耐久一起改写，右键卡牌即可看到实时耐久 ✓
 * （引擎没有装备牌角标机制：`card.markimage` 相关代码在本体 `mark()` 里是注释掉的，
 *   见 `library/element/player.js:10668-10670`，因此只能走「文案」与「标记」两条显示通道。）
 *
 * 约定：原始文案在**首次改写前**缓存进 `yomi_baseInfo`；此后文案永远由
 *   「原始文案 + 耐久行」拼出 —— 不累计、可反复还原（牌离场时还原）。
 * 注意：`lib.translate` 是**全局**表，同一张牌若有多份副本，文案只能反映最后一次写入的值；
 *   本包两张耐久装备在牌堆里各只有 1 张，故可接受。
 */
const yomi_baseInfo = {};
function yomi_setCardInfo(card, hp) {
	const name = card?.name;
	if (!name) {
		return;
	}
	const key = `${name}_info`;
	if (yomi_baseInfo[key] === undefined) {
		yomi_baseInfo[key] = lib.translate[key] || "";
	}
	const base = yomi_baseInfo[key];
	if (!base) {
		// 该牌没有 `_info` 文案（不该发生）—— 宁可不改，也不要把百科文案整条抹成一行耐久
		return;
	}
	const text = hp > 0 ? `${base}\n当前耐久：${hp}` : base;
	// broadcastAll：本地立即执行 + 联机时各客户端同步（文案属显示层，必须各端一致）
	game.broadcastAll((k, t) => {
		lib.translate[k] = t;
	}, key, text);
}

function yomi_syncHpDisplay(card, player) {
	if (!card || !card.name) {
		return;
	}
	const mark = `yomi_hp_${card.name}`;
	const holder = player || card.storage?.yomi_hp_owner;
	const hp = yomi_getHp(card);
	if (!holder) {
		return;
	}
	// 【根因修复·静态标记技能】原实现在此**运行时**写 `lib.skill[mark]` 与
	// `lib.translate[mark]`，但 `_bg` 译名（字形「耐」）只在**加载期**由
	// `game.finishSkill` 扫描 `lib.skill` 时按 `marktext` 写入
	// （game/index.js:8837-8839 `if (info.marktext) lib.translate[skillId+"_bg"] = info.marktext;`，
	//  扫描时机 game/index.js:9020 `Object.keys(lib.skill).forEach(i => game.finishSkill(i))`）。
	// 加载后再注入的 skill 永远拿不到 `_bg`，`player.mark()` 取字形时
	// （player.js:10689-10706 `let str = lib.translate[name + "_bg"]`）只能回退到
	// `get.translation(name)[0]`（运行时未注册的裸 id → 取到 ASCII 首字母），显示不可靠。
	// 改为：本包 `skill` 段静态声明两枚耐久标记技能（带 `marktext: "耐"`），
	// 加载期即注册 `_bg` 与技能体；此处只负责写数字与开关标记。
	if (hp > 0) {
		card.storage.yomi_hp_owner = holder;
		holder.storage[mark] = hp;
		holder.markSkill(mark); // 内部会 updateMarks()，数字即刻刷新
		holder.updateMark(mark);
		yomi_setCardInfo(card, hp); // 【P2】同步改写卡牌文案 → 右键卡牌可见「当前耐久：N」
		return;
	}
	// 耐久归零：清除显示（与"牌离场"共用同一个清除函数，见下）
	yomi_clearHpDisplay(card, holder);
}

/**
 * 清掉某张装备的「耐N」标记 —— **无条件清除，不看剩余耐久**。
 *
 * 【P2 修复 2026-10-16】原实现在「装备离场」分支里调用 `yomi_syncHpDisplay(card, holder)`，
 *   而该函数在 `hp > 0`（耐久**还有余量**，例如被别的武器顶掉）时走的是**写标记**分支
 *   ⇒ 装备离场的那一刻反而把「耐1」重新画到武将身上（用户实测：被诸葛连弩顶掉后冒出「耐1」）。
 *   离场需要的是无条件清除，故单列此函数；`yomi_syncHpDisplay` 的归零分支也复用它。
 *
 * @param {*} card 装备牌
 * @param {*} [player] 已知的显示归属者；缺省时取 `card.storage.yomi_hp_owner`
 */
export function yomi_clearHpDisplay(card, player) {
	if (!card || !card.name) {
		return;
	}
	yomi_setCardInfo(card, 0); // 【P2】卡牌文案还原为原始文本（去掉追加的耐久行）
	const mark = `yomi_hp_${card.name}`;
	const holder = player || card.storage?.yomi_hp_owner;
	if (holder) {
		if (holder.storage[mark] !== undefined) {
			holder.removeMark(mark);
		}
		if (holder.marks && holder.marks[mark]) {
			holder.unmarkSkill(mark);
		}
	}
	card.storage.yomi_hp_owner = null;
}

/** 取装备者装备区里名为 id 的装备牌（本体 API：player.getEquip(name)）。 */
function yomi_getEquipCard(player, id) {
	if (!player) {
		return null;
	}
	return player.getEquip(id) || null;
}

/**
 * 扣 1 点耐久；归零则弃置该装备。
 * 弃置先例：`apps/core/card/deck.js:1941-1943` → `player.lose(card, ui.discardPile, "visible")`。
 * @returns {Promise<boolean>} 是否因归零而弃置了装备
 */
async function yomi_loseHp(card, player) {
	if (!card || !player) {
		return false;
	}
	const now = yomi_getHp(card) - 1;
	card.storage.hp = now > 0 ? now : 0;
	yomi_syncHpDisplay(card, player); // 耐久变化 → 立刻刷新显示（归零时内部走清除分支）
	if (now <= 0) {
		// 归零：把该装备弃置（ui.discardPile 与 deck.js:1941 的先例一致）
		await player.lose(card, ui.discardPile, "visible");
		return true;
	}
	// 未归零：只更新计数与标记数字
	return false;
}

/*
 * --------------------------------------------------------------------------
 * 【2026-10-17】灰流丽之笑的「三类效果」识别助手
 *
 * 判断某个 gain/lose 事件是否属于卡面三类「从牌堆取牌」之一，
 * 并回传该事件的对象、技能名与显示名（供弹窗与无效化使用）。
 *
 * 引擎事实（逐行核实）：
 *   - `gain` 事件：把牌加入某人某处。父事件可能是 `draw`（摸牌）、
 *     `drawCard`（从牌堆检索）或某个技能（如「无中生有」的 content）。
 *   - `lose` 事件：`content.ts:11273` 里 gain 会先让**原属主**走
 *     `lose(cards, ui.special).set("type","gain")`；普通弃置走 `discard`。
 *   - 「从牌堆」判据：源事件的牌来自牌堆（`get.position(card) === "c"`）
 *     或其父链上出现过牌堆相关事件。此处用**父事件名白名单 + 牌堆位置**双判，
 *     避免把「玩家之间转手」也当成从牌堆取牌。
 * --------------------------------------------------------------------------
 */

/**
 * 判断 gain/lose 事件是否属于「从牌堆取牌」三类，返回描述对象或 null。
 *
 * 【2026-10-17 真根因修复】原先用 `get.position(card) === "c"` 判「来自牌堆」——
 *   **永远为假**：`get.position` 读的是牌的**当前** DOM 归属
 *   （`get/index.js:3905-3945`，只有 `destiny.id == "cardPile"` 才是 "c"），
 *   而牌**已离开牌堆**（变成 "h" / "d"），故判据恒失败。
 *   ⇒ 现行实现**已改为钩 `gainBefore`**：此时牌**还在牌堆**，`get.position(card) === "c"` 有效。
 *
 * 正确判据：**在 `gainBefore` 时看牌的真实位置**。
 *   钩 `gainBefore`（而非 `gainAfter`）时牌**还在牌堆**，`get.position(card) === "c"` 有效
 *   —— 这正是官方 `character/offline/skill/offline_taoyuan.js:1739-1753`（tyxibei_record）的做法。
 *   同时沿父链记录带 `skill` 的事件，用于识别**技能类**效果
 *   （如测试武将「调度」直接用 `player.gain(card)` 从 `ui.cardPile` 取牌，
 *   其父链上没有 `draw`，只有技能自身 —— 故**不能**只认 draw）。
 *
 * @param {any} event 原始事件对象（`filter` 的第 1 参 / `content` 的 `trigger`）
 * @param {string} hookName 钩子名，取 `filter` 的第 3 参或 `event.triggername`
 * @returns {{event:any, skill:string|undefined, kind:string, label:string}|null}
 */
function yomiHuiliuliSource(event, hookName) {
	if (!event) {
		return null;
	}
	// 【2026-10-17 铁律#1 复发修复 · 本函数内的真根因】
	//   原写法读 `event.name` 判钩子名：`if (event.name !== "gainBefore" && ...) return null;`
	//   —— **恒真、恒 return null**，导致灰流丽之笑 `filter` 永远 false、从不弹窗。
	//
	//   引擎事实（逐行核实，勿用 grep 计数判断钩子存在与否）：
	//   - 钩子名 = `this.name + "Before"/"After"`，`this.name` **永不被改写**
	//     （`gameEvent.ts:248-253`：`await this.trigger(this.name + trigger)`）。
	//   - `gain()` 创建的事件名就是 `"gain"`（`player.js:8549`），`lose()` 同理为 `"lose"`
	//     （`player.js:8802`）。全仓**没有** `createEvent("gainBefore")`。
	//   - 故在 `gainBefore` 钩子里，第 1 参 `event.name` 恒为 `"gain"`。
	//   - 钩子名的**唯一**正确来源：`filter` 用**第 3 参**（`library/index.js:11100`
	//     `info.filter(event, player, triggerName, indexedData)`）；
	//     `content` 用 **`event.triggername`**（`game/index.js:6010` `next.triggername = name`）。
	//   - 官方同款先例均**不**看 `event.name`：`character/sixiang/skill.js:1596-1598`
	//     （stdjuxian）、`character/offline/skill/offline_taoyuan.js:1739-1753`
	//     （tyxibei_record，判的是 `event.getParent().name` 即**父事件**名）。
	//
	// @param {any} event 原始事件对象（filter 的第 1 参 / content 的 `trigger`）
	// @param {string} hookName 钩子名，必须是 `filter` 的第 3 参或 `event.triggername`
	const name = hookName || event.triggername;
	// 【2026-10-17 回归修复】新增 gainAfter：
	//   创作者要求「先摸到牌再询问」，故灰流丽已改钩 gainAfter；
	//   但 gainAfter 时牌**已进手**，get.position(card) 恒非 "c"，
	//   旧判据（只认 gainBefore / loseAfter）会让本函数**恒返回 null**
	//   ⇒ 灰流丽 filter 永远 false、从不弹窗（实测症状：
	//     「灰流丽没办法对『调度』和『无中生有』发动」）。
	if (name !== "gainBefore" && name !== "gainAfter") {
		return null;
	}
	// 沿父链找带 skill 的事件（技能类效果归属）
	let skillEvent = null;
	let cur = event.getParent ? event.getParent(1) : null;
	let guard = 0;
	while (cur && guard++ < 12) {
		if (!skillEvent && cur.skill) {
			skillEvent = cur;
		}
		cur = cur.getParent ? cur.getParent(1) : null;
	}
	if (!skillEvent && event.skill) {
		skillEvent = event;
	}
	const skill = skillEvent ? skillEvent.skill : undefined;
	// 【2026-10-17 创作者口径】**严格只认牌堆**（弃牌堆 / 其他角色区域都不算）。
	//   判据统一由 `yomiFromCardPile()` 提供 —— 见该函数的注释（引擎规范 content.ts:1049）。
	//
	//   ⚠️ 废弃的两条死判据（勿回退）：
	//     · `card.original === "c"` 恒为假（content.ts:11808 对牌堆写 original = null）；
	//     · 父链上的 `"drawCard"` 引擎里不存在此事件（仅录像字符串 player.js:14255）。
	//   保留 `draw` 父链回退是**必要**的：正常摸牌在 gainBefore 时牌确实还在牌堆，
	//   但若某些路径下位置取不到，父链 `draw` 是最稳的兜底。
	// 「是否来自牌堆」判定 —— **按钩子分路**（关键）：
	//
	//   gainBefore：牌**仍在牌堆**，get.position(card) === "c" 有效（引擎规范 content.ts:1049）。
	//   gainAfter ：牌**已进手**，get.position 必然不是 "c"，只能用
	//                记录技能 yomi_xianyi_pile_watch 在 gainBefore 阶段写下的
	//                event.__yomiFromPile（同一事件对象，标记可见）。
	//   loseAfter ：牌已离开原区域，保留原判据 + 父链兜底。
	// 【2026-10-17 换锚点】**只读盖章**，不再做父链兜底。
	//
	//   为什么删掉父链兜底（原实现：向上 12 层，任意祖先名叫 "draw" 即判为来自牌堆）：
	//     实测**误报** —— 灰流丽会对「测试·伤害」这种**纯伤害技能**发动
	//     （该技能全程不摸牌），原因就是祖先链上出现了无关的 draw。
	//     ⇒ 判据必须**来自牌堆本身的证据**，不能靠「祖先里有摸牌」推断。
	//
	//   盖章点：记录技能 `yomi_xianyi_pile_watch`（钩 gainBefore，此时牌仍在牌堆）
	//     用引擎规范判据写 `event.__yomiFromPile`：
	//        无归属玩家 且 get.position(card) === "c"    （content.ts:1049-1050）
	//   `gainBefore` 与 `gainAfter` 是**同一个事件对象**，故章在本函数里可见。
	//
	//   ⚠️ 若章不存在（记录技能未注册/未跑到），一律判为「不是来自牌堆」，
	//      宁可漏报也不误报 —— 误报会让灰流丽无效掉无关效果，危害更大。
	const fromPile = !!event.__yomiFromPile;
	if (!fromPile) {
		return null;
	}
	// 仅「加入手牌」一类（loseAfter 已删，不再有 toField / toDiscard）
	const info = { event, skill, kind: "toHand" };
	info.label = yomiHuiliuliLabel(info);
	return info;
}

/**
 * 生成「本回合」的唯一 key，供灰流丽之笑的一回合一次判据使用。
 *
 * 【2026-10-17 稳健性修复】原先用
 *   `${game.roundNumber}_${_status.currentPhase ? _status.currentPhase.phaseNumber : 0}`
 * —— 问题：`_status.currentPhase` 在 `phaseAfter` 末尾被 `delete`
 *   （`content.ts:4921-4924`），**回合间隙它为 undefined**，
 *   于是相邻回合都可能算出 `"N_0"` 这种值 **互相碰撞**，
 *   可能把下一回合误判成「本回合已用过」。
 *
 * 改用「轮次号 + 当前回合角色 id」：
 *   - `game.roundNumber` 随轮次递增；
 *   - `_status.currentPhase.playerid` 标识本回合是谁的回合。
 *   两者都不依赖 `currentPhase` 的**阶段计数**，且回合间隙时
 *   至少轮次号会变（回合彻底结束后 currentPhase 为 undefined，退化为 `N_none`，
 *   而下一回合开始后 currentPhase 必有值 ⇒ 不再碰撞）。
 *
 * ⚠️ 写入方与读取方**必须**都调用本函数，否则 key 会再次漂移。
 */
/**
 * 【2026-10-17 创作者口径】判定一组牌是否**严格来自牌堆**（`ui.cardPile`）。
 *
 * 为什么必须严格：创作者要求灰流丽 / 限一锁鸟的**发动条件与限制**都只认牌堆 ——
 *   从「其他角色的手牌/装备区/判定区」取牌**不得**触发，也不得被阻止；
 *   「弃牌堆」同样**不算**（创作者 2026-10-17 明确：严格只锁牌堆）。
 *
 * 规范依据（引擎**自身**就是这么判的）：`content.ts:1049-1050`
 *     const owner = get.owner(i, "judge");
 *     if (owner && (owner != player || get.position(i) != "e")) { ... 来自玩家区域 ... }
 *     else if (!event.updatePile && get.position(i) == "c") { event.updatePile = true; }
 *   ⇒ 「牌堆」的判据 = **无归属玩家** 且 `get.position(card) === "c"`。
 *
 * 两条死判据（已废弃，勿回退）：
 *   · `card.original === "c"` —— **恒为假**：`content.ts:11808` 对牌堆的牌写 `original = null`，
 *     引擎从不把 `original` 写成 `"c"`。
 *   · `父链上的 "drawCard"` —— 引擎里**没有** `createEvent("drawCard")`；
 *     `"drawCard"` 只作为录像字符串出现在 `player.js:14255`。
 *
 * `get.owner` 依据：`get/index.js:4622-4656` 只遍历 `game.players/dead` 的
 *   手牌/装备/判定/扩展区，**牌堆里的牌返回 undefined**。
 *
 * @param {any[]} cards
 * @returns {boolean}
 */
function yomiFromCardPile(cards) {
	if (!Array.isArray(cards) || !cards.length) {
		return false;
	}
	return cards.some(c => {
		if (!c) {
			return false;
		}
		// 虚拟牌取实体牌
		const real = c.cards && c.cards.length ? c.cards : [c];
		return real.some(r => {
			// ① 必须**无归属玩家**（排除手牌/装备/判定/扩展区）
			if (get.owner(r, "judge")) {
				return false;
			}
			// ② 位置是牌堆 —— 覆盖「技能直接取牌堆」（如调度），此时牌还在堆里
			if (get.position(r) === "c") {
				return true;
			}
			// ③ `original === "c"` —— 覆盖**摸牌**路径（无中生有 / 正常摸牌 / draw）。
			//    为什么必须靠它：`get.cards()` 在创建 gain 事件**之前**就把牌移出牌堆
			//    并写了 `cardx.original = "c"`（`get/index.js:3643-3645`），
			//    所以到 gainBefore 时 `get.position` 已经不是 "c"。
			//    ⚠️ 上一轮误判此条件「恒为假」，实为读取了 lose 路径的 `original = null`
			//       （`content.ts:11808`，而 lose 在 gainBefore 之后才跑）。
			return r.original === "c";
		});
	});
}

export function yomiHuiliuliTurnKey() {
	const who = _status.currentPhase && _status.currentPhase.playerid ? _status.currentPhase.playerid : "none";
	return `${game.roundNumber}_${who}`;
}

/**
 * 事件名 → 给玩家看的可读名称。
 *
 * 【2026-10-17 可读性修复】原先只试 `get.translation(事件名)`，而引擎里
 *   `draw` / `gain` / `lose` 这些**事件名没有译名**（`lib.translate` 里只有
 *   卡牌名与技能名），`get.translation("draw")` 直接返回 `"draw"`，
 *   于是回退成「该效果」—— 实测日志出现「使「该效果」无效」，
 *   全场玩家看不出到底无效了什么。
 */
const _yomiEventNameMap = {
	draw: "摸牌",
	drawCard: "检索牌堆",
	gain: "获得牌",
	lose: "失去牌",
	useCard: "使用牌",
	discard: "弃置牌",
	phaseDraw: "摸牌阶段",
	phaseUse: "出牌阶段",
};

/** 生成给玩家看的名称：技能译名 > 卡牌译名 > 事件可读名 > 兜底 */
function yomiHuiliuliLabel(src) {
	// ① 技能类效果：用技能译名
	if (src?.skill && lib.skill[src.skill]) {
		const t = get.translation(src.skill);
		if (t && t !== src.skill) {
			return t;
		}
	}
	// ② 牌的效果：用**卡牌译名**（比事件名更贴近玩家认知）
	const srcCard = src?.event?.card;
	if (srcCard && srcCard.name) {
		const t = get.translation(srcCard.name);
		if (t && t !== srcCard.name) {
			return t;
		}
	}
	// ③ 事件名：先查本包的可读映射，再试引擎译名
	const evt = src?.event;
	const parentName = evt?.getParent?.()?.name || evt?.name || "";
	if (parentName) {
		if (_yomiEventNameMap[parentName]) {
			return _yomiEventNameMap[parentName];
		}
		const t = get.translation(parentName);
		if (t && t !== parentName) {
			return t;
		}
	}
	return "该效果";
}

/*
 * --------------------------------------------------------------------------
 * 【2026-10-17 关键修复】全局观察者技能注册
 *
 * 真根因（本包此前整包遗漏）：
 *   本包的 `yomi_xianyi_suoniao_skill` / `yomi_xianyi_suoniao_lock` /
 *   `yomi_huiliuli_zhixiao_skill` 都写成 `trigger: { global: "..." }`，
 *   即依赖全局派发。而全局派发链是：
 *     (1) `gameEvent.ts:487`  `if (!lib.hookmap[name]) { return; }`  <- 第一道闸
 *     (2) `gameEvent.ts:624`  `doing.addList(lib.hook.globalskill[role+"_"+name])`
 *   而 `lib.hookmap[evt] = true` 与 `lib.hook.globalskill[...]` 只由
 *   `game.addGlobalSkill()` 写入（`game/index.js:6338-6343`）。
 *   -> 不调用它 则 hookmap 恒为 undefined 则 触发器永远不会被派发。
 *
 * 依据：`package.skill` 段不会自动加入 `lib.skill.global`，必须显式注册。
 *   同族正确范式：`yomi_pack_core.js:1149-1160` /
 *   `yomi_pack_reactive.js:1552-1619` / `yomi_pack_meme.js:728-774`。
 *   本包此前没有这套（`export default` 顶层只有 name/connect/card/
 *   skill/translate/list，连 `content` 生命周期都没有）—— 这正是用户实测
 *   「限一锁鸟 / 灰流丽之笑 从来没有触发过一次」的真因。
 *
 * 必须用 `game.addGlobalSkill` 而非 `lib.skill.global.add/push`：
 *   `lib.skill.global` 是 Array（`library/index.js` 多处用 `.includes`/
 *   `.concat`），`.add` 不存在；且只 push 名字不注册 hook，技能会
 *   「加载但永不触发」，比不写更危险。
 * --------------------------------------------------------------------------
 */

/** 注册重试失败的技能名（供最后一轮汇总告警，避免控制台刷屏） */
const _yomiCroRegFailed = new Set();
/** 已成功注册的短路标记 */
let _yomiCroRegistered = false;

function registerGlobalSkill(name, final = false) {
	if (!lib.skill || !lib.skill[name]) {
		// 注册过早（lib.skill 还没 merge 进来）与失败外部不可区分；
		// 中间几次「还没到时候」的失败是预期内的，只在最后一轮告警。
		if (final) {
			console.warn("[yomi] 全局技能注册最终失败，lib.skill 里始终没有：", name);
		} else {
			_yomiCroRegFailed.add(name);
		}
		return false;
	}
	_yomiCroRegFailed.delete(name);
	game.addGlobalSkill(name);
	return true;
}

/**
 * 本包需要全局生效的技能：
 *   - `yomi_xianyi_suoniao_skill` 限一锁鸟观察者（`global:"drawAfter"` 计数）
 *   - `yomi_xianyi_suoniao_lock`  限一锁鸟拦截体（`global:"gainBefore"` 取消）
 *   - `yomi_huiliuli_zhixiao_skill` 灰流丽之笑观察者
 * 三者 trigger 均为 `global:` 型，由引擎按座位派发（`gameEvent.ts:624`），
 *   故回调里的 `player` 是当前座位而非事件主体，各技能内部已用
 *   `event.player` / `trigger.player` 取真实主体。
 *
 * 注意：`yomi_huiliuli_zhixiao_used` 不在此列表 —— 它是 `player: "phaseBeginStart"`
 *   的 per-owner 技能，由用牌后 `addSkill` 挂到具体玩家身上，全局注册会导致
 *   按座位重复派发（同族教训见 `yomi_pack_meme.js:757-766`）。
 */
function registerCrossoverGlobalSkills(final) {
	if (_yomiCroRegistered) {
		return;
	}
	registerGlobalSkill("yomi_xianyi_suoniao_skill", final);
	registerGlobalSkill("yomi_xianyi_suoniao_lock", final);
	registerGlobalSkill("yomi_xianyi_suoniao_clear", final);
	registerGlobalSkill("yomi_xianyi_pile_watch", final);
	registerGlobalSkill("yomi_huiliuli_zhixiao_skill", final);
	if (
		lib.skill &&
		lib.skill.yomi_xianyi_suoniao_skill &&
		lib.skill.yomi_xianyi_suoniao_lock &&
		lib.skill.yomi_xianyi_suoniao_clear &&
		lib.skill.yomi_xianyi_pile_watch &&
		lib.skill.yomi_huiliuli_zhixiao_skill
	) {
		_yomiCroRegistered = true;
	}
}

// 正确时机是 `lib.arenaReady`（晚于 loadCard、早于玩家创建）；
//   `lib.onload` / `lib.onload2` 都太早，`lib.skill` 里还没有本包的技能定义。
//   先补几轮 setTimeout 兜底，再挂 arenaReady（先例 core:1154-1160 / reactive:1618）。
[0, 300, 1000, 3000, 8000, 15000, 30000].forEach(t => setTimeout(registerCrossoverGlobalSkills, t));
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(() => registerCrossoverGlobalSkills(true));
} else {
	registerCrossoverGlobalSkills(true);
}

export default {
	name: "yomi_pack_crossover",
	// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
	connect: true,

	card: {



		// 埃辛诺斯壁垒：CSV id=10。武器，CSV 耐久 4 / 攻击 1（即攻击范围 1）；**用户 2026-10-13 要求耐久改为 2**。
		// 卡面：每当你的武将将要受到伤害，改为该武器失去1点耐久度。
		// ⚠ 引擎无「耐久」原生字段（手册 §二），按方案自建：卡定义顶层 `hp` 仅作可读元数据，
		//   计数落在 `card.storage.hp`（先例：`apps/core/card/extra.js:26/:885-888/:1043` 的
		//   `card.storage.used`），归零时由技能弃置该装备（本体先例 `deck.js:1941-1943`
		//   `player.lose(card, ui.discardPile, "visible")`）。

		// 伊格诺斯之翼：CSV id=11，防具（黑桃 7，CSV 原值 ⇒ 不参与无色轮转）。
		// 卡面（创作者 2026-10-26 线上化定稿）：
		// 「每当你的武将回复体力时，将其改为对一名其他角色造成等量的伤害。
		//   你的普通【杀】具有吸血。」
		// ① 术语：CSV 原文的「英雄 / 生命值」按迁移规范线上化（英雄→武将、生命值→体力）；
		//    原文「你的英雄攻击时，若攻击力小于3，该攻击具有吸血」由创作者直接改成
		//    「你的普通【杀】具有吸血」，本实现只按定稿文案写，不再有「攻击力」概念。
		//    「敌方角色」按 2026-10-26 迁移规范第 4 条改写成「其他角色」（与实现一致）。
		// ② 回复改伤害：装备技能 `…_skill` 的 `{player:"recoverBegin"}` 分支；
		//    没有可指派的「其他角色」时**不 cancel**，回退成正常回复。
		// ③ 普通【杀】吸血：同一技能的 `{source:"damageAfter"}` 分支，取 `event.num`
		//    （= 本次**实际**伤害值，不固定 1；手册 §7.3）。
		// ④ 已知联动（卡面字面如此）：吸血产生的回复会被 ② 再改成伤害；转出的伤害
		//    **没有 `card`** ⇒ 不会再进 ③，无递归。

		// 恐惧战马：CSV id=12。坐骑（-1马），CSV 距离 -3。
		// 卡面：-3。亡语：在回合结束时，再次装备该坐骑。
		// 坐骑距离写在卡定义**顶层** `distance`，键名是 `globalFrom`（本体先例：
		// `card/standard.js:860` 赤兔 `distance: { globalFrom: -1 }`，subtype "equip4"）。
		// 「-3」＝该马把装备者的距离 -3：-1 马为 1 点，故 3 点写作 `globalFrom: -3`。


		// 守护者的力量：CSV id=15。锦囊。卡面：
		// 「使你抽到的下一张锦囊牌获得伤害+1，以及"你使用该牌后，你抽到的下一张锦囊牌会继承这些能力"。」
		// 【P2-v3 · 按创作者口径实现（2026-10-16）】
		//   · 打标记时机＝**你通过摸牌得到**下一张锦囊牌的那一刻（`drawAfter`，由常驻观察器
		//     `yomi_shouhuzhe_liliang_skill` 完成），**不是**"猜牌堆顺序"。
		//   · 标记内容＝`card.storage.yomi_guard = 1`；伤害 +1 由 `yomi_shouhuzhe_liliang_damage`
		//     在 `damageBegin1` 改写 `event.num` 落地（★旧写法用了不存在的裸钩子 `damageBegin`，
		//     这才是「没有任何效果」的直接原因）。
		//   · 用掉那张牌后，能力**继承给你下一次摸到的第一张锦囊**（自续链）：
		//     实现为 `player.storage.yomi_guard_pending` 待生效标记 + `drawAfter` 打标记。
		//   · 没有伤害的锦囊照样"获得 +1"，只是不产生伤害事件、自然无感 —— 与卡面一致。

		// 【2026-10-17 删除 · 创作者指令】圣徒泽瑞拉 / 净化的碎片（CSV id=20 一对）——
		//   这对牌**不在创作者的计划内**，是意外进入本包的，故从本包整体移除：
		//     · 卡定义 `yomi_shengtu_zeruila`（原 :490-503）
		//     · 衍生卡定义 `yomi_jinghua_suipian`（原 :581-591，在「灰流丽之笑」之后）
		//     · translate 两组共 7 行（原 :1182-1184 与 :1202-1205）
		//     · `list` 登记行 `["club", 6, "yomi_shengtu_zeruila"]`（原 :1217）
		//   ⚠ 两点必须知道：
		//     ① **CP 不回收** —— 本项目花色点数按「全局轮转发放」且游标归创作者手工维护
		//        （见工作区根 `花色点数分配记录.md`）。梅花 6 这一格**永久废弃、不重新分配**，
		//        因此「限一锁鸟」仍是红桃 7、「灰流丽之笑」仍是方块 8，编号保持不变。
		//     ② 衍生卡牌 `yomi_jinghua_suipian` 只被本卡引用，删除后**全仓零引用**，无悬挂。
		//   回滚：备份 `noname/_yomi_backup/yomi_pack_crossover.js.before-zeruila-removal-20261017-103856`，
		//        或 `git checkout` 提交 590d75563（删除前工作树即该提交，git status 干净）。

		// 限一锁鸟：CSV id=21。锦囊。卡面（【2026-10-17 创作者新设计】）：
		// 「任意角色的回合，有角色在摸牌阶段外从牌堆将牌加入手牌后可使用本牌。
		//   本回合，所有角色不得从牌堆将牌加入手牌。」
		// 【形式：弹窗】与「灰流丽之笑」一致，**不再由玩家从手牌主动打出**，
		//   而是观察器 `yomi_xianyi_suoniao_skill` 在每次满足条件时弹窗询问；
		//   确定 ⇒ 由观察器对真牌 `useCard`，卡的 content 开全局窗口。
		// 后半句：本回合全局拦截「从牌堆将牌加入手牌」——拦截体 `yomi_xianyi_suoniao_lock`
		//   在 `gainBefore` 里 `trigger.cancel()`（官方取消接口，gameEvent.ts:677）。
		// 窗口归属：全局 `_status.yomi_xianyi_active`（本回合所有角色均受限），
		//   由常驻清理体 `yomi_xianyi_suoniao_clear` 在 `phaseAfter` 清除。

		// 灰流丽之笑：CSV id=30。锦囊。卡面：
		// 「这个卡名的效果你一回合只能使用1次。①包含以下其中任意种效果的牌或技能发动时，
		//   你可使用本牌，使那个效果无效。（对限定技、锁定技无效）
		//   •从牌堆将牌加入手牌的效果 •从牌堆将牌移动到场上的效果 •从牌堆将牌送入弃牌堆的效果」
		// 一回合一次＝**每位持卡玩家各自**一次（卡面「你」）。
		// **A3 复审修正·清理缺失**：原实现只 `storage.yomi_huiliuli_used = true` 并挂
		//   `addTempSkill("..._used", {player:"phaseBeginStart"})`，但该临时技能的到期**只清技能、
		//   不清 storage**，且若技能被别的机制移除就再无重置路径 → 实际退化为「全局一次性」。
		//   现让清理载体 `yomi_huiliuli_zhixiao_used` 自己持有 `{player:"phaseBeginStart"}` 分支，
		//   在**该玩家自己回合开始**时无条件把 storage 复位，语义回到「每玩家每回合一次」。
		// 观察器常驻，filter 里直接检查发动者手上是否持有本卡。

	},

	skill: {
		// 索瑞森大帝之锤的装备技能：每个玩家的回合结束时，你可使其额外摸一张牌。
		// forced: true —— 让「是否发动本技能」这一层不再单独询问，玩家只需点一次 content 里的确认框。
		// 伊格诺斯之翼 · 血翼（装备技能，锁定）
		// 两个分支共用一条技能，用第三参 triggername / event.triggername 分流
		// （⚠️ 手册：判定步名只能用 event.triggername / filter 第三参，不能写 trigger.name === "xxxBegin"）
		yomi_yigenuosi_zhiyi_skill: {
			forced: true,
			trigger: { player: "recoverBegin", source: "damageAfter" },
			filter(event, player, triggername) {
				if (!player.isIn()) {
					return false;
				}
				if (triggername === "recoverBegin") {
					// 只看「这次回复**预期**回多少」（`event.num`），不与持有者的体力/上限做比较 ——
					//   **体力已满也照样转化**（迁移自《炉石传说》原效果：转化不经过体力，只跟回复数值挂钩）。
					//   可选目标为空时仍会接管（→ 空发，见 content）。
					return (event.num || 0) > 0;
				}
				// damageAfter 分支：只认「你使用的普通【杀】」造成的伤害
				if (!event.card || get.name(event.card) !== "sha") {
					return false;
				}
				if (get.nature(event.card)) {
					return false; // 普通【杀】= 无属性（火/雷【杀】不吸血）
				}
				return (event.num || 0) > 0;
			},
			async content(event, trigger, player) {
				if (event.triggername === "recoverBegin") {
					// 「等量」= 这次回复**预期**回的量（原始 `num`）——与持有者当前体力无关，
					//   3/4 体力被回复 3 点 ⇒ 就打 3 点伤害；满血被回复 ⇒ 一样打。
					const num = trigger.num || 0;
					if (num <= 0) {
						return;
					}
					// 可选目标 = 其他存活角色，且**排除正在休整（isOut）的人** —— 创作者裁定：
					//   场上只剩休整角色时，按「没有可选目标」处理。
					const canTarget = target => target !== player && target.isAlive() && !target.isOut();
					if (!game.players.some(canTarget)) {
						trigger.cancel(); // 空发：本应把回复改成伤害，没有对象 ⇒ 回复也没了
						game.log(player, "【未生效】伊格诺斯之翼 → 场上没有可选的其他存活角色，本次回复被取消");
						return;
					}
					// 锁定技：forced 选人（人类也不能取消）
					// 创作者 2026-10-26 定：卡面写「其他角色」，选人不在 filterTarget 里硬排除队友，
					// 只用 ai 给队友负分（本包纪律：负面效果不硬禁队友）。
					// ⚠️ 【2026-10-27 实机报错修复】`filterTarget` 的签名是 **(card, player, target)**，
					//   上一版写成 `(card, target)` ⇒ 第二参拿到的是**持有者自己**，
					//   于是 `target !== player` 恒为假 ⇒ 所有角色都点不亮；点空白处退出后回退成正常回复
					//   （用户实机：「弹窗出现但没有可选目标，点场中央就退出了」）。
					//   第三参才是候选目标，务必写全三个参数。
					const result = await player
						.chooseTarget({
							prompt: "伊格诺斯之翼：将本次回复改为对一名其他角色造成等量伤害",
							prompt2: "伤害量 " + num + " 点",
							filterTarget: (card, self, target) => canTarget(target),
							forced: true,
							ai(target) {
								const me = _status.event.player;
								const att = get.attitude(me, target);
								const hurt = Math.max(1, me.maxHp - target.hp); // 越残血量分越高
								return att < 0 ? 10 + hurt : att > 0 ? -10 - hurt : hurt;
							},
						})
						.forResult();
					const target = result.targets && result.targets[0];
					trigger.cancel();
					if (target) {
						await target.damage(num, player);
						game.log(player, "【已生效】伊格诺斯之翼 → 把", num, "点回复改为对", target, "造成等量伤害");
					}
					return;
				}
				// 吸血：回复量 = 本次实际伤害值
				const num = trigger.num || 0;
				if (num > 0) {
					await player.recover(num);
					game.log(player, "【已生效】伊格诺斯之翼 → 吸血回复", num, "点体力");
				}
			},
		},

		yomi_suoruisendadi_chui_skill: {
			forced: true,
			charlotte: true,
			trigger: { global: "phaseEnd" },
			filter(event, player) {
				return !!event.player;
			},
			async content(event, trigger, player) {
				const target = trigger.player;
				const result = await player
					.chooseBool(`索瑞森大帝之锤：是否令${get.translation(target)}额外摸一张牌？`)
					.set("ai", () => {
						// AI 判断：摸一张牌对绝大多数角色都是正面收益，所以**只给自己和队友**，
						// 绝不给敌方角色摸牌（`get.attitude > 0` 即友方；自己单独判一次）。
						return target === player || get.attitude(player, target) > 0;
					})
					.forResult();
				if (result.bool) {
					await target.draw(1);
					game.log(player, "【已生效】索瑞森大帝之锤 →", target, "额外摸 1 张牌");
				} else {
					game.log(player, "【未生效】索瑞森大帝之锤 → 放弃令", target, "额外摸牌");
				}
			},
		},

		// ——— 耐久标记技能（静态声明）———
		// 为什么必须静态：`marktext` → `lib.translate[skillId+"_bg"]` 的注册
		// （game/index.js:8837-8839）只发生在加载期 `game.finishSkill` 扫描
		// `Object.keys(lib.skill)` 时（game/index.js:9020）。运行时注入 lib.skill
		// 的标记拿不到 `_bg`，字形会回退成 `get.translation(裸id)[0]`。
		// 名称即「数字存放位置」：`player.storage[标记名]` 由 `player.updateMark`
		// 读取渲染（player.js:4891-4893），故每张牌一枚、互不干扰。
		// 先例：library/skill.js:84 `marktext: "🔥"`。
		yomi_hp_yomi_aixinnuosi_bilei: {
			nopop: true,
			marktext: "耐",
			mark: true,
			intro: {
				name: "埃辛诺斯壁垒·耐久",
				content(storage, player) {
					return `当前耐久：${player.storage.yomi_hp_yomi_aixinnuosi_bilei ?? 0}`;
				},
			},
		},

		yomi_hp_yomi_shijiezhishu_nenzhi: {
			nopop: true,
			marktext: "耐",
			mark: true,
			intro: {
				name: "世界之树的嫩枝·耐久",
				content(storage, player) {
					return `当前耐久：${player.storage.yomi_hp_yomi_shijiezhishu_nenzhi ?? 0}`;
				},
			},
		},

		// ——— CSV id=10 / 12 / 14 三张装备卡的技能 ———

		// 埃辛诺斯壁垒（CSV id=10）。卡面：「每当你的武将将要受到伤害，改为该武器失去1点耐久度。」
		// 触发点用 `player: "damageBegin1"`（⚠️ 旧注释与本包旧代码写的裸 `damageBegin` **不是可触发钩子**，
		//   详见下方 P2-v2 修复说明；本体防具改写"增减"伤害时用 damageBegin2/3）。
		// 「改为」＝把 `event.num` 置 0，本次伤害不再结算，转而扣 1 点耐久。
		// **耐久重置（根因修复）**：原挂 `equipEnd`，但引擎**不存在**该事件
		//   （全仓 grep `equipEnd` 零命中；装备入场的真实事件是 `equip`，
		//    player.js:9541 `game.createEvent("equip")` 且 `next.player = this`），
		//   导致重置与显示分支从未执行 → 「耐N」标记 60 局零出现。
		//   改挂 `equip`：在本武器**每次进入装备区时**把 `card.storage.hp`
		//   重置回卡定义 `hp`（`yomi_resetHp`）。被弃置/替换后再装回、
		//   或被亡语类效果找回重新装备时，耐久都是满的，不会带旧值（含 0）复活。
		// forced: true —— 「每当…改为…」是必发效果，没有「你可以」。（发动的确认由失耐久的询问承担）
		yomi_aixinnuosi_bilei_skill: {
			forced: true,
			charlotte: true,
			// 【P2 修复 2026-10-16 · 触发名订正】原写 `"equip"` —— **裸事件名根本不可触发**：
			//   引擎对每个事件只发 `<name>Before / <name>Begin / <name>End / <name>After`
			//   （gameEvent.ts:247-292：`await this.trigger(this.name + trigger)`），
			//   全仓 grep 除本包注释外**没有任何技能**用 `player: "equip"`；
			//   本体统一用 `equipAfter`（先例：character/bingshi/skill.js:64 `player: ["addJudgeAfter", "equipAfter"]`）。
			//   ⇒ 后果正是原注释里自己写下的「60 局零出现」：重置与显示分支**从未执行过**。
			//   改 `equipAfter`：本武器进入装备区、引擎也把装备技能挂好之后再重置耐久并显示。
			// 【P2 修复 v2 · 2026-10-16 两处订正】
			//   ① 伤害钩子 `"damageBegin"` → **`"damageBegin1"`**：裸 `damageBegin` 不是可触发钩子
			//      —— damage 的 content 只显式触发 `damageBegin1/2/3/4`（content.ts:12047-12059），
			//      全仓无任何技能用裸名 ⇒ 旧写法**从未在伤害时触发过**（这就是「一次伤害都没减免」的原因）。
			//      取 `damageBegin1`（最早的时机）承接「改为」语义：`event.num` 在 content.ts:12062 才被读取，
			//      此处置 0 一定生效；本体防具改写伤害用 2/3（standard.js:3411/3479/4044），
			//      但那是"增减"而非"取消"，故取 1。
			//   ② 钩子名要看**filter 第 3 参**（本体先例 standard.js:2482）、content 里看 `event.triggername`
			//      （content.ts:4284 逐字复制，本体先例 bingshi/skill.js:1666）——
			//      传进 filter/content 的事件对象始终是**父事件**（`equipAfter` 的对象名是 `"equip"`），
			//      上轮 v1 写成 `event.name === "equipAfter"` 因此全部失配。
			// 离场清标记已改为**卡牌自带 `onLose`**（见卡定义）：
			//   装备技能在离开装备区时会被 `removeEquipTrigger` 先卸掉，`loseAfter` 挂不住。
			trigger: { player: ["damageBegin1", "equipAfter"] },
			filter(event, player, triggerName) {
				if (triggerName === "equipAfter") {
					// 只在**本武器**进入自己的装备区时重置
					return event.card?.name === "yomi_aixinnuosi_bilei";
				}
				const card = yomi_getEquipCard(player, "yomi_aixinnuosi_bilei");
				return !!card && yomi_getHp(card) > 0;
			},
			async content(event, trigger, player) {
				// 分支一：本武器进入装备区 → 记录装备者并把耐久重置为卡定义 hp
				if (event.triggername === "equipAfter") {
					if (trigger.card) {
						trigger.card.storage.yomi_hp_owner = player; // 耐久显示归属
					}
					yomi_resetHp(trigger.card);
					game.log(player, "【已生效】埃辛诺斯壁垒 → 进入装备区，耐久重置为", yomi_getHp(trigger.card));
					return;
				}
				// （离场清标记不在本技能里做：见卡定义处的 `onLose`）
				const card = yomi_getEquipCard(player, "yomi_aixinnuosi_bilei");
				if (!card) {
					return;
				}
				// 【问题4(a) 修复】原实现在这里插了一次
				//   `player.chooseBool(\`埃辛诺斯壁垒：是否消耗1点耐久，抵消本次伤害？\`)`
				// 卡面是**强制**语义（「每当你的武将将要受到伤害，改为该武器失去1点耐久度。」，
				// 没有「你可以」），不应询问。已删除该询问，改为无条件结算。
				trigger.num = 0; // 「改为」——本次伤害不再结算
				await yomi_loseHp(card, player);
				game.log(player, "【已生效】埃辛诺斯壁垒 → 本次伤害被改为 0，武器耐久 -1（剩", yomi_getHp(card), "）");
			},
		},

		// 恐惧战马（CSV id=12）。卡面：「-3。亡语：在回合结束时，再次装备该坐骑。」
		// 距离部分由卡定义顶层 `distance: { globalFrom: -3 }` 承担（本体先例 standard.js:860 赤兔）。
		// 【P4 修复 2026-10-16】亡语的**检测**已搬到卡牌自带的 `onLose`（见卡定义）：
		//   旧实现挂在**装备技能**的 `loseAfter` 上（`event.type === "lose"` 判据另有"顶替时 type 是 equip"的漏判），
		//   而装备离场时 `removeEquipTrigger` 会先摘掉装备技能的 trigger（player.js:11728-11734）⇒ 两个原因叠加，
		//   该分支从未生效。本技能现在只作为「本坐骑在装备区」的声明式载体（保留是为了让
		//   `skills: [...]` 的声明式挂卸链路与 translate 保持一致），自身不带 trigger/content。
		yomi_kongjuzhanma_skill: {
			forced: true,
			charlotte: true,
			// 【2026-11-01 · R15】亡语会让它在回合结束时自动回装 ⇒ 弃置自己区域内的牌时**优先弃它**，
			//   等于少弃一张牌。引擎的弃装备 AI 读 `hasSkillTag("unequip_ai")`
			//   （先例：诸葛连弩 standard.js:3686）。纯 AI 通路，玩家操作不受影响。
			ai: { unequip_ai: true },
		},

		// 恐惧战马·亡语结算体：**常驻挂载**（由卡牌 `onLose` 里 `addSkill`，而非 `addTempSkill`），
		//   在自己的「回合结束时」把该坐骑重新装备，结算完自行 `removeSkill`。
		// 【P5 修复·为什么不用 addTempSkill】引擎派发事件时先跑到期循环（gameEvent.ts:585-621
		//   `delete player.tempSkills[skill]; player.removeSkill(skill);`），**之后**才收集钩子（:623-626）
		//   ⇒ 若到期点写成同一个 `phaseEnd`，技能会先被卸掉、自己的 content 永不执行。
		//   （旧注释引用的 `player.js:9529` 先例经 ECNU 复查核对**与该行内容不符**，一并删掉。）
		yomi_kongjuzhanma_revive: {
			nopop: true,
			forced: true,
			charlotte: true,
			// 【V0.13.3 修复 · 回合归属（创作者 2026-10-18 定案）】
			//   卡面「在回合结束时，再次装备该坐骑」里的「回合」= **丢马当时正在进行的那一个回合**，
			//   不是「丢马者自己的下个回合末」。旧实现写的是 `trigger: { player: "phaseEnd" }`：
			//     · `player` 型触发器的钩子键是 `<playerid>_player_<事件>`（player.js:11096-11106），
			//       只有 `event.player === 该角色` 时才会被派发（gameEvent.ts:596
			//       `if (role !== "global" && player !== event[role]) return false;`）；
			//     · 而 `phaseEnd` 事件的 `player` 正是「本回合的行动者」。
			//   ⇒ 马若在**别人的回合**里被拆掉，这个钩子在整个回合里根本不轮到它，
			//     要等丢马者自己的回合末才命中 —— 也就是实测看到的「拖一个回合才回来」。
			//   现在改为**全局型**：任一名角色的 `phaseEnd` 都给一次机会，由 filter 决定要不要结算。
			//   `phaseEnd` 的可触发性已按铁律 5 从派发规则确认：
			//     ① 阶段表 `["phaseZhunbei","phaseJudge","phaseDraw","phaseUse","phaseDiscard","phaseJieshu"]`
			//        （content.ts:4672）+ 每个阶段事件照常走 `name+"Before/Begin/End/After"`
			//        （gameEvent.ts:247-292），`phaseJieshuEnd` 必然紧随 `phaseJieshu` 之后；
			//     ② `phase` 内容在阶段表跑完后**直接** `await event.trigger("phaseEnd")`（content.ts:4907-4914），
			//        与 `phaseJieshu` 是否被跳过无关。
			//   `phaseEnd` 事件**没有** `target`，故只能走 global 型；filter/content 自己判 `event.player`。
			trigger: { global: "phaseEnd" },
			// 持有者必须始终在本轮的候补名单里，否则全局钩子会被引擎按「候选持有者」筛掉：
			//   全局型技能只有在 `lib.hook.globalskill[global_<事件>]` 里**且持有者仍在
			//   `lib.skill.globalmap` 的候选集里**时才进 doing 名单（game/index.js:6339-6342
			//   写入 + gameEvent.ts:623-625 读取）。
			//   亡语登记时（onLose）会**顺手 `addSkill` 到本回合行动者身上**（见卡定义处的说明），
			//   所以即便摸马者（本技能持有者）不在本回合、甚至已经阵亡，这个钩子依然会在
			//   **本回合**的 `phaseEnd` 命中 —— 阵亡者能收到全局钩子是靠 `forceDie`
			//   （普通技能在 createTrigger 里对已阵亡角色直接 return，game/index.js:6004-6006）。
			forceDie: true,
			filter(event, player) {
				// 【2026-11-03 lead 修 · K2/K4】以**队列**为唯一真源（旧实现只看一个布尔位，
				//   位与单槽可能不同步 ⇒ 技能被判"有事可做"却拿不到牌，或反过来）。
				const q = player.storage.yomi_kongjuzhanma_queue;
				if (!Array.isArray(q) || !q.length) {
					if (player.storage.yomi_kongjuzhanma_pending) {
						player.storage.yomi_kongjuzhanma_pending = false; // 顺手清掉不同步的旧位
					}
					return false;
				}
				// ① 只在本回合行动者的回合末结算（每个 phaseEnd 都问，别写 `=== 自己`，那正是本轮要修的错）
				if (!event.player) {
					return false;
				}
				// ② 【2026-11-03 改】不再"已经有一匹马装备着就整段跳过"——
				//    那会让队列里剩下的牌永远得不到结算（旧实现下"201 次登记无任何日志"的直接原因之一）。
				//    改成 content 里逐张判断（已在本方装备区的那张单独作废）。
				return true;
			},
			async content(event, trigger, player) {
				// 【2026-11-03 lead 修 · K4】每个 phaseEnd 只结算**队列里的第一张**（马栏只有一个，
				//   同一时点结算两张会互相顶掉）；剩下的留到下一次 phaseEnd。
				const maQueue = player.storage.yomi_kongjuzhanma_queue;
				const card = Array.isArray(maQueue) && maQueue.length ? maQueue.shift() : null;
				const maHasMore = Array.isArray(maQueue) && maQueue.length > 0;
				player.storage.yomi_kongjuzhanma_pending = maHasMore;
				if (!maHasMore) {
					player.storage.yomi_kongjuzhanma_card = null; // 兼容：老的单槽字段一并清掉
				}
				// 先摘技能：它是一次性的结算体，任务完成即卸（不留常驻条目）。
				// `removeSkill` → `removeSkillTrigger` 会把本技能从每个 `lib.hook[...]` 桶里摘掉
				// （player.js:11840 → 11771-11785），所以这里必须**已经**通过了 filter 再卸。
				player.removeSkill("yomi_kongjuzhanma_revive");
				// 本回合行动者身上的那份「临时持有者」副本也一并清掉（见卡定义处 onLose 的 ②）。
				// 注意 `trigger` **就是**被触发的 `phaseEnd` 事件本身（content.ts:4283 `next._trigger = trigger;`），
				// 它的 `player` 是本回合行动者；不能用 `event.player`（技能事件的 player 恒为技能持有者）。
				const actor = trigger.player;
				if (actor && actor !== player) {
					actor.removeSkill("yomi_kongjuzhanma_revive");
				}
				// 【2026-11-03 lead 修 · K4】队列还有剩 ⇒ 重新挂上，下一次 phaseEnd 继续结算
				if (maHasMore) {
					player.storage.yomi_kongjuzhanma_pending = true;
					player.addSkill("yomi_kongjuzhanma_revive");
					game.log(player, "【排队】恐惧战马·亡语队列剩", maQueue.length, "张，等下一个回合结束时回装");
				}
				if (!card) {
					game.log(player, "的恐惧战马亡语作废：登记信息丢失（未记录牌）");
					return;
				}
				// 【2026-11-03 G9 ②】`isAlive` 是**方法**（player.js:13051），旧写法 `!player.isAlive` 是对函数取反
				//   ⇒ **恒为假** ⇒ 这道阵亡守卫从来没生效过（实测 3/8 例失败是「玩家已阵亡却照样回装」）。
				if (!player.isAlive() || player.isOut()) {
					game.log(card, "的亡语作废：", player, "已阵亡或离场，无法重新装备");
					player.storage.yomi_kongjuzhanma_card = null;
					return;
				}
				// 【P7 · 订正上一轮的错误推断（ECNU 复查已证实，我也复核了行号）】
				//   `player.lose(result.cards, "visible")` 里的 `"visible"` **不是位置**，而是显示标志：
				//     player.js:8834-8835 `else if (arg == "visible") { next.visible = true; }`；
				//   位置未给时会**默认落到弃牌堆**：
				//     player.js:8853-8855 `if (next.position == undefined) { next.position = ui.discardPile; }`。
				//   ⇒ 被顶掉的装备牌**确实在弃牌堆**，原先 `=== "d"` 的判据本来是对的（我上轮的"根因"是错的）。
				// 【V0.13.3 · 找回链路重写：不再有"什么都不打就 return"的出口】
				//   旧实现在 `pos !== "d"` 时纯静默 `return`，最要命的是：
				//   `lose` 内容对走 `ui.discardPile` 的牌会先 `card.remove()` 再从 `event.position`
				//   重挂（content.ts:11849-11868 的搬运段 + 11864-11897 的 `card.goto/remove`），
				//   于是"弃牌堆里这张牌此刻的 DOM 位置"并不是可靠的唯一判据。
				//   现改为：**先按登记时记下的实体牌找，找不到就按牌名兜底找一张**，两条路都留日志。
				//   · `card.cards?.[0]`：装备区条目可能是包装牌（VCard），实体牌在 `.cards` 里。
				const real = card.cards?.[0] || card;
				// 【2026-11-03 lead 修 · K2】这张牌已经在本方装备区 ⇒ 本次登记作废（多份同名牌时避免重复顶替）
				// 【2026-11-03 G9 ③】比对必须按**实体牌**：`getCards("e")` 返回的可能是 VCard 包装，
				//   直接 `includes(real)` 会**恒为假** ⇒ 作废判据失效 ⇒ 幻影登记照样走完 equip 流程（实测 5/8 例）。
				const yomiInEquip = !!real && player.getCards("e").some(c => c === real || (Array.isArray(c.cards) && c.cards[0] === real));
				if (yomiInEquip) {
					game.log(real, "【未生效】恐惧战马·该次亡语登记作废（这张牌已在本方装备区）");
					return;
				}
				let pos = get.position(real, true);
				let target = real;
				if (pos !== "d" || !pos) {
					// 兜底：在弃牌堆里按牌名找一张同名实体牌（同名牌只有一张，通常就是它本人）
					// 【2026-10-25 修复】`childNodes` 是 DOM NodeList（array-like，无 `.find`）；旧写法 `(… || []).find(…)`
					//   只在 discardPile 为空时才走到 []，正常局必炸 `find is not a function`（自动对局第 5/15 局），亡语静默丢失。
					const found = Array.from(ui.discardPile?.childNodes || []).find(node => node.name === card.name);
					if (found) {
						target = found;
						pos = "d";
					}
				}
				if (pos !== "d") {
					// 真的不在弃牌堆：可能被【顺手牵羊】类拿走、可能已在别人装备区、可能被销毁
					game.log(real, "的亡语未生效：该牌不在弃牌堆（当前位置：", pos || "未知", "），无法找回");
					return;
				}
				// 【P8 修复 · 为什么"找回"这一步没生效（用户日志：`已收回手牌（位置 d）`）】
				//   `player.gain()` 走的是「从某个归属者手里取走」的流程（其内部先找 get.owner 再 lose），
				//   对**弃牌堆里、无归属**的牌是**空转**（实测位置原地不动）。
				//   改用引擎的**直接入手**接口 `player.directgain(cards)`（本体先例 character/diy/skill.js:7303），
				//   它只做"把牌插进手牌"的 DOM 搬运、不看来源区域。
				player.directgain([target]);
				if (!player.getCards("h").includes(target)) {
					game.log(target, "的亡语失败：该牌未能进入手牌（位置：", get.position(target, true) || "未知", "）");
					return;
				}
				// 【V0.13.3 新增 · 创作者定案：坐骑位被占用时**强制顶掉**原来的坐骑】
				//   旧实现用 `!player.getEquip("yomi_kongjuzhanma")` 当门槛，位子被别的马占着就整段跳过，
				//   于是"该回来却没回来"，且一个日志都不打。
				//   现在：先把非本牌的坐骑弃掉（`player.discard` 会走完整的 lose/discard 管线，
				//   被顶掉那匹马自己的 `onLose` 也会正常触发、正常登记它自己的亡语），再装备本牌。
				//   ⚠️ 这里用 `player.discard` 是**安全**的：牌就是 `player` 自己的、在自己装备区，
				//      `lose` 的 `getCards("hejsx")` 白名单（player.js:8842-8845）必然命中，
				//      不会出现猎马风暴那种"打了日志却没动牌"的静默剔除。
				const occupied = player.getEquip(4); // equip4 = -1 马栏（-3 坐骑的槽位）
				if (occupied && occupied.name !== "yomi_kongjuzhanma") {
					game.log(occupied, "因【恐惧战马】亡语回归被顶替，进入弃牌堆");
					await player.discard(occupied);
					// 回读：确认真的离开了装备区，否则把原因说清楚（不给静默失败）
					if (player.getEquip(4) === occupied) {
						game.log(occupied, "未能离开装备区（位置：", get.position(occupied, true) || "未知", "），本次将按占用处理");
					}
				}
				await player.equip(target);
				// 【2026-11-03 lead 修 · K1】装备结果**不能立刻读回**：
				//   实测日志同一秒出现「亡语未生效（坐骑位当前：空）」紧接「装备了 恐惧战马」——
				//   `await player.equip()` 返回时装备 content 还没跑完，读回必然看到旧状态（假失败 23 次/10 局）。
				//   改为最多等 1 秒（20 × 50ms）再判：读到算成功，读不到才算失败。
				// 【2026-11-03 G9 诊断】把实际等待轮数记下来：成功要等几轮 = 这 1 秒上限够不够的直接证据
				let waited = 0;
				for (; waited < 20 && !player.getEquip("yomi_kongjuzhanma"); waited++) {
					await new Promise(resolve => setTimeout(resolve, 50));
				}
				if (player.getEquip("yomi_kongjuzhanma")) {
					// 【2026-11-03 G1】结算类日志统一前缀：【已结算】= 这张牌的效果确实落地
					game.log(target, "【已结算】恐惧战马·亡语回装成功（队列剩", Array.isArray(maQueue) ? maQueue.length : 0, "张；等待", waited, "×50ms）");
				} else {
					const now = player.getEquip(4);
					game.log(target, "【未生效】恐惧战马·亡语未能装回装备区（坐骑位当前：", now ? get.translation(now) : "空", "）");
					// 【2026-11-03 G9 · 只加诊断，不改行为】分清「真失败」与「假失败（equip 动画 >1s）」：
					//   上一轮 G9 第一版就是被同一个坑骗过（读回时机太早 ⇒ 假失败 23 次/10 局）。
					//   下一次再出现这条，直接看：target 是不是实体牌 / 现在在哪 / 是否还在手里 / 坐骑位被谁占 / 等了多久。
					game.log(
						"【诊断·恐惧战马】target===real?",
						target === real,
						"｜target位置=",
						get.position(target, true) || "未知",
						"｜还在手牌?",
						player.getCards("h").includes(target),
						"｜已进装备区?",
						player.getCards("e").includes(target),
						"｜坐骑位(equip4)=",
						now ? now.name : "空",
						"｜玩家存活?",
						!!player.isAlive(),
						"｜已等待=",
						waited,
						"×50ms"
					);
				}
			},
		},

		// 世界之树的嫩枝（CSV id=14）。卡面：
		// 「登场技:弃掉你的2张手牌。亡语:摸五张牌。每回合失去1点耐久度。(在任意你指定的时刻)」
		// · 登场技＝本防具进入装备区时：弃 2 张手牌（不足则全弃，按手册 §7.1 无「以」字规则）。
		// · 失耐久的时机：**装备者自己的结束阶段，必发**（2026-10-16 创作者改定）。
		//   原设计「(在任意你指定的时刻)」曾降级为"每回合末询问一次"，操作繁琐且易漏点，已废弃；
		//   卡面文案 `_info` 同步改为「结束阶段，你失去1点耐久度。」。
		// · 亡语＝该防具**离场**时摸五张牌（不用无先例的 onLose 钩子）。
		// 登场技 / 亡语 / 失耐久三个分支的钩子分别是
		//   `equipAfter`（本装备进入装备区）、`loseAfter`（本装备离场）、`phaseJieshuBegin`（自己的结束阶段）。
		//   ⚠ 判定分支**不能**看 `trigger.name`（那只等于父事件名：equip / lose / phaseJieshu），
		//      必须看 `event.triggername`（钩子名）—— 详见埃辛诺斯技能处的说明与 §七 档案。
		//   ⚠ 历史错因两跳：原写 `equipEnd`（引擎无此事件）；后改 `equip`（裸名不可触发）。
		yomi_shijiezhishu_nenzhi_skill: {
			forced: true,
			charlotte: true,
			// 【P2 修复 2026-10-16 · 与埃辛诺斯同一根因】`"equip"` 是**不可触发的裸事件名**
			//   （引擎只发 `<name>Before/Begin/End/After`，见本包头部说明）⇒
			//   本防具的「登场技·弃2张手牌」与耐久重置分支从未执行过。改 `equipAfter`。
			// 【P2 修复 v2 · 2026-10-16】
			//   ① 钩子名一律改看 filter 第 3 参 / content 的 `event.triggername`
			//      （原因同埃辛诺斯：父事件名不含 After/Begin 后缀）。
			//   ② 「失耐久」时机按创作者要求改定：由原「每回合末询问一次（任意时点）」
			//      改为**装备者自己的结束阶段必发**（`phaseJieshuBegin`），卡面文案已同步。
			// 离场（标记清除 + 亡语）已改为**卡牌自带 `onLose`** 承担（见卡定义处），
			// 因为装备技能在离开装备区时会被 `removeEquipTrigger` 先卸掉、`loseAfter` 挂不住。
			trigger: { player: ["equipAfter", "phaseJieshuBegin"] },
			filter(event, player, triggerName) {
				if (triggerName === "equipAfter") {
					return event.card?.name === "yomi_shijiezhishu_nenzhi";
				}
				return true;
			},
			async content(event, trigger, player) {
				// 分支一：登场技——本防具刚进入自己的装备区，弃 2 张手牌，并标记「已登场」
				if (event.triggername === "equipAfter") {
					const card = trigger.card;
					if (card) {
						card.storage.yomi_fromEquip = true; // 亡语前置条件：本牌确实曾在自己装备区
						card.storage.yomi_hp_owner = player; // 耐久显示归属
						yomi_resetHp(card); // 每次进装备区把耐久重置回卡定义 hp
						game.log(player, "【已生效】世界之树的嫩枝 → 进入装备区，耐久重置为", yomi_getHp(card));
					}
					// 【P3 修复】弃哪些牌由**玩家自己选**（创作者要求），不再自动弃前两张。
					//   卡面「弃掉你的2张手牌」无「可以」⇒ 弃牌本身强制（forced: true），
					//   但选择权归玩家 ⇒ 用 `chooseToDiscard` 让本人挑选。
					const count = Math.min(2, player.countCards("h"));
					if (count > 0) {
						await player
							.chooseToDiscard({
								position: "h",
								selectCard: [count, count],
								forced: true,
								prompt: `世界之树的嫩枝（登场技）：请弃置${count}张手牌`,
							})
							// 【2026-11-01 · R14】AI 优先弃**非防具**：保住手中其它防具，
							//   等本防具装上（其在装备区 equipValue = 0）后，用那件防具顶掉它 ⇒ 触发亡语摸 5（3 牌换 5 牌）。
							//   只走 chooseToDiscard 的 ai 通路 ⇒ 玩家仍可自由选牌。
							.set("ai", c => ((get.subtypes(c, false) || []).includes("equip2") ? -99 : 1))
							.forResult();
					}
					return;
				}
				// 分支三：**结束阶段**失去 1 点耐久度（2026-10-16 按创作者要求改定）
				//   原设计「(在任意你指定的时刻)」降级为"每回合末询问一次"，操作繁琐且容易漏点；
				//   现改为固定发生在**装备者自己的结束阶段**、必发、不再询问。
				//   卡面文案 `yomi_shijiezhishu_nenzhi_info` 已同步改成「结束阶段，你失去1点耐久度。」
				if (event.triggername === "phaseJieshuBegin") {
					const tickCard = yomi_getEquipCard(player, "yomi_shijiezhishu_nenzhi");
					if (tickCard && yomi_getHp(tickCard) > 0) {
						const hpBefore = yomi_getHp(tickCard); // 【G1】纯观测
						await yomi_loseHp(tickCard, player);
						game.log(player, "【已生效】世界之树的嫩枝 → 结束阶段失去 1 点耐久（", hpBefore, "→", yomi_getHp(tickCard), "）");
					} else if (tickCard) {
						game.log(player, "【未生效】世界之树的嫩枝 → 耐久已为 0，本次不再失去");
					}
				}
			},
		},

		// ——— CSV id=15 / 20 / 21 / 30 四张锦囊卡 + 衍生牌的技能 ———

		// 守护者的力量（id=15）：链式继承观察器。
		// 作用：① 把「伤害+1」挂在被标记的锦囊牌上（card.storage.yomi_guard=1）；
		//      ② 该牌被**使用**后，把「+1 与 继承」转挂到再下一张锦囊（自续链）。
		// 事件：`global: "useCardAfter"` 转发链；`global: "drawAfter"` 补挂（牌堆里没有锦囊时）。
		yomi_shouhuzhe_liliang_skill: {
			forced: true,
			charlotte: true,
			// 【P2-v3】触发角色由 `global` 收窄为 `player`：卡面主语是「**你**抽到 / 你使用该牌后」，
			//   即只认**持有该能力者本人**的摸牌与用牌（别人摸到/用掉那张带标记的牌不算你这条链）。
			// 【复查采纳】曾加过 `useCard1` 开"窗口标记"`yomi_guard_firing` 来给伤害 +1 提供判据，
			//   但那套是**冗余且危险**的：`damage()` 本身就会从当前事件继承 `card`（player.js:8955-8960
			//   `if (!next.card) next.card = event.card;`，而锦囊的 content 事件已带 `next.card`），
			//   所以 `event.card.storage.yomi_guard` 判据本来就够用；窗口标记反而会把无关伤害也算上 +1。
			//   已移除窗口标记，只留 `useCardAfter`（转移/回收）与 `drawAfter`（打标记）。
			trigger: { player: ["useCardAfter", "drawAfter", "gainAfter", "loseAfter", "loseAsyncAfter"] },
			filter(event, player, triggerName) {
				// 【P2 修复 v2】钩子名看第 3 参：`event.name` 只会是 "useCard"/"draw"/"gain"/"lose"
				if (triggerName === "useCardAfter") {
					// 只看「带标记的锦囊牌」被使用
					return get.type(event.card, "trick") === "trick" && !!event.card?.storage?.yomi_guard;
				}
				if (triggerName === "loseAfter" || triggerName === "loseAsyncAfter") {
					// 【复查采纳·标记回收】你手里那张带标记的锦囊若**从未被打出**就离开了你的手牌，
					//   标记会留在牌实例上；被洗回牌堆后任何人抽到再用就凭空多出 +1（历史同类坑）。
					//   loseAsyncAfter 覆盖"牌被别人拿走"那条通道。
					// 【P7 关键修复 · 「伤害永远 +1 不了」的真根因（ECNU 复查定位 + 我已核实行号）】
					//   **打出这张牌本身就是一次 lose**：`useCard` 第 0 步是
					//     `ownerx.lose(ownerCards, "visible", ui.ordering).set("type", "use")`（**content.ts:10059**），
					//   它会派发 `loseAfter`。原分支**不看 type** ⇒ 标记在**刚打出的瞬间**就被自己摘掉，
					//   随后 `damageBegin1` 读 `event.card.storage.yomi_guard` 已是 undefined ⇒ 永不 +1；
					//   `useCardAfter` 的"能力转移"分支也因为同一原因失效 ⇒ 整条链静默断裂。
					//   故只回收"真·离场"：`undefined`（普通 lose）/`"discard"`（被弃置）/`"equip"`（被顶替）；
					//   `"use"`（打出）与 `"gain"`（被别人拿走）**一律不动标记** ——
					//   "打出"那条由 `useCardAfter` 分支负责转移 pending 并摘标记。
					const loseType = event.type;
					if (loseType === "use" || loseType === "gain") {
						return false;
					}
					return !!event.cards?.some?.(card => card.storage?.yomi_guard);
				}
				// drawAfter / gainAfter：玩家身上还挂着「待生效」时才需要补挂
				// （gainAfter 用于兜住"不经 draw 事件、直接从牌堆拿到手"的效果，见下方 content 注释）
				if (!player.storage.yomi_guard_pending) {
					return false;
				}
				const gained = event.result?.cards || event.cards || [];
				return Array.from(gained).some(card => get.type(card, "trick") === "trick");
			},
			async content(event, trigger, player) {
				// 分支一：带标记的锦囊被使用 → 把能力转移到再下一张锦囊（自续链）
				if (event.triggername === "useCardAfter") {
					const used = trigger.card;
					if (!used?.storage?.yomi_guard) {
						return;
					}
					delete used.storage.yomi_guard; // 能力随这张牌消耗掉
					// 【P2-v3】继承同样改为"待生效"：效果延续到**你下一次摸到的第一张锦囊**，
					//   不再猜牌堆顺序（卡面：「你使用该牌后，你抽到的下一张锦囊牌会继承这些能力」）。
					player.storage.yomi_guard_pending = true;
					game.log(player, "【已生效】守护者的力量 → 带标记的锦囊已打出，能力继承给下一张摸到的锦囊");
					return;
				}
				// 分支二：待生效状态下玩家摸到锦囊 → 挂给刚摸到的那张
				if (event.triggername === "loseAfter") {
					// 标记回收：带标记的锦囊没被打出就离手 ⇒ 立刻摘掉标记（防随牌回收而泄漏）
					for (const c of trigger.cards || []) {
						if (c?.storage?.yomi_guard) {
							delete c.storage.yomi_guard;
							game.log(c, "【未生效】守护者的力量 → 带标记的锦囊未被打出就离手，标记回收（防随牌泄漏）");
						}
					}
					return;
				}
				if (event.triggername === "drawAfter" || event.triggername === "gainAfter") {
					// 【P6 加宽】drawAfter 是常规摸牌；gainAfter 兜住"直接从牌堆把牌拿到手"的效果
					//   （本体先例 character/refresh/skill.js:16592 `player.gain(get.cards(2))` 这类不经 draw 事件），
					//   两类都算"你得到了一张锦囊"。过滤已在 filter 里做过（必须是锦囊），这里再来一道保险。
					if (!player.storage.yomi_guard_pending) {
						return;
					}
					// 【P4 修复 · 「完全没有效果」的真根因】draw 事件**不设 `event.cards`**：
					//   draw 的 content 结尾是 `event.result = { bool: true, cards }`（**content.ts:10897-10900**），
					//   摸到的牌只存在于 `event.result.cards` 里。
					//   旧写法读 `trigger.cards` ⇒ 恒为 undefined ⇒ 永远拿不到刚摸到的牌 ⇒ **打标记从未发生**
					//   （这就是用户实测「守护者的力量没有任何效果」的原因；两张 +1 相关日志因而也就不会出现）。
					//   兼容起见两个字段都读。
					const drawn = trigger.result?.cards || trigger.cards || [];
					const got = Array.from(drawn).filter(card => get.type(card, "trick") === "trick");
					if (!got.length) {
						return; // 这次摸到的都不是锦囊 ⇒ 待生效标记继续留着，等下一次摸到锦囊
					}
					const card = got[0];
					if (!card.storage.yomi_guard) {
						card.storage.yomi_guard = 1;
						player.storage.yomi_guard_pending = false;
						game.log(card, "【已生效】守护者的力量 → 该锦囊获得【伤害+1】");
					}
				}
			},
		},

		// 守护者的力量：伤害+1 的落地体。挂在被标记锦囊的使用者身上（常驻，非临时）。
		// 事件：`source: "damageBegin1"`，读 `card.storage.yomi_guard` 改写 `event.num + 1`。
		yomi_shouhuzhe_liliang_damage: {
			nopop: true,
			forced: true,
			charlotte: true,
			// 【P2-v3 修复 · 「没有任何效果」的直接原因】钩子原写裸 `"damageBegin"` ——
			//   **引擎没有这个钩子**：damage 的 content 只显式触发 `damageBegin1/2/3/4`
			//   （content.ts:12047-12059），全仓无技能用裸名 ⇒ 这个技能**从未触发过**。
			//   改 `damageBegin1`：`event.num` 到 content.ts:12062 才被读取，此时 +1 一定生效。
			trigger: { source: "damageBegin1" },
			filter(event, player) {
				// 判据：造成这次伤害的牌带 yomi_guard 标记（真实牌实例也可能只挂在 event.cards[0] 上，两处都看）。
				// 【复查采纳】不需要"窗口标记"：即使【火攻】那种写法 `target.damage(num, player, "fire")` 不显式传牌，
				//   `damage()` 也会从当前事件继承 `card`（player.js:8955-8960），而锦囊的 content 事件本身带 `card`。
				return !!(event.card?.storage?.yomi_guard || event.cards?.[0]?.storage?.yomi_guard);
			},
			async content(event, trigger, player) {
				// 「这张锦囊牌不论有没有伤害，都获得伤害+1」—— 没伤害的锦囊自然无感（不产生伤害事件就不到这里）
				trigger.num += 1;
				game.log(trigger.card, "【已生效】守护者的力量 → 伤害 +1");
			},
		},

		// 限一锁鸟（id=21）观察器：维护「一回合内、摸牌阶段外」各角色的摸牌次数。
		// 事件：`global: "drawAfter"` 计数；外加 `player: "phaseEnd"` 分支做**本人回合末清理**。
		// A2 修正：计数与达标标记都写在**摸牌者本人** `storage` 上，不再用全局 `_status`。
		//   本技能由 addTempSkill(...,{player:"phaseEnd"}) 挂在**用牌者**身上，
		//   故 `player` 型 phaseEnd 即「用牌者本人回合结束」，清理动作在该分支内执行。
		yomi_xianyi_suoniao_skill: {
			forced: true,
			charlotte: true,
			// 【2026-10-17 根因2修复 · 创作者口径】观察者必须同时覆盖**两条**取牌路径：
			//
			//   路径 A「正常摸牌」：`player.draw()` → 引擎建 `draw` 事件
			//     （`player.js:7869`）→ 其 content 内再 `player.gain(cards, ...)`
			//     （`content.ts:10891-10905`）。
			//     此路径**只在 `draw` 事件结算后**派发 `drawAfter`。
		//
			//   路径 B「技能直取牌堆」：技能自己 `player.gain(card)` 从 `ui.cardPile` 取牌
			//     （如测试武将「调度」`yomi_char_test/skill.js` 的
			//      `await player.gain(card, "gain2")`）。
			//     ⚠️ 此路径**根本不建 `draw` 事件** —— `"gain2"` 只是动画字符串
			//     （`player.js:8591/8712` 读它只做动画），父链上没有 `draw`。
			//     ⇒ 只钩 `drawAfter` 时，「调度」这条路**永远不弹窗**，
			//       正是创作者报告「调度从牌堆拿牌后还是不弹窗」的真根因。
			//
			//   故这里改为同时钩 `drawAfter`（路径 A）+ `gainBefore`（路径 B）。
			//   两个钩子对**同一次正常摸牌**都会命中（drawAfter 与内层 gain 的 gainBefore），
			//   由 content 里的事件级标记 `__yomiXianyiAsked` 收口，**只问一次**。
			// 【2026-10-17 创作者口径 · 动画顺序】改为 `gainAfter`：
			//   创作者要求「**先摸到牌，再弹窗询问**是否发动锁鸟」。
			//   `gainBefore` 时牌尚未进手（gameEvent.ts:262 的 Before 早于 content），
			//   故改用 `gainAfter`（牌已进手）。`drawAfter` 保留，覆盖正常摸牌。
			//   ⚠️ `gainAfter` 时牌已离开牌堆，**不能**再 `get.position` 判来源 ——
			//   来源由记录技能 `yomi_xianyi_pile_watch` 在 `gainBefore` 阶段写下。
			trigger: { global: ["drawAfter", "gainAfter"] },
			filter(event, player, triggerName) {
				// 【2026-10-17 补漏】若这次取牌**已被灰流丽无效**（内层 gain 被 cancel），
				//   则不应再为它询问锁鸟 —— 否则会为一次「没发生的摸牌」弹窗。
				//   为什么需要：`draw` 的 content 在 `await next`（内层 gain）之后
				//   **无条件**写 `event.result = { bool: true, cards }`
				//   （`content.ts:10898-10901`），所以即使 gain 被取消，`drawAfter` 照样派发。
				//   判据依据：`cancel()` 会写 `this._cancelled = true` 并 `finish()`
				//   （`gameEvent.ts:684-686`、`:672-676`）。
				//   检查对象：本次事件本身（gainAfter 路径）或其父链上的 gain（drawAfter 路径）。
				// 【2026-10-17 修正】「这次取牌是否已被灰流丽无效」的判定。
				//
				//   ⚠️ 旧实现有两个错（都已修）：
				//     ① 用 `ev.finished === true` 判断 —— 但 `finished` 对**每个正常结束的事件**
				//        都是 true（`gameEvent.ts:672-675` 的 `finish()` 无条件设置），
				//        只有 `_cancelled` 才代表「被 cancel」（`:684`）。
				//     ② 沿**父链**找 gain —— 但锁鸟钩 `drawAfter` 时 trigger 是 **draw 事件**，
				//        而被取消的 gain 是 draw 的 **child**（draw content 里 `await next`），
				//        **不在父链上**，永远找不到 ⇒ 检测必然失效。
				//   ⇒ 改为：信任灰流丽在**祖先 draw** 上打的 `__yomiCancelled` 标记。
				if (event.__yomiCancelled) {
					return false;
				}
				if (event.name === "gain" && event._cancelled === true) {
					return false;
				}
				// 【2026-10-17 回归修复 · 阻塞】本回合若**已经开锁**
				//   （`_status.yomi_xianyi_active === true`），则无需再追问 ——
				//   否则本技能与拦截体 `yomi_xianyi_suoniao_lock` **同钩 `gainBefore`**
				//   且 priority 同为 0（`get/index.js:621-647` 默认 0），
				//   排序退化为按座位插入序（`gameEvent.ts:622-626`）：
				//   若观察器先于拦截体执行，会出现「锁已经开了还在问你要不要用锁鸟」
				//   → 答「是」则再次 `useCard` → **重复弹窗 + 重复消耗牌**。
				//   这是「观察器本轮开始钩 gainBefore」新引入的竞态，必须短路。
				if (_status.yomi_xianyi_active) {
					return false;
				}
				// 【2026-10-17 真根因修复】原判据 `drawer.phaseNumber !== 1` **完全错误**：
				//   `player.phaseNumber` 是**回合**计数器（每回合开始 +1，
				//   content.ts:3370-3380 `player.phaseNumber++`），**不是阶段序号**。
				//   故第 1 回合内它恒为 1 —— 包括出牌阶段摸的牌，
				//   于是整个第 1 回合的所有摸牌都被误判为「摸牌阶段内」而排除。
				//   实测证据：对局里每条 drawAfter 都是 `pn: 1` / `ret: false`。
				//
				// 正确判据：取当前阶段的**名字**。`event.currentPhase`
				//   （"phaseDraw" / "phaseUse" …）由引擎写在 `phase` 事件上
				//   （content.ts:4866-4869），draw 事件的父链会经过它。
				const drawer = event.player;
				if (!drawer || !drawer.isAlive()) {  // 【2026-11-03 ④】补括号
					return false;
				}
				// ── 路径区分 ──
				//   ⚠️ 钩子名只能从**第 3 参**取：在 `gainBefore` 钩子里 `event.name`
				//   恒为 `"gain"`（`player.js:8549` `createEvent("gain")`），
				//   钩子名由引擎在 `gameEvent.ts:248-253` 用 `this.name + "Before"` 拼出。
				//   （`library/index.js:11100` `info.filter(event, player, triggerName, ...)`。）
				// 【2026-10-17 创作者口径】`gainAfter` 分支：只处理**技能/牌直取牌堆**的路径。
				//   判据不能用 `get.position`（此时牌已进手），改用记录技能
				//   `yomi_xianyi_pile_watch` 在 `gainBefore` 写下的来源标记 `__yomiFromPile`。
				if (triggerName === "gainAfter") {
					if (!event.__yomiFromPile) {
						return false; // 不是从牌堆来的（含：其他角色区域 / 弃牌堆）
					}
					// 父链上是 `draw` 的属于「正常摸牌」，交给 `drawAfter` 统一处理，
					//   此处 return false 避免同一次摸牌被问两次。
					let p = event.getParent ? event.getParent(1) : null;
					let g = 0;
					while (p && g++ < 10) {
						if (p.name === "draw") {
							return false;
						}
						p = p.getParent ? p.getParent(1) : null;
					}
				}
				const phaseEvent = event.getParent?.("phase");
				const phaseName = phaseEvent && phaseEvent.currentPhase;
				// 拿不到阶段名时保守放行（宁可多算，也不要让整张卡失效）
				if (!phaseName) {
					return true;
				}
				return phaseName !== "phaseDraw";
			},
			async content(event, trigger, player) {
				const drawer = trigger.player;
				if (!drawer) {
					return;
				}
				// 【2026-10-17 回归修复】与 filter 同一理由：本回合已开锁就不再追问。
				//   双保险 —— 即便 filter 因某种路径被绕过，也不重复开窗。
				if (_status.yomi_xianyi_active) {
					return;
				}
				// 【2026-10-17 排重】`global:` 型触发器被引擎**按座位各派发一次**
				//   （`gameEvent.ts:600-626`：`player = player.nextSeat` 循环）。
				//   若不做排重，下面这段"遍历全场持牌者弹窗"会被执行 N 次（N=存活人数），
				//   实测症状就是**取消后弹窗又立刻再来、直到点确定才停**。
				//   用事件对象上的一次性标记收口（同一 trigger 事件只问一轮）。
				if (trigger.__yomiXianyiAsked) {
					return;
				}
				trigger.__yomiXianyiAsked = true;
				// 【2026-10-17 回归修复 · 阻塞】给**当前这次取牌事件**打一次性放行标记。
				//
				//   为什么必须打：观察器与拦截体 `yomi_xianyi_suoniao_lock` **同钩 `gainBefore`**
				//   （priority 同为 0，`get/index.js:621-647`），而观察器的 content 是**同步**跑完的
				//   （弹窗 → `useCard` → 锁鸟卡 content 设 `_status.yomi_xianyi_active = true`）。
				//   随后引擎**回到同一个 gain 事件**继续派发其余 `gainBefore`，
				//   拦截体就会看到刚打开的锁而 `trigger.cancel()` —— **把触发它的那次取牌自己取消**。
				//   实测症状：「用【调度】从牌堆拿牌时别人打锁鸟，那次调度被无效」。
				//
				//   标记只挂在本事件对象上 ⇒ 仅放行**这一次**取牌，
				//   之后的任何 gain 都不带此标记，照常被锁住。符合创作者口径。
				// 【2026-10-17 回归修复】沿**父链**给所有 gain 事件打放行标记。
				//
				//   为什么不能只打在 trigger 上：本观察器现在走 `drawAfter`，
				//   而拦截体钩 `gainBefore` —— 它在 draw 的 content **内部**就已执行完，
				//   那时 `drawAfter` 还没到、标记根本没被写入（旧写法形同废纸）。
				//   故此处向上遍历父链，把所有 `gain` 事件都打上标记；
				//   若本次是 `gainAfter` 触发（技能直取牌堆），trigger 本身就是 gain 事件。
				const _markPassed = ev => {
					if (ev && ev.name === "gain") {
						ev.__yomiXianyiPassed = true;
					}
				};
				_markPassed(trigger);
				let _mp = trigger && trigger.getParent ? trigger.getParent(1) : null;
				let _mg = 0;
				while (_mp && _mg++ < 10) {
					_markPassed(_mp);
					_mp = _mp.getParent ? _mp.getParent(1) : null;
				}
				// 【创作者口径 · 弹窗形式】不再要求「从手牌打出本牌」，
				//   改为**每次满足条件即弹窗询问**（与「给主公道喜」同构，
				//   参考 `yomi_pack_sanguo.js:1136-1200`）：
				//     确定 ⇒ 让**真牌**走一次 `useCard`，由卡的 content 开全局窗口；
				//     取消 ⇒ 什么都不发生（不重复追问）。
				//   候选发动者 = 手上持有本牌的**所有**角色（任意角色回合均可发动）。
				for (const current of game.filterPlayer(
					cur => cur.countCards("h", "yomi_xianyi_suoniao") > 0
				)) {
					const ownCard = current.getCards("h", "yomi_xianyi_suoniao")[0];
					if (!ownCard) {
						continue;
					}
					const choice = await current
						.chooseBool(
							"限一锁鸟",
							`${get.translation(drawer)} 在摸牌阶段外从牌堆将牌加入手牌，是否使用【限一锁鸟】？`
						)
						.set("ai", () => true)
						.forResult();
					if (!choice.bool) {
						continue;
					}
					// 【2026-10-17 更正】**目标 = 全体武将**（与五谷丰登同构）。
					//   创作者口径：不是使用者自选，而是自动全体；
					//   无懈可击可在结算时**针对其中某一个**，使其个人不受影响。
					//   逐目标无懈由引擎管线负责（`content.ts:10153-10190` 的 `_triggerTo`，
					//   被无懈者进 `event.excluded`，`:10332` 逐目标结算时跳过）。
					const allTargets = game.filterPlayer(p => p && p.isAlive());
					if (!allTargets || !allTargets.length) {
						continue;
					}
					// 结算前清空名单：card content 会逐目标累加进去，
					//   被【无懈可击】的目标不执行 content ⇒ 不进名单。
					_status.yomi_xianyi_targets = [];
					await current.useCard(ownCard, allTargets).set("_yomi_sgb_respond", true);
				}
			},
		},

		// 【2026-10-17 创作者口径 · 新增】来源记录技能：在 `gainBefore`（牌**仍在牌堆**）
		//   判定「本次 gain 是否严格来自牌堆」，把结果写在**事件对象**上，
		//   供后续 `gainAfter` 阶段的两个观察器读取。
		//
		//   为什么必须这样：创作者要求锁鸟 / 灰流丽**先摸到牌再询问**，故二者都改钩
		//   `gainAfter`；但 `gainAfter` 时牌已进手，`get.position(card)` 恒非 "c"，
		//   无法再判来源（交接文档 §二.2.4 记录过这个坑）。
		//   记录是**事件级**的（`__yomiFromPile` 挂在该 gain 事件上），不影响其他事件。
		yomi_xianyi_pile_watch: {
			nopop: true,
			forced: true,
			// 【2026-10-17 必须】记录技能**必须先于所有消费方执行**，否则章还没盖上
			//   就被读取，会误判成「不是来自牌堆」。
			//   为什么需要显式指定：本技能与灰流丽都钩 `gainBefore` 且原本都没写 priority，
			//   排序退化为插入序（`gameEvent.ts:424/426` `sort((a,b)=>b.priority-a.priority)`），
			//   顺序**未定义**。priority 值 × 100（`get/index.js:621-647`），
			//   100 ⇒ 10000，远高于所有消费方（默认 0）。
			priority: 100,
			charlotte: true,
			silent: true, // 纯记录，不弹窗不提示
			trigger: { global: ["gainBefore"] },
			filter() {
				return true;
			},
			async content(event, trigger, player) {
				// 严格牌堆判据（见 yomiFromCardPile：位置为牌堆 或 original === "c"）
				const fromPile = yomiFromCardPile(trigger.cards);
				trigger.__yomiFromPile = fromPile;
				// 【2026-10-17 补】同时给**祖先 `draw` 事件**也盖一份。
				//   为什么需要：锁鸟观察器钩 `drawAfter`，此时 trigger = draw 事件，
				//   而 gain 是 draw 的 **child**（不在父链上），拿不到 gain 上的章。
				//   在 draw 上存一份，供 drawAfter 阶段直接读取。
				if (fromPile) {
					let d = trigger.getParent ? trigger.getParent("draw") : null;
					if (d && d.name === "draw") {
						d.__yomiFromPile = true;
					}
				}
			},
		},

		yomi_xianyi_suoniao_clear: {
			forced: true,
			charlotte: true,
			trigger: { global: "phaseAfter" },
			filter() {
				return true;
			},
			async content(event, trigger, player) {
				_status.yomi_xianyi_active = false;
				_status.yomi_xianyi_targets = [];
				// 【2026-10-17 清理】原此处还有一行只写不读的标记复位，
				//   与旧 event.cancelled 属同类死代码（全包只写不读），已删除。
				for (const p of game.players.concat(game.dead)) {
					p.storage.yomi_xianyi_count = 0;
				}
			},
		},

		// 限一锁鸟（id=21）拦截体：本回合**全场**禁止「从牌堆将牌加入手牌」。
		//
		// 【2026-10-17 真根因修复 · 创作者新设计】三处改动：
		//  (1) **取消 API 用错**：原来写 `trigger.cancelled = true` —— 这是**空操作**！
		//      引擎读的是 `event._cancelled`，官方取消接口是 `event.cancel()`
		//      （`gameEvent.ts:677-689`：设 `_cancelled = true` + `trigger(name+"Cancelled")` + `finish()`）。
		//      官方同款先例：`character/sixiang/skill.js:1595` 的 `stdjuxian`
		//      （`trigger: { global: "gainBefore" }` → content 里 `trigger.cancel()`）。
		//      => 这就是「用了没效果、照样能摸牌」的直接原因。
		//  (2) **窗口归属改为全局**：新设计是「本回合**所有角色**不得从牌堆将牌加入手牌」，
		//      故用全局回合窗口 `_status.yomi_xianyi_active`（由用牌者回合结束清除）。
		//  (3) **拦截范围按父链判定**：gain 触发时牌已离开牌堆，不能用 `get.position`
		//      （会恒为 false），只能沿父链找 `draw` / `drawCard`。
		yomi_xianyi_suoniao_lock: {
			nopop: true,
			forced: true,
			charlotte: true,
			trigger: { global: ["gainBefore"] },
			filter(event, player) {
				// ① 本回合未开锁 ⇒ 无需拦截
				if (!_status.yomi_xianyi_active) {
					return false;
				}
				// ② 本次取牌正是「触发某人使用锁鸟」的那一次，已由观察器标记放行 ——
				//    不得追溯取消它（观察器与拦截体同钩 gainBefore 且同 priority，
				//    观察器 content 同步跑完后才轮到本拦截体）。
				if (event.__yomiXianyiPassed) {
					return false;
				}
				// ③ 【创作者口径】**严格只阻止「从牌堆取牌」**：
				//    从其他角色区域（手牌/装备/判定）或弃牌堆取牌**不受本锁限制**。
				//    判据 `!get.owner(c) && get.position(c) === "c"`（引擎规范 content.ts:1049）。
				//    gainBefore 时牌仍在牌堆，判据有效。
				// ④ 【2026-10-17 换锚点】只读盖章。
				//    原实现要求「父链上必须能找到 draw」才 return true —— 那会让
				//    **技能直取牌堆**（如「调度」，父链上无 draw）漏掉，锁不住；
				//    而正常摸牌其实**也带章**（记录技能在 gainBefore 盖），无需再靠父链。
				//    ⇒ 直接信任章，删掉全部父链兜底。
				// ⑤ 【2026-10-17 第二步】只在**受限名单**内的角色受本锁限制。
				//    名单由锁鸟卡 content 写入（被无懈的目标不会进名单 —— 引擎在
				//    逐目标结算前把 excluded 的目标跳过，`content.ts:10332`）。
				//    取牌者 = gain 事件的 player。
				const _gainer = event.player;
				const _list = _status.yomi_xianyi_targets;
				if (!Array.isArray(_list) || !_gainer || !_list.includes(_gainer)) {
					return false;
				}
				// ④ 【2026-10-17 换锚点·必须保留】只读盖章：必须**确实来自牌堆**。
				//    章由记录技能 `yomi_xianyi_pile_watch` 在 gainBefore 阶段盖
				//    （判据见 `yomiFromCardPile`：位置为牌堆 或 original === "c"）。
				//    ⚠️ 这一条**不可省略** —— 否则锁会拦下从玩家区域/弃牌堆取牌，
				//       违反创作者「严格只锁牌堆」的口径。
				if (!event.__yomiFromPile) {
					return false;
				}
				// ⑤ 以上条件皆过 ⇒ 本次取牌来自牌堆、且取牌者在受限名单内 ⇒ 拦下
				return true;
			},
			async content(event, trigger, player) {
				trigger.cancel(); // 官方取消接口（gameEvent.ts:677）
			},
		},

		// 灰流丽之笑（id=30）观察器：三类「从牌堆取牌」效果发动时询问是否无效。
		// 【2026-10-17 改钩 gainBefore】原先钩 `gainAfter`（牌已进手，"c" 位置的判据失效，
		//   且技能直接 `player.gain()` 的路径父链上没有 `draw` 而漏判）；
		//   官方正道是钩 **`gainBefore`** —— 此时牌**还停在牌堆**，
		//   `get.position(card) === "c"` 才有效（官方先例
		//   `character/offline/skill/offline_taoyuan.js:1736-1756`）。
		//   `loseAfter` 仍保留，用于「从牌堆移走 / 送弃牌堆」两类。
		// 排除限定技/锁定技只用 `lib.skill[x].limited`（game/index.js:8761）与
		//   `lib.skill[x].locked`（library/skill.js:1773）——**不含 forced**（forced 是本项目
		//   卡包自用的「必发」写法，不等于锁定技，拿它判定会误伤）。
		yomi_huiliuli_zhixiao_skill: {
			forced: true,
			charlotte: true,
			// 【2026-10-17 创作者口径更正】**灰流丽是「针对效果」的反制**，
			//   必须在**效果发动时**（牌还没到手）就询问：
			//     确定 ⇒ cancel 掉那次 gain ⇒ **压根不摸牌**（符合创作者设计）；
			//     取消 ⇒ 照常摸牌。
			//   ⚠️ 上一轮曾把它与锁鸟一起改成 `gainAfter`（牌已进手）—— 那是**扩大化**了
			//   创建者的动画顺序要求（那条只针对**锁鸟**：锁鸟是「已摸到牌」的反应）。
			//   `gainBefore` 时牌仍在牌堆，`yomiFromCardPile` 判据有效，cancel() 也拦得住。
			//   `loseAfter` 保留，用于「从牌堆移走 / 送弃牌堆」两类。
			// 【2026-10-17 换锚点】只钩 `gainBefore`：
			//   删除 loseAfter —— gain 内部也会产生 lose（content.ts:11269），
			//   任何牌转移都触发它，是误报主入口（实测：对纯伤害技能误发动）。
			trigger: { global: ["gainBefore"] },
			// 【2026-10-17 更正】此处原设 `priority: 10`（想让灰流丽先于锁鸟询问）。
			//   现灰流丽钩 `gainBefore`、锁鸟钩 `gainAfter`/`drawAfter`，
			//   时机**天然**一前一后（同一 gain 事件的生命周期：Before → content → After），
			//   不再需要 priority 分先后，故删除以免误导。
			filter(event, player, triggerName) {
				// 【2026-10-17 真根因修复】`global:` 型触发器会被引擎**按座位各调用一次**
				//   （`gameEvent.ts:600-626` 的 `roles.forEach` + `player = player.nextSeat`；
				//   闸门在 `library/index.js:11076-11080`：`role === "global"` 时**任何座位都通过**）。
				//   故第 2 参 `player` = **当前座位**，而 `event.player` = **事件主体**（如摸牌者）。
				//   持卡人可能是任意角色，**必须用 `player`（座位）查手牌**；
				//   用 `event.player` 会退化成"只有事件主体自己持卡才弹窗" ——
				//   实测正是「别人摸牌时灰流丽之笑从不弹窗」的真因。
				const holder = player;
				if (!holder || !holder.countCards("h", "yomi_huiliuli_zhixiao")) {
					return false;
				}
				// 【一回合一次】判据改为**按回合号比对**，不再依赖 `yomi_huiliuli_zhixiao_used`
				//   那个 per-owner 技能 —— 它只在卡的 content 里被 `addSkill`，
				//   而 content 正是"弹窗后才跑"的下游，形成**循环依赖**：
				//   弹窗没跑 ⇒ 复位技能没挂 ⇒ `used` 永不复位 ⇒ 卡永久失效。
				//   key 由 `yomiHuiliuliTurnKey()` 统一生成（与卡片 content 里的写入方同源，
				//   避免 `_status.currentPhase` 在回合间隙为 undefined 导致的 `N_0` 碰撞）。
				const turnKey = yomiHuiliuliTurnKey();
				if (holder.storage.yomi_huiliuli_usedTurn === turnKey) {
					return false; // 本回合已用过
				}
				// 【2026-10-17 创作者口径修复】**摸牌阶段的基础摸牌不算「牌或技能的效果」**，
				//   灰流丽不得无效它。
				//
				//   为什么必须显式排除：`phaseDraw`（`content.ts:4998-5029`）里
				//   `player.draw(num)` → `draw` 事件 → 其 content 内 `player.gain(cards, ...)`
				//   → 派发 `gainBefore`。所以**基础摸牌会命中本观察器的 `gainBefore`**，
				//   不加判据就会把「界马忠摸两张牌」这种基础动作也无效掉
				//   （实测截图：日志出现「该效果」无效，发生在摸牌阶段）。
				//
				//   判据同锁鸟观察器：取 `phase` 事件上的 `currentPhase`（`content.ts:4866-4869`）。
				//   拿不到阶段名时**保守放行**（宁可多算，也不让整张卡因取不到阶段而失效）。
				const phaseEvent = event.getParent?.("phase");
				const phaseName = phaseEvent && phaseEvent.currentPhase;
				if (phaseName === "phaseDraw") {
					return false;
				}
				// 只认「从牌堆取牌」：由助手函数统一判定三类。
				//   ⚠️ 必须传**钩子名**（`filter` 的第 3 参 `triggerName`），不能让它读 `event.name`
				//   —— 在 `gainBefore` 钩子里 `event.name` 恒为 `"gain"`（`player.js:8549`），
				//   旧写法据此判断「恒假、恒 return null」，是灰流丽从不弹窗的真根因。
				return !!yomiHuiliuliSource(event, triggerName);
			},
			async content(event, trigger, player) {
				// 同上：holder 取**座位**（`player`），不是事件主体。
				const holder = player;
				if (!holder || !holder.countCards("h", "yomi_huiliuli_zhixiao")) {
					return;
				}
				// 钩子名必须从 content **自身事件**的 `event.triggername` 取
				//   （`game/index.js:6010` `next.triggername = name`；
				//   `content.ts:4283` 技能事件也继承 `next.triggername = event.triggername`）。
				//   第 1 参 `trigger` 是**原始 gain/lose 事件**，其 `.name` 恒为 "gain"/"lose"。
				const src = yomiHuiliuliSource(trigger, event.triggername);
				if (!src) {
					return;
				}
				// 【2026-10-17 排重】`global:` 触发器按座位各派发一次，
				//   同一事件下多个持卡座位若都命中会重复询问；用事件级标记收口。
				if (trigger.__yomiHuiliuliAsked) {
					return;
				}
				trigger.__yomiHuiliuliAsked = holder;
				// 排除限定技与锁定技（只用 limited / locked，不含 forced 这个项目自用写法）
				if (typeof src.skill === "string") {
					const info = lib.skill[src.skill];
					if (info && (info.limited || info.locked)) {
						return;
					}
				}
				const label = yomiHuiliuliLabel(src);
				// 直接弹窗询问（【2026-10-17 按创作者口径 A 方案重写·效仿无懈可击】）。
				//   ⚠️ 旧实现走「开窗 + 嵌套 `chooseToUse` 让玩家手动打出此牌」——
				//   实测该路径**从不弹窗、且会引发 AI 以数字下标调用 `get.info`**
				//   （`get/index.js:3795` 打出 `孩子，你的技能0..8是不是忘写了什么？！`）。
				//   现改为「弹窗确认即视为使用」的原生范式，与**已验收通过**的
				//   「给主公道喜」同构（`yomi_pack_sanguo.js:1136-1200`）：
				//   确定 ⇒ 让**真牌**走一次 `useCard`，其 content 负责取消目标事件；
				//   取消 ⇒ 什么都不发生。
				const ownCard = holder.getCards("h", "yomi_huiliuli_zhixiao")[0];
				if (!ownCard) {
					return;
				}
				// 先把窗口挂好（卡的 enable 认它，content 消费它）
				holder.storage.yomi_huiliuli_window = {
					trigger,
					target: src.event,
					// 本次被无效的取牌，是否源自【限一锁鸟】造成的封锁？
					//   若是，卡 content 里要连带把 `_status.yomi_xianyi_active` 清掉。
					//   判定：沿被取消事件的父链找锁鸟卡名 / 锁鸟技能名。
					cancelIsSuoniao: (() => {
						const looks = ev => {
							if (!ev) {
								return false;
							}
							if (ev.card && ev.card.name === "yomi_xianyi_suoniao") {
								return true;
							}
							if (typeof ev.skill === "string" && ev.skill.indexOf("yomi_xianyi_suoniao") === 0) {
								return true;
							}
							return false;
						};
						let ev = src.event;
						let n = 0;
						while (ev && n++ < 12) {
							if (looks(ev)) {
								return true;
							}
							ev = ev.getParent ? ev.getParent(1) : null;
						}
						return false;
					})(),
					skill: src.skill,
					player: holder,
					label,
				};
				const choice = await holder
					.chooseBool(
						"灰流丽之笑",
						`「${label}」即将发动（从牌堆取牌），是否使用【灰流丽之笑】使其无效？`
					)
					.set("ai", () => true)
					.forResult();
				if (!choice.bool) {
					holder.storage.yomi_huiliuli_window = false;
					return;
				}
				// 真实使用这张牌：卡 content 内部完成 `cancel()` 与弃牌
				await holder.useCard(ownCard, holder).set("_yomi_sgb_respond", true);
			},
		},

		// 【2026-10-17 已废弃】`yomi_huiliuli_zhixiao_used`（per-owner 复位技能）已删除：
		//   它只在卡的 content 里被 `addSkill`，而 content 是"弹窗确认后才跑"的下游，
		//   形成**循环依赖** —— 弹窗没跑 ⇒ 复位技能没挂 ⇒ `used` 永不复位 ⇒ 卡永久失效。
		//   现「一回合一次」改为观察器内**按回合号比对**（`storage.yomi_huiliuli_usedTurn`）。
	},

	translate: {
		yomi_pack_crossover: "跨界联动·异界来客", // → lib.translate["yomi_pack_crossover_card_config"]

		yomi_suoruisendadi_chui_bg: "锤",
		yomi_suoruisendadi_chui_skill: "索瑞森大帝之锤",
		yomi_suoruisendadi_chui_skill_info: "每个玩家的回合结束时，你可以令其额外摸一张牌。",

		yomi_yigenuosi_zhiyi_bg: "翼",
		yomi_yigenuosi_zhiyi_skill: "伊格诺斯之翼",
		yomi_yigenuosi_zhiyi_skill_info:
			"锁定技，每当你的武将回复体力时，将其改为对一名其他角色造成等量的伤害；你的普通【杀】具有吸血。",

		yomi_monengbao_bg: "爆",

		yomi_shoupai_mosha_bg: "抹",

		yomi_aixinnuosi_bilei_bg: "壁",
		yomi_aixinnuosi_bilei_skill: "埃辛诺斯壁垒",
		yomi_aixinnuosi_bilei_skill_info: "每当你的武将将要受到伤害，改为该武器失去1点耐久度。",

		yomi_kongjuzhanma_bg: "马",
		yomi_kongjuzhanma_skill: "恐惧战马",
		yomi_kongjuzhanma_skill_info: "-3。亡语:在回合结束时，再次装备该坐骑。",

		yomi_shijiezhishu_nenzhi_bg: "枝",
		yomi_shijiezhishu_nenzhi_skill: "世界之树的嫩枝",
		yomi_shijiezhishu_nenzhi_skill_info:
			"登场技:弃掉你的2张手牌。亡语:摸五张牌。每回合失去1点耐久度。(在任意你指定的时刻)",

		yomi_shouhuzhe_liliang_bg: "守",
		yomi_shouhuzhe_liliang_skill: "守护者的力量",
		yomi_shouhuzhe_liliang_skill_info:
			"使你抽到的下一张锦囊牌获得伤害+1，以及“你使用该牌后，你抽到的下一张锦囊牌会继承这些能力”。",

		yomi_xianyi_suoniao_bg: "锁",
		yomi_xianyi_suoniao_skill: "限一锁鸟",
		yomi_xianyi_suoniao_skill_info:
			"任意角色的回合，有角色在摸牌阶段外从牌堆将牌加入手牌后可使用本牌。本回合，所有角色不得从牌堆将牌加入手牌。",
		yomi_xianyi_suoniao_clear: "限一锁鸟",
		yomi_xianyi_suoniao_clear_info:
			"任意角色的回合，有角色在摸牌阶段外从牌堆将牌加入手牌后可使用本牌。本回合，所有角色不得从牌堆将牌加入手牌。",

		yomi_huiliuli_zhixiao_bg: "笑",
		yomi_huiliuli_zhixiao_skill: "灰流丽之笑",
		yomi_huiliuli_zhixiao_skill_info:
			"包含以下其中任意种效果的牌或技能发动时，你可使那个效果无效。（对限定技、锁定技无效）•从牌堆将牌加入手牌的效果 •从牌堆将牌移动到场上的效果 •从牌堆将牌送入弃牌堆的效果",
		// 内部载体（2026-10-26 补；只补翻译，不改任何逻辑）
		yomi_hp_yomi_aixinnuosi_bilei: "埃辛诺斯壁垒·载体",
		yomi_hp_yomi_aixinnuosi_bilei_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_hp_yomi_shijiezhishu_nenzhi: "世界之树的嫩枝·载体",
		yomi_hp_yomi_shijiezhishu_nenzhi_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_kongjuzhanma_revive: "恐惧战马·复生",
		yomi_kongjuzhanma_revive_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_shouhuzhe_liliang_damage: "守护者的力量·伤害",
		yomi_shouhuzhe_liliang_damage_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_xianyi_pile_watch: "限一锁鸟·牌堆监听",
		yomi_xianyi_pile_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_xianyi_suoniao_lock: "限一锁鸟·封锁",
		yomi_xianyi_suoniao_lock_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
	},

	// 勾选本包后，下列牌进入牌堆。
	list: [
		// ⚠ 梅花 6 曾是 `yomi_shengtu_zeruila`（已按创作者指令删除，2026-10-17）。
		//   该花色点数**永久废弃、不重新分配**（轮转游标由创作者手工维护，见 `花色点数分配记录.md`）。
		// 【2026-10-27 修复 · 新卡一律 **append 到 list 末尾**】
		//   `lib.config.bannedpile[包名]` 存的是**下标**（`init/loading.ts:49-51` 用 index 过滤），
		//   往中间插一条会让后面每张卡的下标 +1 ⇒ 用户此前勾的「单卡禁用」错位到别的卡上，
		//   新卡自己也可能刚好落在被判禁的下标里（实机现象：**牌堆查看里从来没有这张卡**）。
	],
};
