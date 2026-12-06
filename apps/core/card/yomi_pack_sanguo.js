// @ts-nocheck
/**
 * 自制游戏卡 · 主题包 1「三国演义·正典」（包名 `yomi_pack_sanguo`，56 张归属 12 张）
 *
 * 结构依据：`卡牌实现方案.md` §一（卡包标准结构）、§七（游戏内勾选 / 单卡禁用）、§八（主题分包方案）。
 * 加载链路：`game/package.js` 的 `card:` 段登记 → `init/index.ts:116-120` 进 `lib.config.all.cards`
 *   → `init/index.ts:339-341` 动态 import 本文件 → `import.ts` 校验 `export const type === "card"`
 *   → `loadCard()`（`init/loading.ts:11-96`）写入 `lib.card` / `lib.translate` / `lib.cardPack` / `lib.cardPackList`。
 *
 * 「游戏内能看到、能勾选、能单卡禁用」的三项硬条件（方案 §7.5）：
 *   1) `export const type = "card"` + `export default {...}` ✅
 *   2) 每张卡都要有 `translate[<卡id>_info]` —— 缺了不进 `lib.cardPack`，菜单里看不到、也无法禁用 ✅
 *   3) `list` 正常填写 `[花色, 点数, 卡id]` —— 勾选本包后牌才进牌堆（`loading.ts:40`、`:57`） ✅
 * 包名**不得**带 `mode_` 前缀，否则会被当作模式专属包而**失去单卡禁用能力**（`cardPackMenu.js:270-272`）。
 *
 * 花色点数依据：
 *   - CSV 中本来就有花色点数的卡（火攻 / 桃园结义）沿用原值，**不参与轮转分配**；
 *   - 无色卡按「花色点数轮转发放」规则发放实体花色与点数（规则与游标见工作区根目录 `花色点数分配记录.md`）。
 *   本包不再使用引擎的 `"none"` 无色。
 *
 * 本包内容（累计 4 张）：
 *   A 档（第一批）：
 *   - `yomi_huogong3`      火攻（改）     CSV id=17，目标展示 2 张手牌 → 你弃 1~2 张同花色**手牌** → 等量火焰伤害；
 *   - `yomi_taoyuanjieyi2` 桃园结义（改） CSV id=18，由旧试点包 `yomi_cards` 迁入。
 *   B 档（第二批）：
 *   - `yomi_caoshibingfa_qingchengerchu` 曹氏兵法：倾城而出 CSV id=6，宝物；
 *   - `yomi_dangtou_banghe`              当头棒喝        CSV id=25，视为使用【杀】的基本牌。
 * **批次 04（2026-10-27）**：
 *   - `yomi_youka_zhima`                 游卡之马        CSV id=24，坐骑 ♥2；
 *     原生装备后「幽灵化」（`emptyequip` + 克隆补 name），可给其它角色装备、顶掉其它坐骑。
 *
 * 注：原 `yomi_huogong2`（CSV id=16 的无效果版火攻）已按用户要求**删除**，不再属于本包。
 *
 * 命名依据：`名称登记表.md`（一律 `yomi_` 前缀）。显示名与本体重名者（火攻 / 桃园结义）加「（改）」区分。
 */
import { lib, game, ui, get, ai, _status } from "noname";

/**
 * 【v11 · 曹氏兵法：战无不胜 口径（创作者 2026-10-16 口述确认，v10 的「持有者受益」口径已作废）】
 *   受益者 = 本局游戏中**第一个使用本牌**的角色（≠ 第一个装备它的人）；
 *   生效条件 = 本牌正被**任意**角色装备着。
 *   · 把牌塞给别人 → 效果**依然只影响自己**（自己是首个使用者），不会转移给持有者；
 *   · 牌一离开装备区，效果立即失效；牌进弃牌堆后又回到任意角色装备区则效果恢复，
 *     且仍指向**原**首个使用者；
 *   · 新开一局按新局的首个使用者重算。
 *   实现落点：
 *     记录 → `game.yomi_caoshibingfa_zhanwubusheng_first`，在卡的 content 里登记；
 *     技能 → `trigger: { global: "useCard1" }`，从而能看见**任何人**出的【杀】（详见 skill 段注释）；
 *     清场 → `yomi_caoshibingfa_zhanwubusheng_reset` 在每局 `gameStart` 清掉记录。
 */

export const type = "card";

/** 「事不过三」：判断一个 chooseToUse / chooseToRespond 窗口是不是**响应窗口**。
 *
 * 依据（2026-10-30 实测）：
 *   · 【杀】要【闪】走 `chooseToUse`，并显式打了窗口标记 `next.set("type", "respondShan")`
 *     （card/standard.js:165-166）—— 这是唯一可靠的判据；
 *   · 无懈可击的窗口带 `respondTo`（content.ts:5717 / player.js:7606）；
 *   · `chooseToRespond` 事件本身就是响应窗口。
 *   ⚠️ 不要用 `event.responded`（只是类型声明，引擎从不赋值），
 *      也不要用假牌对象去探 `filterCard`（内部走 autoViewAs/cardRespondable，必抛）。
 */
const YOMI_SGB_SKILL = "yomi_caoshibingfa_shibuguosan_skill";
/**
 * 「响应型」牌白名单（2026-10-30 创作者要求纳入事不过三计数）
 *   这两张不是标准 `chooseToRespond` / `respondShan` 窗口的牌：
 *     · 灰流丽之笑：`notarget` 反制牌，在「效果发动时」由自己的技能从手牌打出；
 *     · 接着奏乐接着舞：`enable: false`，由观察者技能 `player.useCard()` 主动打出。
 *   两者都会产生 **useCard 事件**，所以在 `useCard1` 上统一计数/封锁。
 */
const YOMI_SGB_RESPOND_CARDS = [
	// 已打 `_yomi_sgb_respond` 标记的「响应型」牌（仅作文档索引，判据看标记不看名字）
	"yomi_huiliuli_zhixiao", // 灰流丽之笑：别人摸牌时反制（gainBefore）
	"yomi_jiezhe_zouyue", // 接着奏乐接着舞：判定/被指定时响应
	"yomi_xianyi_suoniao", // 限一锁鸟：响应别人摸牌（drawAfter）
	"yomi_siwang_shiliangshuang", // 死亡是凉爽的夏夜：响应别人濒死（dying）
	"yomi_gezhugong_daoxi", // 给主公道喜：响应受伤（damageEnd）
];

/** 场上所有装备着本卡的角色（卡离场 → 技能移除 → 状态自动清空） */
function yomiSgbHolders() {
	return (game.players || []).concat(game.dead || []).filter(p => p && typeof p.hasSkill === "function" && p.hasSkill(YOMI_SGB_SKILL));
}

/** 是否已有装备者把某一类效果封锁到本回合结束 */
function yomiSgbLocked(kind) {
	return yomiSgbHolders().some(p => {
		const st = p.storage && p.storage[YOMI_SGB_SKILL];
		return !!(st && st.lock && st.lock[kind]);
	});
}

function yomiSgbIsRespondWindow(ev) {
	if (!ev) {
		return false;
	}
	if (ev.name === "chooseToRespond") {
		return true;
	}
	const t = ev.type;
	// `dying` = 求桃窗口（content.ts:12409 起，filterCard = lib.filter.cardSavable）
	//   ⇒ 别人濒死你出【桃】/【酒】算响应；自己回合内对自己出【桃】不在窗口里 ⇒ 不算 ✓
	if (typeof t === "string" && (t.startsWith("respond") || t === "wuxie" || t === "dying")) {
		return true;
	}
	return !!ev.respondTo;
}

/**
 * 从 `useCard` 事件往上找它所属的**响应窗口**（chooseToUse/chooseToRespond）。
 * 为什么需要：`chooseToUse` 的内部流程是「玩家选牌 → 立刻使用 → 之后才抛 After」，
 * 所以【桃】【酒】这类**效果写在牌自己 content 里**的牌，在 After 阶段已经结算完了
 * （2026-10-30 实机：事不过三取消了第 5 次，酒照样回了体力）。
 * 要「在那张牌出来之前」拦，唯一正确的时点是 `useCard1`。
 */
function yomiSgbWindowOfUse(ev) {
	let cur = ev;
	for (let i = 0; i < 6 && cur; i++) {
		if (yomiSgbIsRespondWindow(cur)) {
			return cur;
		}
		// `game.createEvent` 是通过 `parent.next` 的 Proxy 设 parent 的；
		// 两条都试，避免某些路径上 parent 还没挂上
		cur = cur.parent || (typeof cur.getParent === "function" ? cur.getParent() : null);
	}
	return null;
}

/* ============================================================================
 * ——— 游卡之马 · 幽灵贴图（创作者 2026-10-26 定案：B「忠诚版」）———
 * 卡面：「重铸。+0/-0。这张坐骑可给其它角色装备，同时占两个坐骑栏。
 *   你装备此坐骑时，其视为不存在。你装备其它坐骑后，本坐骑会突然闪现并消失，将其顶掉。」
 *
 * ① 逻辑「视为不存在」= **数据脱钩**（不靠 CSS 假装）：
 *   `player.removeVirtualEquip(vcard)` + `game.cardsDiscard(实体牌)` ⇒
 *   不在 `vcardsMap.equips` 里 ⇒ 不占栏、不计距离、不被拆。
 * ② 视觉「还在」= **克隆一份卡元素留在 `node.equips` 里并加 `emptyequip` 类**：
 *   `getCards("e")` 遍历 `node.equips` 的**直接子节点**且**跳过** `removing / feichu / emptyequip`
 *   （`player.js:5388` + `get.iterableChildNodes`、`get/index.js:4632/4643/4905/6164`、
 *    `init/compatible.js:289`）⇒ 带类的幽灵在逻辑上彻底不存在，贴图却照旧。
 * ③ ⚠️ **必须手工复制 `name / suit / number`**：
 *   `$handleEquipChange`（`player.js:15553` 起）会遍历 `node.equips` 的每个直接子节点并读
 *   `card.name.indexOf(...)` ⇒ 缺 `name` 的纯 DOM 克隆会让它抛 TypeError
 *   （这正是交接文档原「wrapper 套一层」方案的崩溃点，本轮改成「原地加类 + 克隆补属性」）。
 * ④ 「同时占两个坐骑栏」是**纯视觉**：两份幽灵，第二份往右平移约一张牌的宽度。
 * ⑤ 实体牌进弃牌堆后原生元素随牌离开，装备区只剩幽灵 ⇒ 看起来「装备了、但没效果」。
 * ==========================================================================*/
const YOMI_YOUKA_ZHIMA = "yomi_youka_zhima";

/** 取装备区里所有「本卡」的直接子节点（原生元素与幽灵都算） */
function yomi_youkaNodes(player) {
	const list = [];
	if (!player || !player.node || !player.node.equips) {
		return list;
	}
	for (const child of get.iterableChildNodes(player.node.equips)) {
		if (child && child.name === YOMI_YOUKA_ZHIMA) {
			list.push(child);
		}
	}
	return list;
}

/** 装备完成 → 幽灵化（逻辑脱钩 + 留两份贴图）。全部 try/catch：观感失败不能影响对局。 */
export function yomi_youkaGhost(player, vcard, cards) {
	try {
		const nodes = yomi_youkaNodes(player);
		nodes.forEach((node, index) => {
			if (!node.parentNode) {
				return;
			}
			const ghost = node.cloneNode(true);
			// ③ 补 JS 属性（克隆不带），否则 $handleEquipChange 会炸
			ghost.name = node.name;
			ghost.suit = node.suit;
			ghost.number = node.number;
			ghost.classList.add("emptyequip");
			ghost.style.cssText = node.style.cssText;
			if (index > 0) {
				// ④ 第二个坐骑栏：往右挪一张牌宽（纯视觉）
				const width = node.offsetWidth || 60;
				ghost.style.transform = `translateX(${Math.round(width * 0.6)}px)`;
			}
			node.parentNode.insertBefore(ghost, node.nextSibling);
			// 原生元素也标记为逻辑不可见（随后它随实体牌离开装备区）
			node.classList.add("emptyequip");
		});
		// ① 数据脱钩
		if (vcard) {
			player.removeVirtualEquip(vcard);
		}
		const lost = (cards && cards.length && cards) || (vcard && vcard.cards) || [];
		if (lost.length) {
			game.cardsDiscard(lost);
		}
	} catch (e) {
		console.warn("[yomi] 游卡之马 · 幽灵贴图失败（逻辑不受影响）", e);
	}
}

/** 装备区里是否还有本卡的幽灵（带 emptyequip 的处理后节点） */
function yomi_youkaHasGhost(player) {
	return yomi_youkaNodes(player).some(node => node.classList && node.classList.contains("emptyequip"));
}

