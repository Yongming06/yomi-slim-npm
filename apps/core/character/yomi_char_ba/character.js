// 自制武将包「BA」（包名 yomi_char_ba）—— 武将基本信息
// 格式：{ 武将id: { sex: 性别, group: 势力, hp: 体力, skills: [技能id...] } }
//
// 【命名规范】开发者代号 yomi —— 本包武将 id 统一 `yomi_ba_<拼音>`。
//   新增前先查：D:\Documents\dsh-YMCG003.online-agent\名称登记表.md
//
// 【势力】abydos「阿拜多斯」/ trinity「圣三一」/ gehenna「格黑娜」（在 index.js 里登记）
//
// 【技能重复规则】本包很多武将拥有**同名技能**：
//   同名同效果 → 首次 `yomi_ba_xxx`，之后依次 `yomi_ba_xxx2`、`xxx3`……（工厂函数生成，行为完全一致）；
//   同名不同效果 → 同样用独立 id，并在名称登记表里注明差异。
//   武将在 skills 数组里填写**属于自己那一份**的技能 id。
//   ⚠️ 只写「初始拥有」的技能：**衍生技**（如冲浪给的英姿/回血/红克/加攻、开幕给的终射）不在数组里，
//      由本体技能在运行时通过 addAdditionalSkills / addTempSkill 发放。

