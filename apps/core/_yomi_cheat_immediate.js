/* ============================================================================
 * 【仅本地开发】调试面板「控制 → 作」立即模式（出牌阶段可用）
 * ----------------------------------------------------------------------------
 * 问题（证据：_work/evidence/DEBUGPANEL-20261205/REPORT.md §2.5 / §3-B / §4）：
 *   出牌阶段等待选牌时（_status.event = chooseToUse、_status.paused = true），
 *   面板原 handler 调 target.damage()/recover()/draw()/discard() 等，
 *   这些方法只是把事件排进当前 choose 的 next，主循环不推进
 *   ⇒ 点「作」当场无变化，之后一次性爆发。
 *   forResult() 只是 await（noname/library/element/gameEvent.ts:131-134）；
 *   changeHp()/damage() 也建事件（player.js:8900-8970、9186-9196）⇒ 无法绕过。
 *
 * 方案：document 捕获阶段监听「作」按钮的 click：
 *   · _status.paused 为真 ⇒ 不建事件，直接写调试状态：
 *       hp（clamp 0..maxHp）+ player.update()（player.js:4601-4619）
 *       player.directgain(cards)（player.js:8412）
 *       横置：classList linked/linked2（按 get.is.linked2 选，同 player.js:10762-10775）
 *             + ui.updatej/ui.updatem（同 content.ts:13113-13128 的 link content）
 *       翻面：classList turnedover（同 content.ts:13110）
 *       弃牌：card.delete()（init/polyfill.ts:76-98，立即加 removing）
 *       复活：player.revive(maxHp)（player.js:9427，同步：清 dead/回 players/座位链）
 *       换人：game.swapPlayer(t)（game/index.js:7641，同步：视角/手牌容器切换）
 *   · 致命伤害（hp - num <= 0）：hp 写 0 + update()，随后 t.dying() 建事件；
 *     用新 Deferred 暂接 pauseManager.pause（当前 choose 的 pause 存起来），
 *     closeCheatMenu() 清理菜单态（menupaused/touchinfohidden/pressdown2/pause2），
 *     start() 让 dying 立刻求桃；结算后恢复原 pause 并 game.check() 重算手牌可选态
 *     ⇒ 当前出牌阶段保留，可继续出牌。pause swap 失败时 game.resume() 兜底（结束当前选牌）并明示。
 *     若 t.dying() 返回空（nodying/已濒死等），退回原事件链排队并提示。
 *   · _status.paused 为假 ⇒ 直接 return，交回引擎原 handler（事件链不变）
 *   复活/换人/横置/翻面 均已实现，不再提示“不支持”。
 *   选中动作/数字后按钮加蓝光（仅 .menu-cheat 行，不影响 row3 .glow）。
 *
 * 边界（调试面板可接受）：非致命伤害/回复绕过触发、濒死、胜负判定；HP 自行 clamp。
 * 只在本机开发服（127.0.0.1 / localhost）安装；其它域名零动作（防误进生产）。
 * 诊断：window.__yomiCheatImmediate.last 记录最近一次接管/放行读数，供取证脚本读取。
 * ========================================================================== */

import { _status, game, get, lib, ui } from "noname";

// FIX6：手机端（Capacitor https://localhost）与 file:// 也要装；本地开发服只有这三种 hostname。
const DEV_HOST = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname) || location.hostname === "";
const NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };
const ACTIONS = ["伤害", "回复", "摸牌", "弃牌", "横置", "翻面", "复活", "换人"];

function logImmediate(...args) {
	try {
		game.log(...args);
	} catch (e) {
		console.log("[yomi-cheat-immediate]", ...args);
	}
}

function notify(msg, ...args) {
	try {
		if (ui.create && typeof ui.create.toast === "function") ui.create.toast(msg);
		else if (typeof ui.toast === "function") ui.toast(msg);
	} catch (e) {
		console.log("[yomi-cheat-immediate] toast failed", e);
	}
	logImmediate(msg, ...args);
}

