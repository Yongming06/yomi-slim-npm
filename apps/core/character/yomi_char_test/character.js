// 自制武将包「测试」（包名 yomi_char_test）—— 武将基本信息
// 格式：{ 武将id: { sex: 性别, group: 势力, hp: 体力, skills: [技能id...] } }
//
// 【命名规范】开发者代号 yomi —— 包内一切自定义命名
//   实体（武将 id / 技能 id / 子技能 id / 标记名 / 台词键 / 音频文件名 / 头像文件名）
//   统一加 `yomi_` 前缀。
//   新增前先查：D:\Documents\dsh-YMCG003.online-agent\名称登记表.md
//
// 【迁移说明】本包由原单包 `custom` 拆分而来（2026-10-04），武将 id / 技能 id **保持不变**，
//   仅包归属变化；测试工具技能依赖卡包 `yomi_pack_reactive` 暴露的 `lib.yomiRespond`。

const characters = {
	// 测试专员一 —— **测试专用武将**：势力神、体力 10，用于快速验证牌堆 / 手牌相关效果
	yomi_ceshi1: {
		sex: "male",
		group: "shen",
		hp: 10,
		skills: [
			"yomi_ceshi_kanpo",
			"yomi_ceshi_diaodu",
			"yomi_ceshi_wuxian",
			// v0.28 测试工具（快速把对局摆到指定局面）
			"yomi_ceshi_shoupai",
			"yomi_ceshi_gua",
			"yomi_ceshi_zhihui",
			"yomi_ceshi_shanghai",
			// v0.29 场面控制工具（任意指定场上每个角色是谁、挂着什么技能）
			"yomi_ceshi_huajiang",
			"yomi_ceshi_guajineng",
			// v0.30 场面工具补齐：回血 / 交换视角
			"yomi_ceshi_huixue",
			"yomi_ceshi_jiaohuan",
		],
	},
};

export default characters;
