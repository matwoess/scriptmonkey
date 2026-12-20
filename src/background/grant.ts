import type { Script, ScriptMeta } from "../types";
import { USER_SCRIPT_BLOCK_REGEX } from "../utils/validation";

const ALWAYS_AVAILABLE_GRANTS = new Set(["GM_info", "GM.info", "unsafeWindow"]);

export interface ResolvedGrants {
	isNone: boolean;
	grants: Set<string>;
	world: "MAIN" | "USER_SCRIPT";
}

/** Normalizes legacy string or array @grant metadata into a clean string array. */
export function normalizeGrants(raw?: string | string[]): string[] {
	if (!raw) {
		return [];
	}
	const list = Array.isArray(raw) ? raw : [raw];
	return list.map((item) => item.trim()).filter(Boolean);
}

/**
 * Resolves effective grants following Greasemonkey @grant semantics:
 * - Omitted @grant defaults to "none".
 * - Explicit "@grant none" takes precedence even if combined with other grants.
 * - Any privileged grant switches execution to the isolated USER_SCRIPT world.
 */
export function resolveGrants(raw?: string | string[]): ResolvedGrants {
	const list = normalizeGrants(raw);
	if (list.length === 0 || list.includes("none")) {
		return { isNone: true, grants: new Set(), world: "MAIN" };
	}

	const grants = new Set<string>(list);
	const hasPrivileged = Array.from(grants).some(
		(grant) => !ALWAYS_AVAILABLE_GRANTS.has(grant),
	);

	return {
		isNone: false,
		grants,
		world: hasPrivileged ? "USER_SCRIPT" : "MAIN",
	};
}

/** Checks whether a script's resolved grants include at least one of the given names. */
export function hasAnyGrant(
	raw: string | string[] | undefined,
	...names: string[]
): boolean {
	const resolved = resolveGrants(raw);
	if (resolved.isNone) {
		return false;
	}
	return names.some((name) => resolved.grants.has(name));
}

/** Extracts the raw ==UserScript== metadata block string from script source. */
export function extractMetaBlock(source: string): string {
	const match = source.match(USER_SCRIPT_BLOCK_REGEX);
	return match ? match[0] : "";
}

/** Builds the standard GM_info / GM.info object for a script. */
export function buildGmInfo(
	script: Script,
	extensionVersion: string,
): Record<string, unknown> {
	const meta: ScriptMeta = script.meta;
	const resolved = resolveGrants(meta.grant);

	return {
		script: {
			name: meta.name ?? script.filename,
			namespace: meta.namespace ?? "",
			version: meta.version ?? "",
			description: meta.description ?? "",
			author: meta.author ?? "",
			icon: meta.icon ?? "",
			matches: meta.matches ?? [],
			includes: meta.include ?? [],
			excludes: meta.exclude ?? [],
			grant: resolved.isNone ? ["none"] : Array.from(resolved.grants),
			"run-at": meta["run-at"] ?? "document-idle",
		},
		scriptMetaStr: extractMetaBlock(script.source),
		scriptHandler: "Scriptmonkey",
		version: extensionVersion,
	};
}

function safeJson(value: unknown): string {
	return JSON.stringify(value)
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");
}

/** Wraps user script source with an isolated closure exposing GM_info, GM.info, and unsafeWindow. */
export function buildInjectedCode(
	script: Script,
	extensionVersion: string,
): string {
	const gmInfo = buildGmInfo(script, extensionVersion);

	return `(function() {
var __GM_info = ${safeJson(gmInfo)};
var __GM = { info: __GM_info };
(function(GM, GM_info, unsafeWindow) {
${script.source}
}).call(window, __GM, __GM_info, window);
})();`;
}
