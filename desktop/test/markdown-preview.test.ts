import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { canPreviewMarkdown, isMarkdownLanguage, MARKDOWN_PREVIEW_MAX_DEPTH } from "../src/lib/markdown-preview.ts";

const root = path.resolve(import.meta.dirname, "..");

test("isMarkdownLanguage matches md, markdown, and mdx tags case-insensitively", () => {
	for (const tag of ["md", "markdown", "mdx", "MD", "Markdown", " md "]) {
		assert.equal(isMarkdownLanguage(tag), true, `${tag} should match markdown`);
	}
	for (const other of ["", "text", "ts", "tsx", "html", "mermaid", "diff", "markdownlint", "mdxjs"]) {
		assert.equal(isMarkdownLanguage(other), false, `${other} must not match markdown`);
	}
});

test("canPreviewMarkdown enforces the recursion depth cap", () => {
	assert.equal(MARKDOWN_PREVIEW_MAX_DEPTH, 1);
	assert.equal(canPreviewMarkdown("markdown", 0), true);
	assert.equal(canPreviewMarkdown("md", 0), true);
	assert.equal(canPreviewMarkdown("mdx", 0), true);
	assert.equal(canPreviewMarkdown("markdown", 1), false, "nested markdown fences must stay plain source");
	assert.equal(canPreviewMarkdown("md", 2), false);
	assert.equal(canPreviewMarkdown("ts", 0), false);
});

test("MarkdownBlock stays within renderer security and stock shadcn boundaries", () => {
	const blockSrc = fs.readFileSync(path.join(root, "src/components/markdown-block.tsx"), "utf8");
	assert.doesNotMatch(blockSrc, /dangerouslySetInnerHTML/, "MarkdownBlock must never inject raw HTML");
	assert.match(blockSrc, /useState\(defaultPreview\)/, "MarkdownBlock defaults to source view unless overridden");
	assert.match(blockSrc, /const previewing = showPreview && !incomplete;/, "streaming blocks stay in source view");
	assert.match(blockSrc, /<CodeBlockCopyButton value=\{code\} \/>/, "copy button always copies raw markdown source");

	const markdownSrc = fs.readFileSync(path.join(root, "src/markdown.tsx"), "utf8");
	assert.match(markdownSrc, /MarkdownDepthContext\.Provider value=\{depth \+ 1\}/, "preview increments depth to prevent recursive previews");
	assert.match(markdownSrc, /canPreviewMarkdown\(language, depth\)/, "AnswerCode gates MarkdownBlock through canPreviewMarkdown");
	assert.match(markdownSrc, /previewWhere[\s\S]*agent:\s*where\.agent,\s*session:\s*where\.session,\s*id:\s*where\.id/, "embedded preview drops arrived so sounds never auto-play");
});
