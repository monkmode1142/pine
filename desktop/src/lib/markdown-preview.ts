// Pure helpers for Markdown fenced code block previews (`desktop/src/components/markdown-block.tsx`
// and `desktop/src/markdown.tsx`). Kept React-free so unit tests verify language matching and
// recursion boundaries directly in plain Node.

const MARKDOWN_LANGUAGES = new Set(["md", "markdown", "mdx"]);

/** Maximum nesting depth at which fenced markdown blocks may toggle to rendered preview. */
export const MARKDOWN_PREVIEW_MAX_DEPTH = 1;

/** Whether a fenced code block language tag represents Markdown (`md`, `markdown`, `mdx`). */
export function isMarkdownLanguage(language: string): boolean {
	return MARKDOWN_LANGUAGES.has(language.trim().toLowerCase());
}

/** Whether a fenced code block at the given nesting depth may offer a rendered Markdown preview. */
export function canPreviewMarkdown(language: string, depth: number): boolean {
	return depth < MARKDOWN_PREVIEW_MAX_DEPTH && isMarkdownLanguage(language);
}
