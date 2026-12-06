import { lib, game, ui, get, ai, _status } from "noname";

// 自制武将包「BA」（包名 yomi_char_ba）—— 中文翻译
//
// 【重要】每个技能（含 sub 子技能）都必须有 `技能id: "中文名"`，否则弹窗显示英文 id。
// 【同名技能】同名的重复技能各自需要一份键（显示名与描述保持一致），
//   例如 `yomi_ba_qianpai` / `yomi_ba_qianpai2` 都写「前排」，描述用同一个常量复用。

// —— 技能名 / 描述常量（同名技能共用，保证「对局外观显示完全一致」）——
const QIANPAI = {
	name: "前排",
	info: "锁定技，游戏开始时，你选择一名其它角色，只要你存活，其使用伤害牌时必须尽可能包括你为目标。",
};
const HOUPAI = {
	name: "后排",
	info: "锁定技，其它角色计算与你间距离时+1。",
};
const TUIJIN = {
	name: "推进",
	info: "每轮限一次，其它角色的回合，当其使用一张牌时，你可弃两张牌，令该使用无效，该牌回到手牌且直到其下个回合开始时不可使用。那之后，你获得一点护甲值。",
};
const HUANJIU = {
	name: "缓救",
	info: "觉醒技，任意角色回合结束时，若你的体力为1，你觉醒并回复一点体力，之后的四个回合结束时，你均会回复一点体力。",
};

/** 生成一组同名技能需要的翻译键（主技能 + 各 sub 载体） */
function skillKeys(id, def, subs = []) {
	const obj = {
		[id]: def.name,
		[`${id}_info`]: def.info,
	};
	for (const sub of subs) {
		obj[`${id}_${sub}`] = def.name;
		obj[`${id}_${sub}_info`] = `（内部载体）${def.info}`;
	}
	return obj;
}

/** 单个技能的「中文名 + 描述」两键 */
const K = (id, name, info) => ({ [id]: name, [`${id}_info`]: info });

