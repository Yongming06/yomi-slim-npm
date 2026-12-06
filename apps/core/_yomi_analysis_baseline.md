# 游戏卡日志分析 · 第一遍基线（只读，未改任何文件）

分析时刻：2026-10-13T21:09+08:00（=13:09Z）。样本：`_yomi_auto_report.txt` 已完成 4/100 局（第 5 局进行中），
`_yomi_errors.log` 148 行 / 25 个报错块，`_yomi_damage_log.txt` 8885 行（1.72MB，仅过滤后读命中行）。

## 结论

日志**能支持判定**，但 17 张新卡中只有 6 张拿到实测证据，其余 11 张「暂无证据」（4 局样本太少，属正常）。
已出现的报错里**没有一条能把引擎跑崩或指向新卡结算错误**；但报告第 4 局被自动分类器打上「❗可能是我们的 bug」的 164 行，
**全部来自我们自己的 `yomi_char_ba`（莉音·姐头）的诊断性 `console.error`**，不是新卡缺陷，也不涉及本批 17 张卡。
真正需要跟进的只有一条：`_yomi_errors.log` 里 1 条引擎本体的音效 ReferenceError（与我们的卡无关，但会污染分类器）。

## 问题清单

### A. 报错类（`_yomi_errors.log` 25 块逐条归因）

| # | 时间(UTC) | 栈顶 文件:行号 | 涉及 yomi_* | 归因 | 可疑根因 |
|---|---|---|---|---|---|
| A1 | 2026-10-13T13:01:59.198Z | `character/yomi_char_ba/skill.js:3473`（源码，非栈顶——该 error 无栈） | **是**（`yomi_ba_rio` / 姐头） | 我们的卡（诊断日志，非崩溃） | `yomiJietouSuppressOriginal()` 复制的 `rewansha`/`re_jiaxu` 是**必发技**，走 `tempBanSkill(...,{player:"phaseBegin"})` 长期压制；这是设计内的抑制通告，`console.error` 用错通道让它变成「报错」 |
| A2 | 13:02:16.836Z | 同上 | **是** | 同上 | 同一局内同一复制件的第二次压制（界司马朗局） |
| A3 | 13:02:53.955Z | `noname/get/audio.ts:373:25`（`useDefaultInfo`） | 否 | **引擎本体** | `DieAudio` 解析 `lidian` 语音时找不到资源 → `ReferenceError: Cannot find lidian when parsing die audio.` 只影响该语音加载，不影响对局 |
| A4–A25 | 13:04:39.636Z → 13:08:57.007Z（共 22 块） | `character/yomi_char_ba/skill.js` 的 3600 / 3610 / 3709 / 3769 / 3428 / 3407 / 3473 行 | **是**（`yomi_ba_rio`） | 我们的卡（诊断日志，非崩溃） | 见下方「姐头诊断族」逐类说明 |

**姐头诊断族逐类（A4–A25 归并）**，全部有前缀 `[姐头…]`，全部来自我们自己的包：

| 前缀 | 次数 | 源码位置 | 含义 | 严重度 |
|---|---|---|---|---|
| `[姐头·诊断] 不切操作权：` | 5 | `yomi_char_ba/skill.js:3428`（`yomiJietouRunAs`） | `_status.auto=true`（自动对局）下不接管操作权，**设计内的分支**；源码注释 yomiJietouV30 明说「不再静默」 | 低（自动对局必然出现；人工操作时若 owner≠game.me 才会真接管） |
| `[姐头·诊断] 折扣载体命中：selectCard= [1,1]` | 1 | `yomi_char_ba/skill.js:3769` | 折扣弃牌载体命中，正常路径 | 低 |
| `[姐头·壳诊断] X hookmap= true inSkills= false inTemp= false hasTrigger= false` | 4 | `yomi_char_ba/skill.js:3600` | 复制的壳（`stdxiaoguo`/`sbhuanshi`/`new_rejianxiong`/`oltianxiang`）**未挂在 inSkills/inTemp**（壳机制的设计状态），`hookmap=true` 说明引擎已派发 | 低（诊断项，非异常） |
| `[姐头·结算诊断] 复制技= X 壳持有者= yomi_ba_rio 结算player= Y …` | 4 | `yomi_char_ba/skill.js:3610` | 记录复制技的结算归属，含 `trigger.source= undefined`（`stdxiaoguo`/`sbhuanshi` 在 phaseJieshuBegin/judge 时机下 source 本可为空） | 低 |
| `[姐头·触发诊断] 复制技= X … triggername= … 事件链= …` | 4 | `yomi_char_ba/skill.js:3709` | 触发路径留痕，判定复制件是否吃到引擎派发 | 低 |
| `[姐头] 已抑制原主的原技能： X Y (必发:长期/可选:本次时机)` | 4 | `yomi_char_ba/skill.js:3473` | 压制原主技能的通告（同 A1/A2） | 低 |
| `[姐头] 复制技能已失去（发动并结算后）` | 8 | `yomi_char_ba/skill.js:3407` | 复制件结算后清空 storage 的正常收尾 | 低 |