const characters = {
	// 星野 —— 势力：阿拜多斯，体力：5（卡面 5 个勾玉）
	yomi_ba_hoshino: {
		sex: "female",
		group: "abydos",
		hp: 5,
		skills: ["yomi_ba_qianpai", "yomi_ba_tuijin", "yomi_ba_huanjiu", "yomi_ba_hoshino_hurt", "yomi_ba_hoshino_recover"],
		dieAudios: ["yomi_ba_hoshino.ogg"],
		// 阵亡台词：DieAudio 解析文件名 → audio/die/yomi_ba_hoshino.ogg，
		// 文本仍读 lib.translate["#yomi_ba_hoshino:die"]，键名要与武将 id 一致。
	},

	// ——— 星野（泳装）：4 体力 ———
	yomi_ba_hoshino_swim: {
		sex: "female",
		group: "abydos",
		hp: 4,
		skills: ["yomi_ba_chonglang", "yomi_ba_hoshino_swim_hurt", "yomi_ba_hoshino_swim_recover"],
		dieAudios: ["2:ogg"],
	},

	// ——— 星野（临战）攻击：3 体力 ———
	yomi_ba_hoshino_atk: {
		sex: "female",
		group: "abydos",
		hp: 3,
		skills: ["yomi_ba_yuanshe", "yomi_ba_sushe", "yomi_ba_yashe", "yomi_ba_jishe", "yomi_ba_hoshino_atk_hurt", "yomi_ba_hoshino_atk_recover"],
		dieAudios: ["2:ogg"],
	},

	// ——— 星野（临战）防御：5 体力 ———
	yomi_ba_hoshino_def: {
		sex: "female",
		group: "abydos",
		hp: 5,
		skills: ["yomi_ba_qianpai2", "yomi_ba_yanti", "yomi_ba_huban", "yomi_ba_jiangfang", "yomi_ba_hoshino_def_hurt", "yomi_ba_hoshino_def_recover"],
		dieAudios: ["2:ogg"],
	},

	// ——— 梓：3 体力 ———
	yomi_ba_azusa: {
		sex: "female",
		group: "trinity",
		hp: 3,
		skills: ["yomi_ba_pojia", "yomi_ba_zuandan", "yomi_ba_azusa_hurt", "yomi_ba_azusa_recover"],
		dieAudios: ["3:ogg"],
	},

	// ——— 梓（泳装）：3 体力 ———
	yomi_ba_azusa_swim: {
		sex: "female",
		group: "trinity",
		hp: 3,
		skills: ["yomi_ba_pojia2", "yomi_ba_zuandan2", "yomi_ba_azusa_swim_hurt", "yomi_ba_azusa_swim_recover"],
		dieAudios: ["3:ogg"],
	},

	// ——— 日奈（礼服）：3 体力 ———
	yomi_ba_hina_dress: {
		sex: "female",
		group: "gehenna",
		hp: 3,
		skills: ["yomi_ba_houpai", "yomi_ba_zhoubei", "yomi_ba_kaimu", "yomi_ba_hina_dress_hurt", "yomi_ba_hina_dress_recover"],
		dieAudios: ["2:ogg"],
	},

	// ——— 日奈（泳装）：3 体力 ———
	yomi_ba_hina_swim: {
		sex: "female",
		group: "gehenna",
		hp: 3,
		skills: ["yomi_ba_houpai2", "yomi_ba_xuanyun", "yomi_ba_zhongmu", "yomi_ba_hina_swim_hurt", "yomi_ba_hina_swim_recover"],
		dieAudios: ["3:ogg"],
	},

	// ——— 日奈：3 体力 ———
	yomi_ba_hina: {
		sex: "female",
		group: "gehenna",
		hp: 3,
		skills: ["yomi_ba_houpai3", "yomi_ba_huandan", "yomi_ba_zhongmu2", "yomi_ba_hina_hurt", "yomi_ba_hina_recover"],
		dieAudios: ["2:ogg"],
	},

	// ================================================================
	// 批次 02（2026-10-06）：12 个武将（卡图 0017~0028）
	//   千禧年：爱丽丝（女仆）/ 爱丽丝 / 爱丽丝（临战）/ 凯伊 / 优香 / 优香（体操）/ 优香（睡衣）
	//   阿拜多斯：星野（临战）｜ 格黑娜：亚子 / 亚子（礼服）｜ 圣三一：花子 / 花子（泳装）
	//   ⚠️ 受伤 / 回复 配音载体（`<id>_hurt` / `_recover`）等语音接入时再补进 skills 数组
	//      （VOICE_TABLE 条数为 0 时不会生成技能，先写会变成悬空引用）
	// ================================================================
	yomi_ba_alice_maid: {
		sex: "female",
		group: "millennium",
		hp: 3,
		skills: ["yomi_ba_chongneng", "yomi_ba_miaozhun", "yomi_ba_guangpao", "yomi_ba_alice_maid_hurt", "yomi_ba_alice_maid_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_alice: {
		sex: "female",
		group: "millennium",
		hp: 3,
		skills: ["yomi_ba_chongneng2", "yomi_ba_guangpao2", "yomi_ba_guang", "yomi_ba_alice_hurt", "yomi_ba_alice_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_alice_battle: {
		sex: "female",
		group: "millennium",
		hp: 4,
		skills: ["yomi_ba_jiefang", "yomi_ba_huandan2", "yomi_ba_guangjian", "yomi_ba_xinxing", "yomi_ba_guang", "yomi_ba_alice_battle_hurt", "yomi_ba_alice_battle_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_key: {
		sex: "female",
		group: "millennium",
		hp: 3,
		skills: ["yomi_ba_zhiyuan", "yomi_ba_zengfu", "yomi_ba_bingjian", "yomi_ba_renu", "yomi_ba_key_hurt", "yomi_ba_key_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_yuuka: {
		sex: "female",
		group: "millennium",
		hp: 5,
		skills: ["yomi_ba_qianpai3", "yomi_ba_wandun", "yomi_ba_xinsuan", "yomi_ba_yuuka_hurt", "yomi_ba_yuuka_recover"],
		dieAudios: ["2:ogg"],
	},
	yomi_ba_yuuka_gym: {
		sex: "female",
		group: "millennium",
		hp: 5,
		skills: ["yomi_ba_qundun", "yomi_ba_bushui", "yomi_ba_jiejing", "yomi_ba_yuuka_gym_hurt", "yomi_ba_yuuka_gym_recover"],
		dieAudios: ["2:ogg"],
	},
	yomi_ba_yuuka_pajama: {
		sex: "female",
		group: "millennium",
		hp: 5,
		skills: ["yomi_ba_pojia3", "yomi_ba_bushui2", "yomi_ba_lanjiao", "yomi_ba_yuuka_pajama_hurt", "yomi_ba_yuuka_pajama_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_hoshino_battle: {
		sex: "female",
		group: "abydos",
		hp: 4,
		skills: ["yomi_ba_qiehuan"],
	},
	yomi_ba_ako: {
		sex: "female",
		group: "gehenna",
		hp: 3,
		skills: ["yomi_ba_zhiyuan2", "yomi_ba_zhiyu", "yomi_ba_baoji", "yomi_ba_ako_hurt", "yomi_ba_ako_recover"],
		dieAudios: ["yomi_ba_ako.mp3"],
	},
	yomi_ba_ako_dress: {
		sex: "female",
		group: "gehenna",
		hp: 4,
		skills: ["yomi_ba_suijia", "yomi_ba_baoji2", "yomi_ba_ako_dress_hurt", "yomi_ba_ako_dress_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_hanako: {
		sex: "female",
		group: "trinity",
		hp: 3,
		skills: ["yomi_ba_zhiyuan3", "yomi_ba_danai", "yomi_ba_yingying", "yomi_ba_hanako_hurt", "yomi_ba_hanako_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_hanako_swim: {
		sex: "female",
		group: "trinity",
		hp: 3,
		skills: ["yomi_ba_wanshui", "yomi_ba_loushui", "yomi_ba_chushui", "yomi_ba_penshui", "yomi_ba_shui", "yomi_ba_hanako_swim_hurt", "yomi_ba_hanako_swim_recover"],
		dieAudios: ["3:ogg"],
	},

	// ——— 批次 03（2026-10-10）：阿拜多斯（白子系列，用户审核确认体力 4 / 4）———
	yomi_ba_shiroko: {
		sex: "female",
		group: "abydos",
		hp: 4,
		skills: ["yomi_ba_jiuji", "yomi_ba_qiangjie", "yomi_ba_shiroko_hurt", "yomi_ba_shiroko_recover"],
		dieAudios: ["2:ogg"],
	},
	yomi_ba_shiroko_ride: {
		sex: "female",
		group: "abydos",
		hp: 4,
		skills: ["yomi_ba_dongyin", "yomi_ba_huanlu", "yomi_ba_shiroko_ride_hurt", "yomi_ba_shiroko_ride_recover"],
		dieAudios: ["3:ogg"],
	},


	// ——— 批次 03：白子（泳装）/ 白子（恐怖）———
	yomi_ba_shiroko_swim: {
		sex: "female",
		group: "abydos",
		hp: 3,
		skills: ["yomi_ba_zhiyuan4", "yomi_ba_kaidiao", "yomi_ba_liandiao", "yomi_ba_dadiao", "yomi_ba_shiroko_swim_hurt", "yomi_ba_shiroko_swim_recover"],
		dieAudios: ["2:ogg"],
	},
	yomi_ba_shiroko_terror: {
		sex: "female",
		group: "abydos",
		hp: 3,
		// 【炮火】是衍生技：不进 skills 列表，由【召机】的 derivation + addTempSkill 发放
		skills: ["yomi_ba_zhaoji", "yomi_ba_silei", "yomi_ba_zhengji", "yomi_ba_shiroko_terror_hurt", "yomi_ba_shiroko_terror_recover"],
		dieAudios: ["2:ogg"],
	},


	// ——— 批次 03：未花 / 未花（泳装）———
	yomi_ba_mika: {
		sex: "female",
		group: "trinity",
		hp: 5,
		skills: ["yomi_ba_qianpai4", "yomi_ba_huanxing", "yomi_ba_xingzhui", "yomi_ba_bibao", "yomi_ba_mika_hurt", "yomi_ba_mika_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_mika_swim: {
		sex: "female",
		group: "trinity",
		hp: 4,
		skills: ["yomi_ba_xingyi", "yomi_ba_huanxing2", "yomi_ba_xingzhui2", "yomi_ba_bibao2", "yomi_ba_mika_swim_hurt", "yomi_ba_mika_swim_recover"],
		dieAudios: ["3:ogg"],
	},


	// ——— 批次 03：若藻 / 若藻（泳装）—— 百鬼夜行（卡面写「百鬼」）———
	yomi_ba_wakamo: {
		sex: "female",
		group: "hyakkiyako",
		hp: 3,
		skills: ["yomi_ba_houpai4", "yomi_ba_huaxue", "yomi_ba_huazhan", "yomi_ba_xuji", "yomi_ba_wakamo_hurt", "yomi_ba_wakamo_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_wakamo_swim: {
		sex: "female",
		group: "hyakkiyako",
		hp: 3,
		skills: ["yomi_ba_houpai5", "yomi_ba_qingre", "yomi_ba_huazhan2", "yomi_ba_wakamo_swim_hurt", "yomi_ba_wakamo_swim_recover"],
		dieAudios: ["3:ogg"],
	},


	// ——— 批次 03：妮露 / 妮露（制服）———
	yomi_ba_neru: {
		sex: "female",
		group: "millennium",
		hp: 4,
		skills: ["yomi_ba_yincang", "yomi_ba_geimu", "yomi_ba_tuxi", "yomi_ba_neru_hurt", "yomi_ba_neru_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_neru_uniform: {
		sex: "female",
		group: "millennium",
		hp: 4,
		skills: ["yomi_ba_wuxu", "yomi_ba_duijue", "yomi_ba_sijue", "yomi_ba_baqi", "yomi_ba_neru_uniform_hurt", "yomi_ba_neru_uniform_recover"],
		dieAudios: ["2:ogg"],
	},


	// ——— 批次 03：莉音 / 莉音（临战）/ 妮露（邦尼）———
	yomi_ba_rio: {
		sex: "female",
		group: "millennium",
		hp: 3,
		skills: ["yomi_ba_zhiyuan5", "yomi_ba_jietou", "yomi_ba_suijia2", "yomi_ba_nuoyong", "yomi_ba_rio_hurt", "yomi_ba_rio_recover"],
		dieAudios: ["1:ogg"],
	},
	yomi_ba_rio_battle: {
		sex: "female",
		group: "millennium",
		hp: 3,
		skills: ["yomi_ba_baoji3", "yomi_ba_diansha", "yomi_ba_caokong", "yomi_ba_rio_battle_hurt", "yomi_ba_rio_battle_recover"],
		dieAudios: ["3:ogg"],
	},
	yomi_ba_neru_bunny: {
		sex: "female",
		group: "millennium",
		hp: 4,
		skills: ["yomi_ba_yincang2", "yomi_ba_biekan", "yomi_ba_biedong", "yomi_ba_neru_bunny_hurt", "yomi_ba_neru_bunny_recover"],
		dieAudios: ["2:ogg"],
	},

};

export default characters;
