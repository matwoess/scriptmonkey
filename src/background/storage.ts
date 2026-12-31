import type { CachedResource, Script } from "../types";
import { needsBackgroundMessaging } from "./greasemonkey/grant";

const STORAGE_KEY = "scriptmonkey_scripts";
const VALUES_KEY_PREFIX = "scriptmonkey_gm_values_";
const RESOURCES_KEY_PREFIX = "scriptmonkey_gm_resources_";
const SESSION_TOKENS_KEY = "scriptmonkey_gm_tokens";

const valueWriteQueues = new Map<string, Promise<unknown>>();

export async function loadScripts(): Promise<Script[]> {
	const { [STORAGE_KEY]: scripts } =
		await chrome.storage.local.get(STORAGE_KEY);
	return (scripts as Script[] | undefined) ?? [];
}

export async function saveScripts(scripts: Script[]): Promise<void> {
	await chrome.storage.local.set({ [STORAGE_KEY]: scripts });
}

export async function loadScriptValues(
	scriptId: string,
): Promise<Record<string, unknown>> {
	const key = `${VALUES_KEY_PREFIX}${scriptId}`;
	const data = await chrome.storage.local.get(key);
	return (data[key] as Record<string, unknown> | undefined) ?? {};
}

export async function saveScriptValues(
	scriptId: string,
	values: Record<string, unknown>,
): Promise<void> {
	const key = `${VALUES_KEY_PREFIX}${scriptId}`;
	await chrome.storage.local.set({ [key]: values });
}

export async function removeScriptValues(scriptId: string): Promise<void> {
	await chrome.storage.local.remove(`${VALUES_KEY_PREFIX}${scriptId}`);
}

export async function loadScriptResources(
	scriptId: string,
): Promise<Record<string, CachedResource>> {
	const key = `${RESOURCES_KEY_PREFIX}${scriptId}`;
	const data = await chrome.storage.local.get(key);
	return (data[key] as Record<string, CachedResource> | undefined) ?? {};
}

export async function saveScriptResources(
	scriptId: string,
	resources: Record<string, CachedResource>,
): Promise<void> {
	const key = `${RESOURCES_KEY_PREFIX}${scriptId}`;
	if (Object.keys(resources).length === 0) {
		await chrome.storage.local.remove(key);
		return;
	}
	await chrome.storage.local.set({ [key]: resources });
}

export async function removeScriptResources(scriptId: string): Promise<void> {
	await chrome.storage.local.remove(`${RESOURCES_KEY_PREFIX}${scriptId}`);
}

export function enqueueValueWrite<T>(
	scriptId: string,
	task: () => Promise<T>,
): Promise<T> {
	const prev = valueWriteQueues.get(scriptId) ?? Promise.resolve();
	const next = prev.catch(() => {}).then(task);
	valueWriteQueues.set(scriptId, next);
	next
		.finally(() => {
			if (valueWriteQueues.get(scriptId) === next) {
				valueWriteQueues.delete(scriptId);
			}
		})
		.catch(() => {});
	return next;
}

export async function loadSessionMap<T>(
	key: string,
): Promise<Record<string, T>> {
	try {
		const data = await chrome.storage.session.get(key);
		return (data[key] as Record<string, T> | undefined) ?? {};
	} catch {
		return {};
	}
}

export async function saveSessionMap<T>(
	key: string,
	value: Record<string, T>,
): Promise<void> {
	try {
		await chrome.storage.session.set({ [key]: value });
	} catch {
		// Ignore if session storage is unavailable.
	}
}

export async function ensureScriptTokens(
	scripts: Script[],
): Promise<Record<string, string>> {
	const tokens = await loadSessionMap<string>(SESSION_TOKENS_KEY);
	const next: Record<string, string> = {};
	for (const script of scripts) {
		if (script.enabled && needsBackgroundMessaging(script.meta.grant)) {
			next[script.id] = tokens[script.id] ?? crypto.randomUUID();
		}
	}
	await saveSessionMap(SESSION_TOKENS_KEY, next);
	return next;
}

export async function getScriptToken(
	scriptId: string,
): Promise<string | undefined> {
	const tokens = await loadSessionMap<string>(SESSION_TOKENS_KEY);
	return tokens[scriptId];
}

export async function ensureScriptToken(scriptId: string): Promise<string> {
	const tokens = await loadSessionMap<string>(SESSION_TOKENS_KEY);
	if (tokens[scriptId]) {
		return tokens[scriptId];
	}
	const token = crypto.randomUUID();
	tokens[scriptId] = token;
	await saveSessionMap(SESSION_TOKENS_KEY, tokens);
	return token;
}
