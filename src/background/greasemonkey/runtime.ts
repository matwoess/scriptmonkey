import type { CachedResource } from "../../types";

export interface GmRuntimeConfig {
	scriptId: string;
	token: string;
	gmInfo: Record<string, unknown>;
	grants: string[];
	initialValues?: Record<string, unknown>;
	resources?: Record<string, CachedResource>;
}

export interface GmXhrResponse {
	readyState: number;
	status: number;
	statusText: string;
	responseHeaders: string;
	responseText: string;
	response: unknown;
	finalUrl: string;
	context?: unknown;
}

export interface GmXhrDetails {
	method?: string;
	url: string;
	headers?: Record<string, string>;
	data?: unknown;
	timeout?: number;
	responseType?: "" | "text" | "json" | "arraybuffer" | "blob" | "document";
	overrideMimeType?: string;
	anonymous?: boolean;
	context?: unknown;
	onload?: (response: GmXhrResponse) => void;
	onerror?: (response: GmXhrResponse) => void;
	ontimeout?: (response: GmXhrResponse) => void;
	onabort?: (response: GmXhrResponse) => void;
	onreadystatechange?: (response: GmXhrResponse) => void;
	onloadstart?: (response: GmXhrResponse) => void;
	onloadend?: (response: GmXhrResponse) => void;
}

export interface GmXhrControl {
	abort: () => void;
}

export type GmXhrPromise = Promise<GmXhrResponse> & GmXhrControl;

export interface GmOpenInTabOptions {
	active?: boolean;
	loadInBackground?: boolean;
	insert?: boolean;
	setParent?: boolean;
}

export interface GmTabHandle {
	closed: boolean;
	onclose: (() => void) | null;
	close: () => void;
}

export interface GmMenuCommandOptions {
	id?: string;
	accessKey?: string;
	autoClose?: boolean;
}

export interface GmNotificationDetails {
	text?: string;
	title?: string;
	image?: string;
	silent?: boolean;
	timeout?: number;
	onclick?: () => void;
	ondone?: (byUser?: boolean) => void;
}

export interface GmRuntimeScope {
	GM: Record<string, unknown>;
	GM_info: Record<string, unknown>;
	GM_addStyle?: (css: string) => HTMLStyleElement;
	GM_log?: (...args: unknown[]) => void;
	GM_setClipboard?: (
		data: string,
		info?: string | Record<string, unknown> | (() => void),
		cb?: () => void,
	) => void;
	GM_getValue?: <T = unknown>(key: string, defaultValue?: T) => T | undefined;
	GM_setValue?: (key: string, value: unknown) => void;
	GM_deleteValue?: (key: string) => void;
	GM_listValues?: () => string[];
	GM_xmlhttpRequest?: (details: GmXhrDetails) => GmXhrControl;
	GM_openInTab?: (
		url: string,
		options?: boolean | GmOpenInTabOptions,
	) => GmTabHandle;
	GM_registerMenuCommand?: (
		caption: string,
		onClick: () => void,
		optionsOrAccessKey?: string | GmMenuCommandOptions,
	) => string;
	GM_unregisterMenuCommand?: (idOrCaption: string) => void;
	GM_getResourceText?: (name: string) => string | undefined;
	GM_getResourceURL?: (name: string) => string | undefined;
	GM_notification?: (
		textOrDetails: string | GmNotificationDetails,
		titleOrOndone?: string | ((byUser?: boolean) => void),
		image?: string,
		onclick?: () => void,
	) => void;
}

/**
 * Self-contained factory serialized via Function.prototype.toString() into
 * registered user scripts. Must not reference module-scope imports or closures.
 */
