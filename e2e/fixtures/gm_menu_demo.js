// ==UserScript==
// @name         GM Menu & Storage Demo
// @namespace    http://scriptmonkey.local/
// @version      1.0.0
// @description  Demonstrates GM_registerMenuCommand, GM_unregisterMenuCommand, GM_addStyle, and GM_* storage
// @match        https://example.com/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @grant        GM_log
// ==/UserScript==

(() => {
	"use strict";

	GM_addStyle(`
		#sm-gm-widget {
			position: fixed;
			bottom: 20px;
			left: 20px;
			z-index: 9999;
			padding: 12px 16px;
			border-radius: 10px;
			font-family: system-ui, sans-serif;
			font-size: 13px;
			box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
			display: flex;
			align-items: center;
			gap: 10px;
		}
		#sm-gm-widget.dark {
			background: #111827;
			color: #f9fafb;
			border: 1px solid #374151;
		}
		#sm-gm-widget.light {
			background: #ffffff;
			color: #111827;
			border: 1px solid #d1d5db;
		}
		#sm-gm-widget button {
			padding: 4px 8px;
			border-radius: 6px;
			border: 1px solid currentColor;
			background: transparent;
			color: inherit;
			cursor: pointer;
			font-size: 12px;
		}
	`);

	const visits = Number(GM_getValue("visits", 0)) + 1;
	GM_setValue("visits", visits);
	let theme = String(GM_getValue("theme", "dark"));

	const widget = document.createElement("div");
	widget.id = "sm-gm-widget";
	widget.className = theme;

	const status = document.createElement("span");
	status.id = "sm-gm-status";

	const renderStatus = () => {
		const keys = GM_listValues();
		status.textContent = `${GM_info.scriptHandler} v${GM_info.script.version} | Visits: ${GM_getValue("visits", 0)} | Keys: ${keys.length}`;
	};

	const toggleTheme = () => {
		theme = theme === "dark" ? "light" : "dark";
		GM_setValue("theme", theme);
		widget.className = theme;
		renderStatus();
	};

	const toggleBtn = document.createElement("button");
	toggleBtn.type = "button";
	toggleBtn.id = "sm-gm-theme-toggle";
	toggleBtn.textContent = "Toggle Theme";
	toggleBtn.addEventListener("click", toggleTheme);

	widget.append(status, toggleBtn);
	document.body.appendChild(widget);
	renderStatus();

	const themeCmdId = GM_registerMenuCommand("Toggle Theme", toggleTheme);

	const resetCmdId = GM_registerMenuCommand("Reset Visit Counter", () => {
		GM_deleteValue("visits");
		renderStatus();
		GM_log("[GM Menu Demo] Visit counter reset.");
	});

	const hideCmdId = GM_registerMenuCommand("Hide Menu Commands", () => {
		GM_unregisterMenuCommand(themeCmdId);
		GM_unregisterMenuCommand(resetCmdId);
		GM_unregisterMenuCommand(hideCmdId);
	});

	GM_log(`[GM Menu Demo] Loaded on ${location.href} (visits=${visits})`);
})();
