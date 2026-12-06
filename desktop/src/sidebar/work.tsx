import { ClipboardListIcon, ListChecksIcon, type LucideIcon, TargetIcon, UsersIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { SidebarGroup, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { contextMenu, type MenuEntry } from "@/components/page-menu";
import { StatusMark } from "@/components/status-mark";
import { api, type BoardBrief, type GoalInfo, type SwarmInfo, type TodoEntry, type WorkLists } from "../api.ts";
import { boardLabel } from "../Board.tsx";
import { EVERY, mostStanding, WORK_KIND_LABEL, type WorkItem, workKey, workSections, workStanding } from "../lenses.ts";
import { store, useModel, WORK } from "../model.ts";
import type { Standing } from "../standing.ts";
import { oneLine, plural } from "../text.ts";
import { useLoad } from "../use-load.ts";
import { AddButton, AddMenu, ForAgent } from "./add-menu.tsx";
import { ConversationsSkeleton, INDENT, LensEmpty } from "./rows.tsx";
import { AgentLabel, LensSection } from "./section.tsx";

/** Last loaded work snapshot per host, so switching lenses back renders immediately while refreshing. */
let cached: { host: string; data: WorkLists } | undefined;

let mounts = 0;

const currentWork = () => (cached?.host === (store.service.host ?? "") ? cached.data : undefined);

/** How many work items each filter keeps, from what the list last loaded (the filter menu opens over a loaded list). */
export const workCounts = () => store.filterCounts("work", currentWork());

/** Whether the Work lens has nothing to filter or group in the toolbar. */
export function workEmpty() {
	const lists = currentWork();
	if (!lists) return { empty: true, unfilteredEmpty: true };
	const view = store.lensView("work");
	const order = store.scopedAgents().map((a) => a.id);
	const empty = store.workSections(lists).length === 0;
	const unfilteredEmpty = view.filters.length === 0 ? empty : workSections("none", lists, { scope: store.scope, order, filters: [] }).length === 0;
	return { empty, unfilteredEmpty };
}

async function startLoop(kind: "goal" | "swarm", agent?: string) {
	const id = agent ?? (await store.whichAgent(`New ${kind} with`));
	if (!id) return;
	const placeholder = kind === "goal" ? "What should the agent achieve? It works until a judge says the goal is met" : "What job should sub-agents split and verify?";
	const objective = await store.pick({ title: `New ${kind} for ${id}`, items: [], free: true, placeholder });
	if (!objective?.trim()) return;
	await store.newConversation(id);
	if (store.active?.kind === "chat") await (kind === "goal" ? store.setGoal(store.active, objective.trim()) : store.setSwarm(store.active, objective.trim()));
	WORK.touch();
}

async function startBoardTask(agent?: string) {
	const id = agent ?? (await store.whichAgent("New board task for"));
	if (!id) return;
	const text = await store.pick({ title: `New board task for ${id}`, items: [], free: true, placeholder: "First task for the board" });
	if (!text?.trim()) return;
	const posted = await store.attempt(() => api.boardPost({ agent: id, session: "main" }, text.trim()));
	if (!posted) return;
	WORK.touch();
	await store.openBoard({ id: posted.board, scope: "local", agent: id, session: "main", name: "", counts: { open: 1, taken: 0, done: 0, failed: 0, blocked: 0, notes: 0 } });
}

function WorkItems() {
	return (
		<>
			<ForAgent action="goal" icon={TargetIcon} label="New goal" asks onPick={(agent) => void startLoop("goal", agent)} />
			<ForAgent action="swarm" icon={UsersIcon} label="New swarm" asks onPick={(agent) => void startLoop("swarm", agent)} />
			<ForAgent action="board-task" icon={ClipboardListIcon} label="New board task" asks onPick={(agent) => void startBoardTask(agent)} />
		</>
	);
}

const NewWorkButton = () => <AddButton action="new-work" label="New work"><WorkItems /></AddButton>;

export function WorkNew() {
	return (
		<AddMenu label="New work">
			<WorkItems />
		</AddMenu>
	);
}

function boardCountsSummary(b: BoardBrief): string {
	const c = b.counts;
	const parts = [c.taken ? `${c.taken} in progress` : "", c.open ? `${c.open} open` : "", c.blocked ? `${c.blocked} waiting` : "", c.failed ? `${c.failed} failed` : "", c.done ? `${c.done} done` : ""].filter(Boolean);
	return parts.join(" · ") || (c.notes ? plural(c.notes, "note") : "empty");
}

function boardTrail(b: BoardBrief): string | undefined {
	const c = b.counts;
	const total = c.open + c.taken + c.done + c.failed + c.blocked;
	if (total > 0) return `${c.done}/${total}`;
	return c.notes > 0 ? plural(c.notes, "note") : undefined;
}

function todosPreview(t: TodoEntry): string {
	return t.items.map((i) => `${i.status === "done" ? "✓" : i.status === "in_progress" ? "▸" : "○"} ${i.text}`).join("\n");
}

function WorkRow({ kind, id, title, sub, icon: Icon, about, trail, standing, inset = 0, onOpen, onMenu }: { kind: string; id: string; title: string; sub?: string; icon: LucideIcon; about: string; trail?: string; standing?: Standing; inset?: number; onOpen: () => void; onMenu?: () => void }) {
	const hasBadge = Boolean(trail || standing);
	return (
		<SidebarMenuItem data-work={kind} data-work-id={id} onContextMenu={onMenu ? (e) => (e.preventDefault(), onMenu()) : undefined}>
			<SidebarMenuButton className={cn(INDENT[inset], hasBadge && "pr-16")} title={about} onClick={onOpen}>
				<Icon className="text-faint" />
				<span className="truncate">{title}</span>
				{sub ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{sub}</span> : null}
			</SidebarMenuButton>
			{hasBadge ? (
				<SidebarMenuBadge className="gap-1.5">
					{trail ? <span>{trail}</span> : null}
					{standing ? <StatusMark standing={standing} /> : null}
				</SidebarMenuBadge>
			) : null}
		</SidebarMenuItem>
	);
}

export function WorkBody() {
	const s = useModel(store);
	if (s.waitingForDaemon) return <SidebarGroup className="gap-1 pt-0"><ConversationsSkeleton /></SidebarGroup>;
	return <WorkBodyLoaded />;
}

function WorkBodyLoaded() {
	const s = store;
	useModel(WORK);
	const host = s.service.host ?? "";
	const [mount] = useState(() => ++mounts);
	const loaded = useLoad(async () => {
		const data = await api.work();
		cached = { host, data };
		s.touch();
		return data;
	}, [host, WORK.v, mount]);
	const data = loaded.data ?? (cached?.host === host ? cached.data : undefined);
	if (!data && loaded.loading) return <SidebarGroup className="gap-1 pt-0"><ConversationsSkeleton /></SidebarGroup>;
	if (!data && loaded.error) {
		return (
			<div data-slot="lens-list" data-lens="work" className="flex flex-col">
				<LensEmpty icon={ClipboardListIcon} title="Could not load work" actions={<Button variant="outline" size="sm" onClick={loaded.reload}>Retry</Button>}>
					{loaded.error}
				</LensEmpty>
			</div>
		);
	}
	const lists: WorkLists = data ?? { boards: [], todos: [], goals: [], swarms: [] };
	const sections = s.workSections(lists);
	const sole = s.soleAgent();
	const byAgent = s.groupBy("work") === "agent";
	const showOwner = !byAgent && !sole;

	const menuForBoard = async (b: BoardBrief) => {
		const items: MenuEntry[] = [
			{ id: "open", label: "Open Board" },
			{ id: "add", label: "Add Task…" },
			{ id: "sep", label: "", separator: true },
			{ id: "remove", label: "Remove Board…", danger: true },
		];
		const picked = await contextMenu(items);
		if (picked === "open") return void s.openBoard(b);
		if (picked === "add") {
			const text = await s.pick({ title: `Add a task to ${boardLabel(b)}`, items: [], free: true, placeholder: "Task description" });
			if (text?.trim() && (await s.attempt(() => api.boardPost(b.id, text.trim())))) WORK.touch();
			return;
		}
		if (picked === "remove") {
			const sure = await s.pick({ title: `Remove the board ${boardLabel(b)}?`, items: [{ value: "yes", label: "Remove", about: "This deletes the board's tasks, results and notes.", tone: "bad" }, { value: "no", label: "Cancel" }] });
			if (sure === "yes" && (await s.attempt(() => api.boardRemove(b.id)))) {
				s.flash("Removed the board.");
				WORK.touch();
			}
		}
	};

	const menuForLoop = async (kind: "goal" | "swarm", item: GoalInfo | SwarmInfo) => {
		const title = kind === "goal" ? "Goal" : "Swarm";
		const act = (action: "pause" | "resume" | "clear") => (kind === "goal" ? api.setGoal(item.agent, item.session, { action }) : api.setSwarm(item.agent, item.session, { action }));
		const toggle = item.status === "active" ? { id: "pause", label: `Pause ${title}` } : { id: "resume", label: `Resume ${title}` };
		const picked = await contextMenu([
			{ id: "open", label: "Open Conversation" },
			toggle,
			{ id: "sep", label: "", separator: true },
			{ id: "clear", label: `Clear ${title}…`, danger: true },
		]);
		if (picked === "open") return void s.openTab(item.agent, item.session);
		if (picked === "pause" || picked === "resume") {
			if (await s.attempt(() => act(picked))) WORK.touch();
			return;
		}
		if (picked === "clear") {
			const sure = await s.pick({ title: `Clear ${kind} for ${item.agent}?`, items: [{ value: "yes", label: `Clear ${kind}`, tone: "bad" }, { value: "no", label: "Cancel" }] });
			if (sure === "yes" && (await s.attempt(() => act("clear")))) WORK.touch();
		}
	};

	const menuForTodos = async (t: TodoEntry) => {
		const picked = await contextMenu([{ id: "open", label: "Open Conversation" }]);
		if (picked === "open") void s.openTab(t.agent, t.session);
	};

	const row = (w: WorkItem, inset: number) => {
		const standing = workStanding(w);
		if (w.kind === "board") {
			const b = w.board;
			const title = b.name || (b.scope === "local" ? s.titleOf(b.agent, b.session) : b.scope === "global" ? EVERY : b.agent);
			const owner = b.scope === "global" ? EVERY : b.agent;
			const sub = showOwner && title !== owner ? owner : undefined;
			return (
				<WorkRow
					key={workKey(w)}
					inset={inset}
					kind="board"
					id={String(b.id)}
					title={title}
					sub={sub}
					icon={ClipboardListIcon}
					about={`${boardLabel(b)} — ${boardCountsSummary(b)}`}
					trail={boardTrail(b)}
					standing={standing}
					onOpen={() => void s.openBoard(b)}
					onMenu={() => void menuForBoard(b)}
				/>
			);
		}
		if (w.kind === "todos") {
			const t = w.todos;
			const done = t.items.filter((i) => i.status === "done").length;
			const current = t.items.find((i) => i.status === "in_progress") ?? t.items.find((i) => i.status === "pending");
			const title = s.titleOf(t.agent, t.session);
			const stepText = current ? oneLine(current.text) : "all done";
			const sub = showOwner ? `${t.agent} · ${stepText}` : stepText;
			return (
				<WorkRow
					key={workKey(w)}
					inset={inset}
					kind="todos"
					id={`${t.agent}:${t.session}`}
					title={title}
					sub={sub}
					icon={ListChecksIcon}
					about={`${t.agent} · ${title}\n${todosPreview(t)}`}
					trail={`${done}/${t.items.length}`}
					standing={standing}
					onOpen={() => void s.openTab(t.agent, t.session)}
					onMenu={() => void menuForTodos(t)}
				/>
			);
		}
		if (w.kind === "goal") {
			const g = w.goal;
			const trail = g.status === "met" ? "met" : g.status === "paused" ? "paused" : `r${g.round}/${g.until}`;
			const extra = g.reason ? `\n${g.reason}` : g.note ? `\n${g.note}` : "";
			return (
				<WorkRow
					key={workKey(w)}
					inset={inset}
					kind="goal"
					id={`${g.agent}:${g.session}`}
					title={oneLine(g.objective)}
					sub={showOwner ? g.agent : undefined}
					icon={TargetIcon}
					about={`Goal (${g.status}, round ${g.round}/${g.until}) · ${g.agent} / ${s.titleOf(g.agent, g.session)}\n${g.objective}${extra}`}
					trail={trail}
					standing={standing}
					onOpen={() => void s.openTab(g.agent, g.session)}
					onMenu={() => void menuForLoop("goal", g)}
				/>
			);
		}
		const sw = w.swarm;
		const trail = sw.status === "done" ? "done" : sw.status === "paused" ? "paused" : `r${sw.round}/${sw.until}`;
		return (
			<WorkRow
				key={workKey(w)}
				inset={inset}
				kind="swarm"
				id={`${sw.agent}:${sw.session}`}
				title={oneLine(sw.objective)}
				sub={showOwner ? sw.agent : undefined}
				icon={UsersIcon}
				about={`Swarm (${sw.status}, round ${sw.round}/${sw.until}) · ${sw.agent} / ${s.titleOf(sw.agent, sw.session)}\n${sw.objective}${sw.note ? `\n${sw.note}` : ""}`}
				trail={trail}
				standing={standing}
				onOpen={() => void s.openTab(sw.agent, sw.session)}
				onMenu={() => void menuForLoop("swarm", sw)}
			/>
		);
	};

	const nothing = !lists.boards.length && !lists.todos.some((t) => t.items.length > 0) && !lists.goals.length && !lists.swarms.length;
	const view = s.lensView("work");
	const filtered = view.filters.length > 0;
	const scoped = s.scope.length > 0;
	return (
		<div data-slot="lens-list" data-lens="work" className="flex flex-col">
			{nothing ? (
				<LensEmpty icon={ClipboardListIcon} title="No ongoing work" actions={<NewWorkButton />}>
					Boards, step lists, goals and swarms appear here as agents work on multi-step jobs.
				</LensEmpty>
			) : sections.length ? null : (
				<LensEmpty
					icon={ClipboardListIcon}
					title="No work"
					actions={
						filtered ? (
							<>
								<Button variant="outline" size="sm" data-empty-action="clear-filters" onClick={() => s.clearLensFilters("work")}>Clear filters</Button>
								{scoped ? <Button variant="outline" size="sm" data-empty-action="all-agents" onClick={() => s.setScope([])}>All agents</Button> : null}
							</>
						) : (
							<>
								<NewWorkButton />
								{scoped ? <Button variant="outline" size="sm" data-empty-action="all-agents" onClick={() => s.setScope([])}>All agents</Button> : null}
							</>
						)
					}
				>
					{filtered ? (view.filters.includes("needs") ? "Nothing needs your attention right now." : "No active work right now.") : sole ? `${sole.id} has no boards, step lists, goals or swarms yet.` : "None of the picked agents has boards, step lists, goals or swarms yet."}
				</LensEmpty>
			)}
			{sections.map((section) => (
				<LensSection key={section.key} name={section.key} label={section.kind ? WORK_KIND_LABEL[section.kind] : section.agent ? <AgentLabel id={section.agent} /> : undefined} standing={mostStanding(section.items.map(workStanding))}>
					<SidebarMenu>{section.items.map((w) => row(w, section.kind || section.agent ? 1 : 0))}</SidebarMenu>
				</LensSection>
			))}
		</div>
	);
}
