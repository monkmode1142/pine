import { AudioLinesIcon, BookOpenIcon, FolderIcon, FolderTreeIcon, GitBranchIcon, ListIcon, MessageSquareIcon, SearchIcon, SettingsIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { cn } from "cn";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentAvatar } from "@/components/agent-avatar";
import { StatusMark } from "@/components/status-mark";
import { projects } from "../lenses.ts";
import { store, type Tab, useModel } from "../model.ts";
import type { Standing } from "../standing.ts";
import { fuzzy, plural, shortAgo, tilde } from "../text.ts";
import { ConversationsSkeleton, LensEmpty } from "./rows.tsx";

const RECENT_LIMIT = 10;
const RESULT_LIMIT = 60;

/** The Search lens has no AgentToolbar; LensHeader draws SearchHeader in its place. */
export function SearchNew() {
	return null;
}

/** Real search input at the top of the Search lens; takes keyboard focus whenever the lens is picked. */
export function SearchHeader() {
	const s = useModel(store);
	const input = useRef<HTMLInputElement>(null);
	const waiting = s.waitingForDaemon;

	useEffect(() => {
		if (waiting) return;
		const focus = () => {
			const el = input.current;
			if (!el) return;
			el.focus();
			if (el.value) el.select();
		};
		focus();
		// Base UI Tabs moves focus to the clicked tab trigger during pointer interaction;
		// re-focusing on the next animation frame guarantees focus stays in the search field.
		const id = requestAnimationFrame(focus);
		return () => cancelAnimationFrame(id);
	}, [s.searchFocus, waiting]);

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown") {
			const first = document.querySelector<HTMLElement>("[data-slot=lens-list][data-lens=search] [data-search-result]");
			if (first) {
				e.preventDefault();
				first.focus();
			}
		} else if (e.key === "Enter" && s.searchQuery.trim()) {
			const first = document.querySelector<HTMLElement>("[data-slot=lens-list][data-lens=search] [data-search-result]");
			if (first) {
				e.preventDefault();
				first.click();
			}
		} else if (e.key === "Escape" && s.searchQuery) {
			e.preventDefault();
			s.setSearchQuery("");
		}
	};

	const clear = () => {
		s.setSearchQuery("");
		input.current?.focus();
	};

	return (
		<SidebarMenu>
			<SidebarMenuItem data-slot="search-header">
				<InputGroup>
					<InputGroupAddon>
						<SearchIcon />
					</InputGroupAddon>
					<InputGroupInput
						ref={input}
						data-slot="sidebar-search"
						type="text"
						disabled={waiting}
						aria-label="Search agents, conversations and tabs"
						placeholder="Search agents, convos, tabs…"
						value={s.searchQuery}
						onChange={(e) => s.setSearchQuery(e.target.value)}
						onKeyDown={onKeyDown}
					/>
					{s.searchQuery ? (
						<InputGroupAddon align="inline-end">
							<InputGroupButton size="icon-xs" aria-label="Clear search" onClick={clear}>
								<XIcon />
							</InputGroupButton>
						</InputGroupAddon>
					) : null}
				</InputGroup>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

interface SearchRow {
	id: string;
	group: string;
	label: string;
	/** Additional text matched against the query (session id, agent id, folder path, description). */
	haystack?: string;
	/** Secondary line shown under the title (e.g. matched message snippet, description, or folder). */
	sub?: string;
	icon: ReactNode;
	trail?: string;
	agentBadge?: string;
	standing?: Standing;
	active?: boolean;
	titlePending?: { agent: string };
	conv?: { agent: string; session: string };
	run: () => void;
}

function tabIcon(t: Tab): ReactNode {
	if (t.kind === "chat") return <AgentAvatar agent={store.agent(t.agent) ?? { id: t.agent }} size="xs" />;
	if (t.kind === "task") return <ListIcon className="text-faint" />;
	if (t.kind === "events") return <AudioLinesIcon className="text-faint" />;
	if (t.kind === "files") return <FolderTreeIcon className="text-faint" />;
	if (t.kind === "manual") return <BookOpenIcon className="text-faint" />;
	return <SettingsIcon className="text-faint" />;
}

function tabTitle(t: Tab): string {
	const s = store;
	if (t.kind === "chat") return s.titleOf(t.agent, t.session);
	if (t.kind === "task") return `${t.agent} task #${t.task}`;
	if (t.kind === "events") return "Events";
	if (t.kind === "files") return "Files";
	if (t.kind === "manual") return "Manual";
	return "Settings";
}

/** Sidebar results for the Search lens: open tabs, agents, conversations, message hits, and projects. */
export function SearchBody() {
	const s = useModel(store);
	const { setOpenMobile } = useSidebar();
	const query = s.searchQuery;
	const trimmed = query.trim();

	const tabIds = s.tabs.map((t) => t.id).join("\0");
	const openTabKeys = useMemo(() => {
		const keys = new Set<string>();
		for (const t of s.tabs) if (t.kind === "chat") keys.add(`${t.agent}:${t.session}`);
		return keys;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [tabIds]);

	const convCount = [...s.conversations.values()].reduce((n, c) => n + c.length, s.conversations.size);

	const all = useMemo(() => {
		const rows: SearchRow[] = [];
		for (const t of s.tabs) {
			const label = tabTitle(t);
			const chat = t.kind === "chat";
			rows.push({
				id: `tab:${t.id}`,
				group: "Open tabs",
				label,
				haystack: chat ? `${t.agent} ${t.session} ${t.folder ?? ""}` : t.kind,
				sub: chat ? t.agent : undefined,
				icon: tabIcon(t),
				active: s.active === t,
				standing: chat ? s.standing(t.agent, [t.session]) : undefined,
				titlePending: chat && !s.titleKnown(t.agent, t.session) ? { agent: t.agent } : undefined,
				conv: chat ? { agent: t.agent, session: t.session } : undefined,
				run: () => s.activate(t),
			});
		}

		for (const a of s.agents) {
			rows.push({
				id: `agent:${a.id}`,
				group: "Agents",
				label: a.id,
				haystack: a.description,
				sub: a.description || undefined,
				icon: <AgentAvatar agent={a} size="xs" />,
				standing: s.standing(a.id),
				run: () => void s.openFromSidebar(a.id, "main"),
			});
		}

		const convs: Array<{ agent: string; session: string; last: number; folder?: string; worktree?: string; pinned: boolean; tasks: number }> = [];
		for (const [agent, list] of s.conversations) {
			for (const c of list) {
				if (openTabKeys.has(`${agent}:${c.session}`)) continue;
				convs.push({ agent, session: c.session, last: c.last, folder: c.folder, worktree: c.worktree?.branch, pinned: c.pinned, tasks: c.tasks });
			}
		}
		convs.sort((a, b) => b.last - a.last);

		for (const c of convs) {
			const label = s.titleOf(c.agent, c.session);
			const standing = s.standing(c.agent, [c.session]);
			rows.push({
				id: `conv:${c.agent}:${c.session}`,
				group: "Conversations",
				label,
				haystack: `${c.agent} ${c.session} ${c.folder ?? ""} ${c.worktree ?? ""}`,
				sub: c.folder ? tilde(c.folder) : undefined,
				icon: standing ? <StatusMark standing={standing} /> : c.worktree ? <GitBranchIcon className="text-faint" /> : <MessageSquareIcon className="text-faint" />,
				trail: c.tasks ? shortAgo(c.last) : undefined,
				agentBadge: c.agent,
				titlePending: !s.titleKnown(c.agent, c.session) ? { agent: c.agent } : undefined,
				conv: { agent: c.agent, session: c.session },
				run: () => void s.openFromSidebar(c.agent, c.session),
			});
		}

		for (const p of projects(s.allEntries())) {
			const name = s.projectName(p.folder);
			rows.push({
				id: `proj:${p.folder}`,
				group: "Projects",
				label: name,
				haystack: p.folder,
				sub: tilde(p.folder),
				icon: <FolderIcon className="text-faint" />,
				run: () => s.showProject(p.folder),
			});
			for (const w of p.worktrees) {
				rows.push({
					id: `wt:${w.path}`,
					group: "Projects",
					label: `${name} · ${w.branch}`,
					haystack: `${w.path} ${w.branch}`,
					sub: plural(w.entries.length, "conversation"),
					icon: <GitBranchIcon className="text-faint" />,
					run: () => void s.openFromSidebar(w.entries[0].agent, w.entries[0].c.session),
				});
			}
		}

		return rows;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [tabIds, s.active, s.agents, s.titles, s.titled, s.busy, openTabKeys, convCount]);

	const shown = useMemo(() => {
		if (!trimmed) {
			const tabs = all.filter((r) => r.group === "Open tabs");
			const agents = all.filter((r) => r.group === "Agents");
			const recent = all.filter((r) => r.group === "Conversations").slice(0, RECENT_LIMIT).map((r) => ({ ...r, group: "Recent conversations" }));
			return [...tabs, ...agents, ...recent];
		}

		const q = trimmed.toLowerCase();
		const named: SearchRow[] = [];
		const described: SearchRow[] = [];
		const loose: SearchRow[] = [];
		for (const r of all) {
			if (r.label.toLowerCase().includes(q)) named.push(r);
			else if ((r.haystack ?? "").toLowerCase().includes(q)) described.push(r);
			else if (fuzzy(q, r.label) >= 0) loose.push(r);
		}

		const found = s.searchSaid(q);
		const holds = (r: SearchRow) => (r.conv ? found.find((m) => m.agent === r.conv!.agent && m.session === r.conv!.session) : undefined);
		const listed = new Set<string>();
		const withHit = (r: SearchRow): SearchRow => {
			const m = holds(r);
			if (!m) return r;
			listed.add(`${m.agent}:${m.session}`);
			return { ...r, sub: `${m.who}: ${m.snippet}`, trail: shortAgo(m.ts), run: () => void s.openFound(m.agent, m.session, trimmed) };
		};

		const byName = named.map(withHit);
		const said: SearchRow[] = found
			.filter((m) => !listed.has(`${m.agent}:${m.session}`))
			.map((m) => ({
				id: `said:${m.agent}:${m.session}`,
				group: "In conversations",
				label: s.titleOf(m.agent, m.session),
				sub: `${m.who}: ${m.snippet}`,
				icon: <MessageSquareIcon className="text-faint" />,
				trail: shortAgo(m.ts),
				agentBadge: m.agent,
				titlePending: !s.titleKnown(m.agent, m.session) ? { agent: m.agent } : undefined,
				conv: { agent: m.agent, session: m.session },
				run: () => void s.openFound(m.agent, m.session, trimmed),
			}));

		return [
			...byName,
			...said,
			...described.filter((r) => !r.conv || !listed.has(`${r.conv.agent}:${r.conv.session}`)),
			...loose.filter((r) => !r.conv || !listed.has(`${r.conv.agent}:${r.conv.session}`)),
		].slice(0, RESULT_LIMIT);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [trimmed, all, s.said]);

	const groups: Array<{ name: string; rows: SearchRow[] }> = [];
	for (const r of shown) {
		const last = groups.at(-1);
		if (last?.name === r.group) last.rows.push(r);
		else groups.push({ name: r.group, rows: [r] });
	}

	const loading = s.waitingForDaemon || !s.titled || s.agents.some((a) => !s.conversations.has(a.id));

	const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
		if (e.key === "Escape") {
			e.preventDefault();
			document.querySelector<HTMLInputElement>("[data-slot=sidebar-search]")?.focus();
			return;
		}
		if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
		const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-search-result]")];
		const at = items.indexOf(document.activeElement as HTMLElement);
		e.preventDefault();
		if (e.key === "ArrowUp" && at <= 0) {
			document.querySelector<HTMLInputElement>("[data-slot=sidebar-search]")?.focus();
			return;
		}
		items[Math.min(items.length - 1, Math.max(0, e.key === "ArrowDown" ? at + 1 : at - 1))]?.focus();
	};

	const pick = (r: SearchRow) => {
		setOpenMobile(false);
		r.run();
	};

	if (s.waitingForDaemon || shown.length === 0) {
		if (loading) {
			return (
				<div data-slot="lens-list" data-lens="search" className="flex flex-col">
					<SidebarGroup className="gap-1 pt-0">
						<ConversationsSkeleton />
					</SidebarGroup>
				</div>
			);
		}
		return (
			<div data-slot="lens-list" data-lens="search" className="flex flex-col">
				<LensEmpty icon={SearchIcon} title={trimmed ? "No matches" : "Nothing to search yet"}>
					{trimmed ? `No agents, conversations, tabs or projects match “${trimmed}”.` : "Agents, conversations, tabs and projects show here as you work."}
				</LensEmpty>
			</div>
		);
	}

	return (
		<div data-slot="lens-list" data-lens="search" className="flex flex-col" onKeyDown={onKeyDown}>
			{groups.map((g, gi) => (
				<SidebarGroup key={`${gi}:${g.name}`} data-slot="search-group" data-group={g.name} className="pt-0 pb-2">
					<SidebarGroupLabel>{g.name}</SidebarGroupLabel>
					<SidebarGroupContent>
						<SidebarMenu>
							{g.rows.map((r) => {
								const hasBadge = Boolean(r.trail || r.agentBadge || r.standing);
								const pad = r.trail && r.agentBadge ? "pr-20" : r.trail ? "pr-14" : hasBadge ? "pr-8" : undefined;
								return (
									<SidebarMenuItem key={r.id}>
										<SidebarMenuButton
											data-search-result={r.id}
											isActive={r.active}
											className={cn(r.sub && "h-auto items-start py-1.5", pad)}
											title={r.sub ? `${r.label} · ${r.sub}` : r.label}
											onClick={() => pick(r)}
										>
											<span className={cn("flex size-4 flex-none items-center justify-center", r.sub && "mt-0.5")}>{r.icon}</span>
											{r.sub ? (
												<span className="flex min-w-0 flex-1 flex-col">
													<span className="truncate">{r.titlePending ? <Skeleton className="inline-block h-3 w-24 align-middle" /> : r.label}</span>
													<span className="truncate text-xs text-muted-foreground">{r.sub}</span>
												</span>
											) : (
												<span className="min-w-0 flex-1 truncate">{r.titlePending ? <Skeleton className="inline-block h-3 w-24 align-middle" /> : r.label}</span>
											)}
										</SidebarMenuButton>
										{hasBadge ? (
											<SidebarMenuBadge className={cn("gap-1.5", r.sub && "top-2", r.agentBadge && "pr-0.5")}>
												{r.trail ? <span className="whitespace-nowrap tabular-nums">{r.trail}</span> : null}
												{r.agentBadge ? <AgentAvatar agent={s.agent(r.agentBadge) ?? { id: r.agentBadge }} size="xs" aria-label={r.agentBadge} /> : null}
												{r.standing ? <StatusMark standing={r.standing} /> : null}
											</SidebarMenuBadge>
										) : null}
									</SidebarMenuItem>
								);
							})}
						</SidebarMenu>
					</SidebarGroupContent>
				</SidebarGroup>
			))}
		</div>
	);
}
