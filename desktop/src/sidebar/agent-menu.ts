import { contextMenu, type MenuEntry } from "@/components/page-menu";
import type { AgentInfo } from "../api.ts";
import { store } from "../model.ts";

/** Asks for a folder and opens the unified lazy draft pre-filled with that folder and agent. */
export async function pickFolder(agent?: string): Promise<void> {
	const dir = await store.chooseFolder(agent ? `Choose a folder for a conversation with ${agent}` : "Choose a folder for a conversation");
	if (dir) await store.openDraft({ ...(agent ? { agent } : {}), folder: dir });
}

/**
 * An agent's menu, the same wherever the agent shows: its line in the list (right click, or its More button), its
 * row in the agent picker, and the picker itself while it shows that agent alone.
 */
export function agentItems(a: AgentInfo): MenuEntry[] {
	return [
		{ id: "new", label: `New Conversation with ${a.id}` },
		{ id: "folder", label: `Open a Folder with ${a.id}…` },
		{ id: "group", label: "New Group…" },
		{ id: "sep-own", label: "", separator: true },
		{ id: "rename", label: "Rename…" },
		{ id: "color", label: "Avatar…" },
		{ id: "notify", label: a.notify === false ? "Turn On Notifications" : "Mute Notifications" },
		{ id: "settings", label: "Agent Settings…" },
		// The main agent administers pine and stays.
		...(a.main ? [] : [{ id: "sep-remove", label: "", separator: true }, { id: "remove", label: `Remove ${a.id}…`, danger: true }]),
	];
}

export type AgentEdit = "rename" | "color";

/** Does what was picked from an agent's menu. Its name and avatar are changed where the side bar shows the agent (`store.editAgent`), unless `edit` says where. */
export async function agentPicked(a: AgentInfo, picked: string | undefined | null, edit: (what: AgentEdit) => void = (what) => store.editAgent(a.id, what)): Promise<void> {
	const s = store;
	if (picked === "new") await s.newConversation(a.id);
	if (picked === "folder") await pickFolder(a.id);
	if (picked === "group") await s.newGroup(a.id);
	if (picked === "rename" || picked === "color") edit(picked);
	if (picked === "notify") await s.notifyAgent(a.id, a.notify === false);
	if (picked === "settings") s.openSettings("agents", a.id);
	if (picked === "remove") await s.removeAgent(a.id);
}

/** An agent's menu at the pointer, or at `where` for the More button. */
export async function agentMenu(a: AgentInfo, where?: { x: number; y: number }): Promise<void> {
	await agentPicked(a, await contextMenu(agentItems(a), where));
}
