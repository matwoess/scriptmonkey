import type { Script } from "../../types";
import { hasNotificationsPermission } from "../../utils/permissions";
import { loadSessionMap, saveSessionMap } from "../storage";
import { postToScriptPorts } from "./menu";

const SESSION_NOTIFS_KEY = "scriptmonkey_gm_notifs";

export interface GmNotificationMessage {
	notificationId?: string;
	text?: string;
	title?: string;
	image?: string;
	silent?: boolean;
	timeout?: number;
}

let listenersRegistered = false;

/** Registers chrome.notifications click/close listeners once the optional permission is available. */
export function registerNotificationListeners(): void {
	if (listenersRegistered || !chrome.notifications) {
		return;
	}
	listenersRegistered = true;

	chrome.notifications.onClicked.addListener((notificationId) => {
		void (async () => {
			const notifs = await loadSessionMap<{
				tabId: number;
				scriptId: string;
			}>(SESSION_NOTIFS_KEY);
			const target = notifs[notificationId];
			if (!target) return;
			postToScriptPorts(target.tabId, target.scriptId, {
				type: "gm_notificationClicked",
				notificationId,
			});
		})();
	});

	chrome.notifications.onClosed.addListener((notificationId, byUser) => {
		void (async () => {
			const notifs = await loadSessionMap<{
				tabId: number;
				scriptId: string;
			}>(SESSION_NOTIFS_KEY);
			const target = notifs[notificationId];
			if (!target) return;
			delete notifs[notificationId];
			await saveSessionMap(SESSION_NOTIFS_KEY, notifs);
			postToScriptPorts(target.tabId, target.scriptId, {
				type: "gm_notificationClosed",
				notificationId,
				byUser,
			});
		})();
	});
}

/** Creates a browser notification for a GM_notification call if permission is granted. */
export async function handleGmNotification(
	script: Script,
	senderTabId: number | undefined,
	message: GmNotificationMessage,
): Promise<Record<string, unknown>> {
	if (!(await hasNotificationsPermission()) || !chrome.notifications) {
		return { error: "Notifications permission not granted." };
	}

	registerNotificationListeners();

	const notifId = message.notificationId || `sm-notif-${crypto.randomUUID()}`;
	const fallbackIcon = chrome.runtime.getURL("images/icon128.png");
	const iconUrl =
		message.image &&
		(message.image.startsWith("https://") ||
			message.image.startsWith("http://") ||
			message.image.startsWith("data:"))
			? message.image
			: fallbackIcon;

	const options: chrome.notifications.NotificationCreateOptions = {
		type: "basic",
		iconUrl,
		title: message.title || script.meta.name || "Scriptmonkey",
		message: message.text || "",
		silent: Boolean(message.silent),
	};

	try {
		await chrome.notifications.create(notifId, options);
	} catch {
		await chrome.notifications.create(notifId, {
			...options,
			iconUrl: fallbackIcon,
		});
	}

	if (senderTabId !== undefined) {
		const notifs = await loadSessionMap<{
			tabId: number;
			scriptId: string;
		}>(SESSION_NOTIFS_KEY);
		notifs[notifId] = { tabId: senderTabId, scriptId: script.id };
		await saveSessionMap(SESSION_NOTIFS_KEY, notifs);
	}

	if (typeof message.timeout === "number" && message.timeout > 0) {
		setTimeout(() => {
			chrome.notifications?.clear(notifId).catch(() => {});
		}, message.timeout);
	}

	return { ok: true, notificationId: notifId };
}