**归纳**：这 22 块里**没有一条是异常/失败**——没有 `at ` 栈帧、没有 `Error` 类型、没有「失败」字样，
除 A3 外全部是我们包内**有意写的进度/状态日志**，只是走了 `console.error` 通道。
被自动分类器判成 bug 的原因是 `_yomi_devtools.js:94` 的 `KNOWN_NOISE = ["when parsing die audio","Cannot find lidian"]`
只白名单了音效噪声（`:102` 计数、`:113` 打标），其余一律算「我们的 bug」。

### B. 卡片类（17 张逐张）

> 「一致」= 有日志证据且与设计相符；「暂无证据」= 4 局样本未出现；「有差异」= 证据与设计冲突。

| CSV id | 卡 id | 证据（原样摘录，注明来源） | 判定 |
|:---:|---|---|---|
| 5 | `yomi_caoshibingfa_zhanwubusheng` | `_yomi_damage_log.txt:8612` `13:02:25 \| 谋孟获→界司马朗 \| 结算1 \| 实际1 \| 无属性 \| 护甲0\|横置\|仁王盾【♣︎2】+曹氏兵法：战无不胜【♣︎2】 \| 牌[南蛮入侵【♠︎7】]`；另 8 条见 `:8642/8752/8828/8829/8834/8836/8837/8840` | 一致（装备区生效、不影响他人结算；「首个使用者杀不可被响应」在 4 局内无对应窗口，未验到） |
| 7 | `yomi_caoshibingfa_shibuguosan` | `_yomi_damage_log.txt:8621` `13:02:38 \| 谋孟获→界司马朗 \| 结算0 \| 实际0 …曹氏兵法：事不过三【♥︎3】`，`:8623/8627/8645/8656/8659/8663/8665/8678/8682/8690/8731/8742/8756` 共 27 条 | 一致（**结算0/实际0 的取消确实出现**，如 :8621 `南蛮入侵` 结算 0、:8678/8682 连续两条杀结算 0）；三类效果「各自独立到第 4 次 + 各自封锁 + 回合末解除」需专门取证，本遍未验 |
| 8 | `yomi_luanshi_haileni` | `_yomi_damage_log.txt:8752` `13:05:08 \| **无来源**→谋诸葛瑾 \| 结算0 \| 实际0 …曹氏兵法：战无不胜【♣︎2】`（装备者谋孟获造成伤害）；另 `:8803` `无来源→界小乔` | 一致（`damageBegin1` 置 `nosource` 生效：装备者造成的伤害来源显示为「无来源」） |
| 9 | `yomi_xiaomianhu` | 未找到伤害日志命中（`Select-String '笑面虎'` = 0） | 暂无证据 |
| 10 | `yomi_aixinnuosi_bilei` | 未找到（`Select-String '埃辛诺斯壁垒'` = 0，`'壁垒'` = 0，`'耐'` = 0） | 暂无证据（4 局内无人装备；耐久「耐N」标记是否显示为「耐」仍未验证） |
| 12 | `yomi_kongjuzhanma` | `_yomi_damage_log.txt:8795` `13:06:50 … 的卢【♣︎5】+恐惧战马【♠︎6】+…`，`:8811/8818` 同角色（界曹操）连续保留 | 一致（坐骑在装备区存在；「亡语回合末重新装备」需跨回合取证，本遍未验） |
| 14 | `yomi_shijiezhishu_nenzhi` | `_yomi_damage_log.txt:8552/8564/8565/8576/8579/8729/8732/8749/8803`（9 条，防具槽正常生效） | 一致（防具在装备区；「登场弃2 / 亡语摸5 / 每回合失1耐久」需专门取证，本遍未验） |
| 15 | `yomi_shouhuzhe_liliang` | 未找到（`'守护者的力量'` = 0） | 暂无证据 |
| ~~20~~ | ~~`yomi_shengtu_zeruila`~~ | **已删除（2026-10-17）** —— 本行仅为历史存档 | 原：未找到（`'圣徒泽瑞拉'` = 0，`'净化'` = 0）。该卡及其衍生牌 `yomi_jinghua_suipian` 已按创作者指令从 `yomi_pack_crossover.js` 整体移除，**不再需要取证** |
| 21 | `yomi_xianyi_suoniao` | 未找到（`'限一锁鸟'` = 0） | 暂无证据 |
| 30 | `yomi_huiliuli_zhixiao` | 未找到（`'灰流丽'` = 0） | 暂无证据 |
| 33 | `yomi_reshen` | 未找到（`'热身'` = 0，`yomi_reshen` 链 = 0） | 暂无证据 |
| 47 | `yomi_zheshe` | 未找到（`'折射'` = 0） | 暂无证据 |
| 48 | `yomi_buqiguaile` | 未找到（`'这就不奇怪了'` = 0） | 暂无证据 |
| 49 | `yomi_jiezhe_zouyue` | 未找到（`'接着奏乐接着舞'` = 0，`yomi_jiezhe_zouyue*` 链 = 0） | 暂无证据（「出牌阶段置灰」「真正使那张牌无效」均未验） |
| 50 | `yomi_sanjun_tingling` | 未找到（`'三军听令'` = 0，`yomi_sanjun*` = 0） | 暂无证据 |
| 53 | `yomi_gezhugong_daoxi` | 未找到（`'给主公道喜'` = 0，`yomi_gezhugong*` = 0） | 暂无证据 |

