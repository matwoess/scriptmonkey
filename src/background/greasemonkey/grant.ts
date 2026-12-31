import type { CachedResource, Script, ScriptMeta } from "../../types";
import { USER_SCRIPT_BLOCK_REGEX } from "../../utils/validation";
import { parseResources } from "./resources";
import { createGmRuntime, type GmRuntimeConfig } from "./runtime";

const ALWAYS_AVAILABLE_GRANTS = new Set(["GM_info", "GM.info", "unsafeWindow"]);

const BACKGROUND_MESSAGING_GRANTS = new Set([
	"GM_getValue",
	"GM.getValue",
	"GM_setValue",
	"GM.setValue",
	"GM_deleteValue",
	"GM.deleteValue",
	"GM_listValues",
	"GM.listValues",
	"GM_xmlhttpRequest",
	"GM.xmlHttpRequest",
	"GM.xmlhttpRequest",
	"GM_openInTab",
	"GM.openInTab",
	"GM_registerMenuCommand",
	"GM.registerMenuCommand",
	"GM_unregisterMenuCommand",
	"GM.unregisterMenuCommand",
	"GM_notification",
	"GM.notification",
]);

const LEGACY_GM_PARAMS = [
	"GM_addStyle",
	"GM_log",
	"GM_setClipboard",
	"GM_getValue",
	"GM_setValue",
	"GM_deleteValue",
	"GM_listValues",
	"GM_xmlhttpRequest",
	"GM_openInTab",
	"GM_registerMenuCommand",
	"GM_unregisterMenuCommand",
	"GM_getResourceText",
	"GM_getResourceURL",
	"GM_notification",
] as const;

export interface ResolvedGrants {
	isNone: boolean;
	grants: Set<string>;
	world: "MAIN" | "USER_SCRIPT";
}

export interface WrapUserScriptOptions {
	extensionVersion: string;
	token?: string;
	initialValues?: Record<string, unknown>;
	resources?: Record<string, CachedResource>;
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

/** Returns true if any resolved grant requires messaging with the background service worker. */
export function needsBackgroundMessaging(raw?: string | string[]): boolean {
	const resolved = resolveGrants(raw);
	if (resolved.isNone) {
		return false;
	}
	return Array.from(resolved.grants).some((grant) =>
		BACKGROUND_MESSAGING_GRANTS.has(grant),
	);
}

/** Returns true if the script requests the optional Chrome notifications permission. */
export function needsNotificationsPermission(raw?: string | string[]): boolean {
	return hasAnyGrant(raw, "GM_notification", "GM.notification");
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
	const resources = parseResources(meta.resource);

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
			resources: resources.map((r) => ({ name: r.name, url: r.url })),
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

/**
 * Wraps user script source with an isolated closure exposing only the
 * @grant-permitted GM_* / GM.* APIs plus always-available GM_info / unsafeWindow.
 */
export function wrapUserScript(
	script: Script,
	options: WrapUserScriptOptions,
): string {
	const resolved = resolveGrants(script.meta.grant);
	const gmInfo = buildGmInfo(script, options.extensionVersion);

	if (resolved.isNone || resolved.world === "MAIN") {
		return `(function() {
var __GM_info = ${safeJson(gmInfo)};
var __GM = { info: __GM_info };
(function(GM, GM_info, unsafeWindow) {
${script.source}
}).call(window, __GM, __GM_info, window);
})();`;
	}

	const config: GmRuntimeConfig = {
		scriptId: script.id,
		token: options.token ?? "",
		gmInfo,
		grants: Array.from(resolved.grants),
		initialValues: options.initialValues,
		resources: options.resources,
	};

	const params = ["GM", "GM_info", "unsafeWindow", ...LEGACY_GM_PARAMS].join(
		", ",
	);
	const args = [
		"__rt.GM",
		"__rt.GM_info",
		"window",
		...LEGACY_GM_PARAMS.map((name) => `__rt.${name}`),
	].join(", ");

	return `(function() {
var __rt = (${createGmRuntime.toString()})(${safeJson(config)});
(function(${params}) {
${script.source}
}).call(window, ${args});
})();`;
}
