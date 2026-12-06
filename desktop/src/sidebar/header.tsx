import { FolderPlusIcon, GitBranchIcon, PaletteIcon, PencilLineIcon, SettingsIcon, StarIcon, StarOffIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { CommandGroup, CommandItem } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar } from "@/components/agent-avatar";
import { AgentAvatarPicker, AgentNameInput } from "@/components/agent-identity";
import { AgentPicker } from "@/components/agent-picker";
import { HoverTooltip } from "@/components/hover-tooltip";
import { contextMenu } from "@/components/page-menu";
import { ViewMenu } from "@/components/view-menu";
import type { AgentInfo } from "../api.ts";
import { FILTER_LABEL, FILTERS, groupByOptions, SORT_BY, SORT_LABEL } from "../lenses.ts";
import { store } from "../model.ts";
import { type AgentEdit, agentItems, agentMenu, agentPicked } from "./agent-menu.ts";
import { LENS_VIEW } from "./index.tsx";
import { openSelectedWorktreeMenu } from "./rows.tsx";
import { SearchHeader } from "./search.tsx";

/** Until when the picker takes the keyboard back after an agent's name was edited (a rename draws it anew). */
let focusPickerUntil = 0;

/** What every lens has at its top: which agents it shows beside its actions, and the selection bar when rows are picked. */
export function LensHeader({ picking, setPicking }: { picking: boolean; setPicking: (open: boolean) => void }) {
	const s = store;
	if (s.lens === "search") return <SearchHeader />;
	return (
		<>
			<AgentToolbar picking={picking} setPicking={setPicking} />
			{s.selected.size ? <SelectionBar /> : null}
		</>
	);
}

/**
 * The agent picker beside the lens's own actions (new, open folder, view menu) on one line. While the picker shows
 * one agent alone it is that agent's line: its right click is the agent's menu (`agentItems`), and the picker's list
 * has the agent's own actions under the agents. A right click on any agent in the list is that agent's menu too. An
 * agent that has no line of its own in the list below (`agentLineShown`) is renamed here, in place of the whole row,
 * and its color opens here.
 */
