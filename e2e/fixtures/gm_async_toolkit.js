// ==UserScript==
// @name         GM Async Toolkit
// @namespace    http://scriptmonkey.local/
// @version      1.0.0
// @description  Demonstrates async GM.* APIs: xmlHttpRequest, @resource, clipboard, and openInTab
// @match        https://example.com/*
// @resource     badgeCss data:text/css;charset=utf-8,%23sm-gm-toolkit%7Bposition%3Afixed%3Btop%3A20px%3Bright%3A20px%3Bz-index%3A9999%3Bbackground%3A%230f172a%3Bcolor%3A%23e2e8f0%3Bpadding%3A10px%2014px%3Bborder-radius%3A8px%3Bfont-family%3Asystem-ui%2Csans-serif%3Bfont-size%3A12px%3Bdisplay%3Aflex%3Bgap%3A8px%3Balign-items%3Acenter%3B%7D
// @grant        GM.addStyle
// @grant        GM.xmlHttpRequest
// @grant        GM.getResourceText
// @grant        GM.getResourceUrl
// @grant        GM.setClipboard
// @grant        GM.openInTab
// ==/UserScript==

(async () => {
	"use strict";

	const css = await GM.getResourceText("badgeCss");
	if (css) {
		await GM.addStyle(css);
	}

	const resourceUrl = await GM.getResourceUrl("badgeCss");

	const bar = document.createElement("div");
	bar.id = "sm-gm-toolkit";
	bar.dataset.resourceUrl = resourceUrl ?? "";

	const label = document.createElement("span");
	label.id = "sm-gm-toolkit-output";
	label.textContent = `${GM.info.script.name} Ready`;

	const fetchBtn = document.createElement("button");
	fetchBtn.type = "button";
	fetchBtn.id = "sm-gm-fetch-btn";
	fetchBtn.textContent = "Fetch";
	fetchBtn.addEventListener("click", async () => {
		try {
			const res = await GM.xmlHttpRequest({
				method: "GET",
				url: "http://localhost:8080/gm-api/ping",
				responseType: "json",
			});
			const payload = res.response;
			label.textContent = payload?.message ?? `HTTP ${res.status}`;
		} catch {
			label.textContent = "Fetch failed";
		}
	});

	const copyBtn = document.createElement("button");
	copyBtn.type = "button";
	copyBtn.id = "sm-gm-copy-btn";
	copyBtn.textContent = "Copy";
	copyBtn.addEventListener("click", async () => {
		await GM.setClipboard(location.href);
		label.textContent = "Copied URL";
	});

	const openBtn = document.createElement("button");
	openBtn.type = "button";
	openBtn.id = "sm-gm-open-btn";
	openBtn.textContent = "Open Tab";
	openBtn.addEventListener("click", async () => {
		await GM.openInTab("https://example.com/", { active: false });
		label.textContent = "Tab opened";
	});

	bar.append(label, fetchBtn, copyBtn, openBtn);
	document.body.appendChild(bar);
})();
