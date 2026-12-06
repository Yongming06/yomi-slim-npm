# 自制卡「目标」填写规范（V0.13.3 定稿）

> 适用范围：`apps/core/card/yomi_pack_*.js` 全部自制卡。
> 起因：2026-10-18 猎马风暴 / 换马风波 / 限一锁鸟 改为「全体角色逐个结算」后，
> 发现目标写法五花八门、互相矛盾，容易埋坑。本文档统一口径。
>
> **所有引擎行为结论均已核实到 file:line，不是推测。**

---

## 一、先搞清楚：五种目标形态

| 形态 | 写法 | 弹选目标窗？ | 能被【无懈可击】逐个抵消？ | 适用场景 |
|---|---|---|---|---|
| **① 全体逐个** | `selectTarget: -1` + `filterTarget` + **不写** `multitarget` | 否 | ✅ **能** | 效果作用于全场、且希望被逐个无懈 |
| **② 全体整体** | `selectTarget: -1` + `multitarget: true` | 否 | ❌ 不能（只能整张无效） | 必须一次性看到全部目标才能算（极少） |
| **③ 单体** | `selectTarget: 1` + `filterTarget` | 是 | ✅ 能 | 指定一名角色 |
| **④ 只对自己** | `toself: true` + `selectTarget: 1` + `filterTarget: t => t === player` | 否（只有一个可选） | 无目标可无懈 | 效果只作用于使用者 |
| **⑤ 无目标** | `notarget: true` | 否 | 整张牌可被无懈 | 效果不针对任何角色（如纯自我标记） |

---

## 二、逐形态写法模板（可直接抄）

### ① 全体逐个（推荐用于"全场作用 + 希望逐个无懈"）

```js
yomi_xxx: {
    type: "trick",
    enable: true,
    selectTarget: -1,
    filterTarget(card, player, target) {
        return target && target.isAlive;
    },
    async content(event, trigger, player) {
        // ⚠️ content 会被**逐目标各跑一次**，只处理 event.target
        const target = event.target;
        if (!target || !target.isAlive) {
            return;
        }
        // …只作用于 target 的效果…
    },
}
```

**为什么这样就支持逐个无懈**（机制链）：
- 牌定义**不写** `multitarget` ⇒ 引擎按 `targets[num]` 逐个建事件、各跑一次 `content`，
  并设 `next.target = targets[num]`（`content.ts:10298-10360` step 12）。
- 被无懈的目标进 `event.excluded`，走 `useCardToExcluded` + `emptyEvent` 分支
  （`content.ts:10332`），**根本不执行 content** ⇒ 该目标不受影响。
- 无懈的写入点是 `standard.js:4034` `trigger.getParent()?.excluded.addArray(...)`。

**✅ 现有合规卡**：猎马风暴、换马风波、限一锁鸟、桃园结义（改）。

---

### ② 全体整体（`multitarget: true`，慎用）

```js
multitarget: true, // content 只跑一次，用 event.targets 拿全部目标（content.ts:10401）
async content(event, trigger, player) {
    const all = event.targets.slice();  // ← 这是唯一拿到全部目标的方式
    for (const target of all) { /* … */ }
}
```

**代价**：整张牌是一个结算单位，【无懈可击】只能把它整个抵消，**无法只救其中一个人**。

**⚠️ 曾经踩过的坑**：桃园结义（改）原本用这个写法，导致无法逐个无懈，已于 V0.13.3 改为形态①。

**使用前必须回答**：这个效果真的需要"一次性看到全部目标"吗？如果不需要，一律用形态①。

---

### ③ 单体

```js
selectTarget: 1,
filterTarget: lib.filter.notMe,          // 不能选自己
// 或带范围限制：
filterTarget(card, player, target) {
    return target !== player && player.inRange(target);
},
```

**✅ 现有合规卡**：彗星、狂战士之魂、风隐、蝙蝠、魔能爆、手牌抹杀、鸣沙陷阱、泥浆铠甲、当头棒喝、火攻（改）、火云车。

---

### ④ 只对自己（**本项目统一写法**）

```js
toself: true,
selectTarget: 1,
filterTarget(card, player, target) {
    return target === player;
},
```

**为什么不用 `selectTarget: -1` + `filterTarget: t === player`**：
功能等价，但 `-1` 是「全体」语义，会让引擎**弹出选目标窗**（只有一个可选），
而且容易被后续维护者误读成多目标牌（影响无懈与 AI 判定）。
V0.13.3 已把还魂仙药、欢愉＊笑点、奥秘、应对 从这种写法统一改成本写法。

**为什么不用 `notarget: true`**：
`notarget` 的语义是"这张牌没有目标"，会**关掉目标相关的一切机制**；
而"只对自己"在规则上是"有目标、目标是自己"。两者在无懈与 AI 上表现不同。