**未验到的全局技能**（本批新增，全部 0 命中）：`yomi_jiezhe_zouyue_watch`、`yomi_gezhugong_daoxi_skill`、`yomi_buqiguaile_watch`、`yomi_reshen_watch`。

**对照表 §六「待实机验证」9 项**的当前状态：①折射+这就不奇怪了组合 → 暂无证据（两卡都没出现）；
②卡49/53 置灰 → 暂无证据；③卡49 真正无效 → 暂无证据；④乐不思蜀叠两张 → 暂无证据；
⑤卡48 弹询问 → 暂无证据；⑥卡9 只在等价多目标窗口触发 → 暂无证据；⑦卡7 三类独立到第4次 → **有部分证据**（取消生效），细节未验；
⑧卡10 受伤不询问 + 「耐N」标记 → 暂无证据（`'耐'` 在伤害日志 0 命中，**标记字形问题仍未排除**）；⑨标记字形「耐」→ 同上。

## 修改建议

**必须修**
1. `_yomi_devtools.js:94-113`（`KNOWN_NOISE` / `isKnownNoise` / 打标处）：
   把 `[姐头` 前缀的诊断日志加入已知噪声白名单，或改成按「有无 `at ` 栈帧 / `Error` 类型」判定，
   否则每局都会误报「❗可能是我们的 bug」，100 局下来这条基线完全不可用。
2. `character/yomi_char_ba/skill.js`：把 `yomiJietouSuppressOriginal`(约 :3473)、
   `yomiJietouRunAs`(:3428)、壳/结算/触发诊断(:3600/:3610/:3709)、折扣载体(:3769)、
   清空收尾(:3407) 这些**进度日志**从 `console.error` 降为 `console.log`（或 gate 在 `yomiDebug` 开关后）。
   现在它们会污染 `_yomi_errors.log` 与报告的分类。

**建议修**
3. `noname/get/audio.ts:373`（`useDefaultInfo`，非本仓文件）：`lidian` 语音的 `ReferenceError` 属引擎本体，
   不修也行（仅影响该语音），但它在 `_yomi_errors.log` 里会持续制造噪声，建议连同类名一起加白名单。

**属已知降级**（对照表 §六/§八/§九 已记，非新问题）
4. 卡 14 耐久显示走**角色旁标记**而非装备牌角标（`player.js:10668-10670` 角标代码被注释）；
   卡 14 `phaseEnd` 仍保留一次「是否失 1 点耐久」询问（卡面「(在任意你指定的时刻)」的降级）。
