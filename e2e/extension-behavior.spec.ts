import fs from "node:fs";
import path from "node:path";
import type { BrowserContext, Frame } from "@playwright/test";
import { expect, test } from "./fixtures";

async function enableUserScripts(
	context: BrowserContext,
	extensionId: string,
): Promise<void> {
	const extPage = await context.newPage();
	await extPage.goto(`chrome://extensions/?id=${extensionId}`);
	const toggle = extPage.locator("#allow-user-scripts #crToggle");
	if ((await toggle.count()) > 0) {
		const checked = await toggle.getAttribute("aria-pressed");
		if (checked !== "true") {
			await toggle.click();
		}
	}
	await extPage.close();
}

test.describe("Scriptmonkey Advanced E2E", () => {
	test.beforeEach(async ({ context }) => {
		// Serve our styled mock page for any example.com URL
		const mockPage = fs.readFileSync(
			path.join(import.meta.dirname, "mock-page.html"),
			"utf-8",
		);
		await context.route("https://example.com/**", (route) => {
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: mockPage,
			});
		});
	});

	test("should import multiple scripts at once from a fresh install", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/index.html`);
		await expect(page.locator("#count")).toHaveText("0 scripts");

		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		const paraCountScript = path.join(
			import.meta.dirname,
			"fixtures/paragraph_counter.js",
		);

		await page
			.locator("input[type='file']")
			.setInputFiles([addBtnScript, paraCountScript]);

		// Both scripts must appear — this was broken on fresh install
		await expect(page.locator("#count")).toHaveText("2 scripts");
		await expect(page.locator(".script-name")).toHaveCount(2);
	});

	test("should reject invalid file imports with an error message", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/index.html`);
		await expect(page.locator("#count")).toHaveText("0 scripts");

		await page.locator("input[type='file']").setInputFiles({
			name: "text-file.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("Hello world"),
		});

		await expect(page.locator("#add-error")).toBeVisible();
		await expect(page.locator("#add-error")).toContainText(
			'Invalid file extension for "text-file.txt"',
		);
		await expect(page.locator("#count")).toHaveText("0 scripts");
	});

	test("should manage scripts, active/inactive lists, and badge", async ({
		page,
		extensionId,
		context,
	}) => {
		// 1. Open popup
		await page.goto(`chrome-extension://${extensionId}/index.html`);
		await expect(page.locator("h1", { hasText: "Scriptmonkey" })).toBeVisible();

		// 2. Upload test scripts
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		const paraCountScript = path.join(
			import.meta.dirname,
			"fixtures/paragraph_counter.js",
		);

		await page
			.locator("input[type='file']")
			.setInputFiles([addBtnScript, paraCountScript]);

		// Verify they appear in "Other scripts" (since current URL is chrome-extension://...)
		await expect(page.locator("#other-list .script-name")).toHaveCount(2);

		// 3. Navigate to Site A (Matches both scripts)
		const targetPage = await context.newPage();
		await targetPage.goto("https://example.com/site-a/");

		// Add script tags manually to simulate injection
		// (since Playwright blocks real userScripts injection automatically due to missing UI permission toggle)
		await targetPage.addScriptTag({ path: addBtnScript });
		await targetPage.addScriptTag({ path: paraCountScript });

		// Verify injections work on the styled page
		await expect(
			targetPage.locator("button", { hasText: "Test Button" }),
		).toBeVisible();
		// Wait for paragraph counter to inject (it has a 1.5s timeout to simulate slow SPAs)
		await expect(
			targetPage.locator("div", { hasText: "Paragraphs: 3" }),
		).toBeVisible({ timeout: 5000 });

		// Check Popup state for Site A
		// Bring targetPage to front so it is the active tab when popup queries chrome.tabs
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#active-list .script-name")).toHaveCount(2);
		await expect(page.locator("#other-list")).toBeHidden(); // No other scripts

		// Check Badge for Site A (should be "2")
		let [background] = context.serviceWorkers();
		if (!background) background = await context.waitForEvent("serviceworker");

		const targetUrlA = targetPage.url();
		const badgeTextA = await background.evaluate(async (url) => {
			return new Promise((resolve) => {
				chrome.tabs.query({ url }, (tabs) => {
					if (tabs[0]?.id) {
						chrome.action.getBadgeText({ tabId: tabs[0].id }, resolve);
					} else resolve(null);
				});
			});
		}, targetUrlA);
		expect(badgeTextA).toBe("2");

		// 4. Navigate to Site B (Matches ONLY paragraph_counter)
		await targetPage.bringToFront();
		await targetPage.goto("https://example.com/site-b/");
		// Add only paragraph counter for site B simulation
		await targetPage.addScriptTag({ path: paraCountScript });

		// Check Popup state for Site B
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#active-list .script-name")).toHaveCount(1);
		await expect(page.locator("#active-list .script-name")).toHaveText(
			"Test Script - Paragraph Counter",
		);
		await expect(page.locator("#other-list .script-name")).toHaveCount(1);
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Test Script - Add Button",
		);

		// Check Badge for Site B (should be "1")
		const targetUrlB = targetPage.url();
		const badgeTextB = await background.evaluate(async (url) => {
			return new Promise((resolve) => {
				chrome.tabs.query({ url }, (tabs) => {
					if (tabs[0]?.id) {
						chrome.action.getBadgeText({ tabId: tabs[0].id }, resolve);
					} else resolve(null);
				});
			});
		}, targetUrlB);
		expect(badgeTextB).toBe("1");

		// 5. Remove script
		const removeBtn = page
			.locator("#other-list .script-item", {
				hasText: "Test Script - Add Button",
			})
			.locator(".btn-remove");
		await removeBtn.click();
		await page.locator("#confirm-ok").waitFor({ state: "visible" });
		await page.locator("#confirm-ok").click();

		// Verify it's gone
		await expect(page.locator("#other-list")).toBeHidden();
	});

	test("should show script details overlay and allow editing/saving and deleting from details overlay", async ({
		page,
		extensionId,
		context,
	}) => {
		// 1. Open popup
		await page.goto(`chrome-extension://${extensionId}/index.html`);

		// 2. Upload a test script
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("input[type='file']").setInputFiles([addBtnScript]);

		// Verify script exists
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Test Script - Add Button",
		);

		// 3. Click the script info card button to open details overlay
		await page.locator("#other-list .script-info").click();

		// Verify details overlay shows up and is visible
		const detailsModal = page.locator("#details-modal");
		await expect(detailsModal).toBeVisible();

		// Verify detailed fields inside details modal
		await expect(
			detailsModal
				.locator(".detail-row")
				.filter({ has: page.locator(".detail-label", { hasText: /^Name$/ }) })
				.locator(".detail-val"),
		).toHaveText("Test Script - Add Button");
		await expect(
			detailsModal
				.locator(".detail-row")
				.filter({
					has: page.locator(".detail-label", { hasText: /^Matches$/ }),
				})
				.locator(".detail-val"),
		).toContainText("https://example.com/site-a/*");

		// 4. Click "Edit script" and wait for the editor page to open
		const [editorPage] = await Promise.all([
			context.waitForEvent("page"),
			detailsModal.locator("#btn-edit-script").click(),
		]);

		editorPage.on("console", (msg) => {
			console.log(`[BROWSER CONSOLE] ${msg.text()}`);
		});

		// Verify editor page loaded successfully and displays the script name
		await expect(editorPage.locator(".editor-title-block h2")).toHaveText(
			"Test Script - Add Button",
		);

		// The Save button should initially be disabled because there are no changes
		const saveButton = editorPage.locator("#btn-save-script");
		await expect(saveButton).toBeDisabled();

		// Status should show "Saved" initially
		await expect(editorPage.locator(".status-badge.tag-saved")).toHaveText(
			"Saved",
		);

		// 5. Trigger a syntax error by typing invalid syntax
		const editorContent = editorPage.locator(".cm-content");
		await editorContent.focus();
		await editorPage.keyboard.press("Control+A");
		await editorPage.keyboard.press("Backspace");
		await editorPage.keyboard.type("const = 5;");

		// Wait for CodeMirror parse tree/evaluation to detect error
		await expect(saveButton).toBeDisabled();
		await expect(editorPage.locator("#syntax-error-banner")).toBeVisible();
		await expect(editorPage.locator(".status-badge.tag-error")).toHaveText(
			"Error",
		);

		// 6. Fix syntax error to make it valid code but modified
		await editorPage.keyboard.press("Control+A");
		await editorPage.keyboard.press("Backspace");
		await editorPage.keyboard.type("console.log('syntax is now fixed');");

		// The Save button must be enabled now since there is valid syntax and changes exist
		await expect(saveButton).toBeEnabled();
		await expect(editorPage.locator(".status-badge.tag-unsaved")).toHaveText(
			"Unsaved changes",
		);
		await expect(editorPage.locator("#syntax-error-banner")).toBeHidden();

		// 7. Click Save button
		await saveButton.click();

		// Save status should show "Saved" and Save button should disable
		await expect(editorPage.locator(".status-badge.tag-saved")).toHaveText(
			"Saved",
		);
		await expect(saveButton).toBeDisabled();

		// Close the editor page
		await editorPage.close();

		// 8. Go back to popup tab, reload or verify changes persist
		await page.reload();

		// Reopen the details modal
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();

		// Click "Delete" button inside details modal
		await detailsModal.locator("#btn-delete-details").click();

		// Confirm modal should pop up
		const confirmModal = page.locator("#confirm-modal");
		await expect(confirmModal).toBeVisible();
		await page.locator("#confirm-ok").click();

		// Verify script is completely removed
		await expect(page.locator("#other-list")).toBeHidden();
	});

	test("should detect updates and update script successfully", async ({
		page,
		extensionId,
		context,
	}) => {
		page.on("console", (msg) => {
			console.log(`[POPUP CONSOLE] ${msg.text()}`);
		});
		// 1. Open popup
		await page.goto(`chrome-extension://${extensionId}/index.html`);

		// 2. Upload test script (which starts at version 1.0)
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("input[type='file']").setInputFiles([addBtnScript]);

		// Verify script exists in popup
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Test Script - Add Button",
		);

		// 3. Open details overlay, click "Edit script"
		const detailsModal = page.locator("#details-modal");
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();

		const [editorPage] = await Promise.all([
			context.waitForEvent("page"),
			detailsModal.locator("#btn-edit-script").click(),
		]);

		// Verify editor page loaded successfully
		await expect(editorPage.locator(".editor-title-block h2")).toHaveText(
			"Test Script - Add Button",
		);

		// 4. Downgrade version to 0.9 in the source code
		const editorContent = editorPage.locator(".cm-content");
		await editorContent.focus();
		await editorPage.keyboard.press("Control+A");
		await editorPage.keyboard.press("Backspace");

		// Construct the downgraded script content
		const downgradedSource = `// ==UserScript==
// @name         Test Script - Add Button
// @namespace    http://scriptmonkey.local/
// @version      0.9
// @description  Adds a simple floating button to site-a
// @match        https://example.com/site-a/*
// @grant        none
// @updateURL    http://localhost:8080/add_button.user.js
// ==/UserScript==

console.log('downgraded');
`;

		await editorPage.keyboard.type(downgradedSource);

		// Save the editor changes
		const saveButton = editorPage.locator("#btn-save-script");
		await expect(saveButton).toBeEnabled();
		await saveButton.click();
		await expect(editorPage.locator(".status-badge.tag-saved")).toHaveText(
			"Saved",
		);

		// Close the editor window
		await editorPage.close();

		// 5. Go back to popup tab, reload
		await page.reload();

		// Reopen the details modal to confirm version is 0.9
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();
		await expect(
			detailsModal
				.locator(".detail-row")
				.filter({
					has: page.locator(".detail-label", { hasText: /^Version$/ }),
				})
				.locator(".detail-val"),
		).toHaveText("0.9");

		// Close details modal
		await detailsModal.locator("#btn-close-details").click();
		await expect(detailsModal).toBeHidden();

		// 6. Click "Check for updates"
		const updateStatus = page.locator("#update-status");
		await page.locator("button", { hasText: "Check for updates" }).click();

		// Wait for updates check to complete and status to update
		await expect(updateStatus).toHaveText("1 update available", {
			timeout: 10000,
		});

		// Verify the update button next to the script is visible
		const scriptItem = page.locator("#other-list .script-item", {
			hasText: "Test Script - Add Button",
		});
		await expect(scriptItem.locator(".script-update")).toContainText(
			"Update available: 0.9 -> 1.0",
		);
		const updateBtn = scriptItem.locator(".btn-update");
		await expect(updateBtn).toBeVisible();

		// 7. Click the Update button
		await updateBtn.click();

		// Update status should clear/change
		await expect(updateBtn).toBeHidden({ timeout: 10000 });

		// 8. Re-open details overlay and verify the version is back to 1.0
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();
		await expect(
			detailsModal
				.locator(".detail-row")
				.filter({
					has: page.locator(".detail-label", { hasText: /^Version$/ }),
				})
				.locator(".detail-val"),
		).toHaveText("1.0");

		// Close details modal and clean up by deleting
		await detailsModal.locator("#btn-delete-details").click();
		await page.locator("#confirm-ok").click();
		await expect(page.locator("#other-list")).toBeHidden();
	});

	test("should trigger save via Ctrl+S keypress and prompt warning on closing with unsaved changes", async ({
		page,
		extensionId,
		context,
	}) => {
		// 1. Open popup
		await page.goto(`chrome-extension://${extensionId}/index.html`);

		// 2. Upload test script
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("input[type='file']").setInputFiles([addBtnScript]);

		// 3. Open details overlay, click "Edit script"
		const detailsModal = page.locator("#details-modal");
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();

		const [editorPage] = await Promise.all([
			context.waitForEvent("page"),
			detailsModal.locator("#btn-edit-script").click(),
		]);

		// 4. Modify the code
		const editorContent = editorPage.locator(".cm-content");
		await editorContent.click();
		await editorPage.keyboard.press("Control+A");
		await editorPage.keyboard.press("Backspace");
		await editorPage.keyboard.type("console.log('saved via ctrl+s shortcut');");

		// Verify it shows unsaved changes status
		await expect(editorPage.locator(".status-badge.tag-unsaved")).toHaveText(
			"Unsaved changes",
		);

		// 5. Save using Ctrl+S
		await editorPage.keyboard.press("Control+S");

		// Verify status becomes "Saved" and save button is disabled
		await expect(editorPage.locator(".status-badge.tag-saved")).toHaveText(
			"Saved",
		);
		await expect(editorPage.locator("#btn-save-script")).toBeDisabled();

		// 6. Make a new change so it becomes unsaved again
		await editorContent.click();
		await editorPage.keyboard.type("\n// new unsaved comment");

		await expect(editorPage.locator(".status-badge.tag-unsaved")).toHaveText(
			"Unsaved changes",
		);

		// 7. Try to reload the page and verify beforeunload dialog prompts
		let beforeUnloadFired = false;
		editorPage.on("dialog", async (dialog) => {
			if (dialog.type() === "beforeunload") {
				beforeUnloadFired = true;
				await dialog.accept(); // Allow navigation/reload to proceed
			}
		});

		// Click the header to guarantee a top-level user gesture is registered by Chromium
		await editorPage.locator(".editor-view-header").click();

		// Trigger reload which fires beforeunload
		await editorPage.reload();
		expect(beforeUnloadFired).toBe(true);

		// Now close the editor page
		await editorPage.close();

		// Clean up by deleting the script from popup
		await page.reload();
		await page.locator("#other-list .script-info").click();
		await expect(detailsModal).toBeVisible();
		await detailsModal.locator("#btn-delete-details").click();
		await page.locator("#confirm-ok").click();
		await expect(page.locator("#other-list")).toBeHidden();
	});

	test("should not reload target page when deleting an inactive script or a script that does not match current url", async ({
		page,
		extensionId,
		context,
	}) => {
		// 1. Open popup
		await page.goto(`chrome-extension://${extensionId}/index.html`);

		// 2. Upload both test scripts (Add Button and Paragraph Counter)
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		const paraCountScript = path.join(
			import.meta.dirname,
			"fixtures/paragraph_counter.js",
		);
		await page
			.locator("input[type='file']")
			.setInputFiles([addBtnScript, paraCountScript]);

		// Wait for the scripts to be loaded and rendered in the popup
		await expect(page.locator("#other-list .script-name")).toHaveCount(2);

		// 3. Open a target page: Site B (Matches ONLY paragraph_counter)
		const targetPage = await context.newPage();
		await targetPage.goto("https://example.com/site-b/");

		// Bring targetPage to front so popup operates on it
		await targetPage.bringToFront();
		await page.reload();

		// Verification:
		// Active list should have "Test Script - Paragraph Counter" (enabled by default)
		// Other list should have "Test Script - Add Button" (enabled by default, but does not match URL)
		await expect(page.locator("#active-list .script-name")).toHaveText(
			"Test Script - Paragraph Counter",
		);
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Test Script - Add Button",
		);

		// Let's first make sure we can disable/inactive "Test Script - Paragraph Counter"
		// 4. Disable Paragraph Counter script by clicking the slider
		const toggleSlider = page
			.locator("#active-list .script-item", {
				hasText: "Test Script - Paragraph Counter",
			})
			.locator(".toggle .slider");
		await Promise.all([targetPage.waitForNavigation(), toggleSlider.click()]);

		// Now Paragraph Counter script is inactive (disabled)
		// Let's delete this inactive script and verify targetPage does NOT reload.
		let reloaded = false;
		const onNavigate = (frame: Frame) => {
			if (frame === targetPage.mainFrame()) reloaded = true;
		};
		targetPage.on("framenavigated", onNavigate);

		// Remove Paragraph Counter
		const removeParaBtn = page
			.locator("#active-list .script-item", {
				hasText: "Test Script - Paragraph Counter",
			})
			.locator(".btn-remove");
		await removeParaBtn.click();
		await page.locator("#confirm-ok").click();

		// Wait to ensure no reload happened
		await page.waitForTimeout(1000);
		expect(reloaded).toBe(false);

		// Now let's try deleting the active but non-matching script (Add Button)
		// Add Button is active (enabled) but does not match URL (in other-list)
		const removeAddBtn = page
			.locator("#other-list .script-item", {
				hasText: "Test Script - Add Button",
			})
			.locator(".btn-remove");
		await removeAddBtn.click();
		await page.locator("#confirm-ok").click();

		// Wait to ensure no reload happened
		await page.waitForTimeout(1000);
		expect(reloaded).toBe(false);

		targetPage.off("framenavigated", onNavigate);
		await targetPage.close();
	});

	test("should evaluate @include and @exclude rules when matching pages", async ({
		page,
		extensionId,
		context,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/index.html`);

		const scriptPath = path.join(
			import.meta.dirname,
			"fixtures/include_exclude_script.js",
		);
		await page.locator("input[type='file']").setInputFiles([scriptPath]);
		await expect(page.locator(".script-name")).toHaveText(
			"Site Notification Banner",
		);

		const targetPage = await context.newPage();

		// 1. Wildcard @include match (https://example.com/site-a/page) -> Active
		await targetPage.goto("https://example.com/site-a/page");
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#active-list .script-name")).toHaveText(
			"Site Notification Banner",
		);

		// 2. Wildcard @exclude override (https://example.com/site-a/admin) -> Inactive
		await targetPage.goto("https://example.com/site-a/admin");
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Site Notification Banner",
		);

		// 3. Regex @include match (https://example.com/regex-site/foo) -> Active
		await targetPage.goto("https://example.com/regex-site/foo");
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#active-list .script-name")).toHaveText(
			"Site Notification Banner",
		);

		// 4. Regex @exclude override (https://example.com/regex-site/secret) -> Inactive
		await targetPage.goto("https://example.com/regex-site/secret");
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Site Notification Banner",
		);

		// 5. Non-matching URL (https://example.com/site-b/page) -> Inactive
		await targetPage.goto("https://example.com/site-b/page");
		await targetPage.bringToFront();
		await page.reload();
		await expect(page.locator("#other-list .script-name")).toHaveText(
			"Site Notification Banner",
		);

		await targetPage.close();
	});

	test("should create a new script using the New Script button", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
		await page.locator("#btn-new-script").click();

		// Should show New Script card in sidebar
		await expect(
			page.locator(".card-name", { hasText: "New Script" }),
		).toBeVisible();

		// Click New Script button again to create a second script with incremented name
		await page.locator("#btn-new-script").click();
		await expect(
			page.locator(".card-name", { hasText: "New Script 2" }),
		).toBeVisible();
	});

	test("should toggle a script enabled/disabled, updating badge and reloading matching page", async ({
		page,
		extensionId,
		context,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/index.html`);
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("input[type='file']").setInputFiles(addBtnScript);
		await expect(page.locator(".script-name")).toHaveCount(1);

		const targetPage = await context.newPage();
		await targetPage.goto("https://example.com/site-a/");
		await targetPage.bringToFront();

		await page.reload();
		const scriptItem = page.locator("#active-list .script-item", {
			hasText: "Test Script - Add Button",
		});
		await expect(scriptItem).toBeVisible();

		const toggleCheckbox = scriptItem.locator("input[type='checkbox']");
		await expect(toggleCheckbox).toBeChecked();

		let [background] = context.serviceWorkers();
		if (!background) background = await context.waitForEvent("serviceworker");

		const getBadge = async () =>
			background.evaluate(async (url) => {
				return new Promise((resolve) => {
					chrome.tabs.query({ url }, (tabs) => {
						if (tabs[0]?.id) {
							chrome.action.getBadgeText({ tabId: tabs[0].id }, resolve);
						} else resolve(null);
					});
				});
			}, targetPage.url());

		expect(await getBadge()).toBe("1");

		// Toggle script OFF
		const toggleSlider = scriptItem.locator(".toggle .slider");
		await Promise.all([targetPage.waitForNavigation(), toggleSlider.click()]);

		await expect(toggleCheckbox).not.toBeChecked();
		expect(await getBadge()).toBe("");

		// Toggle script back ON
		await Promise.all([targetPage.waitForNavigation(), toggleSlider.click()]);

		await expect(toggleCheckbox).toBeChecked();
		expect(await getBadge()).toBe("1");

		await targetPage.close();
	});

	test("should search and filter scripts, clear search, and delete script in dashboard", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);

		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		const paraCountScript = path.join(
			import.meta.dirname,
			"fixtures/paragraph_counter.js",
		);
		await page
			.locator("#file-input")
			.setInputFiles([addBtnScript, paraCountScript]);

		await expect(page.locator("#count")).toHaveText("(2)");
		await expect(page.locator(".script-card")).toHaveCount(2);

		// Filter by "Paragraph"
		const searchInput = page.locator(".search-box input");
		await searchInput.fill("Paragraph");

		await expect(page.locator(".script-card")).toHaveCount(1);
		await expect(page.locator(".script-card .card-name")).toHaveText(
			"Test Script - Paragraph Counter",
		);

		// Clear search
		await page.locator(".search-clear-btn").click();
		await expect(page.locator(".script-card")).toHaveCount(2);

		// Select "Test Script - Paragraph Counter" and delete from dashboard
		await page
			.locator(".script-card", { hasText: "Test Script - Paragraph Counter" })
			.click();
		await expect(page.locator(".editor-title-block h2")).toHaveText(
			"Test Script - Paragraph Counter",
		);

		await page.locator("#btn-delete-details").click();
		await expect(page.locator("#confirm-title")).toHaveText("Remove Script");
		await page.locator("#confirm-ok").click();

		await expect(page.locator("#count")).toHaveText("(1)");
		await expect(page.locator(".script-card")).toHaveCount(1);
		await expect(page.locator(".script-card .card-name")).toHaveText(
			"Test Script - Add Button",
		);
	});

	test("should toggle script enabled/disabled status in dashboard sidebar", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("#file-input").setInputFiles([addBtnScript]);

		await expect(page.locator("#count")).toHaveText("(1)");
		const card = page.locator(".script-card", {
			hasText: "Test Script - Add Button",
		});
		await card.click();

		const statusLabel = page.locator(".editor-title-block .status-label");
		await expect(statusLabel).toHaveText("Enabled");

		// Toggle off in sidebar
		await card.locator(".toggle-slider").click();
		await expect(statusLabel).toHaveText("Disabled");

		// Toggle back on
		await card.locator(".toggle-slider").click();
		await expect(statusLabel).toHaveText("Enabled");
	});

	test("should open dashboard from popup manage button", async ({
		page,
		extensionId,
		context,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/index.html`);
		const addBtnScript = path.join(
			import.meta.dirname,
			"fixtures/add_button.js",
		);
		await page.locator("input[type='file']").setInputFiles(addBtnScript);
		await expect(page.locator("#count")).toHaveText("1 script");

		const [dashboardPage] = await Promise.all([
			context.waitForEvent("page"),
			page.locator("#btn-manage").click(),
		]);

		await expect(dashboardPage).toHaveURL(
			`chrome-extension://${extensionId}/dashboard.html`,
		);
		await expect(
			dashboardPage.locator(".script-card", {
				hasText: "Test Script - Add Button",
			}),
		).toBeVisible();

		await dashboardPage.close();
	});

	test("should send feedback with an attached script from the dashboard", async ({
		page,
		extensionId,
		context,
	}) => {
		let body: Record<string, unknown> | undefined;
		await context.route("**/api/feedback", (route) => {
			body = route.request().postDataJSON();
			route.fulfill({ status: 204 });
		});

		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
		await page
			.locator("input[type='file']")
			.setInputFiles(path.join(import.meta.dirname, "fixtures/add_button.js"));
		await page.locator("#btn-feedback").click();
		await page.locator("#feedback-message").fill("Great extension");
		await page
			.locator("#feedback-script")
			.selectOption({ label: "Test Script - Add Button" });
		await page.locator("#feedback-submit").click();

		await expect(page.locator("#feedback-success")).toBeVisible();
		expect(body).toMatchObject({
			message: "Great extension",
			script: { filename: "add_button.js" },
		});
	});

	test("should send feedback from popup header button", async ({
		page,
		extensionId,
		context,
	}) => {
		let body: Record<string, unknown> | undefined;
		await context.route("**/api/feedback", (route) => {
			body = route.request().postDataJSON();
			route.fulfill({ status: 204 });
		});

		await page.goto(`chrome-extension://${extensionId}/index.html`);
		await page.locator("#btn-feedback").click();
		await page
			.locator("#feedback-message")
			.fill("Quick question about permissions");
		await page.locator("#feedback-submit").click();

		await expect(page.locator("#feedback-success")).toBeVisible();
		expect(body).toMatchObject({
			message: "Quick question about permissions",
		});
	});

	test("should run GM_* storage, styles, menu commands, and display multi-grants", async ({
		page,
		extensionId,
		context,
	}) => {
		await enableUserScripts(context, extensionId);

		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);
		const gmMenuScript = path.join(
			import.meta.dirname,
			"fixtures/gm_menu_demo.js",
		);
		await page.locator("#file-input").setInputFiles([gmMenuScript]);
		await expect(page.locator(".script-card")).toHaveCount(1);
		await page
			.locator(".script-card", { hasText: "GM Menu & Storage Demo" })
			.click();

		await expect(page.locator(".metadata-grid")).toContainText("USER_SCRIPT");
		await expect(page.locator(".metadata-grid")).toContainText("GM_addStyle");
		await expect(page.locator(".metadata-grid")).toContainText(
			"GM_registerMenuCommand",
		);

		const targetPage = await context.newPage();
		await targetPage.goto("https://example.com/gm-notes/");

		const widget = targetPage.locator("#sm-gm-widget");
		await expect(widget).toBeVisible({ timeout: 5000 });
		await expect(targetPage.locator("#sm-gm-status")).toContainText(
			"Scriptmonkey v1.0.0 | Visits: 1",
		);
		const position = await widget.evaluate(
			(el) => getComputedStyle(el).position,
		);
		expect(position).toBe("fixed");

		await targetPage.locator("#sm-gm-theme-toggle").click();
		await expect(widget).toHaveClass("light");

		await targetPage.reload();
		await expect(widget).toBeVisible({ timeout: 5000 });
		await expect(widget).toHaveClass("light");
		await expect(targetPage.locator("#sm-gm-status")).toContainText(
			"Visits: 2",
		);

		await targetPage.bringToFront();
		const popupPage = await context.newPage();
		await popupPage.goto(`chrome-extension://${extensionId}/index.html`);
		await targetPage.bringToFront();
		await popupPage.reload();

		await expect(
			popupPage.locator("#menu-commands-list .menu-command-btn", {
				hasText: "Reset Visit Counter",
			}),
		).toBeVisible({ timeout: 5000 });

		await popupPage
			.locator("#menu-commands-list .menu-command-btn", {
				hasText: "Reset Visit Counter",
			})
			.click();
		await expect(targetPage.locator("#sm-gm-status")).toContainText(
			"Visits: 0",
		);

		await popupPage
			.locator("#active-list .script-info", {
				hasText: "GM Menu & Storage Demo",
			})
			.click();
		await expect(popupPage.locator("#details-modal")).toContainText(
			"GM_addStyle",
		);
		await expect(popupPage.locator("#details-modal")).toContainText(
			"GM_setValue",
		);
		await popupPage.close();
		await targetPage.close();
	});

	test("should run async GM.* APIs (xmlHttpRequest, @resource, openInTab) and enforce @grant none precedence", async ({
		page,
		extensionId,
		context,
	}) => {
		await enableUserScripts(context, extensionId);

		await page.goto(`chrome-extension://${extensionId}/index.html`);
		const asyncToolkitScript = path.join(
			import.meta.dirname,
			"fixtures/gm_async_toolkit.js",
		);
		const grantNoneScript = path.join(
			import.meta.dirname,
			"fixtures/gm_grant_none_check.js",
		);
		await page
			.locator("input[type='file']")
			.setInputFiles([asyncToolkitScript, grantNoneScript]);
		await expect(page.locator("#count")).toHaveText("2 scripts");

		const targetPage = await context.newPage();
		await targetPage.goto("https://example.com/gm-async/");

		const grantCheck = targetPage.locator("#sm-grant-none-result");
		await expect(grantCheck).toBeVisible({ timeout: 5000 });
		await expect(grantCheck).toHaveAttribute("data-has-gm-info", "true");
		await expect(grantCheck).toHaveAttribute("data-has-unsafe-window", "true");
		await expect(grantCheck).toHaveAttribute("data-has-set-value", "false");
		await expect(grantCheck).toHaveAttribute("data-has-xhr", "false");

		const toolkit = targetPage.locator("#sm-gm-toolkit");
		await expect(toolkit).toBeVisible({ timeout: 5000 });
		const toolkitPosition = await toolkit.evaluate(
			(el) => getComputedStyle(el).position,
		);
		expect(toolkitPosition).toBe("fixed");
		const resUrl = await toolkit.getAttribute("data-resource-url");
		expect(resUrl).toContain("data:text/css");

		await targetPage.locator("#sm-gm-fetch-btn").click();
		await expect(targetPage.locator("#sm-gm-toolkit-output")).toHaveText(
			"Pong from fixture API",
			{ timeout: 5000 },
		);

		const [openedTab] = await Promise.all([
			context.waitForEvent("page"),
			targetPage.locator("#sm-gm-open-btn").click(),
		]);
		await expect(targetPage.locator("#sm-gm-toolkit-output")).toHaveText(
			"Tab opened",
		);
		expect(openedTab.url()).toContain("https://example.com/");
		await openedTab.close();
		await targetPage.close();
	});

	test("should request optional notifications permission on install and toggle, keeping script disabled if denied", async ({
		page,
		extensionId,
	}) => {
		await page.goto(`chrome-extension://${extensionId}/dashboard.html`);

		// Simulate the user denying Chrome's native optional-permission prompt
		await page.evaluate(() => {
			let calls = 0;
			(
				window as unknown as { __permRequestCalls: () => number }
			).__permRequestCalls = () => calls;
			chrome.permissions.request = (async () => {
				calls += 1;
				return false;
			}) as typeof chrome.permissions.request;
		});

		const notifScript = path.join(
			import.meta.dirname,
			"fixtures/gm_notification_demo.js",
		);
		await page.locator("#file-input").setInputFiles([notifScript]);
		await expect(page.locator(".script-card")).toHaveCount(1);

		// Permission should have been requested on install, and script left disabled
		const callsAfterInstall = await page.evaluate(() =>
			(
				window as unknown as { __permRequestCalls: () => number }
			).__permRequestCalls(),
		);
		expect(callsAfterInstall).toBe(1);

		const card = page.locator(".script-card", {
			hasText: "GM Notification Demo",
		});
		await card.click();

		await expect(page.locator(".editor-title-block .status-label")).toHaveText(
			"Disabled",
		);
		await expect(card.locator("input[type='checkbox']")).not.toBeChecked();
		await expect(page.locator(".metadata-grid")).toContainText(
			"GM_notification",
		);

		// Attempting to enable should request permission again and stay disabled when denied
		await card.locator(".toggle-slider").click();
		const callsAfterToggle = await page.evaluate(() =>
			(
				window as unknown as { __permRequestCalls: () => number }
			).__permRequestCalls(),
		);
		expect(callsAfterToggle).toBe(2);
		await expect(page.locator(".editor-title-block .status-label")).toHaveText(
			"Disabled",
		);
		await expect(card.locator("input[type='checkbox']")).not.toBeChecked();
	});
});
