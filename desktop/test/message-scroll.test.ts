import assert from "node:assert/strict";
import { test } from "node:test";
import { usesNativeMessageScrollbar } from "../src/lib/message-scroll.ts";

test("usesNativeMessageScrollbar selects native scrolling on WebKit and Base UI ScrollArea elsewhere", () => {
	// WebKit (iOS/iPadOS WKWebView, Safari): supports -webkit-backdrop-filter
	assert.equal(
		usesNativeMessageScrollbar({ supports: (query) => query === "-webkit-backdrop-filter: none" }),
		true,
	);

	// Blink (Chromium, Electron, Android WebView) & Gecko (Firefox): only unprefixed backdrop-filter
	assert.equal(
		usesNativeMessageScrollbar({ supports: (query) => query === "backdrop-filter: none" }),
		false,
	);

	// Missing CSS global or CSS.supports (plain Node / SSR): safe fallback to false
	assert.equal(usesNativeMessageScrollbar(undefined), false);
	assert.equal(usesNativeMessageScrollbar({}), false);
});