const translates = {
	// ================= 技能/回复台词（由 tools/voice_sync_translate.py 生成，勿手改）=================
	"#yomi_ba_ako_recover1": "呵呵，因为准备万全了。",
	"#yomi_ba_ako_recover2": "感谢老师的帮助。",
	"#yomi_ba_baqi1": "哈哈！",
	"#yomi_ba_baqi2": "说了没用！",
	"#yomi_ba_baoji1": "分析完毕，弱点已经掌握。",
	"#yomi_ba_baoji2": "让你见识一下风纪委员的情报收集能力。",
	"#yomi_ba_zhiyu1": "风纪委员会送来的补给。",
	"#yomi_ba_ako_dress_recover1": "啊，十分感谢！",
	"#yomi_ba_ako_dress_recover2": "感谢支援！",
	"#yomi_ba_baoji21": "来让你看看我的手腕！",
	"#yomi_ba_baoji22": "还以为能从风纪委员会手里逃脱？",
	"#yomi_ba_suijia1": "不会让你逃走。",
	"#yomi_ba_suijia2": "我也并不是喜欢包围网。",
	"#yomi_ba_yuuka_recover1": "嗯，回复量刚刚好呢。",
	"#yomi_ba_yuuka_recover2": "谢谢。",
	"#yomi_ba_qianpai31": "敌人位置已确认。老师，指挥就拜托您了。",
	"#yomi_ba_qianpai32": "确认敌人位置。距离，最近方位，战力。计算完毕。",
	"#yomi_ba_wandun1": "对手的攻击能命中我的概率…低到爆炸！",
	"#yomi_ba_wandun2": "将悲伤和愤怒，全都给因数分解了！",
	"#yomi_ba_wandun3": "根据现在的状况和条件计算。好，这下赢定了！",
	"#yomi_ba_xinsuan1": "公平与理性是冷酷的。",
	"#yomi_ba_xinsuan2": "我将证明胜利。",
	"#yomi_ba_yuuka_gym_recover1": "啊，谢谢。",
	"#yomi_ba_yuuka_gym_recover2": "计算之外的补给，非常感谢。",
	"#yomi_ba_jiejing1": "注意和平时不同的变量，前进！",
	"#yomi_ba_jiejing2": "这下不能打中我了吧。",
	"#yomi_ba_qundun1": "去下一个地方了哦。",
	"#yomi_ba_qundun2": "向着目标，前进！",
	"#yomi_ba_qundun3": "好了，一起上吧！",
	"#yomi_ba_qundun4": "这边。",
	"#yomi_ba_bushui1": "最佳选择呢。",
	"#yomi_ba_bushui2": "条件充分，结果既定。",
	"#yomi_ba_yuuka_pajama_recover1": "感觉变得精神点了，谢谢！",
	"#yomi_ba_yuuka_pajama_recover2": "打起精神来了。",
	"#yomi_ba_lanjiao1": "结束之后，一起好好休息一下吧。",
	"#yomi_ba_lanjiao2": "那么，大家一起来做睡前的伸展运动吧？",
	"#yomi_ba_pojia31": "啊啊！？嘛，也行……",
	"#yomi_ba_pojia32": "诶！？不、不过这也在我计算之中！",
	"#yomi_ba_bushui21": "今天也是完美的一天！",
	"#yomi_ba_bushui22": "快快的完成，快快的休息。",
	"#yomi_ba_key_recover1": "啊，谢谢。",
	"#yomi_ba_key_recover2": "谢谢……！",
	"#yomi_ba_zengfu1": "我会帮你的。",
	"#yomi_ba_zengfu2": "我能帮上忙嘛？",
	"#yomi_ba_renu1": "我的名字是，柯伊。",
	"#yomi_ba_renu2": "这样就可以了吧。",
	"#yomi_ba_hina_recover1": "好，血量回复了。",
	"#yomi_ba_hina_recover2": "支援确认。",
	"#yomi_ba_huandan1": "别想逃。",
	"#yomi_ba_huandan2": "无路可逃。",
	"#yomi_ba_zhongmu21": "使用武力。",
	"#yomi_ba_zhongmu22": "真想看你能坚持多久。",
	"#yomi_ba_hina_swim_recover1": "准备完毕。",
	"#yomi_ba_hina_swim_recover2": "谢谢。",
	"#yomi_ba_xuanyun1": "差不多该放弃了吧？",
	"#yomi_ba_xuanyun2": "没办法…行使实力！",
	"#yomi_ba_zhongmu1": "别想逃。",
	"#yomi_ba_zhongmu2": "我必须要做的事…吗。",
	"#yomi_ba_hina_dress_recover1": "准备充分。",
	"#yomi_ba_hina_dress_recover2": "感谢。",
	"#yomi_ba_kaimu1": "全心全意，演奏开始。",
	"#yomi_ba_kaimu2": "已经准备好了。",
	"#yomi_ba_kaimu3": "现在开始要认真了。",
	"#yomi_ba_kaimu4": "练习后的姿态，想向您展现。",
	"#yomi_ba_kaimu5": "虽曲声青涩，却为汝倾尽心血。",
	"#yomi_ba_kaimu6": "这是为你准备的旋律。",
	"#yomi_ba_zhongshe1": "...但勿过度",
	"#yomi_ba_zhongshe2": "ma non troppo",
	"#yomi_ba_zhongshe3": "自由，且生动",
	"#yomi_ba_zhongshe4": "优雅",
	"#yomi_ba_zhongshe5": "剧终",
	"#yomi_ba_zhongshe6": "在此谢幕",
	"#yomi_ba_hoshino_recover1": "Thank you~",
	"#yomi_ba_hoshino_recover2": "被照顾了呢~",
	"#yomi_ba_qianpai1": "前面就交给我吧",
	"#yomi_ba_qianpai2": "这样可以争取时间哟",
	"#yomi_ba_tuijin1": "没用的哟",
	"#yomi_ba_tuijin2": "趁我防御的时候攻击",
	"#yomi_ba_huanjiu1": "交给我吧",
	"#yomi_ba_huanjiu2": "没用的哟~",
	"#yomi_ba_qiehuan1": "咿呀、事情越闹越大了啊~看来....大叔我必须要出面了",
	"#yomi_ba_qiehuan2": "还是感觉火力不足吗？",
	"#yomi_ba_qiehuan3": "前卫就交给我吧！",
	"#yomi_ba_hoshino_atk_recover1": "哎呀真不好意思呐~",
	"#yomi_ba_hoshino_atk_recover2": "恢复完成。",
	"#yomi_ba_yashe1": "准备完成、走吧。",
	"#yomi_ba_yashe2": "还要继续努力！",
	"#yomi_ba_sushe1": "开始移动了。",
	"#yomi_ba_sushe2": "镇压这块地方。",
	"#yomi_ba_jishe1": "碍事。",
	"#yomi_ba_jishe2": "逃不掉的。",
	"#yomi_ba_hoshino_def_recover1": "是在叫我吗？",
	"#yomi_ba_hoshino_def_recover2": "谢谢。",
	"#yomi_ba_qianpai21": "我要打起精神了哟~",
	"#yomi_ba_qianpai22": "这样如何～？",
	"#yomi_ba_huban1": "先回去咯。",
	"#yomi_ba_huban2": "大叔我、变强了哟~",
	"#yomi_ba_yanti1": "掩护就交给我了。",
	"#yomi_ba_yanti2": "要停了哟~",
	"#yomi_ba_jiangfang1": "做好觉悟。",
	"#yomi_ba_jiangfang2": "要停了哟~",
	"#yomi_ba_hoshino_swim_recover1": "哇，谢谢",
	"#yomi_ba_hoshino_swim_recover2": "好，开干吧",
	"#yomi_ba_chonglang1": "快乐地出发吧～",
	"#yomi_ba_chonglang2": "要更加开心~",
	"#yomi_ba_azusa_recover1": "回复完成。",
	"#yomi_ba_azusa_recover2": "这样应该就没事了。",
	"#yomi_ba_pojia1": "做好觉悟吧。",
	"#yomi_ba_pojia2": "目标确认。",
	"#yomi_ba_zuandan1": "万事归于虚无，一切皆为徒劳。",
	"#yomi_ba_zuandan2": "万事皆虚。",
	"#yomi_ba_zuandan3": "凡事都是虚空。",
	"#yomi_ba_azusa_swim_recover1": "感谢你的支援。",
	"#yomi_ba_azusa_swim_recover2": "进行补给。",
	"#yomi_ba_pojia21": "目标捕捉！",
	"#yomi_ba_pojia22": "那么，进行突入。",
	"#yomi_ba_zuandan21": "别想逃！",
	"#yomi_ba_zuandan22": "老师在哪里……啊…啊！",
	"#yomi_ba_zuandan23": "风吹得好舒服...…啊、为什么？！",
	"#yomi_ba_alice_recover1": "是HP药水。",
	"#yomi_ba_alice_recover2": "获得了BUFF！",
	"#yomi_ba_chongneng21": "我要上BUFF了！",
	"#yomi_ba_chongneng22": "爱丽丝，全力以赴！",
	"#yomi_ba_guangpao21": "光啊！能量超载…发射",
	"#yomi_ba_guangpao22": "击碎邪恶的正义一击...",
	"#yomi_ba_guangpao23": "目标确认！能量发射临界点突破！",
	"#yomi_ba_alice_battle_recover1": "感谢补给！",
	"#yomi_ba_alice_battle_recover2": "装备耐久度恢复了！",
	"#yomi_ba_guangjian1": "爱丽丝的MP量是百分之百！",
	"#yomi_ba_guangjian2": "解除限制，爱丽丝，出击！",
	"#yomi_ba_guangjian3": "阿比·舒，系统正常！",
	"#yomi_ba_huandan21": "将大家的勇气合而为一！",
	"#yomi_ba_huandan22": "能量提升！",
	"#yomi_ba_huandan23": "超频运转！",
	"#yomi_ba_xinxing1": "现在是爱丽丝的回合！",
	"#yomi_ba_xinxing2": "要上了，阿比·舒！光啊！",
	"#yomi_ba_xinxing3": "爱丽丝能看清！这就是，音速的世界！",
	"#yomi_ba_xinxing4": "贯穿黑暗，光之一击！",
	"#yomi_ba_xinxing5": "最大火力展开！压制目标！",
	"#yomi_ba_xinxing6": "这就是爱丽丝的全力！光啊！",
	"#yomi_ba_alice_maid_recover1": "HP回复了！",
	"#yomi_ba_alice_maid_recover2": "力量提升！",
	"#yomi_ba_chongneng1": "任务开始。爱丽丝，出发！",
	"#yomi_ba_chongneng2": "吃到Buff了！",
	"#yomi_ba_guangpao1": "以毫不动摇的意志，光啊！",
	"#yomi_ba_guangpao2": "你逃不出爱丽丝的眼睛！",
	"#yomi_ba_guangpao3": "打扫~打扫~~哦！准备好了！",
	"#yomi_ba_guangpao4": "目标锁定，光啊！",
	"#yomi_ba_hanako_recover1": "可以相信老师吗？",
	"#yomi_ba_hanako_recover2": "还能……继续吧？老师？",
	"#yomi_ba_danai1": "好好地……接下哦！",
	"#yomi_ba_danai2": "能派上用场的话……就好了！",
	"#yomi_ba_danai3": "能高兴的收下的话……我也很高兴！",
	"#yomi_ba_yingying1": "要上了哟！呀…，呼呼呼",
	"#yomi_ba_yingying2": "那么…哎呀！？…呼呼呼",
	"#yomi_ba_hanako_swim_recover1": "十分感谢，我一定会报答的。",
	"#yomi_ba_hanako_swim_recover2": "感谢。",
	"#yomi_ba_chushui1": "怎么啦？这只是水球而已哦？",
	"#yomi_ba_chushui2": "要更激烈一点了哦~",
	"#yomi_ba_penshui1": "呼呼❤这样如何~",
	"#yomi_ba_penshui2": "喷个痛快！",
	"#yomi_ba_penshui3": "夏天不这么做的话就……",
	"#yomi_ba_loushui1": "别跑呀。",
	"#yomi_ba_loushui2": "好凉快啊~",
	"#yomi_ba_loushui3": "看~招~",
	"#yomi_ba_wanshui1": "呵呵❤是一次很不错的体验哦~",
	"#yomi_ba_wanshui2": "啊~好凉快……老师，怎么样？",
	"#yomi_ba_wanshui3": "打不着~",

	// ---- 批次 02 阵亡台词（2026-10-07）----
	"#yomi_ba_alice_maid1:die": "女仆等级不够……",
	"#yomi_ba_alice_maid2:die": "爱丽丝不会放弃……",
	"#yomi_ba_alice_maid3:die": "血量条已经开始变红了！",
	"#yomi_ba_alice1:die": "必灭者啊，不能就这样放弃。",
	"#yomi_ba_alice2:die": "系统，停止。",
	"#yomi_ba_alice3:die": "重启。下次再挑战。",
	"#yomi_ba_alice_battle1:die": "永不放弃，才有做勇者的资格！",
	"#yomi_ba_alice_battle2:die": "爱丽丝，不能倒下！",
	"#yomi_ba_alice_battle3:die": "爱丽丝，不能在这里倒下…",
	"#yomi_ba_key1:die": "到底是哪里出了问题？作战应该很完美才对……",
	"#yomi_ba_key2:die": "这样的结果，我该如何面对老师和爱丽丝啊……",
	"#yomi_ba_key3:die": "这种程度……",
	"#yomi_ba_ako:die": "这、这真的是太......。对不起……有点得意忘形了……",
	"#yomi_ba_ako_dress1:die": "作战，竟然，失败了？！这，究竟是为什么？！",
	"#yomi_ba_ako_dress2:die": "呃，虽然这次失败了，但我绝对不会放弃！",
	"#yomi_ba_ako_dress3:die": "都是我的错，对不起。",
	"#yomi_ba_yuuka1:die": "变数，太多了。",
	"#yomi_ba_yuuka2:die": "计算机……没想到居然坏了……",
	"#yomi_ba_yuuka_gym1:die": "到、到底哪里出错了......。",
	"#yomi_ba_yuuka_gym2:die": "现在的状况，还在我计算之中的...。现在的状况",
	"#yomi_ba_yuuka_pajama1:die": "唔、呜呜...今天的状态……",
	"#yomi_ba_yuuka_pajama2:die": "果然，都是因为没睡好的缘故……",
	"#yomi_ba_yuuka_pajama3:die": "睡眠不足是健康之敌，我就说吧......",
	"#yomi_ba_hanako1:die": "不应该是这样的。",
	"#yomi_ba_hanako2:die": "真是的，腰腿都直不起来了。",
	"#yomi_ba_hanako3:die": "稍微有些，偷窥太多了。",
	"#yomi_ba_hanako_swim1:die": "哎呀呀？",
	"#yomi_ba_hanako_swim2:die": "哎呀，水太凉了吗？",
	"#yomi_ba_hanako_swim3:die": "是不是有点太兴奋了呢。",
	// ---- 阵亡台词（键 = #<武将id>[<序号>]:die，与 dieAudios 的 "N:ext" 写法对应）----
	"#yomi_ba_hoshino:die": "我没料到会这样",
	"#yomi_ba_hoshino_swim1:die": "别在意，别在意。没关系的哦~",
	"#yomi_ba_hoshino_swim2:die": "啊咧？真是奇怪啊～",
	"#yomi_ba_hoshino_atk1:die": "为什么....",
	"#yomi_ba_hoshino_atk2:die": "这种东西....",
	"#yomi_ba_hoshino_def1:die": "对不起、如果大叔我能更努力一点的话....",
	"#yomi_ba_hoshino_def2:die": "感觉身手都有点变迟钝了....",
	"#yomi_ba_azusa1:die": "战术失误，我的，对不起。",
	"#yomi_ba_azusa2:die": "是我实力不够。",
	"#yomi_ba_azusa3:die": "竟然...在这种......",
	"#yomi_ba_azusa_swim1:die": "我大意了，抱歉......",
	"#yomi_ba_azusa_swim2:die": "没有料到......",
	"#yomi_ba_azusa_swim3:die": "稍微有些浮躁了吗......",
	"#yomi_ba_hina_dress1:die": "抱歉，老师，是我大意了。",
	"#yomi_ba_hina_dress2:die": "演奏...明明还没...抱歉，老师。",
	"#yomi_ba_hina_swim1:die": "啊…我中暑了吗…？对不起…老师。",
	"#yomi_ba_hina_swim2:die": "失败了…。下次一定。",
	"#yomi_ba_hina_swim3:die": "我大意了。回去进行检讨会，老师。",
	"#yomi_ba_hina1:die": "是我大意了...吗？",
	"#yomi_ba_hina2:die": "真是的。到底哪里出错了...",

	// ---- 批次 04（2026-10-18）：新武将技能/回复台词 ----
	"#yomi_ba_baoji31": "最优化，完成。",
	"#yomi_ba_baoji32": "现场应对没有问题。",
	"#yomi_ba_bibao1": "哈哈，没用没用！",
	"#yomi_ba_bibao21": "真是没办法啊。",
	"#yomi_ba_bibao22": "能阻挡我吗~？",
	"#yomi_ba_biedong1": "哈哈哈哈哈！",
	"#yomi_ba_biedong2": "唔啊啊啊啊！",
	"#yomi_ba_biedong3": "喂，吃我一招！",
	"#yomi_ba_biedong4": "看招！",
	"#yomi_ba_biekan1": "想被打飞吗！？",
	"#yomi_ba_biekan2": "这可不是闹着玩的！",
	"#yomi_ba_caokong1": "将假设的未来——转化为合理的现实。",
	"#yomi_ba_caokong2": "开始扫描。一切尽在掌握。",
	"#yomi_ba_caokong3": "让我们全面调动资源吧。",
	"#yomi_ba_dadiao1": "不会让你跑掉的！",
	"#yomi_ba_dadiao2": "是条大鱼！",
	"#yomi_ba_diansha1": "你的败北——已是既定事项。",
	"#yomi_ba_diansha2": "这就是电子之力。",
	"#yomi_ba_dongyin1": "嗯，没出问题。",
	"#yomi_ba_dongyin2": "移动咯。走吧。",
	"#yomi_ba_dongyin3": "还能继续战斗。",
	"#yomi_ba_duijue1": "好，那接下来轮到我了！",
	"#yomi_ba_duijue2": "该统统收拾干净了！",
	"#yomi_ba_duijue3": "这样就结束了！",
	"#yomi_ba_duijue4": "那就上吧！",
	"#yomi_ba_geimu1": "啊！？给你们全干掉！",
	"#yomi_ba_geimu2": "欧拉欧拉！",
	"#yomi_ba_huanlu1": "这是骑行用的手榴弹哦。",
	"#yomi_ba_huanlu2": "骑自行车的必备品哦。",
	"#yomi_ba_huanxing1": "嗯，所以，要为你们祈祷呢。",
	"#yomi_ba_huanxing2": "要为了你们而祈祷呢",
	"#yomi_ba_huanxing21": "准备OK啦~",
	"#yomi_ba_huanxing22": "要上了哦~！",
	"#yomi_ba_huaxue1": "我的对手在哪里呢",
	"#yomi_ba_huaxue2": "那么，想被贯穿的是谁呢？",
	"#yomi_ba_huazhan1": "啊哈哈哈哈哈哈哈！",
	"#yomi_ba_huazhan2": "想哭喊的人请依次请吧",
	"#yomi_ba_huazhan21": "全都击溃毁灭掉！",
	"#yomi_ba_huazhan22": "如果挡路的话，就把他们击散吧",
	"#yomi_ba_huazhan23": "差不多该结束了吧？",
	"#yomi_ba_huazhan24": "消失吧！",
	"#yomi_ba_huazhan3": "我这边的话已经准备好了哦。",
	"#yomi_ba_jietou1": "我全都看见了",
	"#yomi_ba_jietou2": "没有例外,你也一样",
	"#yomi_ba_jietou3": "这就是你的可能性",
	"#yomi_ba_jiuji1": "状态良好，走吧。",
	"#yomi_ba_jiuji2": "设备启动。",
	"#yomi_ba_kaidiao1": "嗯，准备完成。",
	"#yomi_ba_kaidiao2": "嗯，钓鱼的准备好了吗？",
	"#yomi_ba_liandiao1": "就是现在！",
	"#yomi_ba_liandiao2": "目标明确！",
	"#yomi_ba_mika_recover1": "稍微提起了些干劲呢",
	"#yomi_ba_mika_recover2": "谢谢！",
	"#yomi_ba_mika_swim_recover1": "哦哦~！",
	"#yomi_ba_mika_swim_recover2": "谢谢！",
	"#yomi_ba_neru_bunny_recover1": "不错嘛！",
	"#yomi_ba_neru_bunny_recover2": "不错的时机嘛！",
	"#yomi_ba_neru_recover1": "嚯？还挺有品味的嘛！",
	"#yomi_ba_neru_recover2": "明明说了不要了......",
	"#yomi_ba_neru_uniform_recover1": "哦，多谢！",
	"#yomi_ba_neru_uniform_recover2": "多谢了！",
	"#yomi_ba_nuoyong1": "觉得自己有资格么",
	"#yomi_ba_nuoyong2": "让你见识一下合理的解法",
	"#yomi_ba_paohuo1": "嗯，易如反掌。",
	"#yomi_ba_paohuo2": "扛得住这个吗？",
	"#yomi_ba_paohuo3": "火力支援，开始。",
	"#yomi_ba_paohuo4": "目标在前方。",
	"#yomi_ba_qiangjie1": "说起来到了清点枪械的时间了呢。",
	"#yomi_ba_qiangjie2": "银行，是这边吧……",
	"#yomi_ba_qianpai41": "我不会让你们再前进了",
	"#yomi_ba_qianpai42": "这里由我来守护",
	"#yomi_ba_qingre1": "啊……这个幸福的瞬间……是不是有碍事的虫子啊？",
	"#yomi_ba_qingre2": "是不是打扰到了……我和亲爱的在一起的时间啊？",
	"#yomi_ba_rio_battle_recover1": "很合理呢。",
	"#yomi_ba_rio_battle_recover2": "符合预测。",
	"#yomi_ba_rio_battle_recover3": "负担减轻了呢。",
	"#yomi_ba_rio_recover1": "吓！？……帮大忙了。",
	"#yomi_ba_rio_recover2": "谢谢您,老师.虽然不知道这话合不合适",
	"#yomi_ba_shiroko_recover1": "嗯，谢谢",
	"#yomi_ba_shiroko_recover2": "谢谢。",
	"#yomi_ba_shiroko_ride_recover1": "谢谢。",
	"#yomi_ba_shiroko_ride_recover2": "谢谢，确实接收到了。",
	"#yomi_ba_shiroko_swim_recover1": "又做了这种事情…感谢您，老师。",
	"#yomi_ba_shiroko_swim_recover2": "老师，感谢您。",
	"#yomi_ba_shiroko_terror_recover1": "嗯，即使只有我一人也能完成。",
	"#yomi_ba_shiroko_terror_recover2": "谢谢。",
	"#yomi_ba_sijue1": "哦啦哦啦！",
	"#yomi_ba_sijue2": "没用没用！",
	"#yomi_ba_sijue3": "马上就收拾干净。",
	"#yomi_ba_suijia21": "可以讲清楚吗",
	"#yomi_ba_suijia22": "这是必须要有的吧",
	"#yomi_ba_tuxi1": "哈，在那边吗！",
	"#yomi_ba_tuxi2": "欧拉欧拉欧拉！！！",
	"#yomi_ba_wakamo_recover1": "啊，谢谢",
	"#yomi_ba_wakamo_recover2": "多谢",
	"#yomi_ba_wakamo_swim_recover1": "呜呼，非常感谢。",
	"#yomi_ba_wakamo_swim_recover2": "呵呵，那么就这么上吧。",
	"#yomi_ba_wuxu1": "受伤？那不是废话吗！",
	"#yomi_ba_wuxu2": "浪费我的时间……",
	"#yomi_ba_xingyi1": "嗯，绝对不会忘记的。",
	"#yomi_ba_xingyi2": "我会一直记住的哦。",
	"#yomi_ba_xingyi3": "那个时候的回忆......",
	"#yomi_ba_xingzhui1": "哈——！",
	"#yomi_ba_xingzhui2": "这个怎样",
	"#yomi_ba_xingzhui21": "哎呀~真是失礼呢~！",
	"#yomi_ba_xingzhui22": "要是发生什么...人家可不管哦？",
	"#yomi_ba_xuji1": "别想逃哟！",
	"#yomi_ba_xuji2": "就在那里死去吧！",
	"#yomi_ba_yincang1": "只有那种程度吗？",
	"#yomi_ba_yincang2": "这不是跟闹着玩一样嘛。",
	"#yomi_ba_yincang21": "别急，待会出来我奉陪到底。",
	"#yomi_ba_yincang22": "就这，难道这就结束了？",
	"#yomi_ba_zhaoji1": "又变强了。",
	"#yomi_ba_zhaoji2": "嗯，稍微加把劲吧。",
	"#yomi_ba_zhaoji3": "就让你看看。",
	"#yomi_ba_zhaoji4": "给我吗…？好的，交给我吧。",
	"#yomi_ba_zhaoji5": "老师…？嗯，我知道了。",
	"#yomi_ba_zhengji1": "不会手下留情的。",
	"#yomi_ba_zhengji2": "是时候拿出这个了。",
	"#yomi_ba_zhengji3": "没关系，还能再战。",
	"#yomi_ba_zhengji4": "要认真上了。",
	"#yomi_barbatos_fengyan1": "一起来玩吧。",
	"#yomi_barbatos_fengyan2": "别想逃开喔？",
	"#yomi_barbatos_fengyan3": "起风咯~",
	"#yomi_barbatos_gaotian1": "调音完成。",
	"#yomi_barbatos_gaotian2": "飞，比跑快吧？",
	"#yomi_barbatos_recover1": "呀嘿~",
	"#yomi_barbatos_recover2": "还不能放弃哦。",
	"#yomi_barbatos_shenjiu1": "哟呼——",
	"#yomi_barbatos_shenjiu2": "收获不少，可以拿去换几瓶好酒啦。",
	"#yomi_jintang1": "下去休息。这里交给我。",
	"#yomi_jintang2": "不可贸然进攻。",
	"#yomi_jintang3": "壁立千仞。",
	"#yomi_jintang4": "就当是散心了。",
	"#yomi_morax_recover1": "力量似乎渐渐回来了。不多，但有用。",
	"#yomi_morax_recover2": "安如磐石。",
	"#yomi_tianxing1": "你的实力我姑且认可。",
	"#yomi_tianxing2": "此乃天道。",
	"#yomi_wushen1": "天动万象。",
	"#yomi_wushen2": "天理长驱。",
	"#yomi_zhanghu1": "俱收并蓄。",
	"#yomi_zhanghu2": "震天撼地。",

	// ---- 批次 04（2026-10-18）：新武将阵亡台词 ----
	"#yomi_ba_ako1:die": "这、这真的是太......。对不起……有点得意忘形了……",
	"#yomi_ba_hoshino1:die": "我没料到会这样",
	"#yomi_ba_mika1:die": "对不起，如果我再做得好一点的话",
	"#yomi_ba_mika2:die": "我就到此为止了，大概",
	"#yomi_ba_mika3:die": "阿勒，为什么呢",
	"#yomi_ba_mika_swim1:die": "下次我会加油的！",
	"#yomi_ba_mika_swim2:die": "失、失败了。对不起。",
	"#yomi_ba_mika_swim3:die": "对不起...",
	"#yomi_ba_neru1:die": "太，丢脸了…",
	"#yomi_ba_neru2:die": "没事，下次就把他们斩断，切开，剁~碎！",
	"#yomi_ba_neru3:die": "输了？错啦，只是还没赢而已。",
	"#yomi_ba_neru_bunny1:die": "不敢相信，真奇怪啊！？",
	"#yomi_ba_neru_bunny2:die": "切，给我记着，下次不会再输给你！",
	"#yomi_ba_neru_uniform1:die": "哈啊……忍耐，忍耐……",
	"#yomi_ba_neru_uniform2:die": "搞得我烦死了……！",
	"#yomi_ba_rio1:die": "不论何时，我都会选择最正确的那个。",
	"#yomi_ba_rio_battle1:die": ".....这是预料之外的。",
	"#yomi_ba_rio_battle2:die": "抱歉，分析得不够充分。",
	"#yomi_ba_rio_battle3:die": "现场的不确定因素太多了...",
	"#yomi_ba_shiroko1:die": "实力有点不够吗。",
	"#yomi_ba_shiroko2:die": "抱歉，是我判断失误了。",
	"#yomi_ba_shiroko_ride1:die": "作战，本应该是完美的才对…。",
	"#yomi_ba_shiroko_ride2:die": "好像准备还有所不足。",
	"#yomi_ba_shiroko_ride3:die": "抱歉，让事情变成这样…。",
	"#yomi_ba_shiroko_swim1:die": "要是有钓鱼池的话…",
	"#yomi_ba_shiroko_swim2:die": "这里好像没有什么可收获的。",
	"#yomi_ba_shiroko_terror1:die": "变得迟钝了吗…",
	"#yomi_ba_shiroko_terror2:die": "还不够吗…",
	"#yomi_ba_wakamo1:die": "啊，请原谅我吧……",
	"#yomi_ba_wakamo2:die": "这真是……困扰呢……",
	"#yomi_ba_wakamo3:die": "非常抱歉……非常……抱歉……",
	"#yomi_ba_wakamo_swim1:die": "不、不行，不能让老师失望……。",
	"#yomi_ba_wakamo_swim2:die": "啊啊，是因为热气吗，感觉有点晕……",
	"#yomi_ba_wakamo_swim3:die": "对不起……对不起……！",
	"#yomi_barbatos1:die": "啊呀，弦断了…",
	"#yomi_barbatos2:die": "稍微睡一下吧…",
	"#yomi_morax1:die": "啊，略感疲惫…",
	"#yomi_morax2:die": "磐石…也会归于尘土…",
	"#yomi_morax3:die": "让你看到，难堪的一面了啊。",

	// ——— 包显示名（需与 package.js 登记一致）———
	yomi_char_ba: "BA",

	// ——— 自定义势力（2026-10-05 用户要求：用学院全名）———
	abydos: "阿拜多斯",
	trinity: "圣三一",
	gehenna: "格黑娜",

	// ——— 武将 ———
	yomi_ba_hoshino: "星野",
	yomi_ba_hoshino_swim: "星野（泳装）",
	yomi_ba_hoshino_atk: "星野（临战）攻击",
	yomi_ba_hoshino_def: "星野（临战）防御",
	yomi_ba_azusa: "梓",
	yomi_ba_azusa_swim: "梓（泳装）",
	yomi_ba_hina_dress: "日奈（礼服）",
	yomi_ba_hina_swim: "日奈（泳装）",
	yomi_ba_hina: "日奈",

	// ================= 同名技能（工厂 + 后缀）=================
	...skillKeys("yomi_ba_qianpai", QIANPAI, ["force"]),
	...skillKeys("yomi_ba_qianpai2", QIANPAI, ["force"]),
	...skillKeys("yomi_ba_houpai", HOUPAI, []),
	...skillKeys("yomi_ba_houpai2", HOUPAI, []),
	...skillKeys("yomi_ba_houpai3", HOUPAI, []),
	...skillKeys("yomi_ba_tuijin", TUIJIN, ["ban"]),
	...skillKeys("yomi_ba_huanjiu", HUANJIU, ["heal"]),

	// ================= 星野（泳装）=================
	...K(
		"yomi_ba_chonglang",
		"冲浪",
		"每轮开始时，你弃一张牌，以此具有「英姿」「回血」「红克」和「加攻」直到本技能再次发动。"
	),
	...K("yomi_ba_huixue", "回血", "衍生技，锁定技，结束阶段，你回复一点体力。"),
	...K(
		"yomi_ba_hongke",
		"红克",
		"衍生技，锁定技，获得本技能时，你指定不大于三名角色，其造成的超过一点的火焰伤害翻倍。"
	),
	...K("yomi_ba_hongke_buff", "红克", "（内部载体）该角色造成的超过一点的火焰伤害翻倍。"),
	...K("yomi_ba_jiagong", "加攻", "衍生技，锁定技，获得本技能时，你指定不大于三名角色，其使用的伤害牌伤害+1。"),
	...K("yomi_ba_jiagong_buff", "加攻", "（内部载体）该角色使用的伤害牌伤害+1。"),

	// ================= 星野（临战）攻击 =================
	...K(
		"yomi_ba_yuanshe",
		"远射",
		"锁定技，其它角色计算与你间距离时+1。若你在其它角色攻击范围外，你受到的来源为其的伤害-1。"
	),
	...K("yomi_ba_yuanshe_reduce", "远射", "（内部载体）你在其攻击范围外时，其对你造成的伤害-1。"),
	...K(
		"yomi_ba_sushe",
		"速射",
		"你使用一张【杀】并结算后，可以展示你的手牌，若其中没有【杀】，你对那张【杀】的目标造成一点伤害并摸一张牌。"
	),
	...K(
		"yomi_ba_yashe",
		"压射",
		"锁定技，你造成的伤害：先计算基础与增益数值，若大于1则-1，然后按每点独立结算（每点均不会变为0）；你无视护甲值造成伤害。结束阶段，若你在本回合使用过两张及以上的牌，你摸两张牌。"
	),
	...K("yomi_ba_yashe_guard", "压射", "（内部载体）把将要造成的伤害拆分为若干次 1 点伤害。"),
	...K("yomi_ba_yashe_true", "压射", "（内部载体）拆分出的每一点伤害不会被任何效果降为 0。"),
	...K("yomi_ba_yashe_draw", "压射", "（内部载体）本回合使用过两张及以上牌时，结束阶段摸两张牌。"),
	...K(
		"yomi_ba_jishe",
		"集射",
		"出牌阶段限一次，弃三张牌，以视为你对一名其它角色及与其相邻的角色中的任意名角色各使用一张【杀】。"
	),

	// ================= 星野（临战）防御 =================
	...K(
		"yomi_ba_yanti",
		"掩体",
		"出牌阶段限一次，弃两张牌，直到你下次发动本技能，获得两点临时护甲值。你具有护甲值时，受到的属性伤害减半（向下取整）。"
	),
	...K("yomi_ba_yanti_half", "掩体", "（内部载体）你具有护甲值时，受到的属性伤害减半（向下取整）。"),
	...K("yomi_ba_huban", "护板", "结束阶段，直到你的下个回合开始时，获得一点临时护甲值。"),
	...K(
		"yomi_ba_jiangfang",
		"降防",
		"你使用【杀】造成伤害时，可以令受到伤害的角色直到你的下个回合开始，受到【杀】的伤害+1（本技能不可与自己叠加）。"
	),
	...K("yomi_ba_jiangfang_buff", "降防", "受到【杀】的伤害+1。"),
	...K("yomi_ba_jiangfang_clear", "降防", "（内部载体）到你的下个回合开始时，清除降防标记。"),

	// ================= 梓 / 梓（泳装）=================
	...K("yomi_ba_pojia", "破甲", "准备阶段，你可选择一名其它角色，令其受到的下一次伤害+1。"),
	...K(
		"yomi_ba_pojia2",
		"破甲",
		"你的回合中，你对其它角色造成伤害时可以进行一次判定，若结果为梅花，令其受到的下一次伤害+1。"
	),
	...K("yomi_ba_pojia_buff", "破甲", "你受到的下一次伤害+1。"),
	...K("yomi_ba_zuandan", "钻弹", "出牌阶段限一次，弃两张牌，以视为你对一名其它角色依次使用两张不计入次数的【杀】。"),
	...K(
		"yomi_ba_zuandan2",
		"钻弹",
		"出牌阶段限一次，弃两张牌，以视为你对一名其它角色使用一张不计入次数的【杀】。那之后，其获得一个「寒」标记。「寒」标记上限为一个：每回合结束时，持有者进行一次判定，若结果为黑色，受到一点无来源伤害；因「寒」标记进行过四次判定后，持有者失去「寒」标记。"
	),
	...K("yomi_ba_han_buff", "寒", "每回合结束时进行一次判定，黑色则受到一点无来源伤害；四次判定后失去「寒」。"),

	// ================= 日奈（礼服）=================
	...K("yomi_ba_zhoubei", "周备", "锁定技，你造成的火焰伤害翻倍，其数值不受本武将技能以外效果的影响。"),
	...K("yomi_ba_zhoubei_lock", "周备", "（内部载体）翻倍后的数值不再被任何后续效果修改。"),
	...K(
		"yomi_ba_kaimu",
		"开幕",
		"出牌阶段限一次，弃三张牌，以直到本阶段结束，获得「终射」，进入集中状态（不受嘲讽类效果影响）。"
	),
	...K("yomi_ba_jizhong", "集中", "你处于集中状态：不受嘲讽类效果影响。"),
	...K(
		"yomi_ba_zhongshe",
		"终射",
		"衍生技，出牌阶段限三次，视为你对一名其它角色使用一张无次数距离限制的火【杀】，若其造成伤害，你可以选择进行一次判定，若结果为红色，你选择目标的上家或下家，对其造成0.5点火焰伤害。发动本技能后，你只有使用牌后才可再次发动本技能。单个出牌阶段内，本技能第三次发动时造成的所有伤害翻倍。"
	),
	...K("yomi_ba_zhongshe_watch", "终射", "（内部载体）结算终射的判定与邻家 0.5 点火焰伤害。"),
	...K("yomi_ba_zhongshe_double", "终射", "（内部载体）第三次发动时伤害翻倍。"),

	// ================= 日奈（泳装）=================
	...K(
		"yomi_ba_xuanyun",
		"眩晕",
		"每轮限一次，任意角色的回合开始时，你可指定至多三名其它角色，它们在本回合使用的第一张牌会被抵消。"
	),
	...K("yomi_ba_xuanyun_buff", "眩晕", "你本回合使用的第一张牌会被抵消。"),
	...K(
		"yomi_ba_zhongmu",
		"终幕",
		"出牌阶段限一次，弃两张牌，以选择至多三名与你距离2以内的角色，视为你对其各使用一张不计入次数的火【杀】。"
	),

	// ================= 日奈 =================
	...K(
		"yomi_ba_huandan",
		"换弹",
		"每回合一次，你使用一张【杀】并结算后，可以展示你的手牌，若其中没有【杀】，你可以摸一张牌并使你使用的下一张牌对该目标造成的伤害+1。"
	),
	...K("yomi_ba_huandan_buff", "换弹", "（内部载体）下一张牌对该目标造成的伤害+1。"),
	...K(
		"yomi_ba_zhongmu2",
		"终幕",
		"出牌阶段限一次，弃三张牌，以选择一名或两名相邻的角色，视为你对它们各依次使用两张不计入次数的火【杀】。"
	),

	// ================= 临时护甲（「临」标记）=================
	...K("yomi_ba_temp_hujia", "临", "临时护甲：等价于护甲值且优先被消耗，到生成时约定的时限后自动扣除。"),
	...K("yomi_ba_temp_hujia_expire", "临", "（内部载体）到点清除过期的临时护甲。"),


	// ================================================================
	// 批次 02（2026-10-06）：势力 + 12 武将 + 35 技能 + 内部载体
	// ================================================================
	// —— 势力：卡面写「千年」，显示名用千禧年（用户 2026-10-06 确认）——
	millennium: "千禧年",

	// —— 批次 02 武将 ——
	yomi_ba_alice_maid: "爱丽丝（女仆）",
	yomi_ba_alice: "爱丽丝",
	yomi_ba_alice_battle: "爱丽丝（临战）",
	yomi_ba_key: "凯伊",
	yomi_ba_yuuka: "优香",
	yomi_ba_yuuka_gym: "优香（体操）",
	yomi_ba_yuuka_pajama: "优香（睡衣）",
	yomi_ba_hoshino_battle: "星野（临战）",
	yomi_ba_ako: "亚子",
	yomi_ba_ako_dress: "亚子（礼服）",
	yomi_ba_hanako: "花子",
	yomi_ba_hanako_swim: "花子（泳装）",

	// —— 批次 02 技能（同名技能：支援 ×3、前排 复用工厂；同名不同效果各写一份）——
	...K("yomi_ba_chongneng", "充能", "锁定技，你使用【杀】后，直到你的下个回合结束，你造成的雷电伤害+1。（本技能不可与自己叠加）"),
	...K(
		"yomi_ba_miaozhun",
		"瞄准",
		"锁定技，你的【南蛮入侵】和【万箭齐发】只可选定一名其它角色为目标。你的伤害牌仅指定一名角色为目标时，其造成的伤害+1。"
	),
	...K("yomi_ba_guangpao", "光炮", "出牌阶段限一次，弃两张牌，以视为你对一名其它角色使用一张雷【杀】，此【杀】需要两张【闪】响应。"),
	...K("yomi_ba_chongneng2", "充能", "每轮开始时，你摸一张牌，获得一个「光」标记（上限为两个）。"),
	...K(
		"yomi_ba_guangpao2",
		"光炮",
		"出牌阶段限一次，弃三张牌，以选择任意名相邻的其它角色，对其造成一点雷电伤害。消耗所有「光」标记，每消耗一个标记，此伤害+1。"
	),
	...K("yomi_ba_jiefang", "解放", "锁定技，你造成的所有伤害视为技能伤害。你的技能伤害+1。"),
	...K("yomi_ba_huandan2", "换弹", "你使用一张【杀】并结算后，可以展示你的手牌，若其中没有【杀】，你对那张【杀】的目标造成0点伤害并摸一张牌。"),
	...K("yomi_ba_guangjian", "光剑", "出牌阶段限两次，弃两张牌，以获得一个「光」标记（上限为两个）。"),
	...K(
		"yomi_ba_xinxing",
		"新星",
		"出牌阶段限一次，弃两张牌，以视为你对一名其它角色使用一张无限制的雷【杀】，消耗所有「光」标记，每消耗一个，此雷【杀】伤害增加一倍且需要一张【闪】抵消一倍伤害。若你因此一次消耗了两个「光」标记，你可以再对目标及其上家与下家中的任意名角色造成0点伤害。消耗「光」标记以发动本技能后，本阶段不可再发动「光剑」。"
	),
	...K("yomi_ba_zhiyuan", "支援", "锁定技，包括多名角色为目标的效果对你造成的伤害-1。"),
	...K(
		"yomi_ba_zengfu",
		"增幅",
		"出牌阶段限一次，弃一张牌，以选择至多两名角色，直到你的下个出牌阶段开始时，使它们造成的所有雷电伤害+1且每回合使用的第一张牌造成的伤害+1。"
	),
	...K("yomi_ba_bingjian", "并肩", "锁定技，你发动「增幅」后，累积这几名角色造成伤害的五分之一（上限为五点）。"),
	...K(
		"yomi_ba_renu",
		"惹怒",
		"锁定技，「增幅」结束后，你选择你和累积角色以外的一名角色，对其造成(1+X)点雷电伤害。本技能造成的伤害数值不受其它效果影响。（X为「并肩」记录的累积伤害数值，向下取整）"
	),
	...K("yomi_ba_qiehuan", "切换", "游戏开始前，你选择装备防御武装或攻击武装。（体力上限与体力值随之与所选武装一致，主公/地主等加成照常保留）"),
	...K("yomi_ba_zhiyuan2", "支援", "锁定技，包括多名角色为目标的效果对你造成的伤害-1。"),
	...K("yomi_ba_zhiyu", "治愈", "每轮结束时，你可选择一名角色，为其回复一点体力。"),
	...K(
		"yomi_ba_baoji",
		"暴击",
		"每轮限一次，一名角色的回合开始时，你可弃一张牌，令其直到本回合结束，即将造成伤害时进行一次判定，若结果为黑色，此伤害增加一倍。"
	),
	...K("yomi_ba_suijia", "碎甲", "准备阶段，你可弃一张牌，以使一名其它角色受到的下一次伤害+1。"),
	...K(
		"yomi_ba_baoji2",
		"暴击",
		"出牌阶段限一次，你可弃三张牌，以令至多四名角色直到你的下个回合开始，即将造成伤害时进行一次判定，若结果为黑桃，此伤害增加一倍。（你死亡时也会移除此效果）"
	),
	// 前排（批次 02 复用工厂：同名同效果）—— 工厂会派生 `<id>_force`，所以用 skillKeys
	...skillKeys("yomi_ba_qianpai3", QIANPAI, ["force"]),
	...K("yomi_ba_wandun", "完盾", "出牌阶段限一次，弃两张牌，以获得两点护甲值。"),
	...K("yomi_ba_xinsuan", "心算", "每回合一次，你打出牌响应时，可以回复一点体力。"),
	...K(
		"yomi_ba_qundun",
		"群盾",
		"出牌阶段限一次，弃两张牌，以使至多两名角色直到你的下个回合开始时，获得两点临时护甲值，那两名角色依次可立即使用一张牌。"
	),
	...K("yomi_ba_bushui", "补水", "锁定技，准备阶段，若你没有护甲值，获得一点护甲值；否则回复一点体力。"),
	...K("yomi_ba_jiejing", "捷径", "每回合一次，若你本回合未使用过非伤害牌，你使用伤害牌时，可使其具有伤害+1。"),
	...K(
		"yomi_ba_pojia3",
		"破甲",
		"出牌阶段限一次，你对一名其它角色造成伤害时，可以弃一张牌，令其直到你的下个回合开始，将要受到伤害时进行一次判定，每次结果为红色，此伤害+1；若将要受到火焰伤害，改为进行两次判定。"
	),
	...K("yomi_ba_bushui2", "补水", "锁定技，准备阶段，你回复一点体力。"),
	...K("yomi_ba_lanjiao", "懒觉", "每回合一次，你于本回合累计回复大于等于2点体力时，可以获得一点护甲值。"),
	...K("yomi_ba_zhiyuan3", "支援", "锁定技，包括多名角色为目标的效果对你造成的伤害-1。"),
	...K(
		"yomi_ba_danai",
		"大奶",
		"出牌阶段限一次，弃三张牌，以使至多三名角色在你的本个与下个结束阶段回复一点体力。（本效果持续期间不可再次发动本技能）"
	),
	...K("yomi_ba_yingying", "硬硬", "每轮限一次，任意角色的回合开始时，你可以令场上当前体力最低（或并列最低）的一名角色获得一点护甲值。"),
	...K("yomi_ba_wanshui", "玩水", "锁定技，你免疫火属性伤害，改为摸等量的牌。"),
	...K("yomi_ba_loushui", "漏水", "每轮限一次，任意角色的回合开始时，你可以视为使用一张【万箭齐发】。"),
	...K(
		"yomi_ba_chushui",
		"出水",
		"锁定技，每当其它角色以多个角色为目标时，你获得两个「水」标记（上限为十个）。你每持有五个「水」标记，你的【万箭齐发】造成的伤害+1。"
	),
	...K(
		"yomi_ba_penshui",
		"喷水",
		"出牌阶段限一次，你可以将一张牌当作【万箭齐发】使用。那之后，你可以失去五个「水」标记，令本回合本技能可额外发动一次。"
	),

	// —— 批次 02 内部载体 ——
	...K("yomi_ba_guang", "光", "「光」标记：爱丽丝（0018/0019）的充能资源，上限两个。"),
	...K("yomi_ba_shui", "水", "「水」标记：花子（泳装）的资源，上限十个；每持有五个，【万箭齐发】伤害+1。"),
	...K("yomi_ba_chongneng_buff", "充能", "（内部载体）窗口内雷电伤害+1。"),
	...K("yomi_ba_miaozhun_dmg", "瞄准", "（内部载体）单目标伤害牌伤害+1。"),
	...K("yomi_ba_guangpao_watch", "光炮", "（内部载体）令该【杀】需要两张【闪】响应。"),
	...K("yomi_ba_xinxing_watch", "新星", "（内部载体）令该雷【杀】需要若干张【闪】，并按独立乘区结算伤害。"),
	...K("yomi_ba_xinxing_mul", "新星", "（内部载体）独立乘区：按剩余所需【闪】数把伤害翻倍，并在 damageBegin4 锁定数值。"),
	...K("yomi_ba_guangjian_ban", "光剑", "（内部载体）本阶段不可再发动「光剑」。"),
	...K("yomi_ba_zengfu_buff", "增幅", "（内部载体）雷电伤害+1、每回合首张牌伤害+1。"),
	...K("yomi_ba_zengfu_expire", "增幅", "（内部载体）到你的下个出牌阶段开始时清除「增幅」。"),
	...K("yomi_ba_baoji_buff", "暴击", "（内部载体）将造成伤害时判定，黑色则伤害翻倍（直到本回合结束）。"),
	...K("yomi_ba_baoji2_buff", "暴击", "（内部载体）将造成伤害时判定，黑桃则伤害翻倍（直到你的下个回合开始）。"),
	...K("yomi_ba_suijia_buff", "碎甲", "（内部载体）下一次受到的伤害+1。"),
	...K("yomi_ba_pojia3_buff", "破甲", "（内部载体）将受到伤害时判定，红色则伤害+1（火焰伤害判两次）。"),
	...K("yomi_ba_danai_buff", "大奶", "（内部载体）在你的本个与下个结束阶段回复一点体力。"),
	...K("yomi_ba_jiejing_buff", "捷径", "（内部载体）该伤害牌伤害+1。"),
	...K("yomi_ba_renu_lock", "惹怒", "（内部载体）锁定惹怒的伤害数值。"),
	...K("yomi_ba_chushui_dmg", "出水", "（内部载体）【万箭齐发】伤害+（水标记数÷5 向下取整）。"),
	...K("yomi_ba_penshui_extra", "喷水", "（内部载体）本回合本技能可额外发动一次。"),
	...K("yomi_ba_qundun_expire", "群盾", "（内部载体）到你的下个回合开始时清除群盾给的临时护甲。"),

	// ================================================================
	// 批次 03（2026-10-10）：阿拜多斯（白子 4 形态）
	// ================================================================
	// —— 势力：卡面写「百鬼」，显示名「百鬼夜行」（用户 2026-10-10 明确）——
	hyakkiyako: "百鬼夜行",

	// —— 批次 03 武将 ——
	yomi_ba_shiroko: "白子",
	yomi_ba_shiroko_ride: "白子（骑行）",

	// —— 批次 03 技能 ——
	...K("yomi_ba_jiuji", "救济", "每回合一次，其它角色陷入濒死时，你可以弃一张牌，以令其回复体力至1。"),
	...K("yomi_ba_jiuji_reset", "救济", "（内部载体）每个回合开始时清除【救济】的「本回合已发动」标记。"),
	...K(
		"yomi_ba_qiangjie",
		"抢劫",
		"出牌阶段限一次，你可以选择一名其它角色，你弃置自己至多五张牌，其选择至多五张牌交给你，然后若其交给你的牌更少，其流失那个差值的体力；若其交给你的牌更多，其回复那个差值的体力。"
	),
	...K("yomi_ba_dongyin", "动饮", "每轮限两次，你使用或打出【闪】后，可以回复一点体力。"),
	...K(
		"yomi_ba_huanlu_watch",
		"环陆",
		"（内部载体）其它角色使用【木牛流马】扣置牌效果时若立即将其移至其下家的宝物区；其它角色出牌阶段结束时，若其本阶段未发动过扣置效果，亦移至下家并令白子（骑行）摸三张。"
	),
	...K(
		"yomi_ba_huanlu",
		"环陆",
		"锁定技，场上没有【木牛流马】时，将【木牛流马】置入你的宝物区。其它角色若发动【木牛流马】的扣置牌效果，则必须将其移至其下家的宝物区。其它角色若于其出牌阶段未发动过【木牛流马】的扣置牌效果，该阶段结束时，该【木牛流马】移至下家的宝物区并令你摸三张牌。"
	),


	// —— 批次 03：白子（泳装）/ 白子（恐怖）——
	yomi_ba_shiroko_swim: "白子（泳装）",
	yomi_ba_shiroko_terror: "白子（恐怖）",

	...K("yomi_ba_zhiyuan4", "支援", "锁定技，包括多名角色为目标的效果对你造成的伤害-1。"),
	...K("yomi_ba_kaidiao", "开钓", "游戏开始时，场上每有一名其它角色，你摸一张牌。（至多摸五张）"),
	...K("yomi_ba_liandiao", "练钓", "每轮限一次，任意角色的摸牌阶段，你可令其多摸一张牌。"),
	...K(
		"yomi_ba_dadiao",
		"大钓",
		"每轮限一次，其它角色的出牌阶段开始时，你可以弃两张牌，以对一名其它角色造成一点伤害。那之后，令其本回合将要受到伤害时进行一次判定，若结果为黑色，此伤害+1。"
	),
	...K("yomi_ba_dadiao_buff", "大钓", "（内部载体）本回合内受到伤害时判定，黑色则此伤害+1。"),
	...K(
		"yomi_ba_zhaoji",
		"召机",
		"出牌阶段限一次，你可以弃一张牌，流失一点体力，以直到你的下个回合开始，获得「炮火」。那之后，你可以选择一名其它角色，视为你对其使用一张无距离限制的雷【杀】。"
	),
	...K("yomi_ba_silei", "死雷", "锁定技，你将要造成雷电属性伤害时，进行一次判定，若结果为黑色，此伤害+1。"),
	...K(
		"yomi_ba_zhengji",
		"整机",
		"你陷入濒死时，可以摸四张牌，使你的剩余体力变为0并继续游戏，其不会变为0以下。到你的下下个回合结束前，若你的体力回复至上限，解除此状态，本技能从那时起算直到你的下下个回合结束不可发动；否则在你的下下个回合结束时，你死亡。"
	),
	...K("yomi_ba_zhengji_alive", "整机", "（内部载体）状态期间体力不会低于 0：拦截濒死事件并把体力钳回 0。"),
	...K("yomi_ba_zhengji_exit", "整机", "（内部载体）结算整机的解除条件、不可发动窗口与到期死亡。"),
	...K("yomi_ba_paohuo", "炮火", "衍生技，你将要造成伤害时，可以进行一次判定，若结果为黑色，此伤害翻倍。"),


	// —— 批次 03：未花 / 未花（泳装）——
	yomi_ba_mika: "未花",
	yomi_ba_mika_swim: "未花（泳装）",

	...skillKeys("yomi_ba_qianpai4", QIANPAI, ["force"]),
	...K("yomi_ba_bibao", "必暴", "影响你造成伤害的判定牌生效前，你可修改其花色。"),
	...K("yomi_ba_huanxing", "唤星", "每当你使用【杀】，你获得一个「星」标记。（上限为三个）那张【杀】结算之后，若你的「星」标记达到三个，可以失去三个「星」标记，视为你再对那张【杀】的目标使用一张无次数距离限制、无视护甲值的普通【杀】。"),
	...K("yomi_ba_huanxing_extra", "唤星", "（内部载体）【杀】结算后消耗三个「星」标记，再对同目标使用一张【杀】。"),
	...K(
		"yomi_ba_xingzhui",
		"星坠",
		"出牌阶段限一次，你可以弃三张牌，以视为对一名其它角色使用X张无次数距离限制、无视护甲值的普通【杀】。（若目标当前体力达到其体力上限，X为3；若目标当前体力不足其体力上限的一半，X为1；此外情况X为2）"
	),
	...K("yomi_ba_nohujia_watch", "星坠", "（内部载体）本次【杀】造成的伤害跳过护甲值吸收。"),
	...K("yomi_ba_bibao2", "必暴", "影响你造成伤害的判定牌生效前，你可修改其花色。"),
	...K("yomi_ba_xingyi", "星忆", "锁定技，你的【杀】造成伤害或你受到【杀】的伤害时，你摸一张牌。"),
	...K("yomi_ba_huanxing2", "唤星", "出牌阶段限一次，你可以弃一张牌，以使直到本回合结束，「星坠」没有使用次数限制。"),
	...K(
		"yomi_ba_xingzhui2",
		"星坠",
		"出牌阶段限一次，你可以弃X张牌，以视为对一名其它角色使用一张无距离次数限制、伤害+1的普通【杀】。（本回合本技能第一、二次发动时，X为2；第三、四次发动时，X为3；第五次及以上发动时，X为5）"
	),
	...K("yomi_ba_xingzhui2_power", "星坠", "（内部载体）本次【杀】的伤害+1。"),


	// —— 批次 03：若藻 / 若藻（泳装）（百鬼夜行）——
	yomi_ba_wakamo: "若藻",
	yomi_ba_wakamo_swim: "若藻（泳装）",

	...skillKeys("yomi_ba_houpai4", HOUPAI, []),
	...skillKeys("yomi_ba_houpai5", HOUPAI, []),
	...K("yomi_ba_huaxue", "花雪", "每轮限一次，其它角色的回合开始时，你可立即将一张手牌当作无距离限制的雷【杀】对其使用。"),
	...K("yomi_ba_huazhan", "花占", "出牌阶段限一次，你可以弃两张手牌，以视为你对一名其它角色使用一张无距离限制的雷【杀】，并给予其一个「蓄」标记。"),
	...K("yomi_ba_xu", "蓄", "「蓄」标记：持有者受到伤害时再获得等量「蓄」标记；其回合结束时失去所有「蓄」并流失等量体力。（上限 5）"),
	...K("yomi_ba_xuji", "蓄积", "锁定技，持有「蓄」标记的角色在受到伤害时，再获得与伤害等量的「蓄」标记。在其回合结束时，其失去所有「蓄」标记，流失等量体力。（「蓄」标记上限为五个）"),
	...K("yomi_ba_qingre", "情热", "锁定技，你对当前体力值小于或等于其体力上限四分之一的角色造成伤害后，额外令其流失一点体力。"),
	...K("yomi_ba_huazhan2", "花占", "出牌阶段限一次，你可以弃三张牌，以对一名其它角色造成一点伤害。那之后，令你本阶段对其造成的下一次伤害+X。（X为你本局游戏中发动「花占」的次数，且至多为3）"),
	...K("yomi_ba_huazhan2_buff", "花占", "（内部载体）本阶段对指定目标的下一次伤害+X（用掉即清）。"),


	// —— 批次 03：妮露 / 妮露（制服）（千禧年）——
	yomi_ba_neru: "妮露",
	yomi_ba_neru_uniform: "妮露（制服）",

	...skillKeys("yomi_ba_yincang", { name: "隐藏", info: "首轮，你使用或打出牌前，你不会受到伤害。" }, ["watch"]),
	...K("yomi_ba_geimu", "给木", "出牌阶段限一次，你可以选择一名有手牌的其它角色，你与其拼点（本拼点中，你亮牌后其再选牌），若其没赢，你摸两张牌。"),
	...K("yomi_ba_tuxi", "突袭", "锁定技，若你于本回合中未造成伤害也未受到过伤害，你使用的伤害牌具有伤害+1。"),
	...K("yomi_ba_ba", "霸", "「霸」标记：【无虚】按数量放大你造成的伤害；「对决」到期时全部失去。（上限 5）"),
	...K("yomi_ba_wuxu", "无虚", "锁定技，你造成的伤害加算提升(X+1)/3倍。（X为你持有的「霸」标记数，你造成的伤害四舍五入）"),
	...K("yomi_ba_duijue", "对决", "出牌阶段限一次，你可以弃一张牌，以获得一个「霸」标记（上限为五个），直到你的下下下个回合开始，与一名其它角色进入「对决」状态。「对决」状态下，你与其各自在出牌阶段结束时视为对对方使用一张【决斗】；进行【决斗】时，你可以将任意手牌当作【杀】打出。（有处于「对决」状态的角色死亡时，此状态解除；你处于「对决」状态时不能发动本技能）"),
	...K("yomi_ba_duijue_watch", "对决", "（内部载体）结算「对决」的出牌阶段末决斗、死亡解除与到期解除。"),
	...K("yomi_ba_duijue_sha", "对决", "（内部载体）「对决」期间，仅对决发起方可将任意手牌当作【杀】打出（仅限【决斗】结算中）。"),
	...K("yomi_ba_sijue", "死决", "若你处于「对决」状态下，你可以弃两张牌，以获得一个「霸」标记，视为你对对方使用一张【决斗】。你发动本技能后，只有再使用或打出三张牌后能再次发动本技能。"),
	...K("yomi_ba_sijue_watch", "死决", "（内部载体）统计发动后「再使用或打出三张牌」的冷却。"),
	...K("yomi_ba_baqi", "霸气", "结束阶段，若本回合中你获得过「霸」标记，可以摸两张牌。你发动「对决」后你的下下下个回合开始时，你失去所有「霸」标记。那之后，重置该计数。"),


	// —— 批次 03：莉音 / 莉音（临战）/ 妮露（邦尼）（千禧年）——
	yomi_ba_rio: "莉音",
	yomi_ba_rio_battle: "莉音（临战）",
	yomi_ba_neru_bunny: "妮露（邦尼）",

	...K("yomi_ba_zhiyuan5", "支援", "锁定技，包括多名角色为目标的效果对你造成的伤害-1。"),
	...K("yomi_ba_suijia2", "碎甲", "准备阶段，你可弃一张牌，以使一名其它角色受到的下一次伤害+1。"),
	...K("yomi_ba_suijia2_buff", "碎甲", "（内部载体）下一次受到的伤害+1。"),
	...K("yomi_ba_jietou", "姐头", "出牌阶段限一次，你可以弃一张牌，以直到你的下个回合开始，复制场上一名其它角色的一个非限定技，你发动该技能时，视为是其发动的(由你操作)，该技能若需要弃牌，你可以令此弃牌量减少一张。你发动该技能并结算后，失去该技能。"),
	...K("yomi_ba_jietou_watch", "姐头", "（内部载体）复制的技能结算一次后即失去。"),
	...K("yomi_ba_jietou_discount", "姐头", "（内部载体）复制来的技能需要弃牌时，少弃一张。"),
	...K("yomi_ba_jietou_viewguard", "姐头", "（内部载体）操作权兜底：切到原主后若流程被中止（如中途阵亡），阶段结束自动还原视角。"),
	...K("yomi_ba_nuoyong", "挪用", "每回合一次，当前回合角色将于摸牌阶段外摸超过一张牌时，你可以改为令其摸一张牌，你摸剩下的牌。"),
	...K("yomi_ba_nuoyong_reset", "挪用", "（内部载体）每个回合开始时清除【挪用】的「本回合已发动」标记。"),
	...K("yomi_ba_baoji3", "暴击", "锁定技，你将要造成伤害时进行一次判定，若结果为黑桃，此伤害增加一倍。"),
	...K("yomi_ba_diansha", "电杀", "出牌阶段限一次，弃两张牌，以视为你对一名其它角色使用一张无次数距离限制、伤害+1的雷【杀】。"),
	...K("yomi_ba_diansha_power", "电杀", "（内部载体）本次雷【杀】的伤害+1。"),
	...K("yomi_ba_caokong", "操控", "每回合每种牌名限一次，你可以将任意基本牌当作任意基本牌使用或打出。"),
	...K("yomi_ba_caokong_reset", "操控", "（内部载体）每个回合开始时清除「本回合已用过的牌名」。"),
	...skillKeys("yomi_ba_yincang2", { name: "隐藏", info: "首轮，你使用或打出牌前，你不会受到伤害。" }, ["watch"]),
	...K("yomi_ba_biekan", "别看", "你即将受到伤害时，可以进行一次判定，若结果为红色，防止此伤害。"),
	...K("yomi_ba_biedong", "别动", "出牌阶段限一次，你可以弃两张牌，以和上家或下家交换位次，获得一点护甲值。你可以令现在的上家和下家中的任意名角色需打出一张【闪】，否则流失一点体力。那之后，直到你的下个出牌阶段开始，只要你存活，它们使用伤害牌时必须尽可能包括你为目标。"),
	...K("yomi_ba_biedong_force", "别动", "（内部载体）令被指定的角色使用伤害牌时必须尽可能包括你为目标。"),
	...K("yomi_ba_biedong_reset", "别动", "（内部载体）到你的下个出牌阶段开始时结束强制目标效果。"),

};


