import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildGmInfo,
	hasAnyGrant,
	needsBackgroundMessaging,
	needsNotificationsPermission,
	normalizeGrants,
	resolveGrants,
	wrapUserScript,
} from "../../../src/background/greasemonkey/grant";
import {
	parseResources,
	resolveScriptResources,
} from "../../../src/background/greasemonkey/resources";
import { parseMetadata } from "../../../src/background/utils";
import type { CachedResource, Script } from "../../../src/types";

function makeScript(source: string, overrides: Partial<Script> = {}): Script {
	return {
		id: "script-1",
		filename: "test.user.js",
		source,
		meta: parseMetadata(source),
		enabled: true,
		createdAt: 0,
		...overrides,
	};
}

function runCode(code: string): void {
	// biome-ignore lint/security/noGlobalEval: executing generated wrapper code in unit test
	globalThis.eval(code);
}

interface MockPort {
	name: string;
	postMessage: ReturnType<typeof vi.fn>;
	disconnect: ReturnType<typeof vi.fn>;
	onMessage: { addListener: (fn: (msg: unknown) => void) => void };
	onDisconnect: { addListener: (fn: () => void) => void };
	emitMessage: (msg: unknown) => void;
	emitDisconnect: () => void;
}

function setupMockChrome(
	sendHandler: (msg: Record<string, unknown>) => Promise<unknown> | unknown,
) {
	const sendMessage = vi.fn(async (msg: Record<string, unknown>) =>
		sendHandler(msg),
	);
	const ports: MockPort[] = [];
	const connect = vi.fn(({ name }: { name: string }) => {
		const msgListeners: ((msg: unknown) => void)[] = [];
		const disconnectListeners: (() => void)[] = [];
		const port: MockPort = {
			name,
			postMessage: vi.fn(),
			disconnect: vi.fn(),
			onMessage: { addListener: (fn) => msgListeners.push(fn) },
			onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
			emitMessage: (msg) => {
				for (const fn of msgListeners) fn(msg);
			},
			emitDisconnect: () => {
				for (const fn of disconnectListeners) fn();
			},
		};
		ports.push(port);
		return port;
	});
	vi.stubGlobal("chrome", {
		runtime: { sendMessage, connect },
	});
	return { sendMessage, connect, ports };
}

