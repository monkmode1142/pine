const PULSE_PERIOD_MS = 2000;

/**
 * Negative `animation-delay` anchoring a `2s` pulse to the document clock so every dot in the
 * window stays in step without calling `Element.getAnimations()` (which forces synchronous style
 * recalculation on mount).
 */
export function pulseDelay(now = typeof performance !== "undefined" ? performance.now() : 0): string {
	if (!Number.isFinite(now)) return "0ms";
	const phase = ((now % PULSE_PERIOD_MS) + PULSE_PERIOD_MS) % PULSE_PERIOD_MS;
	return `-${phase.toFixed(1)}ms`;
}
