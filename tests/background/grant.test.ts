import { beforeEach, describe, expect, it } from "vitest";
import {
	buildGmInfo,
	buildInjectedCode,
	hasAnyGrant,
	normalizeGrants,
	resolveGrants,
} from "../../src/background/grant";
import { parseMetadata } from "../../src/background/utils";
import type { Script } from "../../src/types";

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
});

describe("buildGmInfo & buildInjectedCode", () => {
	beforeEach(() => {
		document.body.innerHTML = "";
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

		const code = buildInjectedCode(makeScript(src), "0.13.0");
		// biome-ignore lint/security/noGlobalEval: executing generated wrapper code in unit test
		globalThis.eval(code);

		expect(document.body.dataset.handler).toBe("Scriptmonkey");
		expect(document.body.dataset.sameInfo).toBe("true");
		expect(document.body.dataset.hasUnsafeWindow).toBe("true");
		expect(document.body.dataset.hasSecret).toBe("true");
		expect("localSecret" in window).toBe(false);
	});
});