describe("normalizeGrants & resolveGrants", () => {
	it("defaults omitted @grant to none in MAIN world", () => {
		expect(normalizeGrants(undefined)).toEqual([]);
		const resolved = resolveGrants(undefined);
		expect(resolved.isNone).toBe(true);
		expect(resolved.world).toBe("MAIN");
		expect(resolved.grants.size).toBe(0);
	});

	it("handles legacy single-string @grant", () => {
		const resolved = resolveGrants("GM_addStyle");
		expect(resolved.isNone).toBe(false);
		expect(resolved.world).toBe("USER_SCRIPT");
		expect(resolved.grants.has("GM_addStyle")).toBe(true);
	});

	it("gives @grant none precedence when mixed with privileged grants", () => {
		const resolved = resolveGrants([
			"GM_setValue",
			"none",
			"GM.xmlHttpRequest",
		]);
		expect(resolved.isNone).toBe(true);
		expect(resolved.world).toBe("MAIN");
		expect(resolved.grants.size).toBe(0);
		expect(hasAnyGrant(["GM_setValue", "none"], "GM_setValue")).toBe(false);
	});

	it("keeps MAIN world when only always-available grants are listed", () => {
		const resolved = resolveGrants(["unsafeWindow", "GM_info", "GM.info"]);
		expect(resolved.isNone).toBe(false);
		expect(resolved.world).toBe("MAIN");
	});

	it("uses USER_SCRIPT world and deduplicates privileged grants", () => {
		const resolved = resolveGrants([
			"GM_getValue",
			"GM_getValue",
			"GM.setValue",
		]);
		expect(resolved.isNone).toBe(false);
		expect(resolved.world).toBe("USER_SCRIPT");
		expect(Array.from(resolved.grants)).toEqual(["GM_getValue", "GM.setValue"]);
		expect(hasAnyGrant(["GM_getValue"], "GM_getValue", "GM.getValue")).toBe(
			true,
		);
		expect(hasAnyGrant(["GM_getValue"], "GM_setValue")).toBe(false);
	});

	it("enables background messaging only for service-worker-backed grants", () => {
		expect(needsBackgroundMessaging(undefined)).toBe(false);
		expect(needsBackgroundMessaging(["none", "GM_getValue"])).toBe(false);
		expect(
			needsBackgroundMessaging(["GM_addStyle", "GM_log", "GM_setClipboard"]),
		).toBe(false);
		expect(needsBackgroundMessaging(["GM_addStyle", "GM_getValue"])).toBe(true);
		expect(needsBackgroundMessaging(["GM.setValue"])).toBe(true);
		expect(needsBackgroundMessaging(["GM_xmlhttpRequest"])).toBe(true);
		expect(needsBackgroundMessaging(["GM.xmlHttpRequest"])).toBe(true);
		expect(needsBackgroundMessaging(["GM_openInTab"])).toBe(true);
		expect(needsBackgroundMessaging(["GM.openInTab"])).toBe(true);
		expect(needsBackgroundMessaging(["GM_registerMenuCommand"])).toBe(true);
		expect(needsBackgroundMessaging(["GM.unregisterMenuCommand"])).toBe(true);
		expect(needsBackgroundMessaging(["GM_notification"])).toBe(true);
		expect(needsBackgroundMessaging(["GM.notification"])).toBe(true);
		expect(needsNotificationsPermission(["GM_addStyle"])).toBe(false);
		expect(needsNotificationsPermission(["none", "GM_notification"])).toBe(
			false,
		);
		expect(needsNotificationsPermission(["GM_notification"])).toBe(true);
		expect(needsNotificationsPermission(["GM.notification"])).toBe(true);
	});
});

