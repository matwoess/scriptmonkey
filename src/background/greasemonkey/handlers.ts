import type { Script } from "../../types";
import { scriptMatchesUrl } from "../../utils/matching";
import {
	enqueueValueWrite,
	getScriptToken,
	loadScripts,
	loadScriptValues,
	saveScriptValues,
} from "../storage";
import { refreshRegisteredUserScript } from "../user-script";
import { hasAnyGrant } from "./grant";
import {
	abortGmXmlHttpRequest,
	type GmXhrRequestMessage,
	handleGmXmlHttpRequest,
} from "./xhr";

export interface UserScriptGmMessage extends GmXhrRequestMessage {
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
				await refreshRegisteredUserScript(script);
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
				await refreshRegisteredUserScript(script);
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

		case "gm_xmlhttpRequest": {
			if (
				!hasAnyGrant(
					script.meta.grant,
					"GM_xmlhttpRequest",
					"GM.xmlHttpRequest",
					"GM.xmlhttpRequest",
				)
			) {
				return { error: "GM_xmlhttpRequest not granted." };
			}
			return await handleGmXmlHttpRequest(script, message);
		}

		case "gm_xmlhttpRequest_abort": {
			abortGmXmlHttpRequest(script.id, message.requestId);
			return { ok: true };
		}

		default:
			return null;
	}
}

/** Registers the chrome.runtime.onUserScriptMessage listener for GM API calls. */
export function registerUserScriptMessageListener(): void {
	if (!chrome.runtime.onUserScriptMessage) {
		return;
	}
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
