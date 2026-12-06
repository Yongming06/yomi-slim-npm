#!/usr/bin/env node
import minimist from "minimist";
import { defaultConfig, default as createApp } from "./index";

// 解析命令行参数
// 示例: -s --maxAge 100
createApp(
	minimist(process.argv.slice(2), {
		// 只把真正的开关当布尔：`boolean: true` 会让 `--host 0.0.0.0` 被解析成 host: true
		// （值丢到位置参数里）→ Fastify 报 ERR_INVALID_ARG_TYPE
		boolean: ["server", "debug"],
		alias: { server: "s" },
		default: defaultConfig,
	}) as any
);