export function createGmRuntime(config: GmRuntimeConfig): GmRuntimeScope {
	const granted = new Set<string>(config.grants);
	const gm: Record<string, unknown> = { info: config.gmInfo };

	const clone = <T>(value: T): T => {
		if (value === undefined || value === null || typeof value !== "object") {
			return value;
		}
		try {
			return structuredClone(value);
		} catch {
			return JSON.parse(JSON.stringify(value)) as T;
		}
	};

	const send = (payload: Record<string, unknown>): Promise<unknown> =>
		chrome.runtime.sendMessage(
			Object.assign(
				{
					__scriptmonkey: true,
					scriptId: config.scriptId,
					token: config.token,
				},
				payload,
			),
		);

	const base64ToBytes = (base64: string): Uint8Array => {
		const binary = atob(base64 || "");
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i += 1) {
			bytes[i] = binary.charCodeAt(i);
		}
		return bytes;
	};

	const addStyle = (css: string): HTMLStyleElement => {
		const style = document.createElement("style");
		style.textContent = String(css);
		const target = document.head || document.documentElement;
		if (target) {
			target.appendChild(style);
		} else {
			document.addEventListener(
				"DOMContentLoaded",
				() => {
					(document.head || document.documentElement).appendChild(style);
				},
				{ once: true },
			);
		}
		return style;
	};

	const log = (...args: unknown[]): void => {
		console.log(...args);
	};

	const setClipboard = (
		data: string,
		info?: string | Record<string, unknown> | (() => void),
		cb?: () => void,
	): Promise<void> => {
		const text = String(data);
		const callback = typeof info === "function" ? info : cb;

		const fallbackCopy = () => {
			const textarea = document.createElement("textarea");
			textarea.value = text;
			textarea.setAttribute("readonly", "");
			textarea.style.position = "fixed";
			textarea.style.opacity = "0";
			(document.body || document.documentElement).appendChild(textarea);
			textarea.select();
			try {
				document.execCommand("copy");
			} catch {
				// Ignore clipboard fallback errors.
			}
			textarea.remove();
		};

		const done =
			navigator.clipboard && typeof navigator.clipboard.writeText === "function"
				? navigator.clipboard.writeText(text).catch(fallbackCopy)
				: Promise.resolve().then(fallbackCopy);

		return done.then(() => {
			if (typeof callback === "function") {
				callback();
			}
		});
	};

	const values: Record<string, unknown> = Object.assign(
		Object.create(null),
		config.initialValues ?? {},
	);

	const getValueSync = <T = unknown>(
		key: string,
		defaultValue?: T,
	): T | undefined => {
		const k = String(key);
		return Object.hasOwn(values, k) ? clone(values[k] as T) : defaultValue;
	};

	const setValueSync = (key: string, value: unknown): void => {
		const k = String(key);
		values[k] = clone(value);
		send({ type: "gm_setValue", key: k, value: values[k] }).catch(() => {});
	};

	const deleteValueSync = (key: string): void => {
		const k = String(key);
		delete values[k];
		send({ type: "gm_deleteValue", key: k }).catch(() => {});
	};

	const listValuesSync = (): string[] => Object.keys(values);

	const getValueAsync = async <T = unknown>(
		key: string,
		defaultValue?: T,
	): Promise<T | undefined> => {
		const k = String(key);
		const res = (await send({ type: "gm_getValue", key: k })) as
			| { found?: boolean; value?: T }
			| undefined;
		if (res?.found) {
			values[k] = clone(res.value);
			return clone(res.value);
		}
		return defaultValue;
	};

	const setValueAsync = async (key: string, value: unknown): Promise<void> => {
		const k = String(key);
		const cloned = clone(value);
		values[k] = cloned;
		await send({ type: "gm_setValue", key: k, value: cloned });
	};

	const deleteValueAsync = async (key: string): Promise<void> => {
		const k = String(key);
		delete values[k];
		await send({ type: "gm_deleteValue", key: k });
	};

	const listValuesAsync = async (): Promise<string[]> => {
		const res = (await send({ type: "gm_listValues" })) as
			| { keys?: string[] }
			| undefined;
		return Array.isArray(res?.keys) ? res.keys : Object.keys(values);
	};

	const xmlHttpRequest = (
		details: GmXhrDetails,
		asPromise: boolean,
	): GmXhrControl | GmXhrPromise => {
		if (!details?.url) {
			throw new TypeError("GM_xmlhttpRequest requires details.url");
		}
		const resolvedUrl = new URL(details.url, location.href).href;
		const requestId =
			Math.random().toString(36).slice(2) + Date.now().toString(36);
		let aborted = false;
		const responseType = (details.responseType ?? "").toLowerCase();

		const makeResp = (
			overrides: Partial<GmXhrResponse> = {},
		): GmXhrResponse => ({
			readyState: 4,
			status: 0,
			statusText: "",
			responseHeaders: "",
			responseText: "",
			response: null,
			finalUrl: resolvedUrl,
			context: details.context,
			...overrides,
		});

		const abort = (): void => {
			if (aborted) return;
			aborted = true;
			send({ type: "gm_xmlhttpRequest_abort", requestId }).catch(() => {});
			const resp = makeResp({ statusText: "aborted" });
			if (typeof details.onabort === "function") details.onabort(resp);
			if (typeof details.onloadend === "function") details.onloadend(resp);
		};

		if (typeof details.onloadstart === "function") {
			details.onloadstart(makeResp({ readyState: 1 }));
		}

		const promise = send({
			type: "gm_xmlhttpRequest",
			requestId,
			method: (details.method ?? "GET").toUpperCase(),
			url: resolvedUrl,
			headers: details.headers ?? {},
			data:
				details.data !== undefined && details.data !== null
					? String(details.data)
					: undefined,
			timeout:
				typeof details.timeout === "number" ? details.timeout : undefined,
			anonymous: Boolean(details.anonymous),
			binary: responseType === "arraybuffer" || responseType === "blob",
		}).then(
			(raw) => {
				if (aborted) {
					return makeResp({ statusText: "aborted" });
				}
				const res = raw as
					| {
							timedOut?: boolean;
							error?: string;
							status?: number;
							statusText?: string;
							responseHeaders?: string;
							finalUrl?: string;
							mimeType?: string;
							bodyText?: string;
							bodyBase64?: string;
					  }
					| undefined;

				if (!res || res.timedOut) {
					const tResp = makeResp({ statusText: "timeout" });
					if (typeof details.ontimeout === "function") details.ontimeout(tResp);
					if (typeof details.onloadend === "function") details.onloadend(tResp);
					if (asPromise) throw tResp;
					return tResp;
				}
				if (res.error) {
					const eResp = makeResp({ statusText: String(res.error) });
					if (typeof details.onerror === "function") details.onerror(eResp);
					if (typeof details.onloadend === "function") details.onloadend(eResp);
					if (asPromise) throw eResp;
					return eResp;
				}

				const bodyText = res.bodyText ?? "";
				let parsedResponse: unknown = bodyText;
				const mime =
					details.overrideMimeType ||
					res.mimeType ||
					"application/octet-stream";

				if (responseType === "json") {
					try {
						parsedResponse = JSON.parse(bodyText);
					} catch {
						parsedResponse = null;
					}
				} else if (responseType === "arraybuffer") {
					parsedResponse = base64ToBytes(res.bodyBase64 ?? "").buffer;
				} else if (responseType === "blob") {
					const bytes = base64ToBytes(res.bodyBase64 ?? "");
					const copy = new Uint8Array(bytes.byteLength);
					copy.set(bytes);
					parsedResponse = new Blob([copy], { type: mime });
				} else if (responseType === "document") {
					const docType = (mime.split(";")[0] || "text/html").trim();
					parsedResponse = new DOMParser().parseFromString(
						bodyText,
						(docType === "application/octet-stream"
							? "text/html"
							: docType) as DOMParserSupportedType,
					);
				}

				const okResp = makeResp({
					status: res.status ?? 0,
					statusText: res.statusText ?? "",
					responseHeaders: res.responseHeaders ?? "",
					responseText: bodyText,
					response: parsedResponse,
					finalUrl: res.finalUrl || resolvedUrl,
				});

				if (typeof details.onreadystatechange === "function") {
					details.onreadystatechange(okResp);
				}
				if (typeof details.onload === "function") details.onload(okResp);
				if (typeof details.onloadend === "function") details.onloadend(okResp);
				return okResp;
			},
			(err: unknown) => {
				if (aborted) {
					return makeResp({ statusText: "aborted" });
				}
				const message =
					err instanceof Error ? err.message : String(err ?? "Request failed");
				const eResp = makeResp({ statusText: message });
				if (typeof details.onerror === "function") details.onerror(eResp);
				if (typeof details.onloadend === "function") details.onloadend(eResp);
				if (asPromise) throw eResp;
				return eResp;
			},
		) as GmXhrPromise;

		if (asPromise) {
			promise.abort = abort;
			return promise;
		}
		return { abort };
	};

	const openInTab = (
		url: string,
		options?: boolean | GmOpenInTabOptions,
	): { handle: GmTabHandle; promise: Promise<GmTabHandle> } => {
		const resolvedUrl = new URL(String(url), location.href).href;
		let active = true;
		let insert = false;
		let setParent = false;

		if (typeof options === "boolean") {
			active = !options;
		} else if (options && typeof options === "object") {
			if (typeof options.active === "boolean") {
				active = options.active;
			} else if (typeof options.loadInBackground === "boolean") {
				active = !options.loadInBackground;
			}
			insert = Boolean(options.insert);
			setParent = Boolean(options.setParent);
		}

		let tabId: number | null = null;
		const handle: GmTabHandle = {
			closed: false,
			onclose: null,
			close: () => {
				if (handle.closed) return;
				handle.closed = true;
				if (tabId !== null) {
					send({ type: "gm_closeTab", tabId }).catch(() => {});
				}
				if (typeof handle.onclose === "function") {
					handle.onclose();
				}
			},
		};

		const promise = send({
			type: "gm_openInTab",
			url: resolvedUrl,
			active,
			insert,
			setParent,
		}).then((raw) => {
			const res = raw as { tabId?: number } | undefined;
			if (res && typeof res.tabId === "number") {
				tabId = res.tabId;
				if (handle.closed) {
					send({ type: "gm_closeTab", tabId }).catch(() => {});
				}
			}
			return handle;
		});

		return { handle, promise };
	};

	let port: chrome.runtime.Port | null = null;
	const menuCallbacks = new Map<string, () => void>();
	const menuCaptions = new Map<string, string>();
	const notifCallbacks = new Map<
		string,
		{ onclick?: () => void; ondone?: (byUser?: boolean) => void }
	>();
	let menuSeq = 0;

	const syncMenuCommands = (): void => {
		const activePort = ensurePort();
		if (!activePort) return;
		activePort.postMessage({
			__scriptmonkey: true,
			type: "gm_syncMenuCommands",
			scriptId: config.scriptId,
			token: config.token,
			commands: Array.from(menuCaptions.entries()).map(([id, caption]) => ({
				id,
				caption,
			})),
		});
	};

	const attachNotificationPort = (): void => {
		const activePort = ensurePort();
		if (!activePort) return;
		activePort.postMessage({
			__scriptmonkey: true,
			type: "gm_attachPort",
			scriptId: config.scriptId,
			token: config.token,
		});
	};

	const ensurePort = (): chrome.runtime.Port | null => {
		if (port) return port;
		try {
			port = chrome.runtime.connect({ name: "scriptmonkey-gm" });
			port.onMessage.addListener((raw: unknown) => {
				if (!raw || typeof raw !== "object") return;
				const msg = raw as {
					type?: string;
					commandId?: string;
					notificationId?: string;
					byUser?: boolean;
				};
				if (msg.type === "gm_invokeMenuCommand" && msg.commandId) {
					const fn = menuCallbacks.get(msg.commandId);
					if (typeof fn === "function") fn();
				} else if (
					msg.type === "gm_notificationClicked" &&
					msg.notificationId
				) {
					const cb = notifCallbacks.get(msg.notificationId);
					if (typeof cb?.onclick === "function") cb.onclick();
				} else if (msg.type === "gm_notificationClosed" && msg.notificationId) {
					const cb = notifCallbacks.get(msg.notificationId);
					if (typeof cb?.ondone === "function") cb.ondone(Boolean(msg.byUser));
					notifCallbacks.delete(msg.notificationId);
				}
			});
			port.onDisconnect.addListener(() => {
				port = null;
				if (menuCallbacks.size > 0 || notifCallbacks.size > 0) {
					setTimeout(() => {
						if (menuCallbacks.size > 0) {
							syncMenuCommands();
						} else if (notifCallbacks.size > 0) {
							attachNotificationPort();
						}
					}, 1000);
				}
			});
		} catch {
			port = null;
		}
		return port;
	};

	const registerMenuCommand = (
		caption: string,
		onClick: () => void,
		optionsOrAccessKey?: string | GmMenuCommandOptions,
	): string => {
		const id =
			optionsOrAccessKey &&
			typeof optionsOrAccessKey === "object" &&
			optionsOrAccessKey.id
				? String(optionsOrAccessKey.id)
				: `cmd-${++menuSeq}`;
		menuCallbacks.set(id, onClick);
		menuCaptions.set(id, String(caption));
		syncMenuCommands();
		return id;
	};

	const unregisterMenuCommand = (idOrCaption: string): void => {
		const target = String(idOrCaption);
		let id: string | null = menuCallbacks.has(target) ? target : null;
		if (!id) {
			for (const [key, cap] of menuCaptions.entries()) {
				if (cap === target) {
					id = key;
					break;
				}
			}
		}
		if (!id) return;
		menuCallbacks.delete(id);
		menuCaptions.delete(id);
		syncMenuCommands();
	};

	const resources: Record<string, CachedResource> = Object.assign(
		Object.create(null),
		config.resources ?? {},
	);

	const getResourceText = (name: string): string | undefined => {
		const entry = resources[String(name)];
		return entry ? entry.text : undefined;
	};

	const getResourceUrl = (name: string): string | undefined => {
		const entry = resources[String(name)];
		return entry ? entry.dataUrl || entry.url : undefined;
	};

	const notification = (
		textOrDetails: string | GmNotificationDetails,
		titleOrOndone?: string | ((byUser?: boolean) => void),
		image?: string,
		onclick?: () => void,
	): Promise<void> => {
		let opts: GmNotificationDetails;
		if (textOrDetails && typeof textOrDetails === "object") {
			opts = { ...textOrDetails };
			if (typeof titleOrOndone === "function" && !opts.ondone) {
				opts.ondone = titleOrOndone;
			}
		} else {
			opts = {
				text: String(textOrDetails ?? ""),
				title: typeof titleOrOndone === "string" ? titleOrOndone : undefined,
				image,
				onclick,
			};
		}

		const notifId = `sm-notif-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
		if (
			typeof opts.onclick === "function" ||
			typeof opts.ondone === "function"
		) {
			notifCallbacks.set(notifId, {
				onclick: opts.onclick,
				ondone: opts.ondone,
			});
			attachNotificationPort();
		}

		const scriptInfo = config.gmInfo.script as { name?: string } | undefined;
		return send({
			type: "gm_notification",
			notificationId: notifId,
			text: String(opts.text ?? ""),
			title: opts.title
				? String(opts.title)
				: (scriptInfo?.name ?? "Scriptmonkey"),
			image: opts.image ? String(opts.image) : undefined,
			silent: Boolean(opts.silent),
			timeout: typeof opts.timeout === "number" ? opts.timeout : undefined,
		}).then(() => {});
	};

	if (granted.has("GM.addStyle")) {
		gm.addStyle = (css: string) => Promise.resolve(addStyle(css));
	}
	if (granted.has("GM.log")) {
		gm.log = (...args: unknown[]) => {
			log(...args);
			return Promise.resolve();
		};
	}
	if (granted.has("GM.setClipboard")) {
		gm.setClipboard = (data: string, info?: string | Record<string, unknown>) =>
			setClipboard(data, info);
	}
	if (granted.has("GM.getValue")) {
		gm.getValue = getValueAsync;
	}
	if (granted.has("GM.setValue")) {
		gm.setValue = setValueAsync;
	}
	if (granted.has("GM.deleteValue")) {
		gm.deleteValue = deleteValueAsync;
	}
	if (granted.has("GM.listValues")) {
		gm.listValues = listValuesAsync;
	}
	if (granted.has("GM.xmlHttpRequest")) {
		gm.xmlHttpRequest = (details: GmXhrDetails) =>
			xmlHttpRequest(details, true);
	}
	if (granted.has("GM.xmlhttpRequest")) {
		gm.xmlhttpRequest = (details: GmXhrDetails) =>
			xmlHttpRequest(details, true);
	}
	if (granted.has("GM.openInTab")) {
		gm.openInTab = (url: string, options?: boolean | GmOpenInTabOptions) =>
			openInTab(url, options).promise;
	}
	if (granted.has("GM.registerMenuCommand")) {
		gm.registerMenuCommand = (
			caption: string,
			onClick: () => void,
			optionsOrAccessKey?: string | GmMenuCommandOptions,
		) =>
			Promise.resolve(
				registerMenuCommand(caption, onClick, optionsOrAccessKey),
			);
	}
	if (granted.has("GM.unregisterMenuCommand")) {
		gm.unregisterMenuCommand = (idOrCaption: string) => {
			unregisterMenuCommand(idOrCaption);
			return Promise.resolve();
		};
	}
	if (granted.has("GM.getResourceText")) {
		gm.getResourceText = (name: string) =>
			Promise.resolve(getResourceText(name));
	}
	if (granted.has("GM.getResourceUrl")) {
		gm.getResourceUrl = (name: string) => Promise.resolve(getResourceUrl(name));
	}
	if (granted.has("GM.getResourceURL")) {
		gm.getResourceURL = (name: string) => Promise.resolve(getResourceUrl(name));
	}
	if (granted.has("GM.notification")) {
		gm.notification = notification;
	}

	return {
		GM: gm,
		GM_info: config.gmInfo,
		GM_addStyle: granted.has("GM_addStyle") ? addStyle : undefined,
		GM_log: granted.has("GM_log") ? log : undefined,
		GM_setClipboard: granted.has("GM_setClipboard")
			? (data, info, cb) => {
					void setClipboard(data, info, cb);
				}
			: undefined,
		GM_getValue: granted.has("GM_getValue") ? getValueSync : undefined,
		GM_setValue: granted.has("GM_setValue") ? setValueSync : undefined,
		GM_deleteValue: granted.has("GM_deleteValue") ? deleteValueSync : undefined,
		GM_listValues: granted.has("GM_listValues") ? listValuesSync : undefined,
		GM_xmlhttpRequest: granted.has("GM_xmlhttpRequest")
			? (details) => xmlHttpRequest(details, false)
			: undefined,
		GM_openInTab: granted.has("GM_openInTab")
			? (url, options) => openInTab(url, options).handle
			: undefined,
		GM_registerMenuCommand: granted.has("GM_registerMenuCommand")
			? registerMenuCommand
			: undefined,
		GM_unregisterMenuCommand: granted.has("GM_unregisterMenuCommand")
			? unregisterMenuCommand
			: undefined,
		GM_getResourceText: granted.has("GM_getResourceText")
			? getResourceText
			: undefined,
		GM_getResourceURL: granted.has("GM_getResourceURL")
			? getResourceUrl
			: undefined,
		GM_notification: granted.has("GM_notification")
			? (a, b, c, d) => {
					void notification(a, b, c, d);
				}
			: undefined,
	};
}
