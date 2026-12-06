/* ============================================================================
 * 详情悬浮窗固定右下角（FIX8 · 常驻版）
 * ----------------------------------------------------------------------------
 * FIX7 在 Android 14 模拟器通过，但创作者手机 1.0.28 仍无效 ⇒ 本版按「宁可多写、不可漏写」重做：
 *   1) 不设 60s 上限：面板存在期间每 250ms 复写一次，节点移除即停；另加 1s 全局兜底扫描（常驻）。
 *   2) 观察根改为 document.documentElement（subtree），不再依赖 body 是否已存在。
 *   3) CSS 兜底同时覆盖 `#nodeintro` 与 `#uiintro`（若存在）——纯 CSS 不依赖 JS 回调时机。
 *   4) 面板内加**可见版本标记** `v8`（左下角 9px），用来在真机上区分「装的是哪版」。
 *   5) 控制台打印 `[yomi-intro-corner] v8 loaded`，便于 adb logcat / chrome inspect 取证。
 * 只改 id 为 nodeintro / uiintro 的元素，其它 dialog 不碰。
 * ========================================================================== */

const STYLE_ID = "yomi-intro-corner-style";
const VERSION = "fix8";
const GAP = 10;
const MAX_WIDTH = 320;

function viewScale() {
	try {
		const body = document.body;
		if (body && body.offsetWidth > 0) {
			const s = body.getBoundingClientRect().width / body.offsetWidth;
			if (isFinite(s) && s > 0.1 && s < 10) return s;
		}
	} catch (e) {}
	try {
		const z = window.game && window.game.documentZoom;
		if (typeof z === "number" && z > 0) return z;
	} catch (e) {}
	return 1;
}

function installStyle() {
	if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
	const style = document.createElement("style");
	style.id = STYLE_ID;
	style.textContent = `
#nodeintro, #uiintro {
	position: fixed !important;
	left: auto !important;
	top: auto !important;
	right: 10px !important;
	bottom: 10px !important;
	z-index: 21 !important;
}
#nodeintro > .content-container, #uiintro > .content-container {
	overflow-y: auto !important;
	overflow-x: hidden !important;
}
.yomi-corner-badge {
	position: absolute !important;
	left: 6px !important;
	bottom: 2px !important;
	font-size: 9px !important;
	line-height: 1 !important;
	color: rgba(255,255,255,.55) !important;
	pointer-events: none !important;
}
`;
	(document.head || document.documentElement).appendChild(style);
}

function addBadge(el) {
	try {
		if (el.querySelector(".yomi-corner-badge")) return;
		if (getComputedStyle(el).position !== "fixed") return;
		const b = document.createElement("div");
		b.className = "yomi-corner-badge";
		b.textContent = "v8";
		el.appendChild(b);
	} catch (e) {}
}

function apply(el, why) {
	if (!el || el.nodeType !== 1) return;
	if (!el.isConnected) return;
	const scale = viewScale();
	const vw = window.innerWidth || document.documentElement.clientWidth || 0;
	const vh = window.innerHeight || document.documentElement.clientHeight || 0;
	const w = Math.max(120, Math.min(MAX_WIDTH, vw - GAP * 2));
	const h = Math.max(120, Math.min(vh * 0.6, vh - GAP * 2));
	const st = el.style;
	st.setProperty("position", "fixed", "important");
	st.setProperty("left", "auto", "important");
	st.setProperty("top", "auto", "important");
	st.setProperty("right", GAP / scale + "px", "important");
	st.setProperty("bottom", GAP / scale + "px", "important");
	st.setProperty("width", w / scale + "px", "important");
	st.setProperty("max-width", (vw - GAP * 2) / scale + "px", "important");
	st.setProperty("max-height", h / scale + "px", "important");
	st.setProperty("z-index", "21", "important");
	const content = el.querySelector(".content-container");
	if (content) {
		content.style.setProperty("overflow-y", "auto", "important");
		content.style.setProperty("overflow-x", "hidden", "important");
	}
	addBadge(el);
	try {
		const r = el.getBoundingClientRect();
		window.__yomiIntroCorner.last = {
			ts: Date.now(),
			why,
			scale,
			id: el.id,
			cls: el.className,
			inline: el.getAttribute("style"),
			rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
			gaps: { right: vw - r.right, bottom: vh - r.bottom },
			view: { w: vw, h: vh },
		};
	} catch (e) {}
}

const live = new Set();

function watch(el) {
	if (!el || el.nodeType !== 1) return;
	if (!(el.id === "nodeintro" || el.id === "uiintro")) return;
	apply(el, "add");
	if (live.has(el)) return;
	live.add(el);
	const timer = setInterval(() => {
		if (!el.isConnected) {
			clearInterval(timer);
			live.delete(el);
			return;
		}
		apply(el, "keep");
	}, 250);
}

function scan(root) {
	if (!root) return;
	if (root.nodeType === 1) {
		if (root.id === "nodeintro" || root.id === "uiintro") watch(root);
		if (root.querySelectorAll) {
			const list = root.querySelectorAll("#nodeintro, #uiintro");
			for (const el of list) watch(el);
		}
	}
}

function boot() {
	installStyle();
	window.__yomiIntroCorner = window.__yomiIntroCorner || {};
	window.__yomiIntroCorner.version = VERSION;
	window.__yomiIntroCorner.apply = () => scan(document);
	try {
		console.log("[yomi-intro-corner] " + VERSION + " loaded, scale=" + viewScale());
	} catch (e) {}
	scan(document);
	if (typeof MutationObserver === "function") {
		const mo = new MutationObserver(records => {
			for (const rec of records) {
				if (rec.type === "childList") {
					for (const n of rec.addedNodes) if (n.nodeType === 1) scan(n);
				} else if (rec.type === "attributes" && rec.target && (rec.target.id === "nodeintro" || rec.target.id === "uiintro")) {
					watch(rec.target);
				}
			}
		});
		mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "id"] });
	}
	// 常驻兜底：每秒扫一次（成本极低），面板一旦出现即接管
	setInterval(() => scan(document), 1000);
	const backup = () => scan(document);
	document.addEventListener("touchstart", backup, true);
	document.addEventListener("mouseover", backup, true);
	window.addEventListener("resize", backup);
	window.addEventListener("orientationchange", () => setTimeout(backup, 200));
}

if (typeof document !== "undefined") {
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
	else boot();
}
