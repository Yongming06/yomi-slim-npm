// 临时自测（v2：按 emoji 前缀比较，避免把完整标签名当成不匹配）。跑完即删。
const KNOWN_NOISE = ["when parsing die audio", "Cannot find lidian"];
const KNOWN_DIAGNOSTIC = ["[姐头"];
const LOOKS_LIKE_ERROR = /错误|TypeError|ReferenceError|SyntaxError|RangeError|Uncaught|Cannot|Error|is not a function/;
const STACK_FRAME = /^[ \t]+at[ \t]/;
const REAL_ERROR_TYPE = /TypeError|ReferenceError|SyntaxError|RangeError|Uncaught|is not a function|Cannot read|Cannot set/;
function isDiagnosticOnly(text) {
	if (REAL_ERROR_TYPE.test(text)) return false;
	if (text.split("\n").some(l => STACK_FRAME.test(l))) return false;
	return KNOWN_DIAGNOSTIC.some(k => text.includes(k));
}
function isKnownNoise(text) {
	const lines = text.split("\n").filter(l => l.trim());
	if (!lines.length) return true;
	if (isDiagnosticOnly(text)) return true;
	if (KNOWN_NOISE.some(k => text.includes(k))) {
		const foreign = lines.some(l => REAL_ERROR_TYPE.test(l) && !KNOWN_NOISE.some(k => l.includes(k)));
		if (!foreign) return true;
	}
	let bad = 0;
	for (const l of lines) {
		if (!LOOKS_LIKE_ERROR.test(l) && !STACK_FRAME.test(l)) continue;
		if (KNOWN_NOISE.some(k => l.includes(k))) continue;
		if (KNOWN_DIAGNOSTIC.some(k => l.includes(k)) && !REAL_ERROR_TYPE.test(l)) continue;
		bad++;
	}
	return bad === 0;
}
function tagOf(text) {
	if (!text) return "（空）";
	if (KNOWN_NOISE.some(k => text.includes(k))) return "⚠️";
	if (isDiagnosticOnly(text)) return "ℹ️";
	return "❗";
}
const samples = [
	["S1 姐头纯诊断", "【console.error】[姐头] 复制技能已失去（发动并结算后）", true, "ℹ️"],
	["S2 lidian+栈帧", "【console.error】ReferenceError: Cannot find lidian when parsing die audio.\n    at useDefaultInfo (audio.ts:373:25)", true, "⚠️"],
	["S3 TypeError+栈帧", "TypeError: trigger?.startsWith is not a function\n    at addTempSkill (player.js:11980:15)", false, "❗"],
	["X3 诊断+栈帧", "【console.error】[姐头] 判定失败\n    at diag (x.js:1:1)", false, "❗"],
	["X5 CRLF 诊断+栈帧", "[姐头] 诊断\r\n    at x (y.js:2:3)", false, "❗"],
	["X6 诊断+他行真错", "【console.error】[姐头] 诊断\n[其他模块] Cannot read properties of undefined", false, "❗"],
	["X7 纯诊断无栈帧", "[姐头] 诊断失败：foo", true, "ℹ️"],
	["S6 空文本", "", true, "（空）"],
	["B1 注册兜底+异常栈", "[姐头] 注册兜底载体失败： Error: boom\n    at f (a.js:1:1)\n    at g (b.js:2:2)", false, "❗"],
	["B4 行内嵌真错误类型", "[姐头] 读取失败 Cannot read properties of null", false, "❗"],
];
let pass = 0;
for (const [name, text, wantNoise, wantTag] of samples) {
	const gotNoise = isKnownNoise(text);
	const gotTag = tagOf(text);
	const ok = gotNoise === wantNoise && gotTag === wantTag;
	if (ok) pass++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${name}  isKnownNoise=${gotNoise}(期望${wantNoise})  tag=${gotTag}(期望${wantTag})`);
}
console.log(`\n合计 ${pass}/${samples.length} 通过`);