/**
 * 【2026-10-27 v2 · 创作者实机反馈】幽灵「回来」：
 *   创作者口径：顶掉新坐骑之后**游卡之马必须重新出现**（可以再顶下一次），
 *   且不管对方装多少坐骑都要顶 —— 也就是「常驻幽灵」。
 *
 * 之前只有 DOM 一条命：贴图被引擎的装备区重排/顶替弄掉后，`yomi_youkaHasGhost()` 变假，
 * 于是观察者 `filter` 再也不通过 ⇒ 坐骑不再被顶（实机：用「测试·指挥」装坐骑时复现）。
 * 现在改成 **逻辑旗标 + 贴图自愈** 两层：
 *   · `player.storage.yomi_youka_ghost === true` 是唯一真相（不依赖 DOM）；
 *   · 需要时用 `game.createCard()` 现造一张同名卡元素（自带 name/suit/number），
 *     加 `emptyequip` 塞回装备区 ⇒ 贴图随时能补回来。
 */
export function yomi_youkaEnsureGhost(player) {
	try {
		if (!player || !player.storage || !player.storage.yomi_youka_ghost) {
			return false;
		}
		if (yomi_youkaHasGhost(player)) {
			return true;
		}
		if (!player.node || !player.node.equips) {
			return false;
		}
		const el = game.createCard(YOMI_YOUKA_ZHIMA, "heart", 2);
		el.name = YOMI_YOUKA_ZHIMA; // createCard 已设好，这里显式写死，防引擎改
		el.classList.add("emptyequip");
		const width = el.offsetWidth || 60;
		el.style.transform = `translateX(${Math.round(width * 0.6)}px)`; // 第二坐骑栏（纯视觉）
		player.node.equips.appendChild(el);
		return true;
	} catch (e) {
		console.warn("[yomi] 游卡之马 · 幽灵补回失败（逻辑不受影响）", e);
		return false;
	}
}

/** 清掉逻辑旗标 + 贴图（本卡真正离开游戏时用） */
function yomi_youkaClearAll(player) {
	try {
		if (player && player.storage) {
			delete player.storage.yomi_youka_ghost;
		}
	} catch (e) {}
	yomi_youkaClearGhost(player);
}

/** 「突然闪现」：给幽灵加一次高亮动画类，600ms 后撤掉 */
function yomi_youkaFlash(player) {
	for (const node of yomi_youkaNodes(player)) {
		try {
			node.classList.add("thrownhighlight");
			setTimeout(() => {
				if (node.classList) {
					node.classList.remove("thrownhighlight");
				}
			}, 600);
		} catch (e) {}
	}
}

/** 「消失」：把幽灵从装备区摘掉 */
function yomi_youkaClearGhost(player) {
	try {
		for (const node of yomi_youkaNodes(player)) {
			if (node.parentNode) {
				node.parentNode.removeChild(node);
			}
		}
	} catch (e) {}
}

