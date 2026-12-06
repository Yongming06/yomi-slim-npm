# 交接文档 · 事不过三 v9 游戏内验证（续）

> 用途：把前一会话（上下文已多次压缩）的全部有效结论、证据坐标、工具用法与下一步
> 无损转交给新会话。**新会话不需要读旧对话，只读本文档即可接手。**
>
> 撰写时间：2026-10-14 22:44 (UTC+8)

---

## 〇、一句话现状

代码（v9）**已写完且语法通过**，仓库**处于未修改状态**。验证已从
「机制没触发」推进到**「有一个可定位的代码路径缺陷」**：
`game.__yomiShibuguosan` 计数器盒子**从未被分配过**，说明触发体里的
`owner` 反查从未成功。**下一步不是继续跑对局，而是查 `owner` 反查为什么失败。**

---

## 一、任务边界（必须遵守）

| 项 | 值 |
|---|---|
| 工作目录 | `D:\Documents\dsh-YMCG003.online-agent\noname` |
| 被测文件 | `apps/core/card/yomi_pack_sanguo.js` |
| **基线 SHA256** | `856E0A9302A305A12555649548747B7467AFFE96BEED0899332DF602F059E444` |
| **基线字节** | `58887` |
| 行数 | 1162（`Get-Content` 计数；`Measure-Object -Line` 给 1126，少了末尾空行，**以 1162 为准**） |
| 换行/缩进 | **仅 LF，制表符缩进，结尾换行** |
| 挂具 | `apps/core/_yomi_devtools.js`（**1145** 行，含 v7 修复） |
| 验证报告 | `apps/core/_yomi_verification_v9.md`（§一~§九） |
| 分析基线 | `apps/core/_yomi_analysis_baseline.md` |

### 硬约束

1. **只做基于锚点的编辑**（`edit` 工具 + 3 字符 HASH 锚点）。
   **绝不允许按行号拼接** —— 历史上有一次按行号拼接直接损坏了 `yomi_pack_sanguo.js`。
2. **仓库必须能回到基线。** 任何临时改动都要先记录 SHA256，改完**必须回滚**并用
   `Get-FileHash` 校验回到 `856E0A93…E444` + 58887 字节。
3. **不要写 localStorage / IndexedDB。** 卡包经 `config.cards` 启用，已确认在活动状态；
   `yomi_pack_sanguo` 是**卡包不是功能扩展**，设置→扩展里没有它的开关。
4. **测完必须恢复速度设置**（用户明确要求）。挂具会打印 `（已恢复速度设置）`。

### 关键行号（已逐行核验，2026-10-14）

```
L479  yomi_caoshibingfa_shibuguosan_skill: {      ← 真正的触发块
L518  if (!owner) { return; }                     ← 反查失败即返回
L530  const box = (game.__yomiShibuguosan = ...)  ← 盒子分配（在 L518 之后）
L540  if (store[kind] < 4) { ... }                ← 阈值
L632  game.log(player, "【事不过三】本回合不能使用或打出响应牌")
L706  const box = (game.__yomiShibuguosan = ...)  ← _clear 里的重置
```

> 文档中的行号以**本节为准**；旧报告里的 L517/L536/L642 是压缩前缓存值，已纠正。
5. 涉及修改 `card/yomi_pack_sanguo.js` 的**结论性改动**，先过 review 再动手。

---

## 二、核心结论（本会话最重要的三条）

### 结论 1 · 四个技能全部正确注册 ✅

给探针配对了监视项后（修正了此前查错 id 的问题，见 §四 坑 1）：

```
yomi_caoshibingfa_shibuguosan_skill  [定义有, 全局是, global:damageBegin1/recoverBegin/useCard1]  ✅
yomi_caoshibingfa_shibuguosan_lock   [定义有, 全局是, global:damageBegin1/recoverBegin]          ✅
yomi_caoshibingfa_shibuguosan_prevent[定义有, 全局是, 无trigger]                                  ✅
yomi_caoshibingfa_shibuguosan_clear  [定义有, 全局是, global:phaseAfter]                          ✅
```

=> **排除「技能没挂上 / 触发点声明错误」。**

### 结论 2 · 计数器盒子从未被分配 ❌（决定性）

探针输出里 `事不过三盒: 无` 在**所有采样点**成立，非「无」计数 = 0。

关键代码位置（`card/yomi_pack_sanguo.js`）：

```
L517  if (!owner) { return; }                          ← 反查失败即返回
L536  const box = (game.__yomiShibuguosan = game.__yomiShibuguosan || { count: {}, lock: {} });
```

盒子在 **L536** 分配，位于 **L517** 之后。盒子从未分配 ⇒ **`owner` 从未被找到**。

反查语句（L515-517 附近，已核对服务端返回与磁盘逐字一致）：

```js
const owner = game.players
    .concat(game.dead || [])
    .find(p => p && p.getCards && p.getCards("e").some(c => c.name === "yomi_caoshibingfa_shibuguosan"));
```

