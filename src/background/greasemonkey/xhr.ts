import type { Script } from "../../types";

export interface GmXhrRequestMessage {
	requestId?: string;
	method?: string;
	url?: string;
	headers?: Record<string, string>;
	data?: string;
	timeout?: number;
	anonymous?: boolean;
	binary?: boolean;
}

const activeXhrControllers = new Map<string, AbortController>();

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	const chunkSize = 8192;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

/** Executes a CORS-free GM_xmlhttpRequest fetch in the service worker. */
export async function handleGmXmlHttpRequest(
	script: Script,
	message: GmXhrRequestMessage,
): Promise<Record<string, unknown>> {
	const url = message.url;
	if (!url) {
		return { error: "Missing URL." };
	}
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return { error: "Invalid URL." };
	}
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		return { error: `Unsupported protocol: ${parsed.protocol}` };
	}

	const controller = new AbortController();
	const reqKey = message.requestId
		? `${script.id}:${message.requestId}`
		: undefined;
	if (reqKey) {
		activeXhrControllers.set(reqKey, controller);
	}

	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	if (typeof message.timeout === "number" && message.timeout > 0) {
		timer = setTimeout(() => {
			timedOut = true;
			controller.abort();
		}, message.timeout);
	}

	try {
		const method = (message.method ?? "GET").toUpperCase();
		const hasBody =
			message.data !== undefined && method !== "GET" && method !== "HEAD";
		const response = await fetch(parsed.href, {
			method,
			headers: message.headers,
			body: hasBody ? message.data : undefined,
			credentials: message.anonymous ? "omit" : "include",
			signal: controller.signal,
		});

		const headerLines: string[] = [];
		response.headers.forEach((value, key) => {
			headerLines.push(`${key}: ${value}`);
		});
		const responseHeaders = headerLines.join("\r\n");
		const mimeType = response.headers.get("content-type") ?? "";

		if (message.binary) {
			const buffer = await response.arrayBuffer();
			return {
				ok: true,
				status: response.status,
				statusText: response.statusText,
				responseHeaders,
				finalUrl: response.url,
				mimeType,
				bodyBase64: arrayBufferToBase64(buffer),
			};
		}

		const bodyText = await response.text();
		return {
			ok: true,
			status: response.status,
			statusText: response.statusText,
			responseHeaders,
			finalUrl: response.url,
			mimeType,
			bodyText,
		};
	} catch (error) {
		if (timedOut) {
			return { timedOut: true };
		}
		return {
			error: error instanceof Error ? error.message : String(error),
		};
	} finally {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
		if (reqKey) {
			activeXhrControllers.delete(reqKey);
		}
	}
}

/** Aborts an in-flight GM_xmlhttpRequest started by the given script. */
export function abortGmXmlHttpRequest(
	scriptId: string,
	requestId?: string,
): void {
	if (!requestId) {
		return;
	}
	const reqKey = `${scriptId}:${requestId}`;
	const controller = activeXhrControllers.get(reqKey);
	if (controller) {
		controller.abort();
		activeXhrControllers.delete(reqKey);
	}
}
