export interface GmRuntimeConfig {
	scriptId: string;
	token: string;
	gmInfo: Record<string, unknown>;
	grants: string[];
	initialValues?: Record<string, unknown>;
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
	};
}
