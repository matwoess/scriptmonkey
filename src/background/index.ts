import type {
	ExtensionMessage,
	Script,
	ScriptMeta,
	UpdateInfo,
} from "../types";
import { scriptMatchesUrl } from "../utils/matching";
import { validateScriptFile } from "../utils/validation";
import {
	hasAnyGrant,
	needsBackgroundMessaging,
	resolveGrants,
	wrapUserScript,
} from "./grant";
import {
	enqueueValueWrite,
	ensureScriptToken,
	ensureScriptTokens,
	getScriptToken,
	loadScripts,
	loadScriptValues,
	removeScriptValues,
	saveScripts,
	saveScriptValues,
} from "./storage";
import {
	compareVersions,
	getMatchingScripts,
	getUpdateUrl,
	parseMetadata,
	resolveScriptIcon,
} from "./utils";

const UNINSTALL_URL_BASE = "https://matwoess.github.io/scriptmonkey/uninstall";

function setUninstallUrl(): void {
	const version = chrome.runtime.getManifest().version;
	chrome.runtime
		.setUninstallURL(`${UNINSTALL_URL_BASE}?v=${encodeURIComponent(version)}`)
		.catch(() => {});
}

function canUseUserScripts(): boolean {
	try {
		return Boolean(chrome.userScripts?.register);
	} catch {
		return false;
	}
}

async function fetchScriptUpdate(script: Script): Promise<{
	canUpdate: boolean;
	source?: string;
	meta?: ScriptMeta;
	hasUpdate?: boolean;
}> {
	const url = getUpdateUrl(script);
	if (!url) {
		return { canUpdate: false };
	}

	const response = await fetch(url, { cache: "no-store" });
	if (!response.ok) {
		throw new Error(`Update check failed (${String(response.status)}).`);
	}

	const source = await response.text();
	const meta = parseMetadata(source);
	return {
		canUpdate: true,
		source,
		meta,
		hasUpdate: compareVersions(meta.version, script.meta.version) > 0,
	};
}

