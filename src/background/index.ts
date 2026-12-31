import type {
	ExtensionMessage,
	Script,
	ScriptMeta,
	UpdateInfo,
} from "../types";
import { hasNotificationsPermission } from "../utils/permissions";
import { validateScriptFile } from "../utils/validation";
import { needsNotificationsPermission } from "./greasemonkey/grant";
import { registerUserScriptMessageListener } from "./greasemonkey/handlers";
import {
	clearMenuCommandsForTab,
	getMenuCommandsForTab,
	invokeMenuCommand,
} from "./greasemonkey/menu";
import { registerNotificationListeners } from "./greasemonkey/notifications";
import { resolveScriptResources } from "./greasemonkey/resources";
import {
	loadScripts,
	removeScriptResources,
	removeScriptValues,
	saveScriptResources,
	saveScripts,
} from "./storage";
import {
	canUseUserScripts,
	syncRegisteredUserScripts as registerAllUserScripts,
	resetUserScriptWorld,
} from "./user-script";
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
	if (changeInfo.status === "loading") {
		clearMenuCommandsForTab(tabId).catch(() => {});
	}
	if (changeInfo.url) {
		updateBadgeForTab(tabId, changeInfo.url).catch(() => {});
	} else if (changeInfo.status === "complete" && tab.url) {
		updateBadgeForTab(tabId, tab.url).catch(() => {});
	}
});

chrome.tabs.onRemoved.addListener((tabId) => {
	clearMenuCommandsForTab(tabId).catch(() => {});
});

chrome.tabs.onActivated.addListener((activeInfo) => {
	chrome.tabs.get(activeInfo.tabId, (tab) => {
		if (tab?.url) updateBadgeForTab(activeInfo.tabId, tab.url).catch(() => {});
	});
});

async function syncRegisteredScripts(): Promise<void> {
	if (await registerAllUserScripts()) {
		updateAllBadges().catch(() => {});
	}
}

registerUserScriptMessageListener();

if (chrome.permissions?.onAdded) {
	chrome.permissions.onAdded.addListener((added) => {
		if (added.permissions?.includes("notifications")) {
			registerNotificationListeners();
		}
	});
}

if (chrome.permissions?.onRemoved) {
	chrome.permissions.onRemoved.addListener((removed) => {
		if (!removed.permissions?.includes("notifications")) {
			return;
		}
		void (async () => {
			const scripts = await loadScripts();
			let changed = false;
			for (const script of scripts) {
				if (script.enabled && needsNotificationsPermission(script.meta.grant)) {
					script.enabled = false;
					changed = true;
				}
			}
			if (changed) {
				await saveScripts(scripts);
				await syncRegisteredScripts();
			}
		})();
	});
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
				const nextEnabled = !script.enabled;
				if (
					nextEnabled &&
					needsNotificationsPermission(script.meta.grant) &&
					!(await hasNotificationsPermission())
				) {
					return scripts;
				}
				script.enabled = nextEnabled;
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

			const hasNotifPerm = await hasNotificationsPermission();
			const scripts = await loadScripts();
			for (const entry of entries) {
				const source = entry.source.trim();
				if (!source) {
					throw new Error(`Script source is empty for ${entry.filename}.`);
				}

				const meta = parseMetadata(source);
				const canEnable =
					!needsNotificationsPermission(meta.grant) || hasNotifPerm;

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
						enabled: existing.enabled && canEnable,
						updatedAt: Date.now(),
					};
					const resources = await resolveScriptResources(meta.resource);
					await saveScriptResources(existing.id, resources);
				} else {
					const id = crypto.randomUUID();
					const icon = await resolveScriptIcon(meta.icon);
					scripts.push({
						id,
						filename: entry.filename,
						source,
						meta,
						icon,
						enabled: canEnable,
						createdAt: Date.now(),
					});
					if (meta.resource?.length) {
						const resources = await resolveScriptResources(meta.resource);
						await saveScriptResources(id, resources);
					}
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
			const hasNotifPerm = await hasNotificationsPermission();
			script.source = result.source;
			script.meta = result.meta;
			script.icon = icon;
			if (
				script.enabled &&
				needsNotificationsPermission(result.meta.grant) &&
				!hasNotifPerm
			) {
				script.enabled = false;
			}
			script.updatedAt = Date.now();
			const resources = await resolveScriptResources(result.meta.resource);
			await saveScriptResources(script.id, resources);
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
			const hasNotifPerm = await hasNotificationsPermission();
			const updatedScript = {
				...existing,
				source,
				meta,
				icon,
				enabled:
					existing.enabled &&
					(!needsNotificationsPermission(meta.grant) || hasNotifPerm),
				updatedAt: Date.now(),
			};
			scripts[index] = updatedScript;
			const resources = await resolveScriptResources(meta.resource);
			await saveScriptResources(existing.id, resources);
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
			await removeScriptResources(message.id);
			await resetUserScriptWorld(message.id);
			await syncRegisteredScripts();
			return scripts;
		}

		case "updateAllScripts": {
			const hasNotifPerm = await hasNotificationsPermission();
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
						if (
							script.enabled &&
							needsNotificationsPermission(result.meta.grant) &&
							!hasNotifPerm
						) {
							script.enabled = false;
						}
						script.updatedAt = Date.now();
						const resources = await resolveScriptResources(
							result.meta.resource,
						);
						await saveScriptResources(script.id, resources);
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

		case "getMenuCommands":
			return await getMenuCommandsForTab(message.tabId);

		case "invokeMenuCommand":
			return {
				invoked: invokeMenuCommand(
					message.tabId,
					message.scriptId,
					message.commandId,
				),
			};

		default:
			return null;
	}
}

syncRegisteredScripts().catch((error: unknown) => {
	console.warn("[Scriptmonkey] Failed to sync registered scripts.", error);
});
