import type { Meta, StoryObj } from "@storybook/react-vite";
import { AttentionDrawer, AttentionToasts, AttentionTrigger } from "./Attention.tsx";
import type { AgentInfo, Approval, Conversation, KeptQuestion } from "./api.ts";
import { store } from "./model.ts";

const makeAgent = (id: string, color: string): AgentInfo => ({
	id,
	main: id === "main",
	description: `${id} agent`,
	color,
	workspace: `/Users/dev/.pine/agents/${id}/workspace`,
	model: "anthropic/claude-sonnet-4-5",
	mode: "safe",
	thinking: "medium",
	delegates: [],
});

const makeConv = (session: string, name: string, group: string, folder: string, branch?: string): Conversation => ({
	session,
	name,
	group,
	folder,
	tasks: 3,
	last: Date.now() - 30_000,
	pinned: false,
	open: true,
	...(branch ? { worktree: { branch, base: "next", path: `${folder}/.pine/worktrees/${branch}`, repo: folder } } : {}),
});

const sampleApprovals: Approval[] = [
	{
		id: "a1",
		agent: "dev",
		task: 41,
		tool: "bash",
		summary: "bash: npm test -- --test-name-pattern=attention",
		details: { headline: "Run shell command", code: "npm test -- --test-name-pattern=attention" },
		why: "bash is on your approve list.",
		remember: "bash",
		persist: { action: "bash", target: "npm test *", label: "npm test *" },
		session: "sess-ui",
		group: "pine-v2",
		folder: "/Users/dev/dev/pine",
		branch: "feat/attention",
		title: "Notification drawer",
	},
	{
		id: "a2",
		agent: "dev",
		task: 42,
		tool: "write",
		summary: "write: desktop/src/Attention.tsx",
		why: "write is on your approve list.",
		remember: "write",
		session: "sess-ui",
		group: "pine-v2",
		folder: "/Users/dev/dev/pine",
		branch: "feat/attention",
		title: "Notification drawer",
	},
	{
		id: "a3",
		agent: "deploy",
		task: 43,
		tool: "bash",
		summary: "bash: rm -rf build && npm run build",
		why: "this is a critical action: it deletes a folder and all in it",
		critical: true,
		session: "sess-rel",
		group: "release",
		folder: "/Users/dev/dev/pine",
		branch: "next",
		title: "Release cut",
	},
	{
		id: "a4",
		agent: "scout",
		task: 44,
		tool: "add_source",
		summary: "telegram source: alerts bot",
		why: "it needs a token.",
		inputs: [{ name: "TELEGRAM_TOKEN", label: "TELEGRAM_TOKEN: the bot's token from @BotFather" }],
		session: "sess-bot",
		group: "ops",
		folder: "/Users/dev/dev/ops",
		title: "Telegram watcher",
	},
];

const sampleQuestions: KeptQuestion[] = [
	{
		id: 101,
		agent: "design",
		session: "sess-copy",
		task: 45,
		at: 0,
		state: "open",
		created: Date.now() - 45_000,
		header: "Placement",
		question: "Where should the Attention trigger live in the top bar?",
		options: [
			{ label: "Right of tabs", description: "Always visible next to the window menu" },
			{ label: "Sidebar footer", description: "Tucked near the settings button" },
		],
	},
];

function seed(open: boolean, empty: boolean) {
	const now = Date.now();
	store.agents = [
		makeAgent("dev", "#3b82f6"),
		makeAgent("deploy", "#ef4444"),
		makeAgent("scout", "#10b981"),
		makeAgent("design", "#8b5cf6"),
	];
	store.conversations = new Map([
		["dev", [makeConv("sess-ui", "Notification drawer", "pine-v2", "/Users/dev/dev/pine", "feat/attention")]],
		["deploy", [makeConv("sess-rel", "Release cut", "release", "/Users/dev/dev/pine", "next")]],
		["scout", [makeConv("sess-bot", "Telegram watcher", "ops", "/Users/dev/dev/ops")]],
		["design", [makeConv("sess-copy", "Attention copy", "pine-v2", "/Users/dev/dev/pine")]],
	]);
	store.allApprovals = empty ? new Map() : new Map(sampleApprovals.map((req, i) => [req.id, { req, at: now - (sampleApprovals.length - i) * 5_000 }]));
	store.allQuestions = empty ? new Map() : new Map(sampleQuestions.map((q) => [q.id, q]));
	store.snoozedToasts = new Set();
	store.attentionOpen = open;
	store.attentionFocus = undefined;
	store.attentionFilter = "all";
}

function Frame({ open, empty = false }: { open: boolean; empty?: boolean }) {
	seed(open, empty);
	return (
		<div className="relative flex h-[760px] w-full bg-muted">
			<div className="flex min-w-0 flex-1 flex-col p-3">
				<div className="flex h-10 items-center justify-end gap-2">
					<AttentionTrigger />
				</div>
				<div className="flex flex-1 items-center justify-center rounded-xl border bg-background text-xs text-muted-foreground">
					Workspace canvas
				</div>
			</div>
			<AttentionDrawer />
			<AttentionToasts />
		</div>
	);
}

const meta = {
	component: Frame,
	parameters: { layout: "fullscreen" },
	beforeEach: () => {
		const { agents, conversations, allApprovals, allQuestions, snoozedToasts, attentionOpen, attentionFocus, attentionFilter } = store;
		return () => void Object.assign(store, { agents, conversations, allApprovals, allQuestions, snoozedToasts, attentionOpen, attentionFocus, attentionFilter });
	},
} satisfies Meta<typeof Frame>;
export default meta;

type Story = StoryObj<typeof meta>;

/** Docked Attention drawer showing permissions, critical hold-out, token input, and a questionnaire grouped across agents. */
export const DrawerMixed: Story = { args: { open: true } };

/** Live non-blocking toast stack when the drawer is closed (max 2 compact cards + overflow summary card). */
export const ToastsLive: Story = { args: { open: false } };

/** Empty Attention drawer when nothing is waiting across any agent. */
export const DrawerEmpty: Story = { args: { open: true, empty: true } };
