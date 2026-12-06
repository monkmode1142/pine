import { FolderInputIcon, MessageSquareIcon, MessageSquarePlusIcon, PlusIcon } from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SidebarGroup, SidebarMenuButton } from "@/components/ui/sidebar";
import { store } from "../model.ts";
import { oneAgent, StartWith } from "./add-menu.tsx";
import { pickFolder } from "./agent-menu.ts";
import { DROP_TARGET, useDragScroll, usePinDrop } from "./drag.ts";
import { AgentConversations, AgentSection } from "./agents.tsx";
import { FolderSections } from "./projects.tsx";
import { ConversationsSkeleton, EntryRows, LensEmpty } from "./rows.tsx";
import { LensSection } from "./section.tsx";

/**
 * What the Agents lens starts from its toolbar: a new conversation, and a folder to open. With one agent shown both
 * are with that agent. With several, each opens a menu of the agents (`StartWith`), as the items of Automations do:
 * neither picks an agent unseen. An agent's own line has both for that agent, and a folder's line a new conversation
 * in that folder.
 */
export function AllNew() {
	const s = store;
	return (
		<>
			<StartWith render={<SidebarMenuButton data-lens-action="conversation" className="w-8 flex-none" aria-label="New conversation" />} label="New conversation with" tooltip={(agent) => (agent ? `New conversation with ${agent}` : "New conversation: pick the agent")} onPick={(agent) => void s.newConversation(agent)}>
				<PlusIcon />
			</StartWith>
			<StartWith render={<SidebarMenuButton data-lens-action="folder" className="w-8 flex-none" aria-label="Open a folder" />} label="Open a folder with" tooltip={(agent) => (agent ? `Open a folder with ${agent}` : "Open a folder: pick the agent, then the folder")} onPick={(agent) => void pickFolder(agent)}>
				<FolderInputIcon />
			</StartWith>
		</>
	);
}

/** The Agents lens: each agent with its conversations, or the conversations by folder, by time or in one list. */
export function AllBody() {
	const s = store;
	const list = useRef<HTMLDivElement>(null);
	useRevealed(list);
	useDragScroll(list);
	if (s.waitingForDaemon || (s.conversations.size === 0 && s.agents.length > 0)) return <SidebarGroup className="gap-1 pt-0"><ConversationsSkeleton /></SidebarGroup>;
	const group = s.groupBy("all");
	const sole = s.soleAgent();
	const filtered = s.lensView("all").filters.length > 0;
	const scoped = s.scope.length > 0;
	const openable = sole ?? s.agents.find((a) => a.main) ?? s.agents[0];
	const { empty } = s.lensEmpty();
	return (
		<div ref={list} data-slot="lens-list" data-lens="all" data-group-by={group} className="flex flex-col">
			{empty ? (
				<LensEmpty
					icon={MessageSquareIcon}
					title="No conversations"
					actions={
						filtered ? (
							<>
								<Button variant="outline" size="sm" data-empty-action="clear-filters" onClick={() => s.clearLensFilters("all")}>Clear filters</Button>
								{scoped ? <Button variant="outline" size="sm" data-empty-action="all-agents" onClick={() => s.setScope([])}>All agents</Button> : null}
							</>
						) : (
							<>
								<Button size="sm" data-empty-action="new-conversation" onClick={() => void s.newConversation(oneAgent()?.id)}><MessageSquarePlusIcon data-icon="inline-start" />New conversation</Button>
								{openable ? <Button variant="outline" size="sm" data-empty-action="open-agent" onClick={() => void s.openTab(openable.id, "main")}>Open {openable.id}</Button> : null}
								{scoped && !sole ? <Button variant="outline" size="sm" data-empty-action="all-agents" onClick={() => s.setScope([])}>All agents</Button> : null}
							</>
						)
					}
				>
					{filtered ? "None matches the filters." : sole ? `What you say to ${sole.id} shows here, the newest first.` : "What you say to an agent shows here, the newest first."}
				</LensEmpty>
			) : (
				<>
					<Pinned />
					{group === "folder" ? (
						<FolderSections view={s.folderView()} />
					) : group === "agent" ? (
						<ByAgent />
					) : (
						s.conversationSections().map((section) =>
							"agent" in section ? null : (
								<LensSection key={section.key} name={section.key} label={section.label} standing={s.entriesStanding(section.entries)}>
									<EntryRows label={section.label ? `Conversations, ${section.label.toLowerCase()}` : "Conversations"} entries={section.entries} inset={section.label ? 1 : 0} />
								</LensSection>
							),
						)
					)}
				</>
			)}
		</div>
	);
}

/**
 * The list scrolls to the conversation the store asked to show (`Store.revealed`: the tab that came to the front), but
 * only where no row of it is in sight: a list that moves when what was asked for is already there is one that jumps.
 * It goes to the row in the list itself where the conversation is also under Pinned.
 */
function useRevealed(list: RefObject<HTMLDivElement | null>) {
	const asked = store.revealed;
	const n = asked?.n;
	useEffect(() => {
		if (!asked) return;
		const show = () => {
			const view = list.current?.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
			if (!list.current || !view) return;
			const rows = [...list.current.querySelectorAll<HTMLElement>(`[data-agent="${CSS.escape(asked.agent)}"][data-session="${CSS.escape(asked.session)}"]`)];
			const frame = view.getBoundingClientRect();
			const inSight = (row: HTMLElement) => {
				const at = row.getBoundingClientRect();
				return at.height > 0 && at.top >= frame.top && at.bottom <= frame.bottom;
			};
			// To the middle of the list: at its edge the row would be under the fade.
			if (rows.length && !rows.some(inSight)) rows[rows.length - 1].scrollIntoView({ block: "center" });
		};
		// Once now, and once more when what was unfolded for it has opened to its height.
		const frame = requestAnimationFrame(show);
		const later = setTimeout(show, 300);
		return () => (cancelAnimationFrame(frame), clearTimeout(later));
		// Asked for again, the same conversation is shown again: the count says so.
	}, [n]);
}

/** What is pinned, above the list in every grouping: the pinned conversations of the agents shown, as a way to them. The list below is complete, and has them where they belong too. */
function Pinned() {
	const s = store;
	const entries = s.pinnedEntries();
	// A conversation dropped on Pinned is pinned.
	const drop = usePinDrop();
	if (!entries.length) return null;
	return (
		<LensSection name="pinned" label="Pinned" standing={s.entriesStanding(entries)} {...drop} className={DROP_TARGET}>
			<EntryRows label="Pinned conversations" entries={entries} inset={1} showAgent={!s.soleAgent()} />
		</LensSection>
	);
}

/**
 * By agent: every agent shown has its line, with its own conversation, its groups and the rest under it. One agent
 * shown alone has no line here: the picker above the list is its line, and has its menu.
 */
function ByAgent() {
	const s = store;
	const sole = s.soleAgent();
	const filtered = s.lensView("all").filters.length > 0;
	if (sole) return <LensSection name={`agent:${sole.id}`}><AgentConversations a={sole} /></LensSection>;
	return (
		<SidebarGroup className="gap-2 pt-0">
			{s.conversationSections().map((section) => {
				const a = "agent" in section ? s.agent(section.agent) : undefined;
				if (!a || !("agent" in section)) return null;
				const sessions = filtered ? [...section.body.head, ...section.body.groups.flatMap((g) => g.rows), ...section.body.rest].map((r) => r.c.session) : undefined;
				return <AgentSection key={section.key} a={a} sessions={sessions} />;
			})}
		</SidebarGroup>
	);
}
