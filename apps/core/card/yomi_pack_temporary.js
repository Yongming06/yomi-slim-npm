// @ts-nocheck
/**
 * 自制游戏卡 · 临时包（包名 `yomi_pack_temporary`，代号 7）
 * 图库关键词：（临时存放·不精加工）
 *
 * 结构依据 `noname/init/loading.ts:14-22`：卡池归属由本文件 `card:{}` 决定，
 * 且 `<卡id>_info` 必须在**同一模块**的 translate 里，否则该卡会被静默丢弃。
 * 跨包机制一律 import 复用 —— 禁止复制代码（会重复注册 lib.skill.global / setTimeout）。
 */
import { lib, game, ui, get, ai, _status } from "noname";
export const type = "card";

export default {
	name: "yomi_pack_temporary",
	card: {
		// 欢愉*笑点：CSV id=70。「本回合你使用的下一张以你为伤害来源的会造成伤害的牌A，
		// 造成的伤害额外乘以欢愉乘区，欢愉乘区至少为1。
		// 欢愉乘区为：（牌A的目标数 ×（此牌与牌A间隔期间使用的锦囊牌数 − 基本牌数）− 1）」
		yomi_huanyu_xiaodian: {
			fullskin: true, // 显示 image/card/<卡id>.png（2026-10-30 加，之前缺这个开关导致卡图从不显示）
			type: "trick",
			// 关键三件套：enable / selectTarget / modTarget（对照本体「无中生有」standard.js:2058-2070）。
			// ⚠️ 之前漏写 enable，导致这张牌在出牌阶段**根本无法点击使用**（用户实测反馈）。
			enable: true,
			toself: true,
			// 【V0.13.3 · 目标改法统一】原为 `selectTarget: -1`（全体语义）配
			//   `filterTarget: t === player`。功能等价，但 `-1` 会让引擎弹"选择目标"窗，
			//   且容易被误读成多目标牌。卡面是「对自己使用」⇒ 改为 `selectTarget: 1` + 只选自己。
			selectTarget: 1,
			modTarget: true,
			filterTarget(card, player, target) {
				return target === player;
			},
			async content(event, trigger, player) {
				// 初始化"间隔期间"的计数器
				player.storage.yomi_huanyu_trick = 0;
				player.storage.yomi_huanyu_basic = 0;
				delete player.storage.yomi_huanyu_zone;
				delete player.storage.yomi_huanyu_card;
				player.addTempSkill("yomi_huanyu_xiaodian_buff", { player: "phaseJieshuBegin" });
				game.log(player, "【已生效】欢愉＊笑点 → 本回合开启「欢愉乘区」（计数器已归零）");
			},
			ai: {
				// 数据：本牌无代价自增益，AI 应当主动使用（旧版缺 ai ⇒ get.order = -1 ⇒ 从不用；2026-10-26 补）
				order(card, player) {
					if (!player) {
						return 0;
					}
					// 手里没有伤害牌 ⇒ 增益无从兑现（0.5）；有则必须抢在伤害牌之前（7.3 > 万箭/南蛮 7.2 > 杀 3.2）
					// 【2026-11-01 修正】7.3 仍低于过河拆桥(9)与装备默认(8.x) ⇒ AI 会中途才用，前面打的牌不计入乘区。
					//   本牌必须成为**整回合第一张**（乘区只统计它之后的牌），故提到 9.6。
					return player.countCards("h", c => get.tag(c, "damage")) > 0 ? 9.6 : 0.5;
				},
				result: { player: 1 },
				basic: { useful: 1, value: 3 },
			},
		},
	},
	skill: {
	},
	translate: {
		"yomi_pack_temporary": "临时包",
		yomi_huanyu_xiaodian: "欢愉＊笑点",
		yomi_huanyu_xiaodian_info:
			"出牌阶段，对自己使用。本回合你使用的下一张以你为伤害来源且会造成伤害的牌A，其伤害额外乘以「欢愉乘区」（至少为1）。欢愉乘区＝牌A的目标数×（此牌与牌A间隔期间你使用的锦囊牌数−基本牌数）−1。",
	},
	list: [
		["diamond", 12, "yomi_huanyu_xiaodian"], // 方块 Q(12)（CSV 原值）
	],
};
