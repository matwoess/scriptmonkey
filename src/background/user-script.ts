import type { CachedResource, Script, ScriptMeta } from "../types";
import {
	hasAnyGrant,
	needsBackgroundMessaging,
	resolveGrants,
	wrapUserScript,
} from "./greasemonkey/grant";
import {
	ensureScriptToken,
	ensureScriptTokens,
	loadScriptResources,
	loadScripts,
	loadScriptValues,
} from "./storage";

export function canUseUserScripts(): boolean {
	try {
		return Boolean(chrome.userScripts?.register);
	} catch {
		return false;
	}
}

export function getRegisteredMatches(meta: ScriptMeta): string[] {
	const matches: string[] = [];
	const patterns = [...(meta.matches ?? []), ...(meta.include ?? [])];
	let hasNonMatchPattern = false;

	for (const p of patterns) {
		const parsed = p.match(/^(\*|http|https|file|ftp):\/\/([^/]+)(\/.*)$/);
		if (parsed) {
			matches.push(p);
		} else {
			hasNonMatchPattern = true;
		}
	}

	if (hasNonMatchPattern || matches.length === 0) {
		return ["*://*/*"];
	}

	return Array.from(new Set(matches));
}

export async function toRegisteredUserScript(
	script: Script,
	token?: string,
): Promise<chrome.userScripts.RegisteredUserScript> {
	const resolved = resolveGrants(script.meta.grant);
	const extensionVersion = chrome.runtime.getManifest().version;

	let initialValues: Record<string, unknown> | undefined;
	let resources: Record<string, CachedResource> | undefined;
	if (resolved.world === "USER_SCRIPT") {
		if (
			hasAnyGrant(
				script.meta.grant,
				"GM_getValue",
				"GM.getValue",
				"GM_setValue",
				"GM.setValue",
				"GM_deleteValue",
				"GM.deleteValue",
				"GM_listValues",
				"GM.listValues",
			)
		) {
			initialValues = await loadScriptValues(script.id);
		}
		if (
			hasAnyGrant(
				script.meta.grant,
				"GM_getResourceText",
				"GM.getResourceText",
				"GM_getResourceURL",
				"GM.getResourceUrl",
				"GM.getResourceURL",
			)
		) {
			resources = await loadScriptResources(script.id);
		}
	}

	const entry: chrome.userScripts.RegisteredUserScript = {
		id: script.id,
		matches: getRegisteredMatches(script.meta),
		js: [
			{
				code: wrapUserScript(script, {
					extensionVersion,
					token,
					initialValues,
					resources,
				}),
			},
		],
		runAt:
			script.meta["run-at"] === "document-start"
				? "document_start"
				: "document_idle",
		world: resolved.world,
	};

	if (resolved.world === "USER_SCRIPT") {
		entry.worldId = script.id;
	}

	return entry;
}

export async function resetUserScriptWorld(scriptId: string): Promise<void> {
	if (
		!canUseUserScripts() ||
		typeof chrome.userScripts.resetWorldConfiguration !== "function"
	) {
		return;
	}
	await chrome.userScripts.resetWorldConfiguration(scriptId).catch(() => {});
}

async function resetUnusedWorldConfigurations(
	activeWorldIds: Set<string>,
): Promise<void> {
	if (
		typeof chrome.userScripts.getWorldConfigurations !== "function" ||
		typeof chrome.userScripts.resetWorldConfiguration !== "function"
	) {
		return;
	}
	const configs = await chrome.userScripts.getWorldConfigurations();
	for (const cfg of configs) {
		if (!cfg.worldId || !activeWorldIds.has(cfg.worldId)) {
			await chrome.userScripts
				.resetWorldConfiguration(cfg.worldId)
				.catch(() => {});
		}
	}
}

export async function refreshRegisteredUserScript(
	script: Script,
): Promise<void> {
	if (!canUseUserScripts() || !script.enabled) {
		return;
	}
	const token = await ensureScriptToken(script.id);
	const entry = await toRegisteredUserScript(script, token);
	const existing = await chrome.userScripts.getScripts({ ids: [script.id] });
	if (existing.length > 0) {
		await chrome.userScripts.update([entry]);
	} else {
		await chrome.userScripts.register([entry]);
	}
}

export async function syncRegisteredUserScripts(): Promise<boolean> {
	if (!canUseUserScripts()) {
		return false;
	}

	await chrome.userScripts.unregister();

	const scripts = await loadScripts();
	const tokens = await ensureScriptTokens(scripts);
	const enabled = scripts.filter((script) => script.enabled);
	const messagingWorldIds = new Set<string>();

	for (const script of enabled) {
		if (needsBackgroundMessaging(script.meta.grant)) {
			messagingWorldIds.add(script.id);
			if (typeof chrome.userScripts.configureWorld === "function") {
				await chrome.userScripts.configureWorld({
					worldId: script.id,
					messaging: true,
				});
			}
		}
	}

	await resetUnusedWorldConfigurations(messagingWorldIds);

	if (enabled.length) {
		const registered = await Promise.all(
			enabled.map((script) =>
				toRegisteredUserScript(script, tokens[script.id]),
			),
		);
		await chrome.userScripts.register(registered);
	}

	return true;
}