// —— 每位武将的受伤/回复配音载体：自动补中文名（内部载体，不占技能栏）——
for (const cid of [
	"yomi_ba_hoshino", "yomi_ba_hoshino_swim", "yomi_ba_hoshino_atk", "yomi_ba_hoshino_def",
	"yomi_ba_azusa", "yomi_ba_azusa_swim", "yomi_ba_hina_dress", "yomi_ba_hina_swim", "yomi_ba_hina",
	// —— 批次 02（2026-10-07 语音接入；星野（临战）没有受伤/回复音频，故不列）——
	"yomi_ba_alice_maid", "yomi_ba_alice", "yomi_ba_alice_battle", "yomi_ba_key",
	"yomi_ba_ako", "yomi_ba_ako_dress", "yomi_ba_yuuka", "yomi_ba_yuuka_gym", "yomi_ba_yuuka_pajama",
	"yomi_ba_hanako", "yomi_ba_hanako_swim",
	// —— 批次 03/04（2026-10-26 补齐；此前 check_pack 报 26 个 ❌ 就是这批漏了）——
	"yomi_ba_mika", "yomi_ba_mika_swim",
	"yomi_ba_neru", "yomi_ba_neru_uniform", "yomi_ba_neru_bunny",
	"yomi_ba_rio", "yomi_ba_rio_battle",
	"yomi_ba_shiroko", "yomi_ba_shiroko_swim", "yomi_ba_shiroko_ride", "yomi_ba_shiroko_terror",
	"yomi_ba_wakamo", "yomi_ba_wakamo_swim",
]) {
	translates[`${cid}_hurt`] = "配音";
	translates[`${cid}_hurt_info`] = "（内部载体）受到伤害或失去体力时播放该武将的专属语音。";
	translates[`${cid}_recover`] = "配音";
	translates[`${cid}_recover_info`] = "（内部载体）回复体力时播放该武将的专属语音与台词。";
}

export default translates;
