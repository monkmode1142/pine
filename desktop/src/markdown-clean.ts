// Sanitization schema for agent markdown answers (used by desktop/src/markdown.tsx).
// Kept in a React-free leaf module so security unit tests can verify it directly in plain Node.
import type { Options as Schema } from "rehype-sanitize";

/** The tags and attributes an answer keeps. Everything else is taken away, its words kept; what is in `strip` goes with its words. */
export const CLEAN: Schema = {
	tagNames: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "del", "s", "ins", "mark", "sub", "sup", "small", "kbd", "samp", "var", "code", "pre", "blockquote", "q", "cite", "abbr", "dfn", "time", "ul", "ol", "li", "dl", "dt", "dd", "a", "img", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "details", "summary", "div", "span", "section", "figure", "figcaption", "ruby", "rt", "rp", "wbr"],
	attributes: {
		a: ["href", "title"],
		img: ["src", "alt", "title"],
		// The language of a code block, which the highlighter reads; no other class survives.
		// And the rest of a block's opening line, read for its `title="…"` (a file's name), drawn as text.
		code: [["className", /^language-./], "metastring"],
		th: ["align", "colSpan", "rowSpan", "scope"],
		td: ["align", "colSpan", "rowSpan"],
		ol: ["start", "reversed"],
		// GFM's mark on its footnotes, which are drawn smaller; nothing else reads it.
		section: ["dataFootnotes"],
		// A task's state, which taskBoxes puts there: drawn as a box that cannot be changed.
		li: ["value", ["dataTask", "done", "todo"]],
		details: ["open"],
		abbr: ["title"],
		time: ["dateTime"],
		"*": ["lang", "dir"],
	},
	protocols: { href: ["http", "https", "mailto"], src: ["http", "https", "data"] },
	ancestors: { tbody: ["table"], td: ["table"], th: ["table"], thead: ["table"], tfoot: ["table"], tr: ["table"], caption: ["table"] },
	strip: ["script", "style", "template", "textarea", "select", "noscript", "title", "iframe", "frame", "object", "embed", "svg", "math", "video", "audio"],
	clobber: [],
	clobberPrefix: "",
};

/** Whether a file path is Markdown and can be shown rendered in the file viewer. */
export const isMarkdownFile = (file: string): boolean => /\.(?:md|markdown|mdx)$/i.test(file);
