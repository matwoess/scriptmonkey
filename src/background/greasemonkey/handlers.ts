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
import { attachScriptPort, syncScriptMenuCommands } from "./menu";
import {
	type GmNotificationMessage,
	handleGmNotification,
	registerNotificationListeners,
} from "./notifications";
import {
	abortGmXmlHttpRequest,
	type GmXhrRequestMessage,
	handleGmXmlHttpRequest,
} from "./xhr";

interface UserScriptGmEnvelope {
	__scriptmonkey?: boolean;
	scriptId?: string;
	token?: string;
}

export type UserScriptGmMessage = UserScriptGmEnvelope &
	(
		| { type: "gm_getValue"; key?: string }
		| { type: "gm_setValue"; key?: string; value?: unknown }
		| { type: "gm_deleteValue"; key?: string }
		| { type: "gm_listValues" }
		| ({ type: "gm_xmlhttpRequest" } & GmXhrRequestMessage)
		| { type: "gm_xmlhttpRequest_abort"; requestId?: string }
		| {
				type: "gm_openInTab";
				url?: string;
				active?: boolean;
				insert?: boolean;
				setParent?: boolean;
		  }
		| { type: "gm_closeTab"; tabId?: number }
		| ({ type: "gm_notification" } & GmNotificationMessage)
	);

type UserScriptPortMessage = UserScriptGmEnvelope &
	(
		| {
				type: "gm_syncMenuCommands";
				commands?: { id: string; caption: string }[];
		  }
		| { type: "gm_attachPort" }
	);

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

		case "gm_openInTab": {
			if (!hasAnyGrant(script.meta.grant, "GM_openInTab", "GM.openInTab")) {
				return { error: "GM_openInTab not granted." };
			}
			const url = message.url;
			if (!url) {
				return { error: "Missing URL." };
			}
			const createProps: chrome.tabs.CreateProperties = {
				url,
				active: message.active !== false,
			};
			if (
				message.insert &&
				sender.tab &&
				typeof sender.tab.index === "number"
			) {
				createProps.index = sender.tab.index + 1;
			}
			if (message.setParent && sender.tab?.id !== undefined) {
				createProps.openerTabId = sender.tab.id;
			}
			const tab = await chrome.tabs.create(createProps);
			return { ok: true, tabId: tab.id };
		}

		case "gm_closeTab": {
			if (!hasAnyGrant(script.meta.grant, "GM_openInTab", "GM.openInTab")) {
				return { error: "GM_openInTab not granted." };
			}
			if (typeof message.tabId === "number") {
				await chrome.tabs.remove(message.tabId).catch(() => {});
			}
			return { ok: true };
		}

		case "gm_notification": {
			if (
				!hasAnyGrant(script.meta.grant, "GM_notification", "GM.notification")
			) {
				return { error: "GM_notification not granted." };
			}
			return await handleGmNotification(script, sender.tab?.id, message);
		}

		default:
			return null;
	}
}

/** Registers the chrome.runtime.onUserScriptMessage and onUserScriptConnect listeners for GM API calls. */
export function registerUserScriptMessageListener(): void {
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

	registerNotificationListeners();

	if (chrome.runtime.onUserScriptConnect) {
		chrome.runtime.onUserScriptConnect.addListener((port) => {
			if (port.name !== "scriptmonkey-gm") {
				return;
			}
			const tabId = port.sender?.tab?.id;
			port.onMessage.addListener((msg: UserScriptPortMessage) => {
				if (!msg?.__scriptmonkey) {
					return;
				}
				if (
					msg.type !== "gm_syncMenuCommands" &&
					msg.type !== "gm_attachPort"
				) {
					return;
				}
				void (async () => {
					const script = await authorizeUserScript(
						msg.scriptId,
						msg.token,
						port.sender?.url,
					);
					if (!script || tabId === undefined) {
						port.disconnect();
						return;
					}
					if (msg.type === "gm_syncMenuCommands") {
						if (
							!hasAnyGrant(
								script.meta.grant,
								"GM_registerMenuCommand",
								"GM.registerMenuCommand",
							)
						) {
							port.disconnect();
							return;
						}
						attachScriptPort(tabId, script.id, port);
						if (Array.isArray(msg.commands)) {
							await syncScriptMenuCommands(tabId, script, msg.commands);
						}
					} else if (msg.type === "gm_attachPort") {
						if (
							!hasAnyGrant(
								script.meta.grant,
								"GM_notification",
								"GM.notification",
							)
						) {
							port.disconnect();
							return;
						}
						attachScriptPort(tabId, script.id, port);
					}
				})();
			});
		});
	}
}