export default {
	name: "yomi_pack_sanguo",
	// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
	connect: true,

	card: {
		// 曹氏兵法：战无不胜：CSV id=5。宝物（equip5），可置入**任意角色**的宝物区。
		// 卡面：你可以将本牌置入任意一名角色的宝物区。只要本牌在任意角色的宝物区存在，本局游戏中首个使用本牌的角色使用的【杀】不可被响应。
		// 「任意角色」这个措辞是创作者 2026-10-16 批准的：原措辞「在你的宝物区存在」里的「你」指**装备者**，
		// 而受益者始终是**本局首个使用者**，两种措辞指向同一效果，新措辞更易懂。
		// 【v10 · 实机修复 2026-10-16】用户实机确认「能装给别人、但毫无效果」，两个独立原因：
		//   ① 技能挂载方式错（致命）：旧版在 content 里 `addTempSkill(skill, { player: "phaseEnd" })`。
		//      `phaseEnd` 是**整个回合结束**时才 trigger 的唯一一次事件（content.ts:4907-4914：
		//      等 phaseList 全部跑完才 `await event.trigger("phaseEnd")`，其后才是 phaseAfter）。
		//      于是技能在佩戴者回合末尾就被卸下 ⇒「装备还在、技能没了」，效果活不过一个回合。
		//      改为卡定义顶层 `skills: [...]` 声明式挂载（同包 `yomi_caoshibingfa_qingchengerchu` 的写法）：
		//        入装备区 → $equip 读 `info.skills` 逐个 addSkillTrigger（player.js:15967-15972）；
		//        离场     → removeEquipTrigger 回收（player.js:11714-11735）；
		//        getSkills() 另把装备区技能并入（player.js:5646 get.skillsFromEquips）。
		//   ② 语义口径（**v11 按创作者 2026-10-16 口述重做**，v10 的「持有者受益」口径作废）：
		//        · 受益者 = 本局第一个**使用**本牌的角色（≠ 第一个装备它的人）；
		//        · 生效条件 = 本牌正被**任意**角色装备着 ⇒ 装给别人**依然只影响自己**；
		//        · 牌离开装备区 → 效果立即失效；牌回到任意角色装备区 → 效果恢复，
		//          且仍指向**原**首个使用者；
		//        · 新开一局 → 按新局首个使用者重算。
		//      「离开装备区即失效 / 回到装备区即恢复」由声明式挂载天然实现（见 ① 与下面的 skills 行）；
		//      「受益者是首个使用者、不是持有者」由技能的 `global:"useCard1"` 触发角色实现（见 skill 段注释）。
		// 游卡之马：CSV id=24，坐骑（无色 2 → 轮转发号 **红桃 2**）。卡面：
		// 「重铸。+0/-0。这张坐骑可给其它角色装备，同时占两个坐骑栏。
		//   你装备此坐骑时，其视为不存在。你装备其它坐骑后，本坐骑会突然闪现并消失，将其顶掉。」
		// ① 「+0/-0」⇒ **不写 distance**（装备本身不提供任何距离）。
		// ② 可给其它角色装备 ⇒ `selectTarget:1` + `filterTarget`（设计例外，已登记进
		//    `tools/check_cards.mjs` 的 `EQUIP_TARGET_ALLOW` 与 `_yomi_card_target_spec.md` §三）。
		// ③ 装备走**引擎原生流程**（`target.equip(event.card)`：贴图 / 动画 / 战报都是原生的），
		//    随后由 `yomi_youkaGhost()` 做「幽灵化」：数据脱钩 + 留贴图（见文件头注释）。
		// ④ 顶人观察者 `yomi_youka_zhima_watch` 由 content 里 `addSkill` 挂到持有者身上
		//    （本卡逻辑上已不存在 ⇒ 不能靠 `skills:[…]` 声明式挂载）。


		/* ============================================================================
		 * 【测试废稿卡牌系列 - 永久封印，永不开启】
		 * 封印对象：曹氏兵法：事不过三（yomi_caoshibingfa_shibuguosan）
		 * 封印日期：2026-10-16
		 * 原因：v9 四轮修复（F / F1 / F2 / F3）全部只有源码推理、零运行时验证，项目主动休眠。
		 * 完整交接：工作区根目录 `_yomi_seal_archive.md`
		 * 解封前置条件：先读该档案「六、重启警告」——第一件事是验证 F2 的 ai.norespond 机制。
		 * ============================================================================ */
		// 曹氏兵法：事不过三：CSV id=7。宝物（equip5）。
		// 卡面：每回合中，当以下效果第四次被触发时，你可取消之，并令本回合不得再触发此类效果：1.造成伤害；2.使用或打出响应牌；3.回复体力。
		// ⚠️ 降级：「打出响应牌」引擎无原生分类，等效降级为**打出【闪】响应【杀】/ 使用【无懈可击】**两类
		//      事件的并集（respond 事件 + 无懈可击的 useCard 事件），见装备技能 yomi_caoshibingfa_shibuguosan_skill。

		/* ==== 封印区结束（事不过三 · 卡定义）==== */
		// 曹氏兵法：倾城而出：CSV id=6。宝物（equip5）。
		// 卡面：你使用的牌不可被响应、不会被无效。弃牌阶段，弃掉你所有的手牌。结束阶段，若你有手牌，本牌弃置。
		// 实现：装备牌 + 卡包级技能（装备技能随装备区状态自动生效 / 失效）。
		// 【P2 修复 2026-10-16】技能内三处修正（弃牌阶段真正弃光手牌 / 结束阶段条件显式化 /
		//   nowuxie 标记用完即摘），依据与实测现象见 `yomi_caoshibingfa_qingchengerchu_skill` 的注释。

		// 当头棒喝：CSV id=25。视为你对攻击范围内的一名其它角色使用一张计入次数的普通【杀】；
		// 若其在本回合已使用或打出过两种或以上不同类型的牌（基本 / 锦囊 / 装备），
		// 此【杀】改为不计入次数且伤害变为三倍。
		// 【两项效果都已实现（2026-10-26 核实）】
		//   · 伤害三倍：`yomi_dangtou_banghe_buff`（damageBegin3 ×3，一次性）
		//   · 不计入次数：在 useCard 事件上设 `addCount = false`（本体写法见 character/key/skill.js:263-266）

		// 接着奏乐接着舞：CSV id=49。锦囊（trick）。
		// 卡面：当你成为其它角色牌的唯一目标时可使用本牌。那张牌无效且视为一张【乐不思蜀】进入你的判定区（可叠加）。
		//      那张【乐不思蜀】判定失败时（即不是红桃）你可以摸五张牌并跳过本个弃牌阶段。
		// 【已实现（v0.13.2 封版 + 2026-10-26 无懈修复）】历史注释保留在下方，供追溯：
		//     【修复 v2】按卡面收紧为「成为唯一目标窗口」：
		//     - 全局观察者 `yomi_jiezhe_zouyue_watch`（request的 useCard 阶段挂 storage 窗口 + 提示）
		//       → 卡级 enable 只在窗口开着且手上有本牌时为真 → content 消费窗口并关窗。
		//     - 因此**出牌阶段不再能对自己直接使用**。
		//     - 判定失败的奖励由技能 `yomi_jiezhe_zouyue_skill` 承担。
		// 接着奏乐接着舞：CSV id=49。锦囊（trick）。
		// 卡面（v8 改造后）：任意角色的回合中，当你成为其它角色牌的唯一目标时，你可以使用本牌：
		//   那张牌不产生任何效果，直接进入你的判定区，并视为一张【乐不思蜀】（可与你判定区内的
		//   其它【乐不思蜀】叠加）。那张【乐不思蜀】判定失败时，你可以摸五张牌并跳过本个弃牌阶段。
		// 【v8 改造 · 为什么要重写整块】
		//   旧实现是「卡牌可点式」：全局观察者挂 storage 窗口，卡级 enable/filterCard 认窗口。
		//   实机暴露出三个叠加缺陷：
		//     ① enable 收到的 card 是 VCard 包装（index.js:11322 `get.autoViewAs(card)`，
		//        get/index.js:1146 `new lib.element.VCard(...)`），与 getCards("h") 的实体 Card
		//        做 .includes 对象身份比较恒 false ⇒ 卡永远点不出来；
		//     ② filterCard 依赖 storage._target，而该值唯一写入点在 filter()，但可用性判定链
		//        （cardEnabled index.js:11314 → enable :11345 → cardUsable）不执行 filter() ⇒ 恒 false；
		//     ③ 延时锦囊走 addJudge（game/index.js:9001-9012 → content.ts:3674 addJudgeCard），
		//        **不产生 useCard 事件** ⇒ 钩 useCardToPlayer 永远等不到【乐不思蜀】。
		//   创作者要求改为「任意角色回合·满足条件即弹窗」，故整条 enable/filterCard 链全部废弃，
		//   判定与结算一律交给全局观察者 yomi_jiezhe_zouyue_watch 承担。
		//   本卡在此只保留数据定义：type / 牌堆身份 / 主动使用恒不可用。

		// 三军听令，自刎归天!：CSV id=50。锦囊（trick）。
		// 卡面：视为你对你自己使用了一张无视规则限制的【杀】，如果你因此受到伤害，则所有其它角色必须打出一张【杀】，
		//      视为对其自己使用了一张无视规则限制的【杀】，否则流失1点体力；如果你还因此陷入濒死，流失的体力改为2点。
		//      （先结算你的濒死）。
		// 实现参照同文件 yomi_dangtou_banghe（「视为使用一张【杀】」）。
		// 「无视规则限制」本实现的口径（**未越权扩大**）：①可以对自己使用（普通【杀】不允许）；②不计入次数。
		//      不含「无视防具 / 不可被响应」—— 卡面没写这两项；若你要加，请明说（改一处即可）。
		//      「如果你因此受到伤害」的「如果」是认真的：这张视为使用的【杀】仍有【闪】的窗口，
		//      而且它是「你的杀打你自己」，防具等对**你**生效 —— 所以它是「自刎」而非「必中」。
		// 【P1 修复】「陷入濒死 → 流失改为 2 点」的判定时点已修正，依据见
		//      `yomi_sanjun_tingling_buff` 的注释（旧实现该分支永不生效）。


		// 给主公道喜：CSV id=53。锦囊（trick）。
		// 卡面：重铸。当有其它角色受到其以外角色的伤害时你可以使用本牌；若其满意，其可选择：
		//      1.对来源造成1点伤害 2.弃置来源区域内的一张牌 3.视为其对来源使用一张伤害+1、无次数距离限制的普通【杀】，
		//      此【杀】若造成濒死，弃置来源所有手牌与装备；若其不满意，你受到来源为其的一点伤害。
		// 实现：recastable 承担「重铸。」（引擎重铸不走 content，天然符合手册 §7.2）。
		//      使用后的三方决策由技能 `yomi_gezhugong_daoxi_skill` 承担（监听其他角色受伤时点）。

	},

	skill: {
		// 曹氏兵法：战无不胜的装备技能（本牌在谁的宝物区，技能就挂在谁名下 —— 但**效果不属于他**）。
		// 效果（v11 创作者口径）：只要本牌正被**任意**角色装备着，
		//      本局第一个**使用**本牌的角色使用的【杀】不可被响应。
		// 依据：本体同类写法见 sp/skill.js:26412-26423 —— `trigger.directHit.addArray(game.players)`
		//      在 useCard1 阶段给这张牌加全体直接命中，跳过【闪】的响应窗口。
		//      字段证据：`directHit` 是 Array（content.ts:9960-9961 初始化；gameEvent.ts:951 声明为 Player[]），
		//      `addArray` 来自引擎对 Array 原型的扩展；真正生效点在 content.ts:10377-10378
		//      （`event.directHit.includes(next.target)` ⇒ `next.directHit = true`，该目标不给响应窗口）。
		// 【v10】语义判定从 content 提到 filter（判定不该藏在结算里），并补一行日志：
		//      实机检验时日志里会直接出现「不可被响应」，作为效果确实触发的铁证。
		// 【v11 · 口径重做】触发角色 player → **global**（见下方 trigger 处的详解）。
		yomi_caoshibingfa_zhanwubusheng_skill: {
			forced: true,
			charlotte: true,
			// 【v11】关掉弹窗：技能名义上属于持有者，而效果属于**首个使用者** ——
			//   若让引擎按 owner 弹技能名，会在持有者头像上闪出一个与他无关的技能，误导实机排查。
			//   是否真正生效，看 content 里那行 `game.log(trigger.card, "不可被响应")` 即可。
			popup: false,
			// 【v11 关键一行】触发角色必须是 **global**：技能注册在**持有者**名下，
			//   但效果要落在**本局首个使用者**身上（可能是别人、也可能自己），
			//   所以必须让「任何人的出牌」都进 filter。引擎按座位收集
			//   `lib.hook[playerid + "_" + role + "_" + name]`（gameEvent.ts:623-631），
			//   而 role 为 global 时**不做**「技能拥有者 === 事件角色」的准入判定
			//   （library/index.js:11074-11077：`if (role !== "global" && player !== event[role]) return false;`）。
			//   forceDie / forceOut：本技能名义上属于持有者，效果却属于首个使用者 —— 持有者已死亡/出局时，
			//   只要本牌还在装备区就仍应生效，故绕过 createTrigger 对 owner 存活状态的准入（game/index.js:5996-6016）。
			trigger: { global: "useCard1" },
			forceDie: true,
			forceOut: true,
			filter(event, player) {
				// 只对【杀】生效
				if (!event.card || get.name(event.card) !== "sha") {
					return false;
				}
				// 【v11】`event.player` = 这次出牌的人（content.ts:10177）；
				//   只看「出牌的人是不是本局首个使用者」——
				//   持有者是谁（player）、牌装在谁身上，都不参与判定。
				const first = game.yomi_caoshibingfa_zhanwubusheng_first;
				return !!first && event.player === first;
			},
			async content(event, trigger, player) {
				// 【v10 第三个缺陷】旧版这里写的是 `if (!event.card || !trigger.directHit)`。
				//   依据（引擎源码已核实）：技能事件在 content.ts:4281-4285 只被赋予
				//   `player` / `_trigger` / `triggername` / `skillHidden`，命中时另加 `targets`、`cards`，
				//   **从不赋 `card`** ⇒ `event.card` 恒为 undefined，此处必然 return，效果照样为 0；
				//   `trigger` 才是那个 useCard1 事件（同包 `yomi_caoshibingfa_qingchengerchu_skill`
				//   全程写 `trigger.card` / `trigger.directHit`，即为同源旁证）。
				//   `event.card` 在技能事件上不存在 ⇒ 旧版即使技能挂上了、filter 也过了，
				//   仍会在此处 `return`，效果照样为 0。故改为只看 `trigger.directHit`。
				if (!trigger.directHit) {
					return;
				}
				trigger.directHit.addArray(game.players);
				// 【v10】补一行日志：实机检验时日志里会直接出现「不可被响应」，作为生效的铁证。
				game.log(trigger.card, "不可被响应");
			},
		},

		// 【v11 · 每局清场】把「本局首个使用本牌的角色」记录清空。
		//   引擎**每局开始**都会触发 `gameStart`（content.ts:4522；gameEvent.ts:472-474）。
		//   本技能由文件末尾 `registerSanguoGlobalSkills()` 以 `game.addGlobalSkill` 注册为**真·全局技能**，
		//   因此不依赖任何玩家的技能初始化时点，也不需要靠「上一局的玩家是否还在 game.players 里」去猜。
		//   创作者要求：「新开一局，本局游戏就会刷新，按新一局中首个使用它的人来算。」
		yomi_caoshibingfa_zhanwubusheng_reset: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { global: "gameStart" },
			async content(event, trigger, player) {
				delete game.yomi_caoshibingfa_zhanwubusheng_first;
			},
		},

		/* ============================================================================
		 * 【测试废稿卡牌系列 - 永久封印，永不开启】
		 * 封印对象：曹氏兵法：事不过三（yomi_caoshibingfa_shibuguosan）
		 * 封印日期：2026-10-16
		 * 原因：v9 四轮修复（F / F1 / F2 / F3）全部只有源码推理、零运行时验证，项目主动休眠。
		 * 完整交接：工作区根目录 `_yomi_seal_archive.md`
		 * 解封前置条件：先读该档案「六、重启警告」——第一件事是验证 F2 的 ai.norespond 机制。
		 * ============================================================================ */
		// 曹氏兵法：事不过三的装备技能。
		// 【v7 修复 · 第 1 类「响应牌」彻底换实现】
		//   原实现把「打出响应牌」挂 `respond` 事件计数、再由 `lock` 在 `respond` 上拦截。
		//   `respond` 是**动作事件**：`content.ts:5712` 调
		//   `player.respond(event.result.cards, event.result.card, ...)` 时，牌**已经打出**，
		//   物理上不可能收回 → 原实现「永远拦不住、只打一行日志」。
		//   【v9 · 第 5 缺陷修复 F】中间一版曾改用 `..._prevent`（`onChooseToRespond`
		//   钩子）在响应窗口开启前「预拦」，该方案**同样无效**（钩子返回值被引擎丢弃、
		//   不读 event.result、AI 路径还被 :5520 覆盖为 "ai"）。
		//   现由 `_lock` 的 `ai.norespond` + `skillTagFilter` 经
		//   `lib.filter.cardRespondable` 真正剔除可响应牌（UI/AI 双路径），
		//   `..._prevent` 只保留日志。本技能保留 `respond` 计数、摘掉 `useCard1`。
		// 游卡之马 · 顶人（内部载体，由卡的 content `addSkill` 挂到持有者身上）
		// 卡面：「你装备其它坐骑后，本坐骑会突然闪现并消失，将其顶掉。」
		// 【2026-10-27 v2 · 创作者实机反馈修正】
		//   · 判定改看**逻辑旗标** `storage.yomi_youka_ghost`（不再依赖 DOM 贴图在不在 ——
		//     实机里用「测试·指挥」装坐骑时贴图被装备区重排弄丢，观察者从此永不触发）；
		//   · 顶完之后**幽灵要回来**（创作者口径：可以再顶下一次，装多少顶多少），
		//     所以这里 **不再** `yomiClearGhost` / `removeSkill`，改为 `yomi_youkaEnsureGhost()` 把贴图补回；
		//   · 只有持有者阵亡/清场时才由 `yomi_youkaClearAll()` 收尾。
		yomi_youka_zhima_watch: {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			trigger: { player: "equipAfter" },
			group: ["yomi_youka_zhima_clear"],
			filter(event, player) {
				const card = event.card;
				if (!card) {
					return false;
				}
				const subtype = get.subtype(card);
				if (subtype !== "equip3" && subtype !== "equip4") {
					return false;
				}
				if (get.name(card) === YOMI_YOUKA_ZHIMA) {
					return false;
				}
				// 逻辑旗标在 ⇒ 幽灵就"在"（贴图丢没丢都不影响判定）
				return !!player.storage.yomi_youka_ghost;
			},
			async content(event, trigger, player) {
				// 闪现 → 顶掉新坐骑（实体牌进弃牌堆）→ 幽灵回来
				yomi_youkaFlash(player);
				const vcard = trigger.card;
				const lost = (vcard && vcard.cards) || trigger.cards || [];
				if (lost.length) {
					await player.discard(lost);
				} else if (vcard) {
					// 虚拟坐骑（如「测试·指挥」直接 useCard 出来的）没有实体牌：把虚拟装备摘掉
					try {
						player.removeVirtualEquip(vcard);
					} catch (e) {}
				}
				yomi_youkaEnsureGhost(player);
			},
		},
		// 游卡之马 · 收尾（持有者阵亡/本卡彻底离场时清旗标与贴图，避免"死了还在吞坐骑"）
		yomi_youka_zhima_clear: {
			charlotte: true,
			silent: true,
			forced: true,
			forceDie: true,
			popup: false,
			nopop: true,
			trigger: { player: "dieAfter" },
			filter(event, player) {
				return !!player.storage.yomi_youka_ghost;
			},
			// ⚠️ 必须是 **async**：技能 content 会被 StepCompiler 重新编译
			//   （`GameEvent/compilers/StepCompiler.ts`），**同步** content 重编译后
			//   会丢掉模块作用域 ⇒ 调模块级函数（`yomi_youkaClearAll`）直接
			//   `ReferenceError: … is not defined`（2026-10-27 跑批实测踩到）。
			//   项目既定规则「引用模块/闭包的 content 一律 async」就是这条。
			async content(event, trigger, player) {
				yomi_youkaClearAll(player);
				player.removeSkill("yomi_youka_zhima_watch");
			},
		},


		// 【v7 新增】「事不过三」第 1 类「使用或打出响应牌」的**真拦截**。
		//   为什么必须新增技能：旧实现在 `respond` 事件上拦，而 `respond` 是动作事件
		//   （`apps/core/noname/library/element/content.ts:5712`
		//   `player.respond(event.result.cards, event.result.card, ...)`），
		//   触发时牌已经打出，物理上无法收回 → 旧实现只能 `game.log` 一句，玩家无感。
		//   ── 正确时点：响应窗口开启前 ──
		//   引擎在 `chooseToRespond` 事件的第一段 content
		//   （`content.ts:5468` `chooseToRespond: [`）里显式调用全局技能的
		//   `onChooseToRespond` 钩子，证据 `content.ts:5475-5481`：
		//     `const skills = player.getSkills("invisible").concat(lib.skill.global);`
		//     `if (info && info.onChooseToRespond) { info.onChooseToRespond(event); }`
		//   本技能经 `game.addGlobalSkill` 进 `lib.skill.global`，因此**每个**响应窗口都会跑到这里。
		//   ── ⚠️【v9 · 第 5 缺陷修复 F · 原结论已被源码证伪】──
		//   本节曾断言「必须用 `event.result = { bool: false }` 才能拦 AI」。
		//   **该结论错误**，实机 + 源码双重证伪：
		//     · 实机：日志对全场每个座位都刷出「本回合不能使用或打出响应牌」，
		//       界孙坚照样打出【杀】响应南蛮入侵；
		//     · 源码：`content.ts:5480` 的钩子**返回值被丢弃且未 await**；`:5488`
		//       起的 else 分支**从不读** `event.result`；`:5520` 对 AI 无条件写
		//       `event.result = "ai"` ⇒ `:5527` 判真继续 ⇒ `:5534`
		//       `ai.basic.chooseCard(event.ai1 || event.ai) || forced` 自动打出。
		//   即：`onChooseToRespond` 钩子**根本没有「否决响应」的能力**，
		//   只能做副作用（日志）。真正的拦截点只有 `lib.filter.cardRespondable`
		//   （`library/index.js:11358-11384`），而南蛮入侵在
		//   `card/standard.js:1329` 显式调用了它：
		//     `next.set("filterCard", (card, player) => get.name(card) === "sha"
		//        && lib.filter.cardRespondable(card, player));`
		//   ⇒ 由 `_lock` 的 `ai.norespond` + `skillTagFilter` 提供标签，
		//     经 `hasSkillTag` 让此 filterCard 返回 false，UI 与 AI 同时无法选牌。
		//   ⚠️ 不要再用 `event.forced = true` 代替：`:5534`/`:5535` 的 `|| forced`
		//      只会在 AI 挑不出牌时**强行推进到 `ui.click.ok()`**，效果与封锁相反。

		// 「事不过三」的封锁标记（本回合该类事件被取消）。
		// 【v4 · 计数主体 = 全场】封锁是**全场**语义：任何角色的该类效果都被拦。
		// 【v7】trigger 摘掉 `respond` / `useCard1`：
		//   - `respond` 类改由 `..._prevent` 在响应窗口前拦截（见上），本技能不再事后打日志；
		//   - 原 `useCard1` 只认【无懈可击】，属「使用」而非「打出响应」——
		//     原实现的 `trigger.num = 0` 对 `useCard1` 同样拦不住已使用牌，
		//     这里一并摘除；「使用响应牌」的封锁待有明确口径后再单独实现。
		//   本技能因此只负责伤害与回复两条，语义与计数技能一一对应。

		// 「事不过三」的每回合清理：计数槽与封锁表都放在共享盒子 game.__yomiShibuguosan 里。
		// 【v7 核心修复 · 原实现是**死技能**】
		//   旧定义 `trigger: { player: "phaseAfter" }` 是 player 型，需要挂在**装备者**身上；
		//   但全文没有任何 `addTempSkill(...)` 挂它，`registerSanguoGlobalSkills` 的 names 数组
		//   也不含它 → 它**永不触发**，盒子跨回合、跨角色永久累积，一旦越过 4 就无限弹窗。
		//   现改为 global 型 + `addGlobalSkill` 注册（见文件末尾 names 数组），
		//   并按「每回合无条件清空全场盒子」实现，**不依赖谁拥有**：
		//   `phaseAfter` 是全场任意角色回合结束都会派发的事件，清空动作对全场一致，
		//   因此谁触发都一样（重复派发也只是重复赋空对象，幂等）。

		/* ==== 封印区结束（事不过三 · 4 个装备技能）==== */
		// 「接着奏乐接着舞」的**窗口观察者**（全局技能，由文件末尾 registerSanguoGlobalSkills 注册）。
		// 时点：`useCard` 阶段——此时目标已选定、牌尚未结算，正好可以把它从目标列表里排除使其无效。
		//   （旧注释写的是「改写它的 untriggered」，该字段引擎不认，已于 R5 修复中废弃，
		//     现走 useCard 主事件的 excluded 数组，见卡 content 里的详细依据。）
		// 语义：你成为**其它角色**的牌的目标、且**该牌的目标只有你一个**时，挂 storage 窗口。
		// 【本轮修复 v3 · 窗口从未成立的根因】触发器**角色选错了**（原来写 `player`）。
		//   引擎证据一（事件字段）：`apps/core/noname/library/element/content.ts:10153` 定义
		//     `event._triggerTo = async (name: string, key: string, first: string, last?: boolean) => {`
		//     同文件 content.ts:10171-10175 逐字段赋值：
		//     `next.targets = targets;` / `next.target = target;` / `next.card = event.card;`
		//     `next.cards = cards;` / `next.player = player;`
		//   ——`player` 是 `useCard` 的**出牌者**，`target` 才是**被指定的目标**。
		//   引擎证据二（角色如何筛人）：`apps/core/noname/library/index.js:11078-11080`
		//     `!Object.keys(info.trigger).some(role => {`
		//       `if (role !== "global" && player !== event[role]) { return false; }`
		//   ——`player` 型要求「技能拥有者 === event.player」，即**要求你就是出牌者**。
		//   于是旧 filter 的 `event.player !== player`（要求你不是出牌者）与引擎准入条件
		//   天生互斥，filter 永远走不到最后一行 → 97 局 0 命中。
		//   主体把「成为目标」一律写成 `target` 型，照抄该语义：
		//     `apps/core/character/onlyOL/skill.js:10980` `trigger: { target: "useCardToPlayer" },`
		//       + `filter(event, player) { return event.player != player; }`（OL谋沮授·谷梁）
		//     `apps/core/character/shiji/skill.js:5290` `trigger: { target: "useCardToPlayer" },`
		//   故此处把角色改为 `target`；`player` 型曾被全局注册，按座位各跑一次回调
		//   （gameEvent.ts:624 `doing.addList(lib.hook.globalskill[role + "_" + name]);`，位于
		//    :523 `let player = start;` … :631 `player = player.nextSeat;` 的 do-while 内），
		//   改 `target` 型后引擎仍会**对每个座位各跑一次**，但准入条件变成
		//   「技能拥有者 === 事件的目标」，回调里的 `player` 正好就是被指定到的目标，
		//   filter 的其余判据（非自己出牌、唯一目标、手上持有本牌、探针）全部保留不变。
		// 「接着奏乐接着舞」的**发动观察者**（全局技能，由文件末尾 registerSanguoGlobalSkills 注册）。
		//
		// 【v8 改造：从「卡牌可点式」改为「弹窗询问式」】
		//   创作者口径：本卡在**任意角色的回合**都能发动，满足条件即弹窗，不要玩家自己去点卡牌。
		//   旧实现是卡牌可点式（挂 storage 窗口让卡亮起），实机三处叠加缺陷见卡定义上方注释，
		//   已全部废弃。现在：卡的 enable 恒 false，一切判定与结算都在这里完成。
		//
		// 【两条触发路径】—— 必须分开，因为延时锦囊不产生 useCard 事件
		//   路径 A（出牌）：useCardToPlayer —— 【杀】【决斗】【顺手牵羊】【过河拆桥】等
		//   路径 B（贴延时）：addJudgeBefore —— 【乐不思蜀】【兵粮寸断】【闪电】
		//     依据：延时锦囊若未自定义 content，引擎自动挂 addJudgeCard
		//       （game/index.js:9001-9012），其 content 就是 target.addJudge(card, cards)
		//       （content.ts:3674-3679），**全程不产生 useCard 事件**，
		//       所以旧实现钩 useCardToPlayer 永远等不到【乐不思蜀】。
		//     addJudgeBefore 钩子存在性依据 gameEvent.ts:247-292：
		//       loop() 里 `await trigger("Before", 1)` → `this.trigger(this.name + trigger)`
		//       ⇒ 事件名 "addJudge" + "Before" = "addJudgeBefore"，
		//       且它在 content 之前 ⇒ 此处 event.cancel() 可阻止牌进判定区。
		//
		// 【「唯一目标」判据】
		//   useCardToPlayer 子事件的 targets 恒为全量（content.ts:10175 `next.targets = targets`，
		//   targets 取自 :10154 的 event.targets），当前目标在 next.target。
		//   addJudge 事件没有 targets，目标就是 event.player（被贴的人）。
		//
		// 【主体】只看「其它角色对我」——`event.player !== player`（自己贴自己不触发）。
		//
		// 【频率】不限次数，每次满足都弹（创作者口径）。
		yomi_jiezhe_zouyue_watch: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			// 【角色型为什么这样写】
			//   路径 A（useCardToPlayer）用 target 型：引擎准入要求「技能拥有者 === event.target」
			//     （library/index.js:11075），正是「你成为目标」的语义。
			//   路径 B（addJudgeBefore）**不能用 target 型**：addJudge 事件只设 next.player
			//     （player.js:9658 `next.player = this;`，this 即被贴的人），**没有 event.target**
			//     ⇒ target 型准入 `player !== event.target` 恒成立 ⇒ 钩子永不命中。
			//     故路径 B 必须走 global 型，在 filter 里用 `event.player === player`（自己是被贴者）
			//     手动完成同样的准入。
			trigger: { target: "useCardToPlayer", global: "addJudgeBefore" },
			filter(event, player, triggerName) {
				if (!event.card) {
					return false;
				}
				// 【防重入】本技能自己会 addJudge（把被无效的牌转成乐不思蜀），
				//   而那次 addJudge 又会派发 addJudgeBefore ⇒ 必须用标记挡住，否则无限递归。
				if (player.storage.yomi_zouyue_in_transfer) {
					return false;
				}
				// 【一次牌只问一次】兵粮寸断/乐不思蜀这类延时锦囊**会走两个钩子**：
				//   被使用的那一刻有 useCardToPlayer（实测 triggerCardName: 'bingliang'
				//   时 triggerName 仍是 'useCardToPlayer'），真正进判定区时又有 addJudgeBefore。
				//   若两次都弹窗，玩家会被问两遍；且第一次已用掉本牌，第二次必然拿不到牌。
				//   这里用「这张牌已经处理过」的标记去重，标记挂在牌实例上随牌生命周期回收。
				if (event.card.storage && event.card.storage.yomiZouyueHandled) {
					return false;
				}
				// 【路径判据】filter 第 3 参数就是钩子名（实测 'useCardToPlayer' 可靠）。
				if (triggerName === "useCardToPlayer") {
					// 路径 A：出牌人不能是自己，且「唯一目标」= 这次出牌总共只指定了一个目标、就是自己。
					if (!event.player || event.player === player) {
						return false;
					}
					if (player.countCards("h", "yomi_jiezhe_zouyue") === 0) {
						return false;
					}
					const targets = event.targets && event.targets.length ? event.targets : [player];
					return targets.length === 1 && targets[0] === player;
				}
				// 路径 B（global 型，自己完成准入）：
				//   addJudge 的 event.player 就是「被贴延时锦囊的人」（player.js:9658）⇒ 必须是自己。
				if (event.player !== player) {
					return false;
				}
				if (player.countCards("h", "yomi_jiezhe_zouyue") === 0) {
					return false;
				}
				return true;
			},
			async content(event, trigger, player) {
				// 【路径判据 · 实测定案】
				//   不要用 trigger.triggername：实测它为 **undefined**
				//   （探针输出 triggername: undefined）。
				//   content 的第二个参数 `trigger` 是技能事件的 `_trigger`（content.ts:4283
				//   `next._trigger = trigger`），指向 arrangeTrigger 转交的那个事件对象，
				//   其 `name` 才是**钩子名本身**（实测 triggerName: 'useCardToPlayer'）。
				//   故判据用 `trigger.name`。
				const isUseCard = trigger.name === "useCardToPlayer";
				// 【实测结论 · 兵粮寸断也走 useCardToPlayer】
				//   探针显示 triggerCardName: 'bingliang' 时 triggerName 同样是 'useCardToPlayer'，
				//   说明延时锦囊在「被使用的那一刻」确实会派发 useCardToPlayer，
				//   路径 B（addJudgeBefore）只在牌真正进判定区的时点触发，是第二次机会。
				//   所以此处的「无效」手段要看事件性质，而不是看牌的类型。
				let prompt;
				if (isUseCard) {
					prompt = `${get.translation(trigger.player)} 对你使用了【${get.translation(trigger.card)}】，是否使用【接着奏乐接着舞】使其无效？`;
				} else {
					prompt = `有其它角色对你使用了【${get.translation(trigger.card)}】，是否使用【接着奏乐接着舞】使其无效？`;
				}
				const choice = await player
					.chooseBool("接着奏乐接着舞", prompt)
					.set("ai", () => true)
					.forResult();
				if (!choice.bool) {
					return;
				}
				const ownCard = player.getCards("h", "yomi_jiezhe_zouyue")[0];
				if (!ownCard) {
					return;
				}
				// 【去重标记】同一张被指定的牌只处理一次（见 filter 里的说明）。
				//   标记必须打在**牌实例**上，因为第二次触发（addJudgeBefore）拿到的是另一个
				//   事件对象，但 event.card 指向的那张牌可能是同一个 VCard / 同一批实体牌。
				if (trigger.card) {
					if (!trigger.card.storage) {
						trigger.card.storage = {};
					}
					trigger.card.storage.yomiZouyueHandled = true;
				}
				game.log(player, "发动了【接着奏乐接着舞】");
				// 【2026-10-26】效果已搬进卡的 content（见 yomi_jiezhe_zouyue.content）：
				//   被【无懈可击】时引擎走 neutralize() → finish()，卡的 content 事件**不会创建**
				//   ⇒ 无效/转化整体不执行；旧实现把效果写在观察者里、且在 useCard 之前，
				//   无懈只能取消那张空 content ⇒ 效果照旧（用户实报）。
				player.storage.yomi_zouyue_window = { mode: isUseCard ? "useCard" : "addJudge", trigger: trigger };
				try {
					await player.useCard(ownCard, player).set("_yomi_sgb_respond", true);
				} finally {
					delete player.storage.yomi_zouyue_window;
				}
			},
		},

		// 「接着奏乐接着舞」的判定失败奖励。
		// 【v8 改造】识别方式从 `get.name(event.card) === "lebu"` 改为**本卡专属标签**：
		//   与卡面区分开 —— 普通【乐不思蜀】不算本卡效果，只有由本卡转化而来的那张才算。
		//   标签写在牌实例 `card.storage.yomiFromZouyue`，由 yomi_jiezhe_zouyue_watch 写入。
		// 【常驻说明】由观察者在转化发生后 addSkill 挂上，**不主动卸除**：
		//   filter 只在「本卡转化的那张乐不思蜀」判定时命中，平时零开销空转；
		//   用 addTempSkill 反而会踩「到期点与触发点相同 ⇒ 先卸技能后收集钩子」的坑
		//   （交接文档 P5 记述）。
		yomi_jiezhe_zouyue_skill: {
			forced: true,
			charlotte: true,
			trigger: { player: "judgeAfter" },
			filter(event, player) {
				// 【识别方式 · v0.20.2 定案】
				//   判定时 event.card 是**判定区外层牌**（Card），其 storage 只剩
				//   { vanish: true } —— 探针当时读的就是这一层，所以误判「标签会丢」。
				//   真正的转化 VCard 挂在 `event.card[event.card.cardSymbol]`：
				//     · $addVirtualJudge 把传入的 VCard 挂到外层牌（player.js:15730-15731）；
				//     · 该 VCard 正是 sanguo_new.js:410 打上 yomiFromZouyue 的对象；
				//     · judgeAfter = judge + "After"（gameEvent.ts:253/284），
				//       event.card 即 phaseJudge 取出的判定区外层牌（content.ts:4931-4963）。
				//   ⇒ 按「牌身份标签」识别：普通 lebu 没有该标签，filter 恒假、不递减。
				if (!event.card || get.name(event.card) !== "lebu") {
					return false;
				}
				const inner = event.card.cardSymbol ? event.card[event.card.cardSymbol] : event.card;
				if (!inner || !inner.storage || !inner.storage.yomiFromZouyue) {
					return false;
				}
				return (player.storage.yomi_zouyue_pending || 0) > 0;
			},
			async content(event, trigger, player) {
				// 【判定口径】
				//   引擎 standard.js:3160-3164 的 lebu.judge：
				//     get.suit(card) === "heart" → 返回 1（判定成功 ⇒ 乐不思蜀不生效 ⇒ 你正常出牌）
				//     否则返回 -2（判定失败 ⇒ 乐不思蜀生效 ⇒ 你跳过出牌阶段）
				//   创作者口径：「判定生效（即不为红桃）」才摸五张
				//   ⇒ 与下面「非红桃」分支完全一致。
				const result = trigger.judgeResult || trigger.result;
				const suit = result && result.suit ? result.suit : get.suit(trigger.card);
				// 这张转化牌已判定完毕，待兑现计数递减
				if (player.storage.yomi_zouyue_pending > 0) {
					player.storage.yomi_zouyue_pending--;
					if (player.storage.yomi_zouyue_pending <= 0) {
						delete player.storage.yomi_zouyue_pending;
					}
				}
				if (suit === "heart") {
					// 红桃 ⇒ 判定成功 ⇒ 乐不思蜀未生效 ⇒ 不给奖励
					return;
				}
				// 【必发 · 不询问】（创作者口径：判出非红桃就必须摸五张并跳过弃牌阶段）
				//   原实现用 chooseBool 让玩家二选一，已删除。
				await player.draw(5);
				game.log(player, "【接着奏乐接着舞】判定生效，摸了五张牌");
				// 【跳过弃牌阶段只算一次】
				//   同一回合内多张转化乐不思蜀依次判定时，每张都会走到这里。
				//   player.skip 内部是 `this.skipList.add(name)`（player.js:9935）；
				//   `Array.prototype.add` 是**去重**的（noname/init/polyfill.ts:430-446
				//   `if (this.includes(arg)) continue;`）⇒ 重复 skip 同名阶段无副作用。
				//   之所以还要 storage 标记：同一回合多张转化乐不思蜀依次判定时，
				//   每张都会走到这里，只想「跳过弃牌阶段」一次、日志也只打一次。
				//   ⚠️ 更正（2026-10-26）：`skipList` **不是**每回合清空 —— player.js:4120 在
				//   `uninit()` 里；skipList 是「命中即消费」（gameEvent.ts:297）。
				if (!player.storage.yomi_zouyue_skip_discard) {
					player.storage.yomi_zouyue_skip_discard = true;
					player.skip("phaseDiscard");
					game.log(player, "跳过了弃牌阶段");
				}
			},
			// 回合结束时清掉「本回合已跳过弃牌阶段」标记：
			//   skipList 会在下个回合开始时清空（player.js:4120），标记必须同步失效，
			//   否则下一回合再判定时就永远不会再跳过弃牌阶段了。
			// 【v0.20.2 · #7】引擎按 `<父技能id>_<subSkill key>` 拼接（game/index.js:8775-8778），
			//   父 id 是 yomi_jiezhe_zouyue_skill ⇒ 必须写全名；expandSkills 默认不展开 subSkill，
			//   只能靠 group 挂载（game/index.js:10196-10210）。
			group: ["yomi_jiezhe_zouyue_skill_skipreset"],
			subSkill: {
				skipreset: {
					forced: true,
					charlotte: true,
					popup: false,
					trigger: { player: "phaseAfter" },
					filter(event, player) {
						return !!player.storage.yomi_zouyue_skip_discard;
					},
					async content(event, trigger, player) {
						delete player.storage.yomi_zouyue_skip_discard;
					},
				},
			},
		},

		// 「三军听令，自刎归天!」的响应链：你因这张【杀】受到伤害后，全体其他角色依次响应。
		// 【P1 修复 2026-10-16 · 濒死判定时点】（旧实现的功能性缺陷）
		//   卡面：「…如果你还因此陷入濒死，流失的体力改为 2 点。（先结算你的濒死）」
		//   旧实现只在 `damageEnd` 里写 `const dying = player.hp <= 0;` —— 但**濒死此时早已结算完毕**：
		//     濒死事件发生在 damage 结算内部（player.js:9355-9372），求桃之后 hp 通常已回到 1（或被救到更高），
		//     于是 `hp <= 0` 在这一刻恒为 false ⇒「流失改为 2 点」这条**永远不会生效**。
		//   现改为在「进入濒死」的那一刻记标记：
		//     · 时点：`content.ts:12409 await event.trigger("dying")`，位于 `_status.dying.unshift(player)`
		//       之后、求桃之前 ⇒ 此刻 hp 确实 <= 0，判定准确；
		//     · 落点：`player.dying(reason)` 会把**引发濒死的事件**挂在自己的 `reason` 上
		//       （player.js:9361-9364：`next.reason = reason; if (reason && reason.source) next.source = reason.source;`），
		//       而 content.ts:12161 / 12280 传进去的正是那次 damage 事件本身
		//       ⇒ `reason` 与随后 `damageEnd` 收到的 trigger 是**同一个对象**，标记记在它身上即可，
		//          随事件一起被回收，不留任何跨阶段残留状态。
		yomi_sanjun_tingling_buff: {
			forced: true,
			charlotte: true,
			// forceDie：本卡的主题就是「自刎归天」——你真被这一刀砍死时，响应链也必须照旧结算，
			//   否则「我死了所以三军不用听令」既不合卡面也不合演义场面。
			//   （createTrigger 对已死亡/出局的 owner 默认会拦掉，game/index.js:5996-6016。）
			forceDie: true,
			trigger: { player: ["dying", "damageEnd"] },
			filter(event, player) {
				// — 濒死时点：只认「本卡的杀」结算窗口内、且确由这次伤害引发的濒死
				if (event.name === "dying") {
					return (
						!!player.storage.yomi_sanjun_tingling_active &&
						!!event.reason &&
						event.reason.name === "damage" &&
						event.reason.source === player
					);
				}
				// — 伤害结算尾：只认「你是来源」的那次伤害（即你自己那张杀）
				return !!player.storage.yomi_sanjun_tingling_active && event.source === player;
			},
			async content(event, trigger, player) {
				if (trigger.name === "dying") {
					// 把「我因此陷入过濒死」记在**这次伤害事件**上（而不是 player.storage，避免残留）
					trigger.reason.__yomiSjDying = true;
					return;
				}
				// 走到这里时，你的濒死已按卡面「先结算你的濒死」处理完毕；
				// 取用刚才记下的标记决定流失量 1 还是 2。
				const lose = trigger.__yomiSjDying ? 2 : 1;
				// 顺手关掉窗口：避免同一窗口内出现第二次「你是来源」的伤害时把整条响应链再跑一遍。
				delete player.storage.yomi_sanjun_tingling_active;
				// 实机检验用的取证行：一眼看出这次按 1 点还是 2 点、以及为什么。
				game.log(player, "三军听令：本次" + (trigger.__yomiSjDying ? "陷入过濒死" : "未陷入濒死") + "，其它角色流失体力 " + lose + " 点");
				for (const target of game.filterPlayer(current => current !== player)) {
					if (target.isDead()) {
						continue;
					}
					let responded = false;
					if (target.countCards("h", card => get.name(card) === "sha") > 0) {
						const res = await target
							.chooseToRespond("三军听令：请打出一张【杀】，否则流失" + lose + "点体力", card => get.name(card) === "sha")
							// 【2026-11-02 修·避坑】字符串形式创建的事件没有 `filterTarget` 字段，
							//   而官方技能（一将成名 yijiang/skill.js:14698 的 filter）会直接 `event.filterTarget(...)`
							//   ⇒ 跑批第 5 局实测 `TypeError: event.filterTarget is not a function`。
							//   恒真函数兜底，不影响响应语义（chooseToRespond 本来就没有目标）。
							.set("filterTarget", () => true)
							.forResult();
						responded = !!res.bool;
					}
					if (!responded) {
						await target.loseHp(lose);
					} else {
						const useEvent = target.useCard({ name: "sha" }, target);
						useEvent.addCount = false;
						await useEvent;
					}
				}
			},
		},
		/* 【2026-11-02 · G5】三军听令：**AI 不响应这张「视为的杀」**（全局观察者）
		 * 机制事实（2026-11-02 创作者实机确认，推翻我此前"杀不成立"的误判）：
		 *   程序化 `player.useCard({name:"sha"}, player)` **合法**，不走 UI 的 filterTarget 门，会正常弹响应框；
		 *   真人不响应 ⇒ 自伤 1 点 ⇒ buff 正常结算（其它角色各打出一张【杀】或流失体力）。
		 * 病根：**AI 会理性地给自己出【闪】** ⇒ 无伤害 ⇒ buff（player:damageEnd + source===player）不成立
		 *   ⇒ 这张卡在 AI 手里等于白打（真人玩没问题）。
		 * 做法：卡 content 打瞬态标记 `player.storage._yomiSanjunNoAiRespond`；
		 *   本观察者在 `chooseToRespondBegin` 里把它读走，**只对 AI / 托管**把 `filterCard` 封死
		 *   ⇒ 没有任何合法响应牌 ⇒ 引擎自动跳过弹窗（同「事不过三」的窗口级否决写法，2026-10-30 验证）。
		 * ⚠️ 真人（本地玩家且未托管）**完全不受影响**：该出的闪照出，只是 AI 不再"帮自己闪自己"。
		 * ⚠️ 只认这一张杀的窗口（靠 storage 瞬态标记），不会波及任何别的【杀】。
		 */
		yomi_sanjun_tingling_noai: {
			silent: true,
			popup: false,
			nopop: true,
			forced: true,
			charlotte: true,
			trigger: { global: "chooseToRespondBegin" },
			filter(event, player) {
				const who = event && event.player;
				if (!who || !who.storage || !who.storage._yomiSanjunNoAiRespond) {
					return false;
				/* 【取证·noai】把判定过程本身记成日志（同一标记周期只记一次）——
				 *   起因：创作者 21:05 截图显示 AI 仍然出【闪】，而本技能一条日志都没打 ⇒ filter 没过，必须看见它到底看见了什么。 */
				try {
					if (!who.storage._yomiNoAiDiag) {
						who.storage._yomiNoAiDiag = 1;
						let _u = null;
						try {
							_u = (event.getParent && event.getParent("useCard")) || event.parent || null;
						} catch (e) {}
						const _cn = _u && _u.card ? get.name(_u.card) : "(无卡)";
						const _tn = (_u && _u.targets ? _u.targets : []).map(t => get.translation(t)).join(",");
						game.log(who, "【取证·noai】窗口=" + (event && event.name) + " 父=" + (_u && _u.name) + " 牌=" + _cn + " 目标=" + _tn);
					}
				} catch (e) {}
				}
				/* 【2026-11-02 二次修正·取证版】只认「三军听令视为的那张杀」的响应窗口：
				 *   上一版只查 storage 标记 ⇒ 任何在标记期内打开的响应窗口都可能被误当成它（标记被错误消费）。
				 *   现在要求：本窗口的父 useCard 事件 = 一张【杀】，且**目标是响应者本人**（三军听令 = 对自己使用）。
				 *   实测依据（创作者 2026-11-02 手动play）：程序化 `useCard({name:"sha"}, self)` 合法、会弹响应框，
				 *   真人不响应 ⇒ 自伤 1 点 ⇒ buff 正常结算；所以本技能只需拦住 **AI 的响应**。 */
				let use = null;
				try {
					use = (event.getParent && event.getParent("useCard")) || event.parent || null;
				} catch (e) {}
				if (!use || !use.card) {
					return false;
				}
				try {
					if (get.name(use.card) !== "sha") {
						return false;
					}
					const targets = use.targets || [];
					if (!targets.includes(who)) {
						return false;
					}
				} catch (e) {
					return false;
				}
				return true;
			},
			async content(event, trigger, player) {
				const responder = trigger.player;
				if (!responder) {
					return;
				}
				let auto = false;
				try {
					auto = (typeof responder.isUnderControl === "function" && responder.isUnderControl(true)) || !!_status.auto;
				} catch (e) {}
				// 真人（本地玩家 + 未托管 + 非自动对局）放行：不影响玩家操作体验
				const isHuman = responder === game.me && !auto;
				// 标记一次性：读完即清（防泄漏到别的杀）
				try {
					delete responder.storage._yomiSanjunNoAiRespond;
				} catch (e) {}
				if (isHuman) {
					game.log(responder, "【三军听令】真人响应窗口：照常可选（未拦截）");
					return;
				}
				// AI / 托管：封死本窗口的 filterCard ⇒ 无合法牌 ⇒ 引擎自动跳过（不弹窗、不出闪）
				trigger.filterCard = () => false;
				game.log(responder, "【三军听令】AI 不响应这张视为的【杀】（自动放弃）");
			},
		},



		// 「给主公道喜」的窗口观察者（全局技能，由文件末尾 registerSanguoGlobalSkills 注册）。
		// 【修复 v2】原来这里直接弹询问框，导致①出牌阶段仍能直接使用②每次受伤都问一次。
		// 现在改为：只在「其它角色受到其以外角色的伤害」后，向**手上持有本牌**的其他角色
		// 开一个 storage 窗口（卡级 enable 认它），窗口在本回合结束 / 该玩家自己回合开始关闭。
		// 过滤口径（复核用户表述「其它角色受到其以外角色的伤害」）：
		//   event.source 存在（有来源）且 event.source !== event.player（来源不是受伤者本人）
		//   → 即"受到其以外角色的伤害"；event.player !== player → 受伤者是"其它角色"。
		yomi_gezhugong_daoxi_skill: {
			forced: true,
			charlotte: true,
			trigger: { global: "damageEnd" },
			filter(event, player) {
				if (!event.source || event.source === event.player) {
					return false;
				}
				if (event.player === player) {
					return false;
				}
				// ★ 2026-10-26 修「取消后又弹、一直弹到点确定」：
				//   本技能是 **global 型**，引擎会把它的 content 按「当前玩家数」各执行一次 ——
				//     gameEvent.ts:481-586  trigger(name) 里对每个 player 都
				//     `doing.addList(lib.hook.globalskill[role + "_" + name])`，
				//     而 addList 的 listAdded 去重**只在单个 doing 内**生效 ⇒ 每人一份；
				//     content.ts:4067 随后对它 createTrigger 一次/人 ⇒ content 跑 N 次。
				//   旧 filter 只判「受伤者是别人」，没判「候选 player 手上有没有这张牌」，
				//   于是 content 里的 `for (…持有本牌的人…) await chooseBool` 被整层重放
				//   ⇒ 取消一次立刻被下一份再问一次（用户实机症状）。
				//   补上「自己持有本牌」这道门，与同文件【接着奏乐接着舞】观察者的写法一致
				//   （YC 侧判据见 `yomi_jiezhe_zouyue_watch.filter`）。
				return player.countCards("h", "yomi_gezhugong_daoxi") > 0;
			},
			async content(event, trigger, player) {
				const victim = trigger.player;
				const source = trigger.source;
				if (!victim || !source) {
					return;
				}
				// 【2026-10-26 重构】只看自己（filter 已保证自己持有本牌）：
				//   引擎按玩家数重复派发 global 技能，content 里**不能**再遍历全场，
				//   否则同一名持有者会被反复询问。原先的弹窗口径（P6 创作者要求）不变：
				//   确定 ⇒ 用真牌走一次 `useCard`（卡面效果 / 弃置 / 关窗全部由卡的 content 完成）；
				//   取消 ⇒ 清掉窗口，这次机会彻底结束。
				const ownCard = player.getCards("h", "yomi_gezhugong_daoxi")[0];
				if (!ownCard) {
					return;
				}
				player.storage.yomi_gezhugong_daoxi_window = {
					player: victim,
					source: source,
				};
				const choice = await player
					.chooseBool(
						"给主公道喜",
						`${get.translation(victim)} 受到了来自 ${get.translation(source)} 的伤害，是否使用【给主公道喜】？`
					)
					.set("ai", () => true)
					.forResult();
				if (!choice.bool) {
					delete player.storage.yomi_gezhugong_daoxi_window;
					return;
				}
				// 真实使用：目标传自己（本卡效果不吃目标，content 内部读上面那个窗口）。
				// ⚠️ 这里**不能** `addSkill("yomi_gezhugong_daoxi_use")`：
				//   卡的 content 会 removeSkill 并清窗口，跑在 useCard 之后再加就会留下
				//   一个 filter 恒 false 的"死技能"永久挂在技能栏（复查定位过）。
				// ⚠️ 也不能用 `addTempSkill(…, { player: ["phaseBegin","phaseEnd"] })` 关窗：
				//   到期点与技能自己的触发点相同 ⇒ 引擎先跑到期循环卸技能、之后才收集钩子
				//   （gameEvent.ts:585-626）⇒ 关窗技能的 content 永远轮不到执行。
				await player.useCard(ownCard, player).set("_yomi_sgb_respond", true);
			},
		},

		// 「给主公道喜」的窗口开关：窗口只在本回合内有效，装备者自己的回合开始/结束都清一次。
		yomi_gezhugong_daoxi_use: {
			nopop: true,
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { player: ["phaseBegin", "phaseEnd"] },
			filter(event, player) {
				return !!player.storage.yomi_gezhugong_daoxi_window;
			},
			async content(event, trigger, player) {
				delete player.storage.yomi_gezhugong_daoxi_window;
				game.log(player, "放弃了使用【给主公道喜】的机会");
				// 【P5】常驻挂载的自我卸载：关窗后即卸，避免长期留在技能栏（下次开窗会重新 addSkill）
				player.removeSkill("yomi_gezhugong_daoxi_use");
			},
		},

		// 「给主公道喜」第 3 项的加成：伤害 +1，且若造成濒死则弃置来源所有手牌与装备。
		yomi_gezhugong_daoxi_sha: {
			forced: true,
			charlotte: true,
			popup: false,
			trigger: { source: ["damageBegin1", "damageAfter"] },
			filter(event, player) {
				return !!player.storage.yomi_gezhugong_daoxi_buff && !!event.card && get.name(event.card) === "sha";
			},
			async content(event, trigger, player) {
				if (trigger.name === "damageBegin1") {
					trigger.num = (trigger.num || 1) + 1;
					return;
				}
				const target = trigger.player;
				if (target && target.hp <= 0) {
					const cards = target.getCards("he");
					if (cards.length) {
						await target.discard(cards);
					}
				}
				delete player.storage.yomi_gezhugong_daoxi_buff;
				player.removeSkill("yomi_gezhugong_daoxi_sha");
			},
		},

		// 曹氏兵法：倾城而出的装备技能。
		yomi_caoshibingfa_qingchengerchu_skill: {
			forced: true,
			charlotte: true,
			// 【P2 修复 v2 · 2026-10-16 关键订正】分支判定**必须用「钩子名」**，不能用 `trigger.name`：
			//   引擎对事件只发 `<name>Before/Begin/End/After` 这些**钩子**，但传进 content 的
			//   事件对象始终是**父事件**（`gameEvent.ts:248-253` `await this.trigger(this.name + trigger)`；
			//   例：`useCard1` 是 `content.ts:10108 await event.trigger("useCard1")`，
			//   它在 **useCard 事件对象**上触发 ⇒ 该对象的 `.name` 是 `"useCard"` 而不是 `"useCard1"`；
			//   同理 `equipAfter` 的对象名是 `"equip"`、`phaseJieshuBegin` 的对象名是 `"phaseJieshu"`）。
			//   拿钩子名的正确姿势：content 里读 **`event.triggername`**（`content.ts:4284`
			//   `next.triggername = event.triggername`，本体先例 `character/bingshi/skill.js:1666`），
			//   filter 里读**第 3 个参数**（本体先例 `character/standard/skill.js:2482`）。
			//   ⚠️ 上一轮 v1 修复正是因为这里写成 `trigger.name === "useCard1"/"phaseDiscardBegin"/…`
			//     而**全部失配** ⇒ 手牌没弃光、无懈/闪的封锁没生效、结束阶段判定也失效。
			trigger: { player: ["useCard1", "useCardAfter", "phaseDiscardBegin", "phaseJieshuBegin"] },
			async content(event, trigger, player) {
				if (event.triggername === "useCard1") {
					// 你使用的牌不可被响应：给这张牌加上"直接命中"标记（本体同类写法见 sp/skill.js:26418）
					if (trigger.directHit && trigger.card) {
						trigger.directHit.addArray(game.players);
					}
					// 不会被无效：给这张**牌实例**打上 nowuxie 标记。
					// 依据：standard.js:4231 `if (event.card.storage?.nowuxie)` —— _wuxie 过滤器命中即不开无懈窗口；
					// 而 `card.wuxieable = false` 只改实例属性，判定读的是 `get.info(card)`（卡定义），故无效。
					if (trigger.card) {
						if (!trigger.card.storage) {
							trigger.card.storage = {};
						}
						trigger.card.storage.nowuxie = true;
					}
					game.log(player, "【已生效】曹氏兵法：倾城而出 → 你使用的", trigger.card, "不可被响应、不会被无效");
					return;
				}
				// 【P2 修复 2026-10-16 · 标记会泄漏到未来的每一次使用】
				//   nowuxie 打在**牌实例**上，而这张实体牌会在本卡自弃后洗回牌堆、被任何人重新抽到再打出 ——
				//   不清理的话，那**一张实体牌从此永久免无懈**（哪怕换个人用、换一局形态）。
				//   故在本次结算收尾（useCardAfter）摘掉。选这个时点是因为它晚于无懈窗口、早于下一次使用。
				if (event.triggername === "useCardAfter") {
					if (trigger.card && trigger.card.storage) {
						delete trigger.card.storage.nowuxie;
					}
					return;
				}
				// ——— 弃牌阶段，弃置所有手牌 ———
				if (event.triggername === "phaseDiscardBegin") {
					// 【P2 修复·根因】旧实现写 `trigger.num = player.countCards("h")` **必然无效**：
					//   phaseDiscard 的 content 第一件事就是 `event.num = player.needsToDiscard()`
					//   （content.ts:5104）把值覆盖回来；而且 `num <= 0` 时整个阶段直接
					//   `event.finish()` 返回（content.ts:5105-5107，连 `phaseDiscard` 事件都不触发）。
					//   ⇒ 结果：「弃掉你所有的手牌」从未生效 ⇒ 结束阶段手上仍有牌 ⇒ 本宝物在同一回合
					//     结束时就把自己弃置了 ⇒ 后续永远看不到「不可被响应 / 不会被无效」。
					//   现改为在此时点**直接执行弃置**：本阶段随后的自动弃牌步骤会因为手牌已空
					//   而自然空转（它重新算出的 needsToDiscard() ≤ 0 ⇒ 直接 finish）。
					const hand = player.getCards("h");
					if (hand.length) {
						await player.discard(hand);
					}
					game.log(player, "【已生效】曹氏兵法：倾城而出 → 弃牌阶段弃光", hand.length, "张手牌");
					return;
				}
				// ——— 结束阶段，若你有手牌，弃置此牌 ———
				// 【P2 修复·条件显式化】旧实现把这个分支写成「前面都不匹配就弃牌」的兜底：
				//   只要技能被任何一个未预料到的事件触发，就会误弃本宝物。现显式判定事件名。
				if (event.triggername !== "phaseJieshuBegin") {
					return;
				}
				if (player.countCards("h") > 0) {
					const equip = player.getCards("e", card => card.name === "yomi_caoshibingfa_qingchengerchu");
					if (equip.length) {
						await player.discard(equip);
					}
				}
			},
		},

		// 当头棒喝的三倍伤害载体（一次性）。
		yomi_dangtou_banghe_buff: {
			forced: true,
			charlotte: true,
			popup: false,
			// 【2026-11-12· 先加减后乘除】三倍属**乘除区** ⇒ 从 damageBegin1 搬到 damageBegin3，
			//   保证它在【解放】+1（damageBegin2）等加减之后才执行：杀 1 → +1 = 2 → ×3 = 6。
			trigger: { source: "damageBegin3", player: "useCardAfter" },
			filter(event, player, triggerName) {
				// 【P2 修复 v2】同上：钩子名要看**第 3 个参数**，`event.name` 只会是 "useCard"
				if (triggerName === "useCardAfter") {
					// 这张【杀】结算完毕（无论是否造成伤害），加成窗口即告结束
					return !!event.card && get.name(event.card) === "sha";
				}
				// 【2026-11-12 · 方案 A】兼容 `yomi_orig_card`：
				//   damageBegin1 上【解放】（同事件、同 source）已把 event.card 删掉，
				//   只认 event.card 就会因触发顺序而随机丢掉三倍（静默失效）。
				const c = event.card || event.yomi_orig_card;
				return !!player.storage.yomi_dangtou_banghe_triple && !!c && get.name(c) === "sha";
			},
			async content(event, trigger, player) {
				if (event.triggername === "useCardAfter") {
					// 清理：避免目标出【闪】抵消时加成残留到本回合结束、误加成下一张【杀】
					delete player.storage.yomi_dangtou_banghe_triple;
					player.removeSkill("yomi_dangtou_banghe_buff");
					return;
				}
				trigger.num = trigger.num * 3;
				delete player.storage.yomi_dangtou_banghe_triple;
			},
		},

		// 伤害归一化（2026-11-12 创作者口径：「伤害不得为负」）
		//   位置：damageBegin4 + priority **最小** ⇒ 排在所有加减 / 乘除 / 绝对覆写之后。
		//   ⚠ 2026-11-13 订正：原注释写「priority 最大」并写 `priority: 100` —— 方向说反了。
		//   证据：gameEvent.ts:424/426/573 均为 `sort((a, b) => b.priority - a.priority)`（降序），
		//   arrangeTrigger（content.ts:4031/4041）取 usableSkills[0] ⇒ **值大者先跑**。
		//   所以「最后跑」必须用最小值；原值 100 实际让它第一个跑。
		//   只兜底「负数 → 0」，**不改任何取整行为**（未写取整的效果走引擎原做法）。
		yomi_damage_normalize: {
			forced: true,
			charlotte: true,
			silent: true,
			popup: false,
			priority: -100,
			trigger: { global: "damageBegin4" },
			filter(event) {
				return typeof event.num === "number" && event.num < 0 && !event.__yomiNormalized;
			},
			async content(event, trigger, player) {
				// 全局技能会按玩家各触发一次 ⇒ 打标记只归一化一次
				trigger.__yomiNormalized = true;
				game.log(player, "【归一化】伤害不能为负：（", trigger.num, "→ 0）");
				trigger.num = 0;
			},
		},
		// ──────────────────────────────────────────────────────────────────────────
		// 曹氏兵法：事不过三（2026-10-29 重做 v12）
		// 卡面：每回合中，当以下效果第四次被发动时，你可取消之，并令本回合不得再发动此类效果：
		//       1.造成伤害；2.使用或打出响应牌；3.回复体力。
		//
		// ★ 三条硬约束（旧版 20 小时排查的结论，重做后别再犯）
		//   ① `filter(event, player, triggername)`：**完整触发名只在第 3 参**；
		//      `event.name` 恒为短名（"damage"/"recover"/"respond"/"useCard"/"phase"/"chooseToRespond"）。
		//      `content` 拿不到 triggername，只能读 `trigger.name`（短名）—— 这是旧版死分支的根因。
		//   ② 绝不用 `event.result = { bool: false }` 拦响应牌 —— 那**对 AI 完全无效**
		//      （content.ts:5480 丢弃返回值；:5520 对 AI 无条件覆盖成 "ai"）。
		//      本实现改为**窗口级否决**：`chooseToRespondBegin` / `chooseToUseBegin` 里包一层 filterCard。
		//   ③ 本技能是**装备技能**（由卡定义 `skills: [...]` 声明式挂载），
		//      **不**注册进 `registerSanguoGlobalSkills`。这样 `global:` 型 trigger 由**持有者**求值一次；
		//      旧版用 `game.addGlobalSkill` 会被按座位遍历重入（v9 计数错乱的根因），
		//      也因此被迫使用 `game.__yomiShibuguosan` 脏全局盒 —— 现在状态存在装备者 `storage`。
		//
		// ★ 状态生命周期：`player.storage[技能id]`。卡离装备区 → 引擎 `removeSkill` 自动删该键
		//   ⇒ 计数与封锁同时失效（新持有者从 0 开始）。每回合由 `phaseBegin` 清空。
		//
		// ★ 三类计数各自独立；全场任何角色（含装备者）的行为都计数；封锁对全场生效。
		//   第 4 次询问；拒绝后计数保持 ≥4，之后每再发动一次都再问一次（创作者 2026-10-29 口径）。
		// ──────────────────────────────────────────────────────────────────────
		// 事不过三 · 封锁载体（**必须全局注册**，见 registerSanguoGlobalSkills）
		//   为什么不能写在装备技能里：`lib.filter.cardEnabled/cardRespondable` 走
		//   `game.checkMod(card, player, …, "cardEnabled", player)`，它只遍历**牌使用者自己**
		//   的技能 —— 装备者的 mod 对「别人打【闪】」完全不生效（2026-10-30 实机踩过：
		//   封锁期对手照样打出【闪】）。全局技能对所有人可见，才能拦住全场。
		yomi_caoshibingfa_shibuguosan_global: {
			charlotte: true,
			silent: true,
			forced: true,
			popup: false,
			nopop: true,
			sub: true,
			mod: {
				// 封锁期：全场不能用【闪】【无懈可击】
				cardEnabled(card, player) {
					if (!yomiSgbLocked("respond")) {
						return;
					}
					const name = card && card.name;
					if (name === "shan" || name === "wuxie") {
						return false;
					}
				},
				// 封锁期：所有「打出响应牌」窗口的牌一律不可选
				cardRespondable(card, player) {
					if (yomiSgbLocked("respond")) {
						return false;
					}
				},
			},
		},
		yomi_caoshibingfa_shibuguosan_skill: {
			// 本体装备技能（八卦阵等）都不写 charlotte —— 写了技能名不显示在卡牌信息里
			equipSkill: true,
			// ★ forced + silent（2026-10-29 实测修复）：
			//   本技能要**无条件记录计数**，可选性只在 content 的 chooseBool 里。
			//   不写 forced → 引擎每个 damageBegin1 / respond / chooseToUseBegin 都会弹一次
			//   「是否发动【事不过三】」，用户点「取消」= 整个 content 不执行 ⇒ 计数不加、伤害不归零。
			//   silent 再顺带压掉每次触发刷屏的「发动了【事不过三】」日志。
			forced: true,
			silent: true,
			popup: false,
			trigger: {
				global: [
					// Begin1 计数/询问；Begin2/3/4 每步都再钳一次 ——
					// 引擎的 damageBegin4 **不是 await**（content.ts:12059），且其它技能常在
					// damageBegin2/3 重新加伤（实测：只在 Begin1 归零会被加回来）。
					"damageBegin1",
					"damageBegin2",
					"damageBegin3",
					"damageBegin4",
					"recoverBegin",
					//   计数统一用「窗口结束 + event.responded」，不再用 respond 事件（会漏且会双计）。
					"phaseBegin",
					// Begin 只用于「封锁期否决窗口」；After 用于计数/询问
					// 响应型牌的「使用」（见 YOMI_SGB_RESPOND_CARDS）
					"useCard1",
					"chooseToRespondBegin",
					"chooseToRespondAfter",
					"chooseToUseBegin",
					"chooseToUseAfter",
				],
			},
			filter(event, player, triggername) {
				if (!player || !player.storage) {
					return false;
				}
				switch (triggername) {
					case "damageBegin1":
					case "damageBegin2":
					case "damageBegin3":
					case "damageBegin4":
					case "recoverBegin":
						return true;

					case "useCard1": {
						// ★ 判据 = **「那一刻的目的是响应」**（创作者 2026-10-30 定义），两条来源：
						//   ① `_yomi_sgb_respond` 标记：不走标准窗口、由响应型技能在反应时机打出的牌
						//      （灰流丽之笑 / 接着奏乐接着舞 / 限一锁鸟 / 死亡是凉爽的夏夜 / 给主公道喜）；
						//      为什么不用牌名白名单：锁鸟、给主公道喜的 `enable` 也为 true，
						//      按名字计会把「平时主动使用」误算成响应。
						//   ② 这张牌是在**响应窗口内**被使用的（求桃 dying / 杀要闪 / 决斗要杀 / 无懈）
						//      ——【桃】【酒】【闪】【杀】【无懈可击】以及转化牌都走这条。
						//   ⚠️ 2026-10-30 踩坑：只改 content 不改 filter ⇒ ②永远进不来，
						//      于是仍然落到窗口 After 才询问（实机：酒回完血才弹事不过三）。
						const st0 = player.storage["yomi_caoshibingfa_shibuguosan_skill"] || {};
						const r =
							event._yomi_sgb_respond === true ||
							!!yomiSgbWindowOfUse(event) ||
							!!(st0.window && !st0.window.finished);
						return r;
					}
					case "chooseToRespondBegin":
					case "chooseToUseBegin":
						// 只要是**响应窗口**就进 content：①记录窗口（供 useCard1 判定"为响应而用"）
						// ②封锁期把 filterCard 封死。⚠️ 不能只在封锁期进，否则记不到窗口。
						return yomiSgbIsRespondWindow(event);
					case "chooseToRespondAfter":
					case "chooseToUseAfter":
						// ★ 判据：`event.result.bool`（本体 clan/skill.js:349、mobile/skill.js:3268 同款）。
						//   ⚠️ `event.responded` 只是 gameEvent.ts:957 的类型声明，**引擎从不赋值**（实测踩过）。
						return yomiSgbIsRespondWindow(event) && !!(event.result && event.result.bool);
					case "phaseBegin":
						return true;
					default:
						return false;
				}
			},
			async content(event, trigger, player) {
				const SKILL = "yomi_caoshibingfa_shibuguosan_skill";
				const NAMES = { damage: "造成伤害", respond: "使用或打出响应牌", recover: "回复体力" };
				const st = (player.storage[SKILL] = player.storage[SKILL] || {});
				st.count = st.count || { damage: 0, respond: 0, recover: 0 };
				st.lock = st.lock || { damage: false, respond: false, recover: false };
				// `trigger.name` 是**源事件名**（damage / recover / phase / useCard / chooseToUse…），
				// 而 `useCard1`、`damageBegin1` 这类**子时机名**只在 `event.triggername` 里。
				// ⚠️ 2026-10-30 实机踩坑：用 trigger.name 去比 "useCard1" 永远不成立
				//   （useCard1 触发时源事件名是 "useCard"）⇒ 该分支成了死代码，
				//   于是【桃】【酒】只能落到窗口 After 才询问（回完血才弹窗）。
				const tname = (trigger && trigger.name) || "";
				const triggername = (event && event.triggername) || "";

				// —— 每回合重置（phaseBegin 的源事件名是 "phase"）——
				if (tname === "phase") {
					st.count = { damage: 0, respond: 0, recover: 0 };
					st.lock = { damage: false, respond: false, recover: false };
					return;
				}

				const ask = async kind => {
					const next = player.chooseBool(
						`事不过三·${NAMES[kind]}`,
						`本回合「${NAMES[kind]}」已达 ${st.count[kind]} 次。点【确定】= 取消本次 + 本回合该类效果全部失效；点【取消】= 放行。`
					);
					next.set("ai", () => {
						const who = trigger.player;
						const att = who ? get.attitude(player, who) : 0;
						return kind === "damage" ? att > 0 : att < 0;
					});
					// ★ 必须用 forResult() 取 {bool}：直接 `await next` 拿到的是**事件对象**，
					//   它的 .bool 恒为 undefined ⇒ !!undefined = false ⇒ 永远走「放行」分支
					//   （2026-10-29 实测 bug：计数一路涨到 6、lock 永远设不上、伤害不归零）。
					//   本项目其它卡的写法一致：await player.chooseBool(...).set("ai",...).forResult()
					const result = await next.forResult();
					return !!(result && result.bool);
				};

				// 统一流程：已封锁 → 直接取消；未封锁 → 计数 + 达阈值询问
				// isPreWindow=true（响应牌）：在**窗口开启前**判定，count 已达 3 即本次将是第 4 次
				const run = async (kind, cancelNow, isPreWindow) => {
					if (st.lock[kind]) {
						await cancelNow();
						game.log(player, `【事不过三】「${NAMES[kind]}」本回合已被封锁，本次不再生效`);
						return;
					}
					if (isPreWindow) {
						if (st.count[kind] < 3) {
							return;
						}
					} else {
						st.count[kind] += 1;
						if (st.count[kind] < 4) {
							return;
						}
					}
					if (!(await ask(kind))) {
						return;
					}
					st.lock[kind] = true;
					await cancelNow();
					const nth = st.count[kind] + (isPreWindow ? 1 : 0);
					game.log(player, `【事不过三】取消了本回合第 ${nth} 次「${NAMES[kind]}」，本回合此类效果不再生效`);
					game.log(player, `【已生效】曹氏兵法：事不过三 → 取消了本回合第 ${nth} 次「${NAMES[kind]}」`);
				};

				// 窗口级否决：把本窗口的 filterCard 包一层
				//   chooseToRespond → 所有响应牌都不可选（= 这次响应不成立）
				//   chooseToUse     → 只否掉【无懈可击】，其余牌照常
				if (tname === "damage") {
					// damageBegin1 先到、damageBegin4 后到（triggername 区分）；用事件旗标保证只计一次
					if (!trigger.__yomiSgbDamageCounted) {
						trigger.__yomiSgbDamageCounted = true;
						await run("damage", () => (trigger.num = 0), false);
					} else if (st.lock.damage) {
						trigger.num = 0;
					}
					return;
				}
				if (tname === "recover") {
					// recover 的 content 读 event.num；num<=0 时直接不回复（content.ts:12229-12235）
					await run("recover", () => (trigger.num = 0), false);
					return;
				}

				// —— 响应型牌（灰流丽之笑 / 接着奏乐接着舞）：在使用时计数，第 4 次可取消 ——
				if (triggername === "useCard1") {
					// 本牌是否「为响应而使用」：①响应型技能打的标记 ②所属窗口是响应窗口（含求桃）
					// ① 事件树往上找（首选）② 窗口 Begin 时记下的 `st.window`（兜底）
					const win = yomiSgbWindowOfUse(trigger) || (st.window && !st.window.finished ? st.window : null);
					if (!trigger._yomi_sgb_respond && !win) {
						return;
					}
					// ★ 作废手段：清空 targets ⇒ 引擎 step 12 因「无目标且非 notarget」直接跳过 content
					//   （content.ts:10329）⇒ 【桃】【酒】【杀】这类写在牌自己 content 里的效果不会结算。
					const voidIt = () => {
						trigger._yomi_sgb_voided = true;
						try {
							trigger.targets = [];
						} catch (e) {}
						try {
							trigger.cancel();
						} catch (e) {}
					};
					if (st.lock.respond) {
						voidIt();
						game.log(player, "【事不过三】本回合响应已被封锁，该响应牌白出");
						return;
					}
					st.count.respond++;
					if (win) {
						win._yomi_sgb_counted = true; // 防止窗口 After 再计一次
					}
					if (st.count.respond >= 4) {
						const yes = await player
							.chooseBool(`【事不过三】本回合第 ${st.count.respond} 次「使用或打出响应牌」，是否取消之？`)
							.set("ai", () => {
								const src = trigger.player;
								return !!src && src !== player && get.attitude(player, src) < 0;
							})
							.forResult();
						if (yes.bool) {
							st.lock.respond = true;
							voidIt();
							game.log(player, "【事不过三】取消了本回合第 " + st.count.respond + " 次「使用或打出响应牌」（该牌未结算），本回合此类效果不再生效");
						}
					}
					return;
				}
				if (tname === "chooseToRespond" || tname === "chooseToUse") {
					// ⓿ 封锁期：窗口**还没结束**（Begin 阶段）→ 直接把 filterCard 封死
					//   ⇒ 没有任何合法牌 ⇒ 引擎自动跳过，**弹窗根本不出现**（创作者 2026-10-30 要求）
					if (!trigger.result && yomiSgbIsRespondWindow(trigger)) {
						// ① 记录窗口：`useCard1` 里靠它判断「这张牌是为响应而用」
						//   （不依赖事件树的 parent 链，2026-10-30 实测 parent 判定不可靠）
						st.window = trigger;
						// ② 封锁期：把窗口的 filterCard 封死 ⇒ 没有任何合法牌 ⇒ 弹窗根本不出现
						if (st.lock.respond) {
							trigger.filterCard = () => false;
						}
						return;
					}
					// ★ 创作者 2026-10-30 口径（时点：对方**确认响应之后、那张牌生效之前**）
					//   引擎依据：chooseToUse/chooseToRespond 的 `forResult()` 是
					//   `await this; return this.result`（gameEvent.ts:131），即 After 之后才取值；
					//   而【杀】在 standard.js:250 之前一直挂在 `await chooseShan()` 上
					//   ⇒ 在 After 里把 result.bool 改掉，这张响应牌就**白出**（牌已进弃牌堆）。
					if (!yomiSgbIsRespondWindow(trigger)) {
						return;
					}
					if (st.window === trigger) {
						delete st.window; // 窗口结束，清掉记录
					}
					// 对方选择「无响应」→ 不询问、不计数
					if (!(trigger.result && trigger.result.bool)) {
						return;
					}
					// 封锁期：作废窗口结果 —— 这一条覆盖【闪】【杀】这类
					//   「效果由**调用方**按 result.bool 判定」的牌（例：杀命中判定在 standard.js:250 之后）
					if (st.lock.respond) {
						trigger.result = { bool: false };
						game.log(player, "【事不过三】本回合响应已被封锁，该响应牌白出");
						return;
					}
					// ★ 已在 `useCard1` 计过（真正"使用了牌"的：【桃】【酒】【闪】【杀】【无懈】…）
					//   → 不重复计数。剩下能走到这里的只有**代出**（八卦阵/护驾把 result 直接填进窗口，
					//   没有任何牌被使用，但按创作者口径「通过代替的方式使用或打出」也算响应）。
					if (trigger._yomi_sgb_counted || trigger._yomi_sgb_voided) {
						return;
					}
					st.count.respond += 1;
					if (st.count.respond < 4) {
						return;
					}
					if (!(await ask("respond"))) {
						return; // 不发动 → 正常响应
					}
					st.lock.respond = true;
					trigger.result = { bool: false }; // 这张响应作废（牌已进弃牌堆）
					game.log(player, `【事不过三】取消了本回合第 ${st.count.respond} 次「${NAMES.respond}」，本回合此类效果不再生效`);
					return;
				}
			},
		},
	},

	translate: {
		yomi_pack_sanguo: "三国演义·正典", // → lib.translate["yomi_pack_sanguo_card_config"]，卡牌菜单标题

		yomi_caoshibingfa_qingchengerchu_bg: "兵",
		yomi_caoshibingfa_qingchengerchu_skill: "曹氏兵法：倾城而出",
		yomi_caoshibingfa_qingchengerchu_skill_info:
			"你使用的牌不可被响应、不会被无效。弃牌阶段，你弃置所有手牌。结束阶段，若你有手牌，弃置本牌。",

		yomi_dangtou_banghe_bg: "喝",
		yomi_dangtou_banghe_buff: "当头棒喝",
		yomi_dangtou_banghe_buff_info: "你使用的下一张【杀】伤害变为三倍。",
		// 【2026-11-12】伤害归一化（全局内部载体）——只兜底「伤害不得为负」，不改取整。
		yomi_damage_normalize: "伤害归一化",
		yomi_damage_normalize_info: "（内部载体：结算末尾将负数伤害钳到 0，不单独显示说明）",

		yomi_youka_zhima_bg: "马",
		yomi_youka_zhima_watch: "游卡之马·顶掉",
		yomi_youka_zhima_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_youka_zhima_clear: "游卡之马·收尾",
		yomi_youka_zhima_clear_info: "（内部载体：持有者阵亡时清掉幽灵记录，不单独显示说明）",

		yomi_caoshibingfa_zhanwubusheng_bg: "胜",
		yomi_caoshibingfa_zhanwubusheng_skill: "曹氏兵法：战无不胜",
		yomi_caoshibingfa_zhanwubusheng_skill_info:
			"锁定技，只要本牌在任意角色的宝物区存在，本局游戏中首个使用本牌的角色使用的【杀】不可被响应。",

		/* 【测试废稿卡牌系列 - 永久封印，永不开启】曹氏兵法：事不过三（2026-10-16 封印，详见 _yomi_seal_archive.md） */
		yomi_caoshibingfa_shibuguosan_bg: "三",
		yomi_caoshibingfa_shibuguosan_global: "事不过三（封锁载体）",
		yomi_caoshibingfa_shibuguosan_global_info: "（内部载体：封锁期让全场无法使用/打出响应牌，不单独显示说明）",
		yomi_caoshibingfa_shibuguosan_skill: "曹氏兵法：事不过三",
		yomi_caoshibingfa_shibuguosan_skill_info: "锁定：记录本回合三类效果的发动次数；每类第 4 次时你可取消之，并令本回合该类效果全部失效。",

		/* ==== 封印区结束（事不过三 · 翻译文案）==== */
		yomi_jiezhe_zouyue_bg: "乐",
		yomi_jiezhe_zouyue_skill: "接着奏乐接着舞",
		yomi_jiezhe_zouyue_skill_info:
			"锁定技，由【接着奏乐接着舞】转化而来的【乐不思蜀】判定生效时（即不为红桃），你可以摸五张牌并跳过本个弃牌阶段。",

		yomi_sanjun_tingling_bg: "刎",
		yomi_sanjun_tingling_buff: "三军听令",
		yomi_sanjun_tingling_noai: "三军听令·禁响",
		yomi_sanjun_tingling_noai_info: "（内部载体：AI 不响应【三军听令】视为的那张【杀】；真人玩家不受影响）",
		yomi_sanjun_tingling_buff_info:
			"锁定技，你因【三军听令，自刎归天!】的【杀】受到伤害后，所有其它角色须打出一张【杀】，否则流失体力。",

		yomi_gezhugong_daoxi_bg: "喜",
		yomi_gezhugong_daoxi_skill: "给主公道喜",
		yomi_gezhugong_daoxi_skill_info:
			"锁定技，当有其它角色受到其以外角色的伤害时，你可以询问其是否满意；满意则其可三选一，不满意则你受到来源为其的1点伤害。",
		yomi_gezhugong_daoxi_sha: "给主公道喜（杀）",
		yomi_gezhugong_daoxi_sha_info: "你使用的【杀】伤害+1；若造成濒死，弃置该角色所有手牌与装备。",

		yomi_huogong3_bg: "焚",

		yomi_taoyuanjieyi2_bg: "园",
		yomi_caoshibingfa_zhanwubusheng_reset: "曹氏兵法：战无不胜·重置",
		yomi_caoshibingfa_zhanwubusheng_reset_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_jiezhe_zouyue_watch: "接着奏乐接着舞·监听",
		yomi_jiezhe_zouyue_watch_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
		yomi_gezhugong_daoxi_use: "给主公道喜·入口",
		yomi_gezhugong_daoxi_use_info: "（内部载体：卡牌效果的一部分，不单独显示说明）",
	},

	// 勾选本包后，下列牌进入牌堆（`loading.ts:40`、`:57`）。
	list: [
		// 【2026-10-27 修复 · 新卡一律 **append 到 list 末尾**】
		//   `lib.config.bannedpile[包名]` 存的是**下标**（`init/loading.ts:49-51` 按 index 过滤），
		//   往中间插一条会让后面每张卡的下标 +1 ⇒ 用户此前勾的「单卡禁用」错位到别的卡上，
		//   新卡自己也可能正好落在被判禁的下标里（实机现象：**牌堆查看里从来没有这张卡**）。
	],
};