**⚠️ 致命陷阱**：**既不给目标、也不给 `notarget`** ⇒ 引擎会在
`content.ts:10329` `if (targets.length == 0 && !info.notarget) return;` 处直接跳过，
整张牌"点了没反应"。这是本项目历史上多次踩的坑（守护者的力量曾因此完全无效果）。

**✅ 现有合规卡**：还魂仙药、欢愉＊笑点、折射、守护者的力量、热身、奥秘、应对、贪婪、生日蛋糕、三军听令，自刎归天!、曹氏兵法：战无不胜。

---

### ⑤ 无目标（`notarget: true`）

```js
notarget: true,
```

**只在"效果确实不针对任何角色"时使用**。例如：
- 灰流丽之笑：作用于"那个效果"，不是角色
- 笑面虎：对"正在发生的某次用牌"追加结算
- 这就不奇怪了：纯自我状态

**判定口诀**：效果句子里如果出现"对……使用"，就不该是 `notarget`。

---

## 三、装备牌：不要写任何目标字段

```js
yomi_xxx: {
    type: "equip",
    subtype: "equip1",   // 武器
    // ❌ 不要写 selectTarget / filterTarget / notarget
}
```

装备牌的"目标"由引擎按装备槽语义处理（使用者自己 + 槽位）。
**装备牌永远不会被【无懈可击】响应**，写目标字段是多余的，且容易误导。

**✅ 现有装备牌**：索瑞森大帝之锤、埃辛诺斯壁垒、恐惧战马、世界之树的嫩枝、
曹氏兵法：倾城而出、曹氏兵法：事不过三、隼鳞、光刃、不是我害了你，是这个乱世害了你呀!。

> 📌 2026-10-18 曾误报"隼鳞/光刃/倾城而出 需要改目标"，实际它们**本来就是装备牌**，
> 无需任何改动。教训：**改目标前先确认 `type`**。

### 例外（创作者 2026-10-26 确认，登记在案）

`yomi_caoshibingfa_zhanwubusheng`（曹氏兵法：战无不胜）是**唯一**写目标字段的装备牌：

```js
yomi_caoshibingfa_zhanwubusheng: {
    type: "equip",
    subtype: "equip5",
    enable: true,
    selectTarget: 1,          // 可指定任意一名角色（含自己）作为「宝物区」的承接者
    filterTarget: () => true,
    skills: ["yomi_caoshibingfa_zhanwubusheng_skill"],
    async content(event, trigger, player) { /* 置入 target 的宝物区 */ },
}
```

原因：卡面要求「**将本牌置入一名角色的宝物区**」，目标不是装备者自己 —— 属设计例外，
**不要**按本节的"装备牌不写目标字段"去删它。审查脚本 `tools/check_cards.mjs` 已把它列入白名单。

---

## 四、观察器触发牌（`enable: false`）的目标怎么写

这类牌不能被玩家主动使用，由观察器技能 `player.useCard()` 拉起。
**仍然需要写目标字段**，因为 `enable: false` 只关掉"出牌阶段可用"，不关掉结算时的目标检查。

```js
enable: false,       // 不能主动使用
toself: true,
selectTarget: 1,
filterTarget: (card, player, target) => target === player,
```

---

## 五、`wuxieable` 字段说明

| 值 | 含义 |
|---|---|
| 不写 | 默认允许无懈（引擎按牌类型判断） |
| `true` | 强制允许无懈 |
| `false` | **永远不弹无懈**（`standard.js:4239` 直接跳过） |

**⚠️ 如果你想让一张牌"能被逐个目标无懈"，`wuxieable` 绝不能是 `false`。**
桃园结义（改）原本就是 `wuxieable: false`，改逐个结算时必须一并去掉。

---

### 6.0 引擎**没有**「事后追加目标」的原生机制（2026-10-26 登记）

`yomi_buqiguaile`（这就不奇怪了）的六选一里有一项设计是「额外指定一名目标」——
本项**明确不实现**：引擎的 `event.targets` 在 `useCard` 结算前定稿，
`filterTarget`/`selectTarget` 只在选目标阶段生效，结算中没有任何受支持的接口能追加目标
（`content.ts:10298-10360` 的逐目标循环按定稿的 `targets[num]` 建事件）。
硬改只能靠自造 `useCard` 重放，会破坏「无懈逐个抵消」的语义 ⇒ 值为负，故不做。
若将来真要实现，需要先和创作者对齐这条口径。

---

## 六、多目标牌的"选人交互"怎么写

形态①（逐个结算）下，**每个目标都会各跑一次 content**，所以任何"一次性选若干人"的交互
都会被弹 N 次。正确做法：把交互放到 `contentBefore`（它只在逐目标循环**之前**跑一次，
`content.ts:10254-10260`），结果存到使用者身上供各目标读取。

