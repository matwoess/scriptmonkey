// ==UserScript==
// @name         GM Grant None Precedence Check
// @namespace    http://scriptmonkey.local/
// @version      1.0.0
// @description  Verifies that @grant none disables privileged APIs even when mixed with other @grant tags
// @match        https://example.com/*
// @grant        none
// @grant        GM_setValue
// @grant        GM.xmlHttpRequest
// ==/UserScript==

(() => {
	"use strict";

	const el = document.createElement("div");
	el.id = "sm-grant-none-result";
	el.dataset.hasGmInfo = String(typeof GM_info === "object" && Boolean(GM.info));
	el.dataset.hasUnsafeWindow = String(typeof unsafeWindow === "object");
	el.dataset.hasSetValue = String(typeof GM_setValue === "function");
	el.dataset.hasXhr = String(typeof GM.xmlHttpRequest === "function");
	el.textContent = "Grant check complete";
	document.body.appendChild(el);
})();