/**
 * 【本轮修复】把两个**全局观察者技能**注册进 `lib.skill.global`。
 *
 * 依据（已核实）：
 * - 卡包的 `skill` 段只会把技能写进 `lib.skill`，**不会**自动加入 `lib.skill.global`；
 *   必须调 `game.addGlobalSkill(name)`（`game/index.js:6324-6360`）——它除了执行
 *   `lib.skill.global.add(skill)`（`:6329`）还会把技能的 trigger 注册进
 *   `lib.hook.globalskill`（`:6339-6355`）并置 `lib.hookmap[evt] = true`。
 *   只写 `lib.skill.global.add(name)` 的话 trigger 永远不会被触发。
 * - 时机：`lib.skill.global` 必须已经是带 `.add` 的扩展数组（容错写法见
 *   `apps/core/card/yomi_pack_core.js:1099-1121` 的 registerGlobalSkill），
 *   所以这里多时间点重试，并在 `lib.arenaReady` 再注册一次。
 */
function registerSanguoGlobalSkills() {
	const names = [
		"yomi_jiezhe_zouyue_watch",
		"yomi_gezhugong_daoxi_skill",
		// 【v11】战无不胜的「每局清场」：必须真·全局注册，否则 `global:"gameStart"` 永不触发
		//   （`lib.skill.global` 不会自动收录，见本函数上方说明）。
		"yomi_caoshibingfa_zhanwubusheng_reset",
		// 【2026-10-30】事不过三的封锁载体：mod 只有**全局技能**才能作用到「别人」身上
		"yomi_caoshibingfa_shibuguosan_global",
		// 【2026-11-02 · G5】三军听令：AI 不响应那张「视为的杀」（只封 AI，真人不受影响）
		"yomi_sanjun_tingling_noai",
			// ⚠️ 「事不过三」的装备技能**不进本名单**（2026-10-29 v12）：它是装备技能，
			//   由卡定义 `skills` 声明式挂载；addGlobalSkill 会按座位重入 → 计数错乱（v9 根因）。
			// 【2026-11-12】伤害归一化（下限 0）：必须真·全局，否则「别人受伤」管不到。
			"yomi_damage_normalize",
		];
	for (const name of names) {
		if (!lib.skill || !lib.skill[name]) {
			continue;
		}
		if (typeof game.addGlobalSkill === "function") {
			game.addGlobalSkill(name);
			continue;
		}
		// 兜底：老引擎没有该 API 时，至少把技能名挂进 global
		const g = lib.skill.global;
		if (g && typeof g.add === "function") {
			g.add(name);
		} else if (Array.isArray(g) && !g.includes(name)) {
			g.push(name);
		}
	}
}
// 【v8 修复 · 注册时机】原实现只有 5 个时间点（到 8s 为止）且 `lib.arenaReady` 分支
//   没有 else 兜底、也没校验 push 是不是函数。两个失效场景：
//     ① 引擎初始化较慢时，8s 内 `lib.skill` 还没有本包技能 →
//        循环里 `if (!lib.skill[name]) continue;` 会**静默跳过**（`addGlobalSkill` 同样
//        在缺 info 时 `return false`），此后再无补注册机会；
//     ② `lib.arenaReady` 存在但其 `push` 不是函数（或 arenaReady 尚未建立）时，
//        整个注册一次都不会发生。
//   对齐兄弟包 `yomi_pack_core.js` 的已验证写法：时间点拉到 30s，并加 else 兜底直接调用。
[0, 300, 1000, 3000, 8000, 15000, 30000].forEach(t => setTimeout(registerSanguoGlobalSkills, t));
if (lib.arenaReady && typeof lib.arenaReady.push === "function") {
	lib.arenaReady.push(registerSanguoGlobalSkills);
} else {
	// arenaReady 不可用/不是数组时，立刻直接注册一次，避免「一次都没注册」。
	registerSanguoGlobalSkills();
}
