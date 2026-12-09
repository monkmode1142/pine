import { MessageSquareIcon, XIcon } from "lucide-react";
import type { MouseEvent } from "react";
import { HoverTooltip } from "@/components/hover-tooltip";
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentDescription, AttachmentMedia, AttachmentTitle, AttachmentTrigger } from "@/components/ui/attachment";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { ReferencePreview, SentReference } from "../model.ts";
import { ago } from "../text.ts";

export interface ConversationChipProps {
	reference: SentReference;
	/** Resolved live title when known (falls back to `reference.title` or `reference.session`). */
	title?: string;
	/** Resolved live group when known (falls back to `reference.group`). */
	group?: string;
	/** Resolved live last-activity timestamp when known (falls back to `reference.last`). */
	last?: number;
	/** Optional cached preview for the hover card (loaded lazily via `onPreview`). */
	preview?: ReferencePreview;
	/** Called when the hover card opens so the caller can lazily fetch the last-message snippet. */
	onPreview?: () => void;
	/** Click action: opens the referenced conversation in a tab. */
	onOpen?: (event: MouseEvent<HTMLButtonElement>) => void;
	/** Remove action (shown in composer, omitted in sent transcript messages). */
	onRemove?: () => void;
	/** Show the hover preview card (enabled on sent transcript messages and optionally composer). */
	showPreview?: boolean;
	className?: string;
}

/**
 * A referenced Pine conversation chip composed from stock shadcn `Attachment` + `HoverCard`.
 * Shows a subtle sky (`--info`) conversation icon, truncated title, `<agent> · <group>` metadata,
 * an optional remove button in the composer, and a lazy hover preview card.
 */
export function ConversationChip({ reference, title, group, last, preview, onPreview, onOpen, onRemove, showPreview = true, className }: ConversationChipProps) {
	const label = (title?.trim() || reference.title?.trim() || reference.session);
	const resolvedGroup = group?.trim() || reference.group?.trim();
	const meta = resolvedGroup ? `${reference.agent} · ${resolvedGroup}` : reference.agent;
	const activityAt = preview?.last ?? last ?? reference.last;
	const metaLine = [reference.agent, resolvedGroup, activityAt ? `Last message ${ago(activityAt)}` : undefined].filter(Boolean).join(" · ");

	const trigger = (
		<AttachmentTrigger
			onMouseDown={(e) => e.preventDefault()}
			onClick={onOpen}
			data-action="open"
			aria-label={onOpen ? `Open referenced conversation: ${label} (${meta})` : `Referenced conversation: ${label} (${meta})`}
		/>
	);

	return (
		<Attachment
			size="sm"
			data-slot="conversation-chip"
			data-agent={reference.agent}
			data-session={reference.session}
			className={cn("max-w-72 min-w-0", className)}
		>
			{showPreview ? (
				<HoverCard onOpenChange={(open) => void (open && onPreview?.())}>
					<HoverCardTrigger render={trigger} />
					<HoverCardContent side="top" align="start" className="w-80">
						<div className="flex items-start gap-2">
							<span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-info/15 text-info">
								<MessageSquareIcon className="size-3.5" />
							</span>
							<div className="min-w-0 flex-1">
								<div className="truncate text-sm font-medium">{label}</div>
								<div className="truncate text-xs text-muted-foreground">{metaLine}</div>
							</div>
						</div>
						<div className="mt-2 rounded-md border bg-muted/40 px-2.5 py-2 text-xs leading-relaxed text-foreground/90">
							{preview?.loading ? (
								<div className="flex flex-col gap-1.5">
									<Skeleton className="h-3 w-full" />
									<Skeleton className="h-3 w-2/3" />
								</div>
							) : preview?.text ? (
								<p className="line-clamp-3 break-words">{preview.text}</p>
							) : preview?.missing ? (
								<p className="text-muted-foreground">Conversation unavailable</p>
							) : (
								<p className="text-muted-foreground">No messages yet</p>
							)}
						</div>
					</HoverCardContent>
				</HoverCard>
			) : (
				trigger
			)}
			<AttachmentMedia className="bg-info/15 text-info">
				<MessageSquareIcon />
			</AttachmentMedia>
			<AttachmentContent>
				<AttachmentTitle>{label}</AttachmentTitle>
				<AttachmentDescription>{meta}</AttachmentDescription>
			</AttachmentContent>
			{onRemove ? (
				<AttachmentActions>
					<HoverTooltip>
						<TooltipTrigger render={<AttachmentAction onClick={onRemove} data-action="remove" aria-label={`Remove reference ${label}`} />}><XIcon /></TooltipTrigger>
						<TooltipContent>Remove reference</TooltipContent>
					</HoverTooltip>
				</AttachmentActions>
			) : null}
		</Attachment>
	);
}