function AgentToolbar({ picking, setPicking }: { picking: boolean; setPicking: (open: boolean) => void }) {
	const s = store;
	const { setOpenMobile } = useSidebar();
	const item = useRef<HTMLLIElement>(null);
	const sole = s.soleAgent();
	const edit = s.editingAgent && !s.agentLineShown(s.editingAgent.id) ? s.editingAgent : undefined;
	const edited = edit ? s.agent(edit.id) : undefined;
	const renaming = edited && edit?.what === "rename";
	const lens = s.lens;
	const view = s.lensView(lens);
	const { New, counts, state } = LENS_VIEW[lens];
	const { empty, unfilteredEmpty } = state();
	const atDefault = s.viewAtDefault(lens);
	const sort = s.sort();
	// What was picked from the open picker waits until the picker is gone, so that the focus it gives back does not take the field's.
	const [next, setNext] = useState<{ id: string; what: AgentEdit }>();
	const open = useRef(picking);
	open.current = picking;
	useEffect(() => {
		if (renaming || Date.now() > focusPickerUntil) return;
		if (document.activeElement && document.activeElement !== document.body) return;
		item.current?.querySelector<HTMLElement>("[data-slot=agent-picker]")?.focus();
	});
	const closed = () => {
		if (next) s.editAgent(next.id, next.what);
		setNext(undefined);
	};
	const later = (id: string, what: AgentEdit) => {
		// The picker may be gone already (a menu drawn by the page closes it): then there is nothing to wait for.
		if (!open.current) return s.editAgent(id, what);
		setNext({ id, what });
		setPicking(false);
	};
	const rowMenu = async (id: string) => {
		const a = s.agent(id);
		if (!a) return;
		const picked = await contextMenu(agentItems(a));
		if (!picked) return;
		if (picked === "rename" || picked === "color") return later(id, picked);
		setPicking(false);
		await agentPicked(a, picked);
	};
	const pick = (scope: string[]) => {
		setOpenMobile(false);
		s.setScope(scope);
	};
	const waiting = s.waitingForDaemon;
	return (
		<SidebarMenu>
			<SidebarMenuItem ref={item} data-slot="lens-toolbar" className={cn("flex items-center gap-0.5", waiting && "pointer-events-none opacity-50")} inert={waiting || undefined}>
				{edited && edit?.what === "color" ? <AgentAvatarPicker agent={edited} open onOpenChange={(now) => now || s.doneEditingAgent()} onChange={(c) => void s.colorAgent(edited.id, c)} onInitials={(i) => void s.initialsAgent(edited.id, i)} nativeButton={false} trigger={<span aria-hidden tabIndex={-1} className="pointer-events-none absolute top-1 left-2 size-6" />} /> : null}
				{edited && renaming ? (
					<div className="flex h-8 min-w-0 flex-1 items-center gap-2 px-2">
						<AgentAvatar agent={edited} size="sm" />
						<AgentNameInput id={edited.id} className="h-8" onDone={(to) => ((focusPickerUntil = Date.now() + 3000), s.doneEditingAgent(), to && void s.renameAgent(edited.id, to))} />
					</div>
				) : (
					<>
						<AgentPicker agents={s.agents} scope={s.scope} standing={(id) => s.standing(id)} onPick={pick} onToggle={(id) => s.toggleScope(id)} onMenu={(id) => void rowMenu(id)} onNewAgent={() => ((s.newAgent = true), s.touch())} onContextMenu={sole ? (e) => (e.preventDefault(), void agentMenu(sole)) : undefined} onClosed={closed} returnFocus={!next} open={picking} onOpenChange={setPicking}>
							{sole ? (close) => <AgentActions a={sole} close={close} onEdit={(what) => later(sole.id, what)} /> : undefined}
						</AgentPicker>
						<New />
						<ViewMenu
							groups={groupByOptions(lens, s.scope)}
							group={s.groupBy(lens)}
							onGroup={(g) => s.setGroupBy(g)}
							// One order for the conversations, in every grouping; the automations have their own.
							sort={lens === "all" ? { options: SORT_BY.map((by) => ({ value: by, label: SORT_LABEL[by] })), by: sort.by, up: sort.up, onBy: (by) => s.setSort({ by }), onUp: (up) => s.setSort({ up }) } : undefined}
							filters={FILTERS[lens].map((f) => ({ value: f, label: FILTER_LABEL[f] }))}
							active={view.filters}
							count={counts}
							onToggle={(f) => s.toggleLensFilter(f)}
							atDefault={atDefault}
							onReset={() => s.resetView()}
							disabled={empty && unfilteredEmpty && atDefault}
						/>
					</>
				)}
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

/** The one agent shown, in the picker's list: what its menu has that the toolbar does not. */
function AgentActions({ a, close, onEdit }: { a: AgentInfo; close: () => void; onEdit: (what: AgentEdit) => void }) {
	const s = store;
	return (
		<CommandGroup forceMount heading={a.id}>
			<CommandItem forceMount value="new group" data-agent-action="group" onSelect={() => (close(), void s.newGroup(a.id))}><FolderPlusIcon />New group…</CommandItem>
			<CommandItem forceMount value="rename" data-agent-action="rename" onSelect={() => onEdit("rename")}><PencilLineIcon />Rename…</CommandItem>
			<CommandItem forceMount value="color" data-agent-action="color" onSelect={() => onEdit("color")}><PaletteIcon />Avatar…</CommandItem>
			<CommandItem forceMount value="agent settings" data-agent-action="settings" onSelect={() => (close(), s.openSettings("agents", a.id))}><SettingsIcon />Agent settings…</CommandItem>
			{a.main ? null : <CommandItem forceMount value="remove" data-agent-action="remove" className="text-destructive data-selected:text-destructive" onSelect={() => (close(), void s.removeAgent(a.id))}><Trash2Icon />Remove {a.id}…</CommandItem>}
		</CommandGroup>
	);
}

/**
 * While conversations are selected (a click with ⌘ or Shift, or Select in a row's menu), the toolbar's place says how
 * many and has what is done to all of them: pin, remove, and the way out (also Escape). Moving them is a drag, or
 * Move to Group in the menu of any selected row.
 */
function SelectionBar() {
	const s = store;
	const entries = s.selectedEntries();
	const unpin = entries.length > 0 && entries.every((e) => e.c.pinned);
	const allWorktrees = entries.length > 0 && entries.every((e) => Boolean(e.c.worktree));
	useEffect(() => {
		const key = (e: KeyboardEvent) => {
			// Escape belongs to whatever is open over the page first: a menu, a dialog, a field being typed in.
			if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("[role=menu][data-open],[role=dialog][data-open],[role=alertdialog][data-open]")) return;
			if ((e.target as Element | null)?.closest?.("input,textarea,[contenteditable=true]")) return;
			s.clearSelection();
		};
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, [s]);
	return (
		<SidebarMenu>
			<SidebarMenuItem data-slot="selection-bar" className="flex items-center gap-1">
				<span data-slot="selection-count" className="min-w-0 flex-1 truncate px-2 font-medium">{`${entries.length} selected`}</span>
				{allWorktrees ? (
					<HoverTooltip>
						<TooltipTrigger render={<SidebarMenuButton data-selection-action="worktree" className="w-8 flex-none" aria-haspopup="menu" aria-label={entries.length === 1 ? "Worktree options" : `Worktree options for ${entries.length} worktrees`} onClick={(e) => { const at = e.currentTarget.getBoundingClientRect(); void openSelectedWorktreeMenu({ x: at.left, y: at.bottom }); }} />}><GitBranchIcon /></TooltipTrigger>
						<TooltipContent side="bottom">{entries.length === 1 ? "Worktree" : `${entries.length} worktrees`}</TooltipContent>
					</HoverTooltip>
				) : null}
				<HoverTooltip>
					<TooltipTrigger render={<SidebarMenuButton data-selection-action="pin" className="w-8 flex-none" aria-label={unpin ? "Unpin the selected conversations" : "Pin the selected conversations"} onClick={() => void s.pinSelected()} />}>{unpin ? <StarOffIcon /> : <StarIcon />}</TooltipTrigger>
					<TooltipContent side="bottom">{unpin ? "Unpin them" : "Pin them"}</TooltipContent>
				</HoverTooltip>
				<HoverTooltip>
					<TooltipTrigger render={<SidebarMenuButton data-selection-action="remove" className="w-8 flex-none" aria-label="Remove the selected conversations permanently" onClick={() => void s.removeSelected()} />}><Trash2Icon /></TooltipTrigger>
					<TooltipContent side="bottom">Remove them permanently…</TooltipContent>
				</HoverTooltip>
				<HoverTooltip>
					<TooltipTrigger render={<SidebarMenuButton data-selection-action="clear" className="w-8 flex-none" aria-label="Clear the selection" onClick={() => s.clearSelection()} />}><XIcon /></TooltipTrigger>
					<TooltipContent side="bottom">Clear the selection<Kbd>esc</Kbd></TooltipContent>
				</HoverTooltip>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}
