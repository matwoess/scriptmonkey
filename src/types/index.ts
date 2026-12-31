export interface ScriptMeta {
	name?: string;
	namespace?: string;
	version?: string;
	description?: string;
	icon?: string;
	matches?: string[];
	include?: string[];
	exclude?: string[];
	"run-at"?: string;
	grant?: string[];
	resource?: string[];
	updateURL?: string;
	downloadURL?: string;
	[key: string]: string | string[] | undefined;
}

export interface CachedResource {
	name: string;
	url: string;
	text?: string;
	dataUrl?: string;
	mimeType?: string;
}

export interface MenuCommand {
	id: string;
	scriptId: string;
	scriptName: string;
	caption: string;
}

export interface Script {
	id: string;
	filename: string;
	source: string;
	meta: ScriptMeta;
	icon?: string;
	enabled: boolean;
	createdAt: number;
	updatedAt?: number;
}

export interface UpdateInfo {
	id: string;
	canUpdate: boolean;
	hasUpdate: boolean;
	currentVersion: string | null;
	nextVersion: string | null;
	error?: string;
}

export type ExtensionMessage =
	| { type: "getStatus" }
	| { type: "getScripts" }
	| { type: "addScripts"; scripts: { filename: string; source: string }[] }
	| { type: "removeScript"; id: string }
	| { type: "toggleScript"; id: string }
	| { type: "updateScript"; id: string }
	| { type: "updateAllScripts" }
	| { type: "checkForUpdates" }
	| { type: "saveScript"; id: string; source: string }
	| { type: "getMenuCommands"; tabId: number }
	| {
			type: "invokeMenuCommand";
			tabId: number;
			scriptId: string;
			commandId: string;
	  };

export interface FeedbackPayload {
	message: string;
	version: string;
	userAgent: string;
	script?: { filename: string; source: string };
}
