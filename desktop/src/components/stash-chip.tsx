import { ArchiveArrowDownIcon, XIcon } from "lucide-react";
import { HoverTooltip } from "@/components/hover-tooltip";
import { opening } from "@/components/quote-chip";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle, AttachmentTrigger } from "@/components/ui/attachment";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Stash } from "../model.ts";
import { ago, plural } from "../text.ts";

export function StashChip({ stash, swaps, onRestore, onRemove }: { stash: Stash; swaps?: boolean; onRestore: () => void; onRemove: () => void }) {
	const title = opening(stash.draft) || opening(stash.quotes[0]?.text ?? "") || stash.references[0]?.title || stash.references[0]?.session || stash.attachments[0]?.name || "(empty)";
	const about = [ago(stash.at), stash.quotes.length ? plural(stash.quotes.length, "quote") : "", stash.references.length ? plural(stash.references.length, "reference") : "", stash.attachments.length ? plural(stash.attachments.length, "file") : ""].filter(Boolean).join(" · ");
	const restore = swaps ? "Bring back this message; the one in the input is stashed in its place" : "Bring back this message";
	return (
		<Attachment size="sm" data-slot="stash-chip" className="max-w-72 min-w-0">
			<HoverTooltip>
				<TooltipTrigger render={<AttachmentTrigger onClick={onRestore} aria-label={`${restore}: ${title}`} />} />
				<TooltipContent className="max-w-sm">
					<div className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words">{stash.draft || title}</div>
					<div className="mt-1 text-muted-foreground">{restore}</div>
				</TooltipContent>
			</HoverTooltip>
			<AttachmentMedia><ArchiveArrowDownIcon /></AttachmentMedia>
			<AttachmentContent>
				<AttachmentTitle>{title}</AttachmentTitle>
				<AttachmentDescription>{about}</AttachmentDescription>
			</AttachmentContent>
			<AttachmentActions>
				<HoverTooltip>
					<TooltipTrigger render={<AttachmentAction onClick={onRemove} aria-label="Delete this stash" />}><XIcon /></TooltipTrigger>
					<TooltipContent>Delete this stash</TooltipContent>
				</HoverTooltip>
			</AttachmentActions>
		</Attachment>
	);
}
