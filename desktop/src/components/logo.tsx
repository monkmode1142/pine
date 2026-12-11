import { cn } from "@/lib/utils";

/** pine's mark: the top-right chevron of its wordmark P (docs/images/logo-dark.svg), on an 800×800 grid. Sized by `className` (`size-*`). */
export function Logo({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 800 800" fill="currentColor" aria-hidden="true" className={cn("size-4.5 shrink-0 text-foreground", className)}>
			<path d="M560 0H280V240H560V520H800V0H560Z" />
		</svg>
	);
}