/** 选中态蓝光：只作用于控制页的动作行/数字行（.menu-cheat），不碰 row3 的 .glow/checkCheat。 */
function injectStyle() {
	if (document.getElementById("yomi-cheat-immediate-style")) return;
	const style = document.createElement("style");
	style.id = "yomi-cheat-immediate-style";
	style.textContent = `.menu-cheat .menubutton.selectedx {
	box-shadow: 0 0 8px #4af, 0 0 2px #4af inset !important;
	outline: 1px solid #4af !important;
}
.menu-cheat .menubutton.selectedx:hover {
	box-shadow: 0 0 10px #6cf, 0 0 3px #6cf inset !important;
}`;
	document.head.appendChild(style);
}

/** 关闭控制菜单（强制濒死时让求桃提示不被菜单挡住）。 */
function closeCheatMenu() {
	try {
		const mc = document.querySelector(".menu-container");
		if (mc) mc.classList.add("hidden");
		game.resume2();
		if (typeof game.onresume2 === "function") game.onresume2();
		if (ui.arena) ui.arena.classList.remove("menupaused");
		if (ui.historybar) ui.historybar.classList.remove("menupaused");
		if (ui.window) ui.window.classList.remove("touchinfohidden");
		if (ui.config2) ui.config2.classList.remove("pressdown2");
		if (ui.arena && typeof ui.refresh === "function") ui.refresh(ui.arena);
	} catch (e) {
		console.log("[yomi-cheat-immediate] close menu failed", e);
	}
}

/**
 * 定位「控制」页（其它 .menu-sym 页也会存在，otherMenu.js:315/487/774）。
 * .menu-cheat 只有控制页使用（otherMenu.js:318/353）；动作行里的按钮文本可唯一定位。
 */
function findCheatPage() {
	const rows = Array.from(document.querySelectorAll(".menu-cheat"));
	const row1 = rows.find(row => Array.from(row.children).some(btn => ACTIONS.includes(btn.textContent.trim())));
	if (!row1) return null;
	const page = row1.parentElement;
	if (!page) return null;
	const row2 = Array.from(page.children).find(el => el !== row1 && el.classList && el.classList.contains("menu-cheat"));
	const row3 = page.querySelector(".menu-buttons.commandbutton");
	return { page, row1, row2, row3 };
}

/** 按引擎 content.ts:13113-13128 的 link 语义切换横置：按 get.is.linked2 选类名，清干净另一个，刷新 UI。 */
function toggleLink(t) {
	const wasLinked = t.isLinked();
	const cls = get.is.linked2(t) ? "linked2" : "linked";
	t.classList.remove("linked", "linked2");
	if (!wasLinked) t.classList.add(cls);
	t.update();
	if (typeof ui.updatej === "function") ui.updatej(t);
	if (typeof ui.updatem === "function") ui.updatem(t);
	return { wasLinked, cls };
}

/** 控制菜单是否真的可见（closeCheatMenu 会加 .hidden；不可见的行 offsetParent 为 null）。 */
function isCheatMenuOpen() {
	const rows = document.querySelectorAll(".menu-cheat");
	for (const row of rows) {
		if (row.offsetParent !== null) return true;
	}
	return false;
}

/** 在局：有角色且未结束。 */
function isInGame() {
	try {
		// game.over 是沙盒代理上的函数（security.js:646），不是布尔值；真正结束标志是 _status.over（game/index.js:3539/6581）
		return Boolean(game && game.players && game.players.length > 0 && !_status.over);
	} catch (e) {
		return false;
	}
}

function resolveButton(e) {
	let node = e.target;
	if (!node && e.changedTouches && e.changedTouches[0]) {
		// touchend 的 target 有时是 touchstart 的元素；按触点再取一次
		const t = e.changedTouches[0];
		node = document.elementFromPoint(t.clientX, t.clientY);
	}
	if (!node || !node.closest) return null;
	return node.closest(".menubutton.round.highlight");
}

// 同一次点按会被 pointerup / touchend / click 重复投递：首次接管后 350ms 内的重复直接吞掉
let lastTakeoverTs = 0;

