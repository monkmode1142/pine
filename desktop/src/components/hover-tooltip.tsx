import { type ComponentProps, useSyncExternalStore } from "react";
import { Tooltip } from "@/components/ui/tooltip";

/** A primary pointer that can hover: a mouse or a trackpad, not a finger. */
export const CAN_HOVER = "(hover: hover)";

// One shared matchMedia listener for the whole app instead of one per mounted HoverTooltip.
let hoverMql: MediaQueryList | null | undefined;
const hoverListeners = new Set<() => void>();
const onHoverChange = () => {
	for (const fn of hoverListeners) fn();
};
function mql(): MediaQueryList | null {
	if (hoverMql === undefined) {
		hoverMql = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(CAN_HOVER) : null;
	}
	return hoverMql;
}
function subscribeHover(cb: () => void): () => void {
	const q = mql();
	if (!q) return () => {};
	if (hoverListeners.size === 0) q.addEventListener("change", onHoverChange);
	hoverListeners.add(cb);
	return () => {
		hoverListeners.delete(cb);
		if (hoverListeners.size === 0) q.removeEventListener("change", onHoverChange);
	};
}
const getHover = () => mql()?.matches ?? false;
const getServerHover = () => false;

/** Whether the device's primary pointer can hover (mouse/trackpad, not touch). Shares one app-wide listener. */
export function useCanHover(): boolean {
	return useSyncExternalStore(subscribeHover, getHover, getServerHover);
}

/**
 * The stock tooltip, on a device whose primary pointer hovers and nowhere else. Base UI opens a
 * tooltip on hover only for a mouse, but also on a focus the browser counts as visible, and a phone's
 * WebView counts a focus a script moves as visible (a sheet that opens puts focus on its first
 * button). With no hover to leave, the tooltip then stays over the page. A touch screen has the
 * button's label, and gets no tooltip.
 */
export function HoverTooltip({ disabled, ...props }: ComponentProps<typeof Tooltip>) {
	const hover = useCanHover();
	return <Tooltip disabled={disabled || !hover} {...props} />;
}