describe("buildGmInfo & wrapUserScript", () => {
	beforeEach(() => {
		document.head.innerHTML = "";
		document.body.innerHTML = "";
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("populates standard GM_info fields", () => {
		const src = `// ==UserScript==
// @name        Info Script
// @namespace   https://example.com
// @version     2.1.0
// @description Checks GM_info
// @match       https://example.com/*
// @grant       GM_addStyle
// ==/UserScript==
console.log(1);`;
		const info = buildGmInfo(makeScript(src), "0.13.0") as {
			scriptHandler: string;
			version: string;
			scriptMetaStr: string;
			script: {
				name: string;
				version: string;
				grant: string[];
			};
		};

		expect(info.scriptHandler).toBe("Scriptmonkey");
		expect(info.version).toBe("0.13.0");
		expect(info.scriptMetaStr).toContain("// ==UserScript==");
		expect(info.script.name).toBe("Info Script");
		expect(info.script.version).toBe("2.1.0");
		expect(info.script.grant).toEqual(["GM_addStyle"]);
	});

	it("exposes GM_info, GM.info, and unsafeWindow in an isolated closure", () => {
		const src = `// ==UserScript==
// @name  Grant None Check
// @match https://example.com/*
// @grant none
// ==/UserScript==
const localSecret = "scoped";
document.body.dataset.handler = GM_info.scriptHandler;
document.body.dataset.sameInfo = String(GM.info === GM_info);
document.body.dataset.hasUnsafeWindow = String(unsafeWindow === window);
document.body.dataset.hasSecret = String(localSecret === "scoped");`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.13.0",
		});
		runCode(code);

		expect(document.body.dataset.handler).toBe("Scriptmonkey");
		expect(document.body.dataset.sameInfo).toBe("true");
		expect(document.body.dataset.hasUnsafeWindow).toBe("true");
		expect(document.body.dataset.hasSecret).toBe("true");
		expect("localSecret" in window).toBe(false);
	});

	it("only exposes explicitly granted APIs and supports GM_addStyle, GM_log, and GM_setClipboard", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});
		const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

		const src = `// ==UserScript==
// @name  Local APIs
// @match https://example.com/*
// @grant GM_addStyle
// @grant GM_log
// @grant GM.setClipboard
// ==/UserScript==
GM_addStyle("body { color: green; }");
GM_log("hello-gm");
document.body.dataset.hasAddStyle = String(typeof GM_addStyle === "function");
document.body.dataset.hasGmAddStyle = String(typeof GM.addStyle === "function");
document.body.dataset.hasGetValue = String(typeof GM_getValue === "function");
document.body.dataset.hasLegacyClip = String(typeof GM_setClipboard === "function");
window.__clipDone = GM.setClipboard("copied-value");`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.13.0",
		});
		runCode(code);
		await (window as unknown as { __clipDone: Promise<void> }).__clipDone;

		expect(document.head.querySelector("style")?.textContent).toBe(
			"body { color: green; }",
		);
		expect(logSpy).toHaveBeenCalledWith("hello-gm");
		expect(writeText).toHaveBeenCalledWith("copied-value");
		expect(document.body.dataset.hasAddStyle).toBe("true");
		expect(document.body.dataset.hasGmAddStyle).toBe("false");
		expect(document.body.dataset.hasGetValue).toBe("false");
		expect(document.body.dataset.hasLegacyClip).toBe("false");
	});

	it("supports sync GM_* and async GM.* storage APIs", async () => {
		const store: Record<string, unknown> = { seed: 41 };
		const { sendMessage } = setupMockChrome((msg) => {
			if (msg.type === "gm_getValue") {
				const k = String(msg.key);
				return { found: k in store, value: store[k] };
			}
			if (msg.type === "gm_setValue") {
				store[String(msg.key)] = msg.value;
				return { ok: true };
			}
			if (msg.type === "gm_deleteValue") {
				delete store[String(msg.key)];
				return { ok: true };
			}
			if (msg.type === "gm_listValues") {
				return { keys: Object.keys(store) };
			}
			return null;
		});

		const src = `// ==UserScript==
// @name  Storage Test
// @match https://example.com/*
// @grant GM_getValue
// @grant GM_setValue
// @grant GM_deleteValue
// @grant GM_listValues
// @grant GM.getValue
// @grant GM.setValue
// @grant GM.deleteValue
// @grant GM.listValues
// ==/UserScript==
const initial = GM_getValue("seed", 0);
const fallback = GM_getValue("missing", "def");
GM_setValue("seed", initial + 1);
GM_setValue("temp", "x");
const keysBefore = GM_listValues().join(",");
GM_deleteValue("temp");
const keysAfter = GM_listValues().join(",");
document.body.dataset.sync = [initial, fallback, GM_getValue("seed"), keysBefore, keysAfter].join("|");

window.__asyncDone = (async () => {
  await GM.setValue("asyncKey", { ok: true });
  const fetched = await GM.getValue("asyncKey");
  const keys = await GM.listValues();
  await GM.deleteValue("asyncKey");
  const afterDel = await GM.getValue("asyncKey", "gone");
  return { fetched, keys, afterDel };
})();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.13.0",
			token: "tok-storage",
			initialValues: { seed: 41 },
		});
		runCode(code);

		expect(document.body.dataset.sync).toBe("41|def|42|seed,temp|seed");
		const asyncResult = await (
			window as unknown as { __asyncDone: Promise<Record<string, unknown>> }
		).__asyncDone;
		expect(asyncResult.fetched).toEqual({ ok: true });
		expect(asyncResult.keys).toEqual(["seed", "asyncKey"]);
		expect(asyncResult.afterDel).toBe("gone");
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				__scriptmonkey: true,
				token: "tok-storage",
				type: "gm_setValue",
				key: "seed",
				value: 42,
			}),
		);
	});

	it("supports GM_xmlhttpRequest and GM.xmlHttpRequest (json, binary, document, abort, timeout)", async () => {
		const { sendMessage } = setupMockChrome((msg) => {
			if (msg.type === "gm_xmlhttpRequest") {
				if (String(msg.url).includes("/json")) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						responseHeaders: "content-type: application/json",
						finalUrl: msg.url,
						mimeType: "application/json",
						bodyText: JSON.stringify({ hello: "world" }),
					};
				}
				if (String(msg.url).includes("/bin")) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						responseHeaders: "",
						finalUrl: msg.url,
						mimeType: "application/octet-stream",
						bodyBase64: btoa("ABC"),
					};
				}
				if (String(msg.url).includes("/doc")) {
					return {
						ok: true,
						status: 200,
						statusText: "OK",
						responseHeaders: "",
						finalUrl: msg.url,
						mimeType: "text/html",
						bodyText: "<h1>Parsed</h1>",
					};
				}
				if (String(msg.url).includes("/timeout")) {
					return { timedOut: true };
				}
			}
			return { ok: true };
		});

		const src = `// ==UserScript==
// @name  XHR Test
// @match https://example.com/*
// @grant GM_xmlhttpRequest
// @grant GM.xmlHttpRequest
// ==/UserScript==
window.__xhrResult = (async () => {
  const jsonRes = await GM.xmlHttpRequest({
    url: "https://api.example.test/json",
    responseType: "json",
    context: "ctx-1",
  });
  const binRes = await GM.xmlHttpRequest({
    url: "https://api.example.test/bin",
    responseType: "arraybuffer",
  });
  const docRes = await GM.xmlHttpRequest({
    url: "https://api.example.test/doc",
    responseType: "document",
  });
  let timedOut = false;
  await new Promise((resolve) => {
    GM_xmlhttpRequest({
      url: "https://api.example.test/timeout",
      ontimeout: () => { timedOut = true; resolve(); },
    });
  });
  let aborted = false;
  const ctrl = GM_xmlhttpRequest({
    url: "https://api.example.test/json",
    onabort: () => { aborted = true; },
  });
  ctrl.abort();
  return {
    json: jsonRes.response,
    context: jsonRes.context,
    bytes: Array.from(new Uint8Array(binRes.response)),
    heading: docRes.response.querySelector("h1")?.textContent,
    timedOut,
    aborted,
    hasGetValue: typeof GM_getValue === "function",
  };
})();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.14.0",
			token: "tok-xhr",
		});
		runCode(code);

		const result = await (
			window as unknown as { __xhrResult: Promise<Record<string, unknown>> }
		).__xhrResult;
		expect(result.json).toEqual({ hello: "world" });
		expect(result.context).toBe("ctx-1");
		expect(result.bytes).toEqual([65, 66, 67]);
		expect(result.heading).toBe("Parsed");
		expect(result.timedOut).toBe(true);
		expect(result.aborted).toBe(true);
		expect(result.hasGetValue).toBe(false);
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "gm_xmlhttpRequest_abort" }),
		);
	});

	it("supports GM_openInTab and GM.openInTab with options and close handle", async () => {
		const { sendMessage } = setupMockChrome((msg) => {
			if (msg.type === "gm_openInTab") {
				return { ok: true, tabId: 42 };
			}
			return { ok: true };
		});

		const src = `// ==UserScript==
// @name  Tab Test
// @match https://example.com/*
// @grant GM_openInTab
// @grant GM.openInTab
// ==/UserScript==
window.__tabResult = (async () => {
  const bgHandle = GM_openInTab("https://example.com/bg", true);
  const tab = await GM.openInTab("https://example.com/docs", { active: false, insert: true });
  let closedNotified = false;
  tab.onclose = () => { closedNotified = true; };
  tab.close();
  return {
    bgClosed: bgHandle.closed,
    tabClosed: tab.closed,
    closedNotified,
    hasXhr: typeof GM_xmlhttpRequest === "function",
  };
})();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.14.0",
			token: "tok-tab",
		});
		runCode(code);

		const result = await (
			window as unknown as { __tabResult: Promise<Record<string, unknown>> }
		).__tabResult;
		expect(result).toEqual({
			bgClosed: false,
			tabClosed: true,
			closedNotified: true,
			hasXhr: false,
		});
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "gm_openInTab",
				url: "https://example.com/bg",
				active: false,
			}),
		);
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "gm_openInTab",
				url: "https://example.com/docs",
				active: false,
				insert: true,
			}),
		);
		expect(sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({ type: "gm_closeTab", tabId: 42 }),
		);
	});

	it("supports GM_registerMenuCommand / GM_unregisterMenuCommand and GM.* equivalents via port", async () => {
		const { ports } = setupMockChrome(() => ({ ok: true }));

		const src = `// ==UserScript==
// @name  Menu Test
// @match https://example.com/*
// @grant GM_registerMenuCommand
// @grant GM_unregisterMenuCommand
// @grant GM.registerMenuCommand
// @grant GM.unregisterMenuCommand
// ==/UserScript==
window.__menuResult = (async () => {
  let count = 0;
  const id1 = GM_registerMenuCommand("Increment", () => { count += 1; });
  const id2 = await GM.registerMenuCommand("Double", () => { count *= 2; }, { id: "custom-double" });
  return {
    id1,
    id2,
    getCount: () => count,
    unregisterById: () => GM_unregisterMenuCommand(id1),
    unregisterByCaption: () => GM.unregisterMenuCommand("Double"),
    hasOpenInTab: typeof GM_openInTab === "function",
  };
})();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.14.0",
			token: "tok-menu",
		});
		runCode(code);

		const result = await (
			window as unknown as {
				__menuResult: Promise<{
					id1: string;
					id2: string;
					getCount: () => number;
					unregisterById: () => void;
					unregisterByCaption: () => Promise<void>;
					hasOpenInTab: boolean;
				}>;
			}
		).__menuResult;

		expect(result.id2).toBe("custom-double");
		expect(result.hasOpenInTab).toBe(false);
		expect(ports).toHaveLength(1);
		expect(ports[0].name).toBe("scriptmonkey-gm");
		expect(ports[0].postMessage).toHaveBeenLastCalledWith(
			expect.objectContaining({
				__scriptmonkey: true,
				type: "gm_syncMenuCommands",
				token: "tok-menu",
				commands: [
					{ id: result.id1, caption: "Increment" },
					{ id: "custom-double", caption: "Double" },
				],
			}),
		);

		ports[0].emitMessage({
			type: "gm_invokeMenuCommand",
			commandId: result.id1,
		});
		ports[0].emitMessage({
			type: "gm_invokeMenuCommand",
			commandId: result.id2,
		});
		expect(result.getCount()).toBe(2);

		result.unregisterById();
		expect(ports[0].postMessage).toHaveBeenLastCalledWith(
			expect.objectContaining({
				type: "gm_syncMenuCommands",
				commands: [{ id: "custom-double", caption: "Double" }],
			}),
		);

		await result.unregisterByCaption();
		expect(ports[0].postMessage).toHaveBeenLastCalledWith(
			expect.objectContaining({
				type: "gm_syncMenuCommands",
				commands: [],
			}),
		);

		// Invoking after unregister should be a no-op.
		ports[0].emitMessage({
			type: "gm_invokeMenuCommand",
			commandId: result.id1,
		});
		expect(result.getCount()).toBe(2);
	});

	it("parses and resolves @resource entries and exposes GM_getResourceText / GM_getResourceURL", async () => {
		expect(
			parseResources([
				"css https://example.com/a.css",
				"logo   https://example.com/logo.png ",
				"invalidline",
			]),
		).toEqual([
			{ name: "css", url: "https://example.com/a.css" },
			{ name: "logo", url: "https://example.com/logo.png" },
		]);

		const body = new TextEncoder().encode("body { color: red; }");
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(body, {
				status: 200,
				headers: { "content-type": "text/css; charset=utf-8" },
			}),
		);

		const resolved = await resolveScriptResources([
			"inline data:text/plain;charset=utf-8,hello%20world",
			"remote https://example.com/theme.css",
		]);

		expect(resolved.inline.text).toBe("hello world");
		expect(resolved.inline.dataUrl).toContain("data:text/plain");
		expect(resolved.remote.text).toBe("body { color: red; }");
		expect(resolved.remote.mimeType).toBe("text/css");
		expect(resolved.remote.dataUrl).toMatch(/^data:text\/css;base64,/);

		const resources: Record<string, CachedResource> = {
			theme: resolved.remote,
		};

		const src = `// ==UserScript==
// @name     Resource Test
// @match    https://example.com/*
// @resource theme https://example.com/theme.css
// @grant    GM_getResourceText
// @grant    GM_getResourceURL
// @grant    GM.getResourceText
// @grant    GM.getResourceUrl
// ==/UserScript==
window.__resResult = (async () => ({
  infoResources: GM_info.script.resources,
  syncText: GM_getResourceText("theme"),
  syncUrl: GM_getResourceURL("theme"),
  asyncText: await GM.getResourceText("theme"),
  asyncUrl: await GM.getResourceUrl("theme"),
  missing: GM_getResourceText("unknown"),
  hasXhr: typeof GM_xmlhttpRequest === "function",
}))();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.14.0",
			resources,
		});
		runCode(code);

		const result = await (
			window as unknown as { __resResult: Promise<Record<string, unknown>> }
		).__resResult;
		expect(result.infoResources).toEqual([
			{ name: "theme", url: "https://example.com/theme.css" },
		]);
		expect(result.syncText).toBe("body { color: red; }");
		expect(result.syncUrl).toBe(resolved.remote.dataUrl);
		expect(result.asyncText).toBe("body { color: red; }");
		expect(result.asyncUrl).toBe(resolved.remote.dataUrl);
		expect(result.missing).toBeUndefined();
		expect(result.hasXhr).toBe(false);
	});

	it("supports GM_notification and GM.notification with onclick/ondone callbacks", async () => {
		const { sendMessage, ports } = setupMockChrome(() => ({ ok: true }));

		const src = `// ==UserScript==
// @name  Notification Test
// @match https://example.com/*
// @grant GM_notification
// @grant GM.notification
// ==/UserScript==
window.__notifResult = (async () => {
  let clicked = false;
  let closedByUser = false;
  GM_notification({
    title: "Alert",
    text: "Hello world",
    onclick: () => { clicked = true; },
    ondone: (byUser) => { closedByUser = Boolean(byUser); },
  });
  await GM.notification("Positional body", "Positional title");
  return {
    getState: () => ({ clicked, closedByUser }),
    hasMenu: typeof GM_registerMenuCommand === "function",
  };
})();`;

		const code = wrapUserScript(makeScript(src), {
			extensionVersion: "0.14.0",
			token: "tok-notif",
		});
		runCode(code);

		const result = await (
			window as unknown as {
				__notifResult: Promise<{
					getState: () => { clicked: boolean; closedByUser: boolean };
					hasMenu: boolean;
				}>;
			}
		).__notifResult;

		expect(result.hasMenu).toBe(false);
		expect(ports).toHaveLength(1);
		expect(ports[0].postMessage).toHaveBeenCalledWith(
			expect.objectContaining({
				__scriptmonkey: true,
				type: "gm_attachPort",
				token: "tok-notif",
			}),
		);

		const notifCalls = sendMessage.mock.calls.filter(
			([m]) => m.type === "gm_notification",
		);
		expect(notifCalls).toHaveLength(2);
		expect(notifCalls[0][0]).toMatchObject({
			title: "Alert",
			text: "Hello world",
		});
		expect(notifCalls[1][0]).toMatchObject({
			title: "Positional title",
			text: "Positional body",
		});

		const notifId = notifCalls[0][0].notificationId;
		ports[0].emitMessage({
			type: "gm_notificationClicked",
			notificationId: notifId,
		});
		ports[0].emitMessage({
			type: "gm_notificationClosed",
			notificationId: notifId,
			byUser: true,
		});
		expect(result.getState()).toEqual({ clicked: true, closedByUser: true });
	});
});