function handleActivate(e, via) {
	const btn = resolveButton(e);
	if (!btn || btn.textContent.trim() !== "作") return;

	const menuOpen = isCheatMenuOpen();
	const inGame = isInGame();

	if (menuOpen && inGame) {
		const now = Date.now();
		if (now - lastTakeoverTs < 350) {
			// 同一按的后续事件：不再执行，也不再交给引擎
			if (e.cancelable) e.preventDefault();
			e.stopImmediatePropagation();
			if (window.__yomiCheatImmediate) {
				window.__yomiCheatImmediate.last = { mode: "dedupe", via, paused: _status.paused, ts: now };
			}
			return;
		}
		lastTakeoverTs = now;
	} else {
		// 菜单没开 / 不在局：交回引擎原 handler（关键：不 stopPropagation）
		if (window.__yomiCheatImmediate) {
			window.__yomiCheatImmediate.last = { mode: "delegate", via, menuOpen, inGame, paused: _status.paused, ts: Date.now() };
		}
		return;
	}

	const page = findCheatPage();
	const actBtn = page && page.row1.querySelector(".selectedx");
	const numBtn = page && page.row2 && page.row2.querySelector(".selectedx");
	const act = actBtn ? actBtn.textContent.trim() : "";
	const num = numBtn ? NUM[numBtn.textContent.trim()] || 1 : 1;
	const targets = page && page.row3 ? Array.from(page.row3.querySelectorAll(".glow")).map(b => b.link).filter(Boolean) : [];

	// 接管本次点击：阻止引擎原 handler（它会把事件排进 choose 的 next）
	e.stopImmediatePropagation();
	e.preventDefault();
	if (!act || !targets.length) {
		notify("【立即】请先选动作/数字/角色");
		return;
	}

	let detail = "";
	const fatalForced = [];
	const fatalQueued = [];
	let fatalPhaseLost = false;
	for (const t of targets) {
		if (act === "伤害") {
			const before = t.hp;
			if (before - num <= 0) {
				// 致命：hp 写 0 让界面立刻可见；用 pause 替换跑 dying，保留当前 chooseToUse
				t.hp = 0;
				t.update();
				const evt = t.dying();
				if (evt) {
					const pm = _status.pauseManager;
					// FIX6：菜单打开即接管，此时可能根本没有待求的 pause（非 paused 态）
					const savedPause = pm && pm.pause;
					let swapped = false;
					if (savedPause) {
						try {
							// 用新 Deferred 承接 dying 自己的 pause；当前 choose 的 pause 留在 savedPause，
							// dying 结算后恢复 → 不结束当前出牌阶段。
							pm.pause = new savedPause.constructor();
							swapped = true;
						} catch (e) {
							console.log("[yomi-cheat-immediate] pause swap failed", e);
						}
					}
					if (savedPause && !swapped) {
						// 兜底：仍沿用旧行为（会结束当前 choose）
						try {
							game.resume();
						} catch (e) {}
						fatalPhaseLost = true;
					}
					closeCheatMenu();
					// dying 已手动 start，从当前 choose 的 next 移除，避免后续重复处理
					try {
						const parent = _status.event;
						if (parent && parent.next) parent.next.remove(evt);
					} catch (e) {}
					const restorePause = () => {
						if (swapped) {
							try {
								pm.pause = savedPause;
							} catch (e) {}
							try {
								// 恢复 choose 后重算手牌可选中态（否则卡片没有 selectable，手牌操作看似失效）
								if (_status.event && _status.event.name === "chooseToUse") {
									game.uncheck();
									game.check();
								}
							} catch (e) {}
						}
					};
					setTimeout(() => {
						try {
							const p = evt.start();
							if (p && typeof p.then === "function") {
								p.then(restorePause, err => {
									restorePause();
									logImmediate("【立即】强制濒死失败：" + err);
								});
							} else restorePause();
						} catch (err) {
							restorePause();
							logImmediate("【立即】强制濒死启动失败：" + err);
						}
					}, 0);
					fatalForced.push(t);
					detail = "HP " + before + "→0，强制濒死" + (swapped ? "（保留出牌阶段）" : "（swap失败，结束选牌）");
				} else {
					// nodying/已濒死等：无法强制，退回原事件链排队
					t.damage(num, "nosource");
					fatalQueued.push(t);
					detail = "致命→原事件链（待结算）";
				}
				continue;
			}
			t.hp = Math.max(0, Math.min(t.maxHp, before - num));
			t.update();
			detail = "HP " + before + "→" + t.hp;
		} else if (act === "回复") {
			const before = t.hp;
			t.hp = Math.max(0, Math.min(t.maxHp, before + num));
			t.update();
			detail = "HP " + before + "→" + t.hp;
		} else if (act === "摸牌") {
			const pile = Array.isArray(lib.inpile) && lib.inpile.length ? lib.inpile : ["sha"];
			const cards = [];
			for (let i = 0; i < num; i++) {
				const suit = ["spade", "heart", "club", "diamond"].randomGet();
				cards.push(game.createCard(pile.randomGet(), suit, 1 + Math.floor(Math.random() * 13)));
			}
			t.directgain(cards);
			detail = "摸 " + cards.length + " 张";
		} else if (act === "弃牌") {
			const cards = t.getCards("he").randomGets(num);
			cards.forEach(card => card.delete());
			t.update();
			detail = "弃 " + cards.length + " 张";
		} else if (act === "横置") {
			const { wasLinked, cls } = toggleLink(t);
			detail = (wasLinked ? "解除连环" : "被连环") + "（" + cls + "）";
		} else if (act === "翻面") {
			// 与 turnOver 的 content 同源（content.ts:13110）
			t.classList.toggle("turnedover");
			t.update();
			detail = t.isTurnedOver() ? "翻面" : "翻回";
		} else if (act === "复活") {
			if (!t.isDead() && !game.dead.includes(t)) {
				detail = "跳过（未死亡）：" + t.name;
				continue;
			}
			// player.revive（player.js:9427）本身同步：清 dead class、回 game.players、接座位链、update
			t.revive(t.maxHp);
			detail = "复活 " + t.name + " HP " + t.hp + "/" + t.maxHp;
		} else if (act === "换人") {
			if (t === game.me || t.isDead()) {
				detail = "跳过（" + (t === game.me ? "当前视角" : "已死亡") + "）：" + t.name;
				continue;
			}
			// game.swapPlayer（game/index.js:7641）同步：换 game.me / 手牌容器 / 座位偏移
			game.swapPlayer(t);
			detail = "视角 → " + t.name;
		}
	}

	if (fatalForced.length) {
		notify(fatalPhaseLost ? "【立即】致命：已强制进入濒死（swap失败，当前选牌结束）" : "【立即】致命：已强制进入濒死/求桃（当前出牌阶段已保留）");
		logImmediate("【立即】强制濒死目标：", ...fatalForced);
	}
	if (fatalQueued.length) {
		notify("【立即】致命伤害改走原事件链：当前选牌结束后结算濒死/求桃");
		logImmediate("【立即】致命伤害目标：", ...fatalQueued);
	}
	logImmediate("【立即】", ...targets, " " + act + " " + num + "（" + detail + "）");
	if (window.__yomiCheatImmediate) {
		window.__yomiCheatImmediate.last = {
			mode: "immediate",
			via,
			act,
			num,
			targets: targets.map(t => t.name),
			detail,
			fatal: fatalForced.length > 0 || fatalQueued.length > 0,
			forced: fatalForced.length > 0,
			phaseLost: fatalPhaseLost,
			paused: _status.paused,
			event: _status.event && _status.event.name,
			ts: Date.now(),
		};
	}
}

if (DEV_HOST) {
	window.__yomiCheatImmediate = { version: "2026-12-05-fix6", last: null };
	injectStyle();
	// pointerup 覆盖手机（Capacitor/Android WebView），touchend 覆盖老 touch 事件链，click 兜底桌面
	document.addEventListener("pointerup", e => handleActivate(e, "pointerup"), true);
	document.addEventListener("touchend", e => handleActivate(e, "touchend"), { capture: true, passive: false });
	document.addEventListener("click", e => handleActivate(e, "click"), true);
	console.log("[yomi-cheat-immediate] 已安装：pointerup/touchend/click 捕获「作」，菜单打开且在局即直写（不再依赖 _status.paused）");
} else {
	console.log("[yomi-cheat-immediate] 非本机开发服，未安装：" + location.hostname);
}
