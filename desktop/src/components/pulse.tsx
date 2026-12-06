import { type ComponentProps, useState } from "react";
import { pulseDelay } from "@/lib/pulse";
import { cn } from "@/lib/utils";

/**
 * Something going on (an agent at work, a page loading): a small grey dot that fades out and in, in
 * place of the stock spinner. Every dot in the window is in step, however late it came: its fade is
 * offset from the page's clock via a negative `animation-delay`, so all of them are at the same
 * point of the beat without forcing a style flush via `getAnimations()`. The fade goes in steps, a
 * few a second: a smooth one makes the system draw the whole window at the screen's rate for as
 * long as an agent works, which cost a fifth of a core (desktop/test/view-perf.test.ts).
 */
export function Pulse({ className, label = "Working", style, ...props }: ComponentProps<"span"> & { label?: string }) {
	const [animationDelay] = useState(() => pulseDelay());
	return (
		<span
			data-slot="pulse"
			role="status"
			aria-label={label}
			style={{ animationDelay, ...style }}
			className={cn("inline-block size-2 shrink-0 animate-pulse rounded-full bg-muted-foreground [animation-timing-function:steps(4,jump-none)]", className)}
			{...props}
		/>
	);
}
