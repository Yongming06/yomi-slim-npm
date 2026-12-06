import { lib, game, get, _status, ui, ai } from "noname";
import { boot } from "@/init/index.js";
import { userAgentLowerCase, device } from "@/util/index.js";
import { loadBuildInfo } from "@/util/meta.js";
import "core-js-bundle";
// 保证打包时存在(importmap)
import "vue/dist/vue.esm-browser.js";

/* ---------- reload 后加载失败恢复（2026-11-19 · lead L2 授权） ----------
 * 事故：自动化跑批每局后 game.reload()；新页 boot() 抛错（e 常为 Event，无 stack）
 *   ⇒ 只剩一行「加载内容失败」，页面停在半截 ⇒ runner 30s 无 START ⇒ stalled ×2 ⇒ fuse。
 * 本段只做两件事，均不改游戏机制：
 *   ① 取证：失败点（含 Event 的 type/target/src/readyState）写 localStorage 环形缓冲，reload 后仍可查；
 *   ② 自愈：仅当「自动化批次进行中」且本标签页尚未重试过 ⇒ 1.5s 后自动 reload 一次；
 *      普通玩家场景行为与旧版逐字一致：只弹窗，不重载。
 */
const YOMI_LF_KEY = "_yomi_loadfail_ring";
function yomiLoadFailRecord(kind) {
	try {
		const ring = JSON.parse(localStorage.getItem(YOMI_LF_KEY) || "[]");
		ring.push(String(kind).slice(0, 400));
		while (ring.length > 8) ring.shift();
		localStorage.setItem(YOMI_LF_KEY, JSON.stringify(ring));
	} catch (e) {}
}
function yomiDescribeError(e) {
	try {
		if (e instanceof Error) return "Error: " + (e.stack || e.message);
		if (e && typeof e === "object" && typeof e.type === "string") {
			const t = e.target;
			const tag = t && t.tagName ? t.tagName : "?";
			const src = t ? t.src || t.href || t.currentSrc || "" : "";
			return "Event type=" + e.type + " target=" + tag + (src ? " src=" + src : "") + (t && t.readyState ? " ready=" + t.readyState : "");
		}
		return String(e);
	} catch (x) {
		return "(无法描述的错误)";
	}
}
function yomiAutoBatchActive() {
	try {
		if (/[?&]yomiAuto=/.test(location.search)) return true;
	} catch (e) {}
	try {
		// 批次状态存在 **sessionStorage**（_yomi_devtools.js:509 loadState / :516 saveState），不是 localStorage；
		// 早期写法误读 localStorage ⇒ 恒 false ⇒ 自动化场景永不重载（2026-11-19 实测 6 分钟零增长的真因）
		const raw = sessionStorage.getItem("_yomi_auto_batch");
		if (raw) {
			const st = JSON.parse(raw);
			if (st && typeof st.total === "number" && typeof st.done === "number" && st.done < st.total) return true;
		}
	} catch (e) {}
	return false;
}

(async () => {
	// 资源加载错误不冒泡，必须捕获阶段听；只记录不拦截（归因用）
	try {
		window.addEventListener("error", ev => {
			const t = ev && ev.target;
			if (t && t !== window && t.tagName) yomiLoadFailRecord("res " + yomiDescribeError(ev));
		}, true);
		window.addEventListener("unhandledrejection", ev => {
			yomiLoadFailRecord("rej " + yomiDescribeError(ev && ev.reason));
		});
	} catch (e) {}
	try {
		lib.device = device;

		// 预加载脚本
		const path = "/preload.js";
		const { default: preload } = await import(/* @vite-ignore */ path).catch(() => {
			// Electron平台
			if (typeof window.require === "function") {
				return import("./init/node.js");
			} else {
				// 仅在“确实是移动端客户端/cordova环境”时才走 cordova 分支；
				// 否则（如 macOS 桌面 Safari/Chrome、普通手机浏览器）应走 browser 分支，避免请求 /cordova.js 并卡死在 deviceready。
				const isCordovaLike = typeof window.cordova !== "undefined" || typeof window.NonameAndroidBridge !== "undefined" || typeof window.noname_shijianInterfaces !== "undefined";

				if (import.meta.env.DEV || typeof lib.device == "undefined" || !isCordovaLike) {
					return import("./init/browser.js");
				} else {
					return import("./init/cordova.js");
				}
			}
		});
		await preload({ lib, game, get, _status, ui, ai });
		lib.buildInfo = await loadBuildInfo(url => lib.init.promises.json(url));

		// GPL确认
		if (!localStorage.getItem("gplv3_noname_alerted")) {
			if (
				confirm(`①无名杀是一款基于GPLv3协议的开源软件
你可以在遵守GPLv3协议的基础上任意使用，修改并转发《无名杀》，以及所有基于《无名杀》开发的扩展
点击“确定”即代表您认可并接受GPLv3协议↓️
https://www.gnu.org/licenses/gpl-3.0.html
②无名杀官方发布地址仅有GitHub仓库
其他所有的所谓“无名杀”社群（包括但不限于绝大多数“官方”QQ群、QQ频道等）均为玩家自发组织，与无名杀官方无关`)
			) {
				localStorage.setItem("gplv3_noname_alerted", String(true));
			} else {
				game.exit();
				return;
			}
		}

		await boot();
		try { sessionStorage.removeItem("_yomi_boot_retries"); } catch (e) {}
	} catch (e) {
		console.error(e);
		alert(`《无名杀》加载内容失败
浏览器UA信息: 
${userAgentLowerCase}
错误信息: 
${e instanceof Error ? e.stack : String(e)}
若您不理解该信息，请依次检查：
1. 游戏文件是否完整（重新下载完整包）
2. 客户端是否需要更新
3. 浏览器是否需要更新
4. 若您直接打开index.html进行游戏，请改为运行文件夹内的noname-server.exe
5. 若以上步骤均无法解决问题，请及时向开发组反馈`);
		// ---- reload 后驱动链恢复（2026-11-19 · lead L2 授权）----
		yomiLoadFailRecord("boot " + yomiDescribeError(e));
		try {
			const auto = yomiAutoBatchActive();
			const triedKey = "_yomi_boot_retries";
			const tries = parseInt(sessionStorage.getItem(triedKey) || "0", 10) || 0;
			// 上限 3 次：既避免「reload 本身诱发失败」时无限重载，又不会因一次偶发失败就永久放弃恢复
			console.error("[yomi] 加载失败 auto=" + auto + " 已重试=" + tries + "/3 原因=" + yomiDescribeError(e));
			if (auto && tries < 3) {
				sessionStorage.setItem(triedKey, String(tries + 1));
				setTimeout(() => location.reload(), 1500);
			}
		} catch (x) {}
	}
})();
