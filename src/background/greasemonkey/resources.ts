import type { CachedResource } from "../../types";

export interface ParsedResourceEntry {
	name: string;
	url: string;
}

const MAX_RESOURCE_BYTES = 1024 * 1024;

function bufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	const chunkSize = 8192;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

/** Parses @resource lines ("name url") from metadata into structured entries. */
export function parseResources(raw?: string | string[]): ParsedResourceEntry[] {
	if (!raw) {
		return [];
	}
	const list = Array.isArray(raw) ? raw : [raw];
	const byName = new Map<string, string>();
	for (const line of list) {
		const match = line.trim().match(/^(\S+)\s+(\S.*)$/);
		if (!match) {
			continue;
		}
		byName.set(match[1], match[2].trim());
	}
	return Array.from(byName.entries()).map(([name, url]) => ({ name, url }));
}

/** Fetches and caches @resource URLs as both text and data URIs. */
export async function resolveScriptResources(
	raw?: string | string[],
): Promise<Record<string, CachedResource>> {
	const entries = parseResources(raw);
	const cached: Record<string, CachedResource> = {};

	for (const entry of entries) {
		if (entry.url.startsWith("data:")) {
			if (entry.url.length > MAX_RESOURCE_BYTES * 1.4) {
				console.warn(
					`[Scriptmonkey] Resource "${entry.name}" exceeds size limit.`,
				);
				continue;
			}
			const commaIndex = entry.url.indexOf(",");
			if (commaIndex === -1) {
				continue;
			}
			const header = entry.url.slice("data:".length, commaIndex);
			const payload = entry.url.slice(commaIndex + 1);
			const mimeType = header.split(";")[0]?.trim() || "text/plain";
			const isBase64 = /;base64$/i.test(header);
			let text: string | undefined;
			try {
				text = isBase64 ? atob(payload) : decodeURIComponent(payload);
			} catch {
				text = undefined;
			}
			cached[entry.name] = {
				name: entry.name,
				url: entry.url,
				mimeType,
				dataUrl: entry.url,
				text,
			};
			continue;
		}

		try {
			const parsed = new URL(entry.url);
			if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
				console.warn(
					`[Scriptmonkey] Unsupported resource protocol for "${entry.name}": ${entry.url}`,
				);
				continue;
			}

			const response = await fetch(parsed.href, {
				cache: "no-store",
				signal: AbortSignal.timeout(10000),
			});
			if (!response.ok) {
				console.warn(
					`[Scriptmonkey] Failed to fetch resource "${entry.name}" (${response.status}): ${entry.url}`,
				);
				continue;
			}

			const buffer = await response.arrayBuffer();
			if (buffer.byteLength > MAX_RESOURCE_BYTES) {
				console.warn(
					`[Scriptmonkey] Resource "${entry.name}" exceeds 1 MB limit.`,
				);
				continue;
			}

			const rawType = response.headers.get("content-type") ?? "text/plain";
			const mimeType = rawType.split(";")[0].trim() || "text/plain";
			const base64 = bufferToBase64(buffer);
			const dataUrl = `data:${mimeType};base64,${base64}`;
			let text: string | undefined;
			try {
				text = new TextDecoder("utf-8").decode(buffer);
			} catch {
				text = undefined;
			}

			cached[entry.name] = {
				name: entry.name,
				url: entry.url,
				mimeType,
				dataUrl,
				text,
			};
		} catch (error) {
			console.warn(
				`[Scriptmonkey] Failed to fetch resource "${entry.name}": ${entry.url}`,
				error,
			);
		}
	}

	return cached;
}