5. 卡 49「响应型语义未实现」（§六 降级 1）；卡 7 三类计数为近似实现（§六 降级 2）；
   卡 9 触发窗口依赖 `trigger.effectCount += 1`（§六 降级 5）；卡 8 `damageBegin1` 置 `nosource`（§六 降级 6）；
   卡 21 `enable` 收紧（§六 降级 8）；卡 30 每玩家每回合一次（§六 降级 9）。

## 依据

- `apps/core/_yomi_auto_report.txt`：`:16` 第1局、`:22` 第2局(新增报错22)、`:35` 第3局、
  `:58` 第4局(新增报错164)、`:59` `└ 本局报错明细 （❗可能是我们的 bug）`、`:60-101` 第4局明细 22 块、
  `:89` `[批次] total=100 done=4`、`:90/:91` 第5局心跳。
- `apps/core/_yomi_errors.log`：148 行 / 25 块；`:7` A1、`:11` A2、`:15-24` A3 栈（`audio.ts:373:25`→`380:9`→`408:12`→`114:31`→`192:19`→`143:14`→`142:17`→`102:28`→`80:10`）、
  `:26-147` A4–A25（`[姐头·诊断]`/`[姐头·壳诊断]`/`[姐头·结算诊断]`/`[姐头·触发诊断]`/`[姐头] 已抑制`/`[姐头] 复制技能已失去`）。
- `apps/core/_yomi_damage_log.txt`：8885 行；命中行 `:8552,8564,8565,8576,8579,8596,8600,8612,8621,8623,8627,8642,8645,8656,8659,8663,8665,8678,8682,8690,8729,8731,8732,8740,8742,8743,8748,8749,8751,8752,8754,8756,8768,8795,8803,8811,8818,8828,8829,8834,8836,8837,8840`；
  末尾 `:8885 13:09:40 钟会→徐庶 … yomi_respond_watch`（日志仍在增长，时间戳为**本地时区**=UTC+8）。
  distinct `yomi_*` 链 token 35 个，最高 `yomi_ba_yashe_guard`(208)、`yomi_respond_watch`(206)；**本批 17 卡对应 token 全部 0 命中**。
- `apps/core/_yomi_devtools.js:94`(`KNOWN_NOISE`)、`:95`(`isKnownNoise`)、`:102`(计数)、`:113`(打标)、`:481-483`(心跳噪声)。
- `apps/core/character/yomi_char_ba/skill.js`（5735 行）：`:3400-3407`(storage 清空 + `console.error`)、
  `:3425-3433`(`yomiJietouRunAs` 不切操作权)、`:3470-3476`(`tempBanSkill` + 已抑制原主)、
  `:3595-3616`(壳诊断/结算诊断)、`:3709`(触发诊断)、`:3769`(折扣载体)。
- `apps/core/dist/character/yomi_char_ba.js` 与 `dist/src/character/yomi_char_ba/{skill,translate}.js` 同源副本（未单独读）。
- `D:\Documents\dsh-YMCG003.online-agent\游戏卡全量清单.csv`：id 5/7/8/9/10/12/14/15/20/21/30/33/47/48/49/50/53 的 `效果描述` 列。
- `D:\Documents\dsh-YMCG003.online-agent\卡牌实现对照表.md`：`:451` §六（`:462-479` 17 卡表、`:487` 全局技能、`:489` 待实机验证 9 项）、`:537` §八、`:558` §九。

**未找到的关键词（已查，供下一遍复用）**：`笑面虎`、`埃辛诺斯壁垒`、`壁垒`、`耐`、`守护者的力量`、
`圣徒泽瑞拉`、`净化`、`限一锁鸟`、`灰流丽`、`热身`、`折射`、`这就不奇怪了`、`接着奏乐接着舞`、
`三军听令`、`给主公道喜`、`yomi_reshen`、`yomi_zheshe`、`yomi_jiezhe_zouyue*`、`yomi_gezhugong*`、
`yomi_sanjun*`、`yomi_aixinnuosi*`、`yomi_luanshi*`、`yomi_xiaomianhu*`、`yomi_xianyi*`、`yomi_huiliuli*`、
`yomi_shijiezhishu*`、`yomi_kongjuzhanma*`、`yomi_shouhuzhe*`、`yomi_shengtu*`、`yomi_caoshibingfa*`（伤害日志内 0 命中）。
