import { lib, game, ui, get, ai, _status } from "noname";

// 自制武将包「原神」（包名 yomi_char_genshin）—— 中文翻译
//
// 【命名规范】本包所有 id 一律 `yomi_` 前缀（见 名称登记表.md），中文显示名保持不变。
// 【重要】每个技能（含 sub 子技能）都必须有 `技能id: "中文名"` 翻译，
// 否则引擎弹窗会直接显示英文/拼音的技能 id（如「是否发动【yomi_zhanghu_lose】？」）。
// 【包显示名】`yomi_char_genshin: "原神"` 会被引擎派生为 `<包名>_character_config`，
// 与 apps/core/game/package.js 里登记的显示名保持一致。

const translates = {
	// ——— 包显示名（需与 package.js 登记一致）———
	yomi_char_genshin: "原神",

	// ——— 武将 ———
	yomi_leidian: "雷电将军",
	yomi_morax: "摩拉克斯",
	yomi_barbatos: "巴巴托斯",

	// ================= 雷电将军 · 技能 =================
	yomi_shenyan: "神眼",
	yomi_shenyan_info:
		"出牌阶段限一次，你可以弃置一张牌，获得一个“愿”标记。若你拥有“愿”标记，当每回合第一次有角色受到伤害时，你进行一次判定，若结果为♠，你获得一个“愿”标记。",
	yomi_mengxiang: "梦想",
	yomi_mengxiang_info:
		"准备阶段，若这是你本局游戏中的第一个准备阶段或你拥有至少9个“愿”标记，你失去所有（X个）“愿”标记，对一名其他角色造成X/3点雷电伤害（向下取整，且不超过其当前体力值）。直到你的下个回合开始，你无法成为【过河拆桥】和【顺手牵羊】的目标；每当一张普通【杀】被使用，若你拥有“愿”标记，则获得一个“愿”标记并进行一次判定，若结果为黑色，你可以对一名角色造成一点雷电伤害。",

	// —— 雷电将军 · 子技能（弹窗显示用）——
	yomi_shenyan_damage: "神眼",
	yomi_shenyan_damage_info: "每回合第一次有角色受到伤害时，你进行一次判定，若结果为♠，你获得一个“愿”标记。",
	yomi_mengxiang_immune: "梦想",
	yomi_mengxiang_immune_info: "直到你的下个回合开始，你无法成为【过河拆桥】和【顺手牵羊】的目标。",
	yomi_mengxiang_sha: "梦想",
	yomi_mengxiang_sha_info:
		"你的「梦想」生效期间，每当一张普通【杀】被使用，你获得一个“愿”标记并进行一次判定；若结果为黑色，你可以对一名角色造成1点雷电伤害。",
	// —— 雷电将军 · 台词（引擎约定：#技能id+序号 / #武将id:die）——
	"#yomi_shenyan1": "威光无赦！",
	"#yomi_shenyan2": "无念，断绝！",
	"#yomi_mengxiang1": "此刻，寂灭之时！",
	"#yomi_mengxiang2": "稻光，亦是永恒！",
	"#yomi_leidian:die": "浮世一梦。",

	// ---- 摩拉克斯 / 巴巴托斯 配音（2026-10-18）----
	"#yomi_morax_recover1": "力量似乎渐渐回来了。不多，但有用。",
	"#yomi_morax_recover2": "安如磐石。",
	"#yomi_tianxing1": "你的实力我姑且认可。",
	"#yomi_tianxing2": "此乃天道。",
	"#yomi_wushen1": "天动万象。",
	"#yomi_wushen2": "天理长驱。",
	"#yomi_zhanghu1": "俱收并蓄。",
	"#yomi_zhanghu2": "震天撼地。",
	"#yomi_jintang1": "下去休息。这里交给我。",
	"#yomi_jintang2": "不可贸然进攻。",
	"#yomi_jintang3": "壁立千仞。",
	"#yomi_jintang4": "就当是散心了。",
	"#yomi_barbatos_recover1": "呀嘿~",
	"#yomi_barbatos_recover2": "还不能放弃哦。",
	"#yomi_barbatos_shenjiu1": "哟呼——",
	"#yomi_barbatos_shenjiu2": "收获不少，可以拿去换几瓶好酒啦。",
	"#yomi_barbatos_fengyan1": "一起来玩吧。",
	"#yomi_barbatos_fengyan2": "别想逃开喔？",
	"#yomi_barbatos_fengyan3": "起风咯~",
	"#yomi_barbatos_gaotian1": "调音完成。",
	"#yomi_barbatos_gaotian2": "飞，比跑快吧？",

	// ---- 阵亡 ----
	"#yomi_morax1:die": "啊，略感疲惫…",
	"#yomi_morax2:die": "磐石…也会归于尘土…",
	"#yomi_morax3:die": "让你看到，难堪的一面了啊。",
	"#yomi_barbatos1:die": "啊呀，弦断了…",
	"#yomi_barbatos2:die": "稍微睡一下吧…",

	// ================= 摩拉克斯 · 技能 =================
	yomi_zhanghu: "璋护",
	yomi_zhanghu_info:
		"锁定技，准备阶段，清除场上所有的“护甲”，你选择任意一名角色获得一点“护甲”。每当你失去护甲，可以选择一名其他角色，令其获得等量“护甲”。",
	yomi_jintang: "金汤",
	yomi_jintang_info: "出牌阶段限一次，你可以弃置3张牌，选择至多3名角色，使他们各自获得一点“护甲”。",
	yomi_tianxing: "天星",
	"yomi_tianxing_clear": "天星",
	"yomi_tianxing_clear_info": "（内部载体）必发：你的回合开始时、或你阵亡时，解除【天星】留下的禁用。",
	yomi_tianxing_info:
		"其他角色的回合，当你失去最后一点“护甲”时，可以令所有其他角色到你的下个回合开始前不能使用【杀】。",
	yomi_wushen: "武神",
	yomi_wushen_info:
		"觉醒技，锁定技，你使用伤害牌时，失去“金汤”和“天星”，清除场上的所有“护甲”，直到本回合结束，你使用【杀】造成的伤害提升等量数值。",

	// —— 摩拉克斯 · 子技能（弹窗显示用）——
	yomi_zhanghu_lose: "璋护",
	yomi_morax_tactic: "（内部载体）囤牌判定",
	yomi_morax_tactic_info: "（内部载体）摩拉克斯的囤牌 AI：只在【武神】收益足够高时才用牌，本身没有卡面效果。",
	yomi_zhanghu_lose_info: "每当你失去护甲，你可以选择一名其他角色，令其获得等量“护甲”。",
	yomi_tianxing_ban: "天星",
	yomi_tianxing_ban_info: "到摩拉克斯的下个回合开始前，你不能使用【杀】。",
	yomi_wushen_buff: "武神",
	yomi_wushen_buff_info: "直到本回合结束，你使用【杀】造成的伤害提升清空的护甲数。",

	// ================= 巴巴托斯 · 技能 =================
	yomi_barbatos_gaotian: "高天",
	yomi_barbatos_gaotian_info: "锁定技，非横置状态的角色不能成为属性【杀】和【火攻】的目标。",
	yomi_barbatos_gaotian_aura: "高天",
	yomi_barbatos_gaotian_aura_info: "（内部载体）非横置状态的角色不能成为属性【杀】和【火攻】的目标。",
	yomi_barbatos_fengyan: "风眼",
	yomi_barbatos_fengyan_info:
		"出牌阶段开始时，你可以选择以下一项：1.弃置任意张手牌，然后摸等量的牌；2.令任意名体力值不大于你的角色横置或重置。",
	yomi_barbatos_shenjiu: "神酒",
	yomi_barbatos_shenjiu_info:
		"锁定技，你的【桃】和点数大于你当前体力值的【杀】始终视为【酒】。每当你使用【酒】，你回复1点体力。",
	yomi_barbatos_shenjiu_recover: "神酒",
	yomi_barbatos_shenjiu_recover_info: "（内部载体）每当你使用【酒】，你回复1点体力。",

	// ================= 标记 =================
	yomi_yuan: "愿",
	yomi_yuan_info: "（内部标记载体）「愿」的显示载体，本身不发动效果。",
};

// —— 每位武将的受伤/回复配音载体：自动补中文名（内部载体，不占技能栏；2026-10-26 补）——
// 2026-10-31：yomi_raiden 是笔误（实际武将 id 是 yomi_leidian）—— 修正后雷电将军的受伤/回复载体才有中文名
for (const cid of ["yomi_leidian", "yomi_morax", "yomi_barbatos"]) {
	translates[`${cid}_hurt`] = "配音";
	translates[`${cid}_hurt_info`] = "（内部载体）受到伤害或失去体力时播放该武将的专属语音。";
	translates[`${cid}_recover`] = "配音";
	translates[`${cid}_recover_info`] = "（内部载体）回复体力时播放该武将的专属语音与台词。";
}

export default translates;
