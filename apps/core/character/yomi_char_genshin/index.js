import { lib, game, ui, get, ai, _status } from "noname";
import characters from "./character.js";
import skills from "./skill.js";
import translates from "./translate.js";
import characterTitles from "./characterTitle.js";

// 自制武将包「原神」—— 注册入口
// 包名 `yomi_char_genshin` 需与 apps/core/game/package.js 中的键名一致
game.import("character", function () {
	return {
		name: "yomi_char_genshin",
		// 联机（connect）模式下允许使用本包：引擎对没有 connect 的包会把技能架空（loading.ts:70/:198）
		connect: true,
		character: { ...characters },
		characterTitle: { ...characterTitles },
		skill: { ...skills },
		translate: { ...translates },
	};
});