function getRegisteredMatches(meta: ScriptMeta): string[] {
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

async function toRegisteredScript(
	script: Script,
	token?: string,
): Promise<chrome.userScripts.RegisteredUserScript> {
	const resolved = resolveGrants(script.meta.grant);
	const extensionVersion = chrome.runtime.getManifest().version;

	let initialValues: Record<string, unknown> | undefined;
	if (
		resolved.world === "USER_SCRIPT" &&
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

	const entry: chrome.userScripts.RegisteredUserScript = {
		id: script.id,
		matches: getRegisteredMatches(script.meta),
		js: [
			{
				code: wrapUserScript(script, {
					extensionVersion,
					token,
					initialValues,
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

async function refreshRegisteredScript(script: Script): Promise<void> {
	if (!canUseUserScripts() || !script.enabled) {
		return;
	}
	const token = await ensureScriptToken(script.id);
	const entry = await toRegisteredScript(script, token);
	const existing = await chrome.userScripts.getScripts({ ids: [script.id] });
	if (existing.length > 0) {
		await chrome.userScripts.update([entry]);
	} else {
		await chrome.userScripts.register([entry]);
	}
}

async function updateBadgeForTab(tabId: number, url?: string): Promise<void> {
	try {
		if (!url || (!url.startsWith("http") && !url.startsWith("file"))) {
			await chrome.action.setBadgeText({ text: "", tabId });
			return;
		}
		const scripts = await loadScripts();
		const active = getMatchingScripts(scripts, url);
		const text = active.length > 0 ? active.length.toString() : "";
		await chrome.action.setBadgeText({ text, tabId });
		await chrome.action.setBadgeBackgroundColor({ color: "#3b82f6", tabId });
	} catch (_err: unknown) {
		// ignore
	}
}

async function updateAllBadges(): Promise<void> {
	try {
		const tabs = await chrome.tabs.query({});
		const scripts = await loadScripts();
		for (const tab of tabs) {
			if (tab.id === undefined) continue;
			if (
				!tab.url ||
				(!tab.url.startsWith("http") && !tab.url.startsWith("file"))
			) {
				chrome.action.setBadgeText({ text: "", tabId: tab.id }).catch(() => {});
				continue;
			}
			const active = getMatchingScripts(scripts, tab.url);
			const text = active.length > 0 ? active.length.toString() : "";
			chrome.action.setBadgeText({ text, tabId: tab.id }).catch(() => {});
			chrome.action
				.setBadgeBackgroundColor({ color: "#3b82f6", tabId: tab.id })
				.catch(() => {});
		}
	} catch (error) {
		console.warn("[Scriptmonkey] Failed to update badges.", error);
	}
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
	if (changeInfo.url) {
		updateBadgeForTab(tabId, changeInfo.url).catch(() => {});
	} else if (changeInfo.status === "complete" && tab.url) {
		updateBadgeForTab(tabId, tab.url).catch(() => {});
	}
});

chrome.tabs.onActivated.addListener((activeInfo) => {
	chrome.tabs.get(activeInfo.tabId, (tab) => {
		if (tab?.url) updateBadgeForTab(activeInfo.tabId, tab.url).catch(() => {});
	});
});

async function syncRegisteredScripts(): Promise<void> {
	if (!canUseUserScripts()) {
		return;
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
			enabled.map((script) => toRegisteredScript(script, tokens[script.id])),
		);
		await chrome.userScripts.register(registered);
	}

	updateAllBadges().catch(() => {});
}

interface UserScriptGmMessage {
	__scriptmonkey?: boolean;
	scriptId?: string;
	token?: string;
	type?: string;
	key?: string;
	value?: unknown;
}

async function authorizeUserScript(
	scriptId: string | undefined,
	token: string | undefined,
	senderUrl?: string,
): Promise<Script | null> {
	if (!scriptId || !token) {
		return null;
	}
	const expectedToken = await getScriptToken(scriptId);
	if (!expectedToken || expectedToken !== token) {
		return null;
	}
	const scripts = await loadScripts();
	const script = scripts.find((item) => item.id === scriptId);
	if (!script?.enabled) {
		return null;
	}
	if (senderUrl && !scriptMatchesUrl(script.meta, senderUrl)) {
		return null;
	}
	return script;
}

async function handleUserScriptMessage(
	message: UserScriptGmMessage,
	sender: chrome.runtime.MessageSender,
): Promise<unknown> {
	if (!message?.__scriptmonkey) {
		return null;
	}

	const script = await authorizeUserScript(
		message.scriptId,
		message.token,
		sender.url,
	);
	if (!script) {
		return { error: "Unauthorized user script request." };
	}

	switch (message.type) {
		case "gm_getValue": {
			if (!hasAnyGrant(script.meta.grant, "GM_getValue", "GM.getValue")) {
				return { error: "GM_getValue not granted." };
			}
			const key = String(message.key ?? "");
			const values = await loadScriptValues(script.id);
			const found = Object.hasOwn(values, key);
			return { found, value: found ? values[key] : undefined };
		}

		case "gm_setValue": {
			if (!hasAnyGrant(script.meta.grant, "GM_setValue", "GM.setValue")) {
				return { error: "GM_setValue not granted." };
			}
			const key = String(message.key ?? "");
			await enqueueValueWrite(script.id, async () => {
				const values = await loadScriptValues(script.id);
				values[key] = message.value;
				await saveScriptValues(script.id, values);
				await refreshRegisteredScript(script);
			});
			return { ok: true };
		}

		case "gm_deleteValue": {
			if (!hasAnyGrant(script.meta.grant, "GM_deleteValue", "GM.deleteValue")) {
				return { error: "GM_deleteValue not granted." };
			}
			const key = String(message.key ?? "");
			await enqueueValueWrite(script.id, async () => {
				const values = await loadScriptValues(script.id);
				delete values[key];
				await saveScriptValues(script.id, values);
				await refreshRegisteredScript(script);
			});
			return { ok: true };
		}

		case "gm_listValues": {
			if (!hasAnyGrant(script.meta.grant, "GM_listValues", "GM.listValues")) {
				return { error: "GM_listValues not granted." };
			}
			const values = await loadScriptValues(script.id);
			return { keys: Object.keys(values) };
		}

		default:
			return null;
	}
}

if (chrome.runtime.onUserScriptMessage) {
	chrome.runtime.onUserScriptMessage.addListener(
		(message: UserScriptGmMessage, sender, sendResponse) => {
			handleUserScriptMessage(message, sender)
				.then(sendResponse)
				.catch((error: unknown) => {
					sendResponse({
						error: error instanceof Error ? error.message : String(error),
					});
				});
			return true;
		},
	);
}

chrome.runtime.onInstalled.addListener(() => {
	setUninstallUrl();
	syncRegisteredScripts().catch((error: unknown) => {
		console.warn("[Scriptmonkey] Failed to sync registered scripts.", error);
	});
});

chrome.runtime.onStartup.addListener(() => {
	setUninstallUrl();
	syncRegisteredScripts().catch((error: unknown) => {
		console.warn("[Scriptmonkey] Failed to sync registered scripts.", error);
	});
});

chrome.runtime.onMessage.addListener(
	(message: ExtensionMessage, _sender, sendResponse) => {
		handleMessage(message)
			.then(sendResponse)
			.catch((error: unknown) => {
				sendResponse({
					error: error instanceof Error ? error.message : String(error),
				});
			});
		return true;
	},
);

async function handleMessage(message: ExtensionMessage): Promise<unknown> {
	switch (message.type) {
		case "getStatus":
			return { userScriptsAvailable: canUseUserScripts() };

		case "getScripts":
			return await loadScripts();

		case "toggleScript": {
			const scripts = await loadScripts();
			const script = scripts.find((item) => item.id === message.id);
			if (script) {
				script.enabled = !script.enabled;
				await saveScripts(scripts);
				await syncRegisteredScripts();
			}
			return scripts;
		}

		case "addScripts": {
			const entries = message.scripts;
			if (!entries.length) {
				return await loadScripts();
			}

			for (const entry of entries) {
				validateScriptFile(entry);
			}

			const scripts = await loadScripts();
			for (const entry of entries) {
				const source = entry.source.trim();
				if (!source) {
					throw new Error(`Script source is empty for ${entry.filename}.`);
				}

				const meta = parseMetadata(source);

				const existingIndex = meta.name
					? scripts.findIndex(
							(s) =>
								s.meta.name === meta.name &&
								s.meta.namespace === meta.namespace,
						)
					: -1;

				if (existingIndex >= 0) {
					const existing = scripts[existingIndex];
					const icon =
						meta.icon === existing.meta.icon
							? existing.icon
							: await resolveScriptIcon(meta.icon);
					scripts[existingIndex] = {
						...existing,
						filename: entry.filename,
						source,
						meta,
						icon,
						updatedAt: Date.now(),
					};
				} else {
					const icon = await resolveScriptIcon(meta.icon);
					scripts.push({
						id: crypto.randomUUID(),
						filename: entry.filename,
						source,
						meta,
						icon,
						enabled: true,
						createdAt: Date.now(),
					});
				}
			}

			await saveScripts(scripts);
			await syncRegisteredScripts();
			return scripts;
		}

		case "checkForUpdates": {
			const scripts = await loadScripts();
			const updates: UpdateInfo[] = [];

			for (const script of scripts) {
				try {
					const result = await fetchScriptUpdate(script);
					updates.push({
						id: script.id,
						canUpdate: result.canUpdate,
						hasUpdate: result.hasUpdate ?? false,
						currentVersion: script.meta.version ?? null,
						nextVersion: result.meta?.version ?? null,
					});
				} catch (error) {
					console.error(
						"[BG Update Error] Failed for script:",
						script.id,
						error,
					);
					updates.push({
						id: script.id,
						canUpdate: Boolean(getUpdateUrl(script)),
						hasUpdate: false,
						currentVersion: script.meta.version ?? null,
						nextVersion: null,
						error: error instanceof Error ? error.message : String(error),
					});
				}
			}

			return updates;
		}

		case "updateScript": {
			const scripts = await loadScripts();
			const script = scripts.find((item) => item.id === message.id);
			if (!script) {
				throw new Error("Script not found.");
			}

			const result = await fetchScriptUpdate(script);
			if (!result.canUpdate) {
				throw new Error("Script does not define @updateURL or @downloadURL.");
			}

			if (!result.hasUpdate || !result.source || !result.meta) {
				return { updated: false };
			}

			const icon =
				result.meta.icon === script.meta.icon
					? script.icon
					: await resolveScriptIcon(result.meta.icon);
			script.source = result.source;
			script.meta = result.meta;
			script.icon = icon;
			script.updatedAt = Date.now();
			await saveScripts(scripts);
			await syncRegisteredScripts();
			return { updated: true, version: result.meta.version ?? null };
		}

		case "saveScript": {
			const scripts = await loadScripts();
			const index = scripts.findIndex((item) => item.id === message.id);
			if (index === -1) {
				throw new Error("Script not found.");
			}
			const source = message.source.trim();
			if (!source) {
				throw new Error("Script source is empty.");
			}
			const meta = parseMetadata(source);
			const existing = scripts[index];
			const icon =
				meta.icon === existing.meta.icon
					? existing.icon
					: await resolveScriptIcon(meta.icon);
			const updatedScript = {
				...existing,
				source,
				meta,
				icon,
				updatedAt: Date.now(),
			};
			scripts[index] = updatedScript;
			await saveScripts(scripts);
			await syncRegisteredScripts();
			return updatedScript;
		}

		case "removeScript": {
			const scripts = (await loadScripts()).filter(
				(script) => script.id !== message.id,
			);
			await saveScripts(scripts);
			await removeScriptValues(message.id);
			if (
				canUseUserScripts() &&
				typeof chrome.userScripts.resetWorldConfiguration === "function"
			) {
				await chrome.userScripts
					.resetWorldConfiguration(message.id)
					.catch(() => {});
			}
			await syncRegisteredScripts();
			return scripts;
		}

		case "updateAllScripts": {
			const scripts = await loadScripts();
			let changed = false;
			for (const script of scripts) {
				try {
					const result = await fetchScriptUpdate(script);
					if (result.hasUpdate && result.source && result.meta) {
						const icon =
							result.meta.icon === script.meta.icon
								? script.icon
								: await resolveScriptIcon(result.meta.icon);
						script.source = result.source;
						script.meta = result.meta;
						script.icon = icon;
						script.updatedAt = Date.now();
						changed = true;
					}
				} catch {
					// Skip scripts that fail to update.
				}
			}
			if (changed) {
				await saveScripts(scripts);
				await syncRegisteredScripts();
			}
			return null;
		}

		default:
			return null;
	}
}

syncRegisteredScripts().catch((error: unknown) => {
	console.warn("[Scriptmonkey] Failed to sync registered scripts.", error);
});
