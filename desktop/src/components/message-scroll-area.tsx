import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type * as React from "react";
import { MessageScroller, MessageScrollerContent, MessageScrollerViewport } from "@/components/ui/message-scroller";
import { ScrollBar } from "@/components/ui/scroll-area";
import { usesNativeMessageScrollbar } from "@/lib/message-scroll";
import { cn } from "@/lib/utils";

const NATIVE_SCROLLBAR = usesNativeMessageScrollbar();

/**
 * Pairs stock `MessageScroller` with Base UI's `ScrollArea` on non-WebKit engines so its viewport
 * hides the native scrollbar and renders the same auto-hiding `ScrollBar` used across the rest of
 * the app. On WebKit (iOS WKWebView / Safari), renders stock `MessageScroller` directly with its
 * native overlay scrollbar to avoid Base UI's per-scroll inherited CSS variable invalidation.
 *
 * The non-WebKit `ScrollBar` carries `data-message-scrollbar` so `index.css` can hide it while
 * auto-scrolling without matching `[data-slot="scroll-area-scrollbar"]` under `[data-autoscrolling]`
 * (which causes Blink's `data-slot` invalidation set to walk every `[data-slot]` node in the
 * transcript on every auto-scroll tick).
 *
 * Chromium on macOS has a Blink coordinate-space bug where `PaintLayerScrollableArea::LastKnownMousePosition`
 * returns root-frame coordinates while `Scrollbar::LastKnownMousePositionInFrameRect` tests them against
 * the scrollbar's element-local rect. In any pane offset from the window's left edge (like a conversation
 * beside the sidebar), scrolling while the pointer rests in that phantom band expands the native overlay
 * scrollbar with a permanent track that never fades until the pointer crosses the real scrollbar edge.
 */
export function MessageScrollArea({ children, ...props }: React.ComponentProps<typeof MessageScroller>) {
	if (NATIVE_SCROLLBAR) {
		return <MessageScroller {...props}>{children}</MessageScroller>;
	}
	return (
		<ScrollAreaPrimitive.Root render={<MessageScroller {...props} />}>
			{children}
			<ScrollBar data-message-scrollbar="" />
		</ScrollAreaPrimitive.Root>
	);
}

/**
 * The scrollable viewport of `MessageScrollArea`: on non-WebKit engines, renders stock
 * `MessageScrollerViewport` as Base UI's scroll viewport (disabling the native scrollbar and
 * syncing the custom `ScrollBar` thumb); on WebKit, renders `MessageScrollerViewport` directly.
 * Keeps vertical-only overflow in both modes so horizontal content never scrolls the transcript sideways.
 */
export function MessageScrollViewport({ children, style, ...props }: React.ComponentProps<typeof MessageScrollerViewport>) {
	if (NATIVE_SCROLLBAR) {
		return (
			<MessageScrollerViewport style={{ overflowX: "hidden", overflowY: "auto", ...style }} {...props}>
				{children}
			</MessageScrollerViewport>
		);
	}
	return (
		<ScrollAreaPrimitive.Viewport
			style={{ overflow: undefined, overflowX: "hidden", overflowY: "auto", ...style }}
			render={<MessageScrollerViewport {...props} />}
		>
			{children}
		</ScrollAreaPrimitive.Viewport>
	);
}

/**
 * The content container of `MessageScrollArea`: on non-WebKit engines, observes content box resizes
 * via Base UI's `ScrollAreaPrimitive.Content` so the `ScrollBar` thumb tracks streaming/collapsing
 * messages; on WebKit, renders `MessageScrollerContent` directly. Keeps `role="log"`,
 * `data-slot="message-scroller-content"`, and `min-w-0` in both modes.
 */
export function MessageScrollContent({ children, className, role = "log", style, ...props }: React.ComponentProps<typeof MessageScrollerContent>) {
	if (NATIVE_SCROLLBAR) {
		return (
			<MessageScrollerContent role={role} className={cn("min-w-0", className)} style={style} {...props}>
				{children}
			</MessageScrollerContent>
		);
	}
	return (
		<ScrollAreaPrimitive.Content
			role={role}
			className={cn("min-w-0", className)}
			style={{ minWidth: undefined, ...style }}
			render={<MessageScrollerContent {...props} />}
		>
			{children}
		</ScrollAreaPrimitive.Content>
	);
}