```js
async contentBefore(event, trigger, player) {
    const all = (event.targets || []).slice();
    const result = await player.chooseTarget({ /* … */ }).forResult();
    // ⚠️ 不能用 event.parent 传值：各目标的 content 跑在
    //    game.createEvent(event.card.name) 创建的独立事件里（content.ts:10344），没有 parent 指向 useCard
    player.storage.xxx_chosen = result.bool ? result.targets || [] : [];
},
async content(event, trigger, player) {
    const chosen = player.storage.xxx_chosen || [];
    // …用 chosen…
    // ⚠️ 只能最后一个目标结算完才清空，否则第二个目标起读不到名单
    const all = event.targets || [];
    if (all[all.length - 1] === event.target) {
        delete player.storage.xxx_chosen;
    }
},
```

**✅ 现有实现**：桃园结义（改）。

---

## 七、提交前自查清单

写/改一张牌的目标时，逐条打勾：

- [ ] 确认了 `type`：是 `equip` 吗？→ **装备牌不写目标字段**，到此为止
- [ ] 效果是针对"角色"还是"效果/状态"？→ 角色用 ①②③④，效果/状态用 ⑤
- [ ] 如果需要**逐个目标无懈** → 必须是形态①（`-1` 且**不写** `multitarget`）
- [ ] 如果写了 `multitarget: true` → 能不能说清"为什么必须一次性看到全部目标"？
- [ ] 如果是"只对自己" → 用 `toself` + `selectTarget: 1` + `t === player`
- [ ] 检查有没有"既不给目标、也不给 `notarget`"的空档（会静默失效）
- [ ] `wuxieable` 是不是 `false`？如果是，确认"这张牌本来就该完全不可无懈"
- [ ] 多目标牌里有"选人"交互 → 交互放进 `contentBefore`，别放 `content`
- [ ] `content` 里用的是 `event.target`（不是 `event.targets`），除非是 `multitarget`
- [ ] `node --check` 通过（五包全跑）

---

## 八、快速对照：现有全部卡牌的目标形态

| 形态 | 卡牌 |
|---|---|
| ① 全体逐个 | 猎马风暴 · 换马风波 · 限一锁鸟 · 桃园结义（改） |
| ② 全体整体 | （V0.13.3 后**已无**） |
| ③ 单体 | 彗星 · 狂战士之魂 · 风隐 · 蝙蝠 · 魔能爆 · 手牌抹杀 · 鸣沙陷阱 · 泥浆铠甲 · 当头棒喝 · 火攻（改） · 火云车 |
| ④ 只对自己 | 还魂仙药 · 欢愉＊笑点 · 折射 · 守护者的力量 · 热身 · 奥秘 · 应对 · 贪婪 · 命苦啊 · 后发制人 · 吓退 · 泡沫幻影 · 冰雹 · 等价交换 · 暗突袭（弃1张） · 暗突袭（弃2张） · 三军听令，自刎归天! · 曹氏兵法：战无不胜 |
| ⑤ 无目标 | 灰流丽之笑 · 一对笑面虎，两头乌角鲨。 · 这就不奇怪了 |
| 装备牌（无目标） | 索瑞森大帝之锤 · 埃辛诺斯壁垒 · 恐惧战马 · 世界之树的嫩枝 · 曹氏兵法：倾城而出 · 曹氏兵法：事不过三 · 隼鳞 · 光刃 · 不是我害了你，是这个乱世害了你呀! |
| 观察器触发（`enable: false`） | 伪造账单 · 接着奏乐接着舞 · 生日蛋糕 · 命苦啊 · 后发制人 · 吓退 · 泡沫幻影 · 冰雹 · 等价交换 · 暗突袭（弃1张） · 暗突袭（弃2张） |

> 📌 **`enable: false` 与「只对自己」并不冲突**：前者管"能不能主动打出"，
> 后者管"结算时目标是谁"。奥秘 / 应对系列既是 `enable: false`（只能暗置），
> 又是「只对自己」（目标恒为持有者）。两栏重叠是正常的。

---

## 九、引擎依据索引（改之前先读这几处）

| 结论 | 文件:行 |
|---|---|
| 零目标且无 `notarget` ⇒ 跳过整张牌结算 | `content.ts:10329` |
| 非 multitarget ⇒ 逐目标逐个建事件、`next.target = targets[num]` | `content.ts:10298-10360` |
| 被无懈目标走 `useCardToExcluded`，不执行 content | `content.ts:10332` |
| `contentBefore` 在逐目标循环之前跑一次 | `content.ts:10254-10260` |
| 各目标 content 的宿主事件用 `game.createEvent(event.card.name)` 创建（无 parent） | `content.ts:10344` |
| `multitarget` 为真 ⇒ content 只跑一次 | `content.ts:10401` |
| `wuxieable === false` ⇒ 直接不弹无懈 | `standard.js:4239` |
| 无懈写入 `excluded` | `standard.js:4034` |
| `lose` 静默剔除不在自己 `hejsx` 里的牌 | `player.js:8842-8849` |