### 结论 3 · 「触发饥饿」解释被证伪

此前结论：「计数每回合 `phaseAfter` 清零，AI 对局中凑不齐单回合 4 次同类事件」。
**该解释已被推翻**：把阈值临时降到 `< 1`（任何一次同类事件都该弹窗）后实测
**仍是 0 次弹窗、0 次封锁**。饥饿无法解释这一点。

> 饥饿是**真实现象**（历史 205 次命中分散在不同玩家/回合），但它**不是**零触发的原因。
> 零触发的真因是 §结论 2。

---

## 三、下一步（新会话从这里开始）

### 首要任务：查 `owner` 反查为什么失败

按可能性排序的假设，逐条证伪：

| # | 假设 | 怎么验 |
|---|---|---|
| H1 | `p.getCards("e")` 返回的是**卡对象数组**，`c.name` 比对其实成立，但 `owner` 查到了却因别的原因提前 return | 在 L517 前后加临时探针，打印 `game.players.map(p=>p.getCards("e").map(c=>c.name))` |
| H2 | `getCards("e")` 参数不对（装备区键名不是 `"e"`） | 同上，打印某个已知装备者的所有区 `getCards()` 结果 |
| H3 | `global` 型回调中 `player` 是座位指针而非装备者，`game.players` 遍历时装备者不在 `players` 里 | 打印 `game.players.length` / `game.dead.length` |
| H4 | 触发体根本没被调用（`filter` 先返回 false）—— 即 `damageBegin1`/`useCard1` 的 `filter` 守卫挡住了 | 在 `filter` 里加 `logEvent` 打印 `event.name` |

**建议做法**：不要直接改卡牌源码做实验。优先用挂具的 `logEvent` 机制
（写 `_yomi_event_log.txt`）在**运行时**注入一段一次性诊断，跑 1 局后读日志，
拿到事实再决定改不改代码。

**注意**：`game.players.concat(game.dead||[])` 这个写法暗示作者已经意识到
「装备者可能已阵亡」，所以 H3 需要单独验。

### 次要任务（若首要任务无进展）

- 补齐验证矩阵 ①~⑨（当前仅 ⑦ 有部分证据）。
- 挂具三个待补机制（不影响卡牌代码）：
  1. 武将卡**坐标点击**（文本点击必失败，见 §四 坑 2）
  2. 显式 `auto=true` 保证（`ui.click.auto()` 是**切换开关**，绝不盲调用）
  3. 赛后计分板 `重新开始` 处理（见 §四 坑 3）

---

## 四、踩坑清单（避免重复浪费时间）

### 坑 1 · 探针查错了 id（本会话亲历）

`yomi_caoshibingfa_shibuguosan` 是**卡片 id**，它通过 L88 的
`skills: ["yomi_caoshibingfa_shibuguosan_skill"]` 挂载真正的技能。
查它会永远得到「定义无」。**必须查 `_skill` / `_lock`。**

### 坑 2 · 武将卡是图片，文本点击必失败

武将卡是 `div.button.character.newstyle.selectable`（约 90×108 px），
`div.name` 是 17px 的旋转条带。

- ❌ `browser_click {by:"text", value:"谋高顺"}` → `element not found (looked for 10000ms)`
- ✅ 坐标点击卡牌中心（如卡在 x=393,y=454,w=90,h=108 → 点 (438,508)）

### 坑 3 · 没有赛后计分板处理

一局结束后停在 `div.dialog.scroll1.scroll2`（显示 战斗失败 + 统计表），
控件有 `重新开始` / 身份 / 国战 / …。挂具**不会**自动点，会卡在这里。

### 坑 4 · 探针输出在 `_yomi_event_log.txt`，不在 `_yomi_auto_report.txt`

`probeOurSkills()` → `logEvent()` → `_yomi_event_log.txt` 的 `[探针]` 行，
**且只在 digest 变化时才写**。搜错文件会误判成「探针没跑」。

### 坑 5 · 命令去重

文件命令通道 `_yomi_auto_cmd.txt` 靠 `sessionStorage['_yomi_auto_lastcmd']` 去重，
**重复的 `run N` 是空操作**。要换一个**不同的**值（`run 4` → `run 5`）。

### 坑 6 · 批次结束后 `browser_execute` 必然超时

批次末尾 `game.reload()` 销毁 JS 上下文。**这不是故障** —— 证据已落盘，从磁盘读即可。
不要据此反复 reset 会话。

### 坑 7 · 浏览器存活的假阳性

`about:blank` 上 `browser_execute` 会返回 `"complete"`。
存活判定必须**同时**看 `location.href` **和** `document.readyState`。

### 坑 8 · 页面冻结

`browser_execute` 超时（含 `1+1`）时：**对真实 URL 用 `browser_open` 恢复**，
比 `browser_reset_session` 更有效（已验证）。

