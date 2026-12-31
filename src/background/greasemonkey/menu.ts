import type { MenuCommand, Script } from "../../types";
import { loadSessionMap, saveSessionMap } from "../storage";

const SESSION_MENUS_KEY = "scriptmonkey_gm_menus";

const activePorts = new Map<string, Set<chrome.runtime.Port>>();
let menuWriteQueue: Promise<unknown> = Promise.resolve();

function portKey(tabId: number, scriptId: string): string {
	return `${tabId}:${scriptId}`;
}

function enqueueMenuWrite<T>(task: () => Promise<T>): Promise<T> {
	const next = menuWriteQueue.catch(() => {}).then(task);
	menuWriteQueue = next;
	return next;
}

/** Tracks an open USER_SCRIPT port for a given tab and script until disconnect. */
export function attachScriptPort(
	tabId: number,
	scriptId: string,
	port: chrome.runtime.Port,
): void {
	const key = portKey(tabId, scriptId);
	let ports = activePorts.get(key);
	if (!ports) {
		ports = new Set();
		activePorts.set(key, ports);
	}
	ports.add(port);

	port.onDisconnect.addListener(() => {
		const set = activePorts.get(key);
		if (!set) return;
		set.delete(port);
		if (set.size === 0) {
			activePorts.delete(key);
		}
	});
}

/** Replaces a script's registered menu commands on a tab. */
export async function syncScriptMenuCommands(
	tabId: number,
	script: Script,
	commands: { id: string; caption: string }[],
): Promise<void> {
	await enqueueMenuWrite(async () => {
		const menus = await loadSessionMap<MenuCommand[]>(SESSION_MENUS_KEY);
		const tabKey = String(tabId);
		const others = (menus[tabKey] ?? []).filter(
			(cmd) => cmd.scriptId !== script.id,
		);
		for (const cmd of commands) {
			others.push({
				id: cmd.id,
				scriptId: script.id,
				scriptName: script.meta.name ?? script.filename,
				caption: cmd.caption,
			});
		}
		menus[tabKey] = others;
		await saveSessionMap(SESSION_MENUS_KEY, menus);
	});
}

/** Clears all registered menu commands for a tab on navigation or close. */
export async function clearMenuCommandsForTab(tabId: number): Promise<void> {
	await enqueueMenuWrite(async () => {
		const menus = await loadSessionMap<MenuCommand[]>(SESSION_MENUS_KEY);
		const tabKey = String(tabId);
		if (tabKey in menus) {
			delete menus[tabKey];
			await saveSessionMap(SESSION_MENUS_KEY, menus);
		}
	});
}

/** Lists all registered menu commands for a tab. */
export async function getMenuCommandsForTab(
	tabId: number,
): Promise<MenuCommand[]> {
	const menus = await loadSessionMap<MenuCommand[]>(SESSION_MENUS_KEY);
	return menus[String(tabId)] ?? [];
}

/** Sends a payload to all connected USER_SCRIPT ports for a given tab and script. */
export function postToScriptPorts(
	tabId: number,
	scriptId: string,
	payload: Record<string, unknown>,
): boolean {
	const ports = activePorts.get(portKey(tabId, scriptId));
	if (!ports || ports.size === 0) {
		return false;
	}
	for (const port of ports) {
		try {
			port.postMessage(payload);
		} catch {
			// Ignore disconnected ports.
		}
	}
	return true;
}

/** Sends an invoke command message to the script's connected port(s) on a tab. */
export function invokeMenuCommand(
	tabId: number,
	scriptId: string,
	commandId: string,
): boolean {
	return postToScriptPorts(tabId, scriptId, {
		type: "gm_invokeMenuCommand",
		commandId,
	});
}
