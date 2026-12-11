import assert from "node:assert/strict";
import { test } from "node:test";
import { isMarkdownFile } from "../src/markdown-clean.ts";

test("isMarkdownFile recognizes .md, .markdown, and .mdx case-insensitively", () => {
	assert.equal(isMarkdownFile("PLAN.md"), true);
	assert.equal(isMarkdownFile("docs/README.MD"), true);
	assert.equal(isMarkdownFile("notes.markdown"), true);
	assert.equal(isMarkdownFile("guide.mdx"), true);
	assert.equal(isMarkdownFile("src/agents.ts"), false);
	assert.equal(isMarkdownFile("md"), false);
	assert.equal(isMarkdownFile("notes.md.bak"), false);
});