### 坑 9 · 审批层瞬时超时

`[dsh-auto-approval-llm] no human response in 10s` 是**暂时性**的。
重试一次同样的命令形状是合理的，且已成功多次。

### 坑 10 · 新手向导弹窗

挂具原 `driveStartMenu()` 不处理它，导致每批次卡在
`存活=8 auto=false 事件=game:2<-?:?` 直到 120s 停滞回退。
**已在 v7 修复**（`dismissTutorial()`），实测有效。

---

## 五、挂具用法速查

### 启动批次

```powershell
$p='D:\Documents\dsh-YMCG003.online-agent\noname\apps\core'
Set-Content -Path "$p\_yomi_auto_cmd.txt" -Value 'run 5' -NoNewline -Encoding UTF8
```

轮询循环每 10 秒检查一次。**换不同数字**（坑 5）。
停止用 `stop`。

### 验证语法（pwsh 没有 `<` 重定向）

```powershell
$tmp=Join-Path $env:TEMP 'a.mjs'
Copy-Item "$p\_yomi_devtools.js" $tmp -Force
node --check $tmp
"exit=$LASTEXITCODE"
```

### 校验仓库是否干净

```powershell
$h=(Get-FileHash "$p\card\yomi_pack_sanguo.js" -Algorithm SHA256).Hash
"$h  $((Get-Item "$p\card\yomi_pack_sanguo.js").Length)"
# 期望：856E0A9302A305A12555649548747B7467AFFE96BEED0899332DF602F059E444  58887
```

### 读探针（正确的文件与字段）

```powershell
$line = (Select-String -Path "$p\_yomi_event_log.txt" -Pattern '\[探针\]' -Encoding utf8 | Select-Object -Last 1).Line
$i = $line.IndexOf('caoshibingfa'); $line.Substring([Math]::Max(0,$i-6))
```

### 环境

- 开发服务器 `http://127.0.0.1:8081/index.html`（Vite 直接服务源文件，
  **所服务的卡牌模块就是磁盘上的文件**）
- 引擎全局变量是**模块作用域**的，不在 `window` 上。
  顶层 document 只有桩 `window.game`。**只有挂具能驱动引擎。**
- 挂具暴露的全局：`__yomiAlertPatched` / `__yomiSnapshot` / `__yomiRestoreSpeed` /
  `__yomiAutoStop` / `__yomiEvtProbeTimer` / `__yomiAutoMatch`。
  **`__yomiProbe` 不在其中**（是 `_yomi_orphan_probes/` 里过期探针的遗留，干扰项）。

---

## 六、已完成事项（不要重做）

- ✅ 阈值探针编辑：已执行、已跑批次、**已完整回滚**至基线 SHA256
- ✅ 挂具 v7 修复：`dismissTutorial()` + 去掉 `enableAuto()` 静默 catch
- ✅ 无人值守连跑：`done 3/3`（40s/局）、`done 4/4`，均以 `（已恢复速度设置）` 收尾
- ✅ 速度恢复要求：已满足并有三次完赛批次佐证
- ✅ 验证报告 `_yomi_verification_v9.md` §一~§九 已更新到当前认知

**不要回滚到 `yomi_pack_sanguo.js.bak-20261014-113714`**（55824 字节，v7 之前，已过期）。

---

## 七、验证矩阵（结果在观测之前记录，用于证伪而非确认）

| # | 项 | 状态 | 判据 |
|---|---|---|---|
| ①~③ | 回归（未触发时行为不变） | ❌ 无证据 | 计数 < 4 时静默通过 |
| ④ | 第 4 张无懈可击 ⇒ 弹窗 | ❌ 无证据 | `useCard1` 路径 |
| ⑤ | 取消后打出响应牌 ⇒ 被封锁 | ❌ 无证据 | `onChooseToRespond` → `lock.respond` |
| ⑥ | 取消后另一张无懈可击 ⇒ 被封锁 | ❌ 无证据（中等把握） | 需日志行 `【事不过三】本回合不能使用或打出响应牌`（L642）。**「没反应」不算通过** |
| ⑦ | 每回合每类 ≤1 次弹窗 | ⚠️ 部分 | `box.asked[kind]` 去重 |
| ⑧⑨ | — | ❌ 无证据 | — |

---

## 八、协作与环境纪律

- 开发服务器由三个 node 进程维持；冻结发生在**浏览器页面内**，不是服务端。
- 浏览器稳定性阶梯：`browser_execute` 超时 ⇒ `browser_open` 真实 URL ⇒
  `browser_reset_session` ⇒ 问用户 ⇒ `Stop-Process -Name electron -Force`。
- 默认推理档位 `low`；**不要在同一会话中途改系统提示/工具/模型**（会破坏缓存命中率）。
- 大输出先落盘再 `read` 切片；`grep` 收敛返回量；单轮自设步数上限，超了就收口汇报。
