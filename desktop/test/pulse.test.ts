import assert from "node:assert/strict";
import { test } from "node:test";
import { pulseDelay } from "../src/lib/pulse.ts";

test("pulseDelay wraps modulo 2000ms so staggered mounts stay phase-locked without getAnimations()", () => {
	assert.equal(pulseDelay(0), "-0.0ms");
	assert.equal(pulseDelay(250), "-250.0ms");
	assert.equal(pulseDelay(2250), "-250.0ms");
	assert.equal(pulseDelay(-250), "-1750.0ms");
	assert.equal(pulseDelay(Number.NaN), "0ms");

	// Two dots mounted 500ms apart receive delays differing by -500.0ms, so both share the same beat.
	const first = Number.parseFloat(pulseDelay(320));
	const second = Number.parseFloat(pulseDelay(820));
	assert.equal(second - first, -500);
});
