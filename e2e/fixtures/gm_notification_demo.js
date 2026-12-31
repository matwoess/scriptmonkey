// ==UserScript==
// @name         GM Notification Demo
// @namespace    http://scriptmonkey.local/
// @version      1.0.0
// @description  Demonstrates optional notifications permission with GM_notification
// @match        https://example.com/*
// @grant        GM_notification
// ==/UserScript==

(() => {
	"use strict";

	GM_notification({
		title: GM_info.script.name,
		text: `Loaded on ${location.hostname}`,
	});
})();
