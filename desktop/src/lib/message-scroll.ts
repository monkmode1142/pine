/**
 * CSS feature query matching WebKit (Safari, iOS/iPadOS WKWebView, and all iOS browsers) without
 * matching Blink (Chromium/Electron/Android WebView) or Gecko (Firefox). Matches the exact engine
 * check Base UI's `ScrollAreaViewport` uses to skip `CSS.registerProperty({ inherits: false })`.
 */
export const WEBKIT_FEATURE_QUERY = "-webkit-backdrop-filter: none";

/**
 * Returns true on WebKit engines where `MessageScrollArea` should render stock `MessageScroller`
 * directly with the native compositor overlay scrollbar instead of wrapping it in Base UI's
 * `ScrollArea`.
 *
 * Base UI's `ScrollArea` wrapper works around a macOS Blink/Chromium scrollbar coordinate-space
 * bug that WebKit does not have. On WebKit, Base UI skips `CSS.registerProperty({ inherits: false })`
 * for its four `--scroll-area-overflow-*` inline custom properties, so every scroll event dirties
 * inherited styles across the entire transcript right before `MessageScroller`'s scroll handler
 * reads item rects.
 */
export function usesNativeMessageScrollbar(
	css: { supports?: (condition: string) => boolean } | undefined = typeof CSS !== "undefined" ? CSS : undefined,
): boolean {
	return Boolean(css?.supports?.(WEBKIT_FEATURE_QUERY));
}
