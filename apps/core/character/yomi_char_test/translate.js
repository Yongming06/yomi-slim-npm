import { lib, game, ui, get, ai, _status } from "noname";

// 自制武将包「测试」（包名 yomi_char_test）—— 中文翻译
//
// 【命名规范】本包所有 id 一律 `yomi_` 前缀（见 名称登记表.md），中文显示名保持不变。
// 【重要】每个技能（含 sub 子技能）都必须有 `技能id: "中文名"` 翻译，
// 否则引擎弹窗会直接显示英文/拼音的技能 id。
// 【包显示名】`yomi_char_test: "测试"` 会被引擎派生为 `<包名>_character_config`，
// 与 apps/core/game/package.js 里登记的显示名保持一致。

const translates = {
	// ——— 包显示名（需与 package.js 登记一致）———
	yomi_char_test: "测试",

	// ——— 武将 ———
	yomi_ceshi1: "测试专员一",

	// ================= 测试专员一 · 技能（测试专用）=================
	yomi_ceshi_kanpo: "看破",
	yomi_ceshi_kanpo_info: "锁定技，所有其他角色的手牌对你明示。",
	yomi_ceshi_kanpo_view: "看破",
	yomi_ceshi_kanpo_view_info: "你的手牌对所有拥有【看破】的角色明示。",
	yomi_ceshi_diaodu: "调度",
	yomi_ceshi_diaodu_info:
		"出牌阶段，你可以选择牌堆、弃牌堆或任一其他角色区域内的一张牌，将其置入你的手牌。此技能无使用次数限制。",
	yomi_ceshi_wuxian: "无限",
	yomi_ceshi_wuxian_info: "锁定技，你没有手牌上限。",

	// —— v0.28 测试工具（把对局快速摆到指定局面，不限次数）——
	yomi_ceshi_shoupai: "测试·授牌",
	yomi_ceshi_shoupai_info:
		"测试用：出牌阶段，可以将你的一张牌（手牌或装备）直接交给任意角色，**包括对手**。不限次数。",
	yomi_ceshi_gua: "测试·挂应对",
	yomi_ceshi_gua_info:
		"测试用：出牌阶段，从牌堆/弃牌堆/场上挑选一张「应对牌」，直接令任意角色暗置（绕过其 AI 决策，不需它自己有牌）。需已加载应对包 `yomi_pack_reactive`。不限次数。",
	yomi_ceshi_zhihui: "测试·指挥",
	yomi_ceshi_zhihui_info:
		"测试用：出牌阶段，指定一名角色，令其立即对另一名角色使用一张你指定的牌（如「令华雄对你使用【顺手牵羊】」）。不限次数。",
	yomi_ceshi_shanghai: "测试·伤害",
	yomi_ceshi_shanghai_info: "测试用：出牌阶段，对任意角色造成 1/2/3 点伤害，或直接令其进入濒死。不限次数。",

	// —— v0.29 场面控制工具（摆出「目标武将 + 指定陪练 AI」的组合场面）——
	yomi_ceshi_huajiang: "测试·换将",
	yomi_ceshi_huajiang_info:
		"测试用：出牌阶段，选择任意角色（含自己），将其武将牌直接更换为你指定的任意武将。不限次数。更换后：体力上限重置为新武将卡的面板体力，当前体力钳制在 1 到上限之间；手牌与装备保持原样；本扩展遗留的标记与内部载体技能会被清除。",
	yomi_ceshi_guajineng: "测试·挂技能",
	yomi_ceshi_guajineng_info:
		"测试用：出牌阶段，选择任意角色（含自己），令其直接获得一个技能（不更换武将牌）。不限次数。先选择一名武将（可选框顶部搜索），再选择该武将拥有的一个技能。用于测试「我的技能被对手触发」的场景，例如给陪练角色挂上某个技能后再对其造成伤害。",
	yomi_ceshi_huixue: "测试·回血",
	yomi_ceshi_huixue_info:
		"测试用：出牌阶段，选择任意角色，为其回复 1/2/3 点体力，或直接回复至体力上限。不限次数。效果选项与【测试·伤害】对齐，方便快速摆场面。",
	yomi_ceshi_jiaohuan: "测试·交换视角",
	yomi_ceshi_jiaohuan_info:
		"测试用：出牌阶段，选择一名其他存活角色，将你的主视角切换到该角色。发动后立即中断当前角色的剩余阶段（出牌、弃牌等全部跳过），直接让新角色从准备阶段开始一个完整的新回合。不限次数。",
};

export default translates;
