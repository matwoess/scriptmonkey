import type {
	ExtensionMessage,
	Script,
	ScriptMeta,
	UpdateInfo,
} from "../types";
import { validateScriptFile } from "../utils/validation";
import { buildInjectedCode, resolveGrants } from "./grant";
import {
	compareVersions,
	getMatchingScripts,
	getUpdateUrl,
	parseMetadata,
	resolveScriptIcon,
} from "./utils";

const STORAGE_KEY = "scriptmonkey_scripts";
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

async function loadScripts(): Promise<Script[]> {
	const { [STORAGE_KEY]: scripts } =
		await chrome.storage.local.get(STORAGE_KEY);
	return (scripts as Script[] | undefined) ?? [];
}

async function saveScripts(scripts: Script[]): Promise<void> {
	await chrome.storage.local.set({ [STORAGE_KEY]: scripts });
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

function toRegisteredScript(
	script: Script,
): chrome.userScripts.RegisteredUserScript {
	const resolved = resolveGrants(script.meta.grant);
	const extensionVersion = chrome.runtime.getManifest().version;

	return {
		id: script.id,
		matches: getRegisteredMatches(script.meta),
		js: [{ code: buildInjectedCode(script, extensionVersion) }],
		runAt:
			script.meta["run-at"] === "document-start"
				? "document_start"
				: "document_idle",
		world: resolved.world,
	};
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
	const enabled = scripts.filter((script) => script.enabled);

	if (enabled.length) {
		await chrome.userScripts.register(enabled.map(toRegisteredScript));
	}

	updateAllBadges().catch(() => {});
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
