/** Checks whether the optional Chrome notifications permission is currently granted. */
export async function hasNotificationsPermission(): Promise<boolean> {
	try {
		return await chrome.permissions.contains({
			permissions: ["notifications"],
		});
	} catch {
		return false;
	}
}

/**
 * Requests the optional Chrome notifications permission.
 * Must be called directly inside a user gesture (click, change, drop).
 */
export async function requestNotificationsPermission(): Promise<boolean> {
	try {
		return await chrome.permissions.request({
			permissions: ["notifications"],
		});
	} catch {
		return false;
	}
}
