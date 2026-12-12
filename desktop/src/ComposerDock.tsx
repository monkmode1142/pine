import { cn } from "cn";
import {
	ArrowRightIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	ChevronUpIcon,
	KeyRoundIcon,
	TriangleAlertIcon,
} from "lucide-react";
import { HoverTooltip } from "@/components/hover-tooltip";
import {
	COMPOSER_QUESTION_CARD_SCROLL,
	FoldedQuestionBar,
	QuestionCard,
	QuestionsCard,
} from "@/components/question-card";
import { ScrollContent } from "@/components/scroll-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Approval, AskedQuestion } from "./api.ts";
import { ApprovalInlineContent, type ApprovalDecisionHandler, keyboardFree } from "./ApprovalDialog.tsx";
import { approvalHeadline, resolveApprovalDetails } from "./approval-view.ts";
import { type ComposerDockItem, type Tab, store, useModel } from "./model.ts";
import { questionAnswerSummary, questionNumbers } from "./questions.ts";
import { oneLine, plural } from "./text.ts";

/** Maximum rows shown at once in a multi-item Accordion Rail before folding extras behind "+N more waiting". */
const MAX_VISIBLE_ROWS = 3;

/** Scroll cap for an expanded choice or questionnaire inside a multi-item Accordion Rail row. */
const RAIL_QUESTION_SCROLL = "flex max-h-[min(22rem,36dvh)] min-h-0 min-w-0 flex-col *:data-[slot=scroll-area-viewport]:scroll-fade-y";

/** The fold chevron button in the top-right corner of a single docked card. */
export function FoldButton({ label, onClick }: { label: string; onClick: () => void }) {
	return (
		<HoverTooltip>
			<TooltipTrigger
				render={
					<Button
						data-question-toggle
						variant="ghost"
						size="icon-xs"
						aria-expanded
						aria-label={label}
						onClick={onClick}
					/>
				}
			>
				<ChevronDownIcon />
			</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</HoverTooltip>
	);
}

/** Short label for an approval's collapsed rail row. */
function approvalRowLabel(req: Approval): string {
	if (req.inputs?.length) {
		const names = req.inputs.map((f) => f.name).join(", ");
		return `Secret needed: ${names}`;
	}
	return oneLine(approvalHeadline(req));
}

/** Short muted preview shown on a collapsed rail row when the row is not expanded. */
function approvalRowPreview(req: Approval): string {
	const details = resolveApprovalDetails(req);
	if (req.inputs?.length) return oneLine(details.headline);
	if (details.code) return oneLine(details.code);
	if (details.facts?.length) return details.facts.map((f) => `${f.label}: ${f.value}`).join(" · ");
	return "";
}

/** How many questions in `questions` have a drafted answer in `draft`. */
function draftedCount(
	questions: ReadonlyArray<AskedQuestion>,
	draft?: { picked: number[][]; typed: (string | undefined)[] },
): number {
	if (!draft) return 0;
	let n = 0;
	for (let i = 0; i < questions.length; i++) {
		if (questionAnswerSummary(questions[i], draft.picked[i], draft.typed[i])) n++;
	}
	return n;
}

/** Collapsed preview text for a questionnaire row in the Accordion Rail. */
function questionsPreview(questions: ReadonlyArray<AskedQuestion>): string {
	const first = questions[0];
	if (!first) return "";
	const head = first.header || oneLine(first.question);
	return questions.length > 1 ? `${head} + ${questions.length - 1} more` : oneLine(first.question);
}

/** Status dot colored by item kind. */
function KindDot({ kind }: { kind: ComposerDockItem["kind"] }) {
	return (
		<span
			className={cn(
				"size-1.5 shrink-0 rounded-full",
				kind === "token" ? "bg-destructive" : kind === "approval" ? "bg-warn" : "bg-primary",
			)}
		/>
	);
}

/**
 * Pure presentational Variant B Accordion Rail + single-item dock card.
 * Used directly by `ComposerDock` (wired to `store`) and by Storybook stories.
 */
export interface RailEntry {
	id: string;
	kind: "approval" | "token" | "choice" | "questions";
	req?: Approval;
	questions?: {
		task: number;
		agent: string;
		asked: AskedQuestion[];
		numbers: number[];
		outside?: boolean;
		draft?: { picked: number[][]; typed: (string | undefined)[]; item: number; focusCard?: boolean; nonce: number };
	};
}

export function ComposerRailView({
	items,
	expandedId,
	folded,
	showAll,
	isActive = true,
	onToggleRow,
	onFold,
	onShowAll,
	onDecide,
	onAnswerChoice,
	onDraftChange,
	onSendQuestions,
}: {
	items: ReadonlyArray<RailEntry>;
	expandedId?: string;
	folded: boolean;
	showAll: boolean;
	isActive?: boolean;
	onToggleRow: (id: string) => void;
	onFold: (fold: boolean) => void;
	onShowAll: (showAll: boolean) => void;
	onDecide?: ApprovalDecisionHandler;
	onAnswerChoice?: (req: Approval, picked: number[]) => void;
	onDraftChange?: (task: number, picked: number[][], typed: (string | undefined)[], step: number) => void;
	onSendQuestions?: (text: string) => void;
}) {
	if (!items.length) return null;

	// ---- 1. Folded into a single compact summary bar ------------------------------------------------
	if (folded) {
		if (items.length === 1 && items[0].kind === "questions" && items[0].questions) {
			const q = items[0].questions;
			return (
				<FoldedQuestionBar
					from={`${q.agent} asks`}
					questions={q.asked}
					onExpand={() => onFold(false)}
				/>
			);
		}
		if (items.length === 1 && items[0].kind === "choice" && items[0].req) {
			const req = items[0].req;
			return (
				<FoldedQuestionBar
					from={`${req.agent} asks`}
					questions={[{ question: req.summary, options: (req.choices ?? []).map((label) => ({ label })) }]}
					onExpand={() => onFold(false)}
				/>
			);
		}
		const first = items[0];
		const isToken = first.kind === "token";
		const title = items.length === 1 && first.req ? approvalRowLabel(first.req) : `${plural(items.length, "item")} waiting for you`;
		const sub =
			items.length === 1 && first.req
				? [first.req.tool, approvalRowPreview(first.req)].filter(Boolean).join(" · ")
				: items
						.slice(0, 3)
						.map((it) => (it.kind === "questions" ? "Questions" : it.req ? approvalRowLabel(it.req) : ""))
						.filter(Boolean)
						.join(" · ");
		return (
			<Item
				variant="outline"
				size="xs"
				data-slot="composer-rail-folded"
				aria-expanded={false}
				className="flex-nowrap cursor-pointer bg-card text-left hover:bg-muted/50"
				render={<button type="button" onClick={() => onFold(false)} />}
			>
				<ItemMedia variant="icon" className={isToken ? "text-destructive" : "text-warn"}>
					{isToken ? <KeyRoundIcon /> : <TriangleAlertIcon />}
				</ItemMedia>
				<ItemContent className="min-w-0">
					<ItemTitle className="line-clamp-none flex w-full min-w-0 items-center gap-2">
						{items.length > 1 ? (
							<Badge variant="secondary" className="shrink-0 tabular-nums">
								{items.length}
							</Badge>
						) : first.req ? (
							<Badge variant="secondary" className="shrink-0">
								{first.req.tool}
							</Badge>
						) : null}
						<span className="min-w-0 truncate">{title}</span>
					</ItemTitle>
					{sub ? <ItemDescription className="line-clamp-1">{sub}</ItemDescription> : null}
				</ItemContent>
				<ItemActions className="shrink-0 text-xs text-muted-foreground">
					<span>Show</span>
					<ChevronUpIcon className="size-4 shrink-0" />
				</ItemActions>
			</Item>
		);
	}

	// ---- 2. Single item waiting: crisp standalone card without outer rail header --------------------
	if (items.length === 1) {
		const only = items[0];
		if (only.kind === "questions" && only.questions) {
			const q = only.questions;
			const start = q.draft && q.draft.item >= 0 && q.draft.item < q.asked.length ? q.draft.item : 0;
			return (
				<Card size="sm" data-slot="composer-question" className="min-h-0">
					<ScrollArea className={COMPOSER_QUESTION_CARD_SCROLL}>
						<ScrollContent>
							<CardContent>
								<QuestionsCard
									key={`${q.task}:${q.draft?.nonce ?? 0}`}
									questions={q.asked}
									numbers={q.numbers}
									from={`${q.agent} asks`}
									outside={q.outside}
									autoFocus={
										isActive &&
										(q.draft?.focusCard !== undefined ? q.draft.focusCard : keyboardFree()) &&
										Boolean(q.asked[start]?.options?.length || q.asked.length > 1)
									}
									initialPicked={q.draft?.picked}
									initialTyped={q.draft?.typed}
									initialItem={q.draft?.item}
									fold={
										<FoldButton
											label={`Hide ${q.agent}'s ${q.asked.length > 1 ? "questions" : "question"}`}
											onClick={() => onFold(true)}
										/>
									}
									onDraftChange={(picked, typed, step) => onDraftChange?.(q.task, picked, typed, step)}
									onSend={(text) => onSendQuestions?.(text)}
								/>
							</CardContent>
						</ScrollContent>
					</ScrollArea>
				</Card>
			);
		}
		if (only.kind === "choice" && only.req) {
			const req = only.req;
			const options = (req.choices ?? []).map((label) => ({ label }));
			return (
				<Card size="sm" data-slot="composer-question" className="min-h-0">
					<ScrollArea className={COMPOSER_QUESTION_CARD_SCROLL}>
						<ScrollContent>
							<CardContent>
								<QuestionCard
									key={req.id}
									question={req.summary}
									from={`${req.agent} asks`}
									options={options}
									autoFocus={isActive && keyboardFree() && options.length > 0}
									fold={<FoldButton label={`Hide ${req.agent}'s question`} onClick={() => onFold(true)} />}
									onAnswer={(picked) => onAnswerChoice?.(req, picked)}
									onNoAnswer={() => onDecide?.(req.id, false)}
								/>
							</CardContent>
						</ScrollContent>
					</ScrollArea>
				</Card>
			);
		}
		if (only.req) {
			const req = only.req;
			const isToken = only.kind === "token";
			return (
				<Card size="sm" data-slot="composer-approval" data-tool={req.tool} className="min-h-0 gap-0 overflow-hidden py-0 select-text">
					<div className="flex items-center gap-2 px-3 py-2">
						{isToken ? (
							<KeyRoundIcon className="size-3.5 shrink-0 text-destructive" />
						) : (
							<TriangleAlertIcon className="size-3.5 shrink-0 text-warn" />
						)}
						<span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">
							{approvalRowLabel(req)}
						</span>
						<Badge variant="secondary" className="shrink-0">
							{req.tool}
						</Badge>
						{req.critical ? (
							<Badge variant="destructive" className="shrink-0" data-mark="critical">
								critical
							</Badge>
						) : null}
						{req.tainted ? (
							<Badge variant="destructive" className="shrink-0" data-mark="tainted">
								after outside content
							</Badge>
						) : null}
						<FoldButton label={isToken ? "Hide secret input" : "Hide approval"} onClick={() => onFold(true)} />
					</div>
					<Separator />
					<ApprovalInlineContent key={req.id} req={req} shortcuts={isActive} onDecide={onDecide} />
				</Card>
			);
		}
	}

	// ---- 3. Multi-item mode (2+ waiting): Variant B Accordion Rail ----------------------------------
	const maxVisible = showAll ? items.length : MAX_VISIBLE_ROWS;
	let visible = items.slice(0, maxVisible);
	if (expandedId && !visible.some((i) => i.id === expandedId)) {
		const active = items.find((i) => i.id === expandedId);
		if (active) visible = [active, ...items.filter((i) => i.id !== expandedId).slice(0, maxVisible - 1)];
	}
	const hiddenCount = items.length - visible.length;

	return (
		<Card size="sm" data-slot="composer-rail" className="min-h-0 gap-0 overflow-hidden py-0 select-text">
			<div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
				<div className="flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
					<TriangleAlertIcon className="size-3.5 shrink-0 text-warn" />
					<span className="truncate">Needs your input</span>
					<Badge variant="secondary" className="shrink-0 tabular-nums">
						{items.length}
					</Badge>
				</div>
				<Button variant="ghost" size="xs" data-action="hide-all" onClick={() => onFold(true)}>
					Hide all
					<ChevronDownIcon data-icon="inline-end" />
				</Button>
			</div>

			<div role="list" className="flex flex-col divide-y">
				{visible.map((entry) => {
					const isOpen = expandedId === entry.id;
					const isQ = entry.kind === "questions" && entry.questions;
					const isChoice = entry.kind === "choice" && entry.req;
					const req = entry.req;
					const q = entry.questions;
					const qDrafted = q ? draftedCount(q.asked, q.draft) : 0;

					const label = isQ
						? "Questions"
						: isChoice && req
							? oneLine(req.summary)
							: req
								? approvalRowLabel(req)
								: "";

					const preview = isQ && q
						? questionsPreview(q.asked)
						: isChoice && req
							? (req.choices ?? []).join(" · ")
							: req
								? approvalRowPreview(req)
								: "";

					return (
						<div
							key={entry.id}
							role="listitem"
							data-rail-item={entry.id}
							data-rail-kind={entry.kind}
							data-open={isOpen || undefined}
							className="flex min-w-0 flex-col"
						>
							<button
								type="button"
								aria-expanded={isOpen}
								onClick={() => onToggleRow(entry.id)}
								className={cn(
									"flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-muted/50",
									isOpen && "bg-muted/30 font-medium",
								)}
							>
								<KindDot kind={entry.kind} />
								<span className={cn("truncate text-foreground", isOpen ? "min-w-0 flex-1" : "max-w-[48%] shrink-0")}>
									{label}
								</span>
								{isQ && q ? (
									qDrafted > 0 ? (
										<Badge variant="secondary" className="shrink-0 tabular-nums">
											{qDrafted}/{q.asked.length} drafted
										</Badge>
									) : (
										<Badge variant="secondary" className="shrink-0 tabular-nums">
											{q.asked.length === 1 ? q.asked[0]?.header || "1 question" : `${q.asked.length} questions`}
										</Badge>
									)
								) : isChoice ? (
									<Badge variant="secondary" className="shrink-0">
										choice
									</Badge>
								) : req ? (
									<>
										<Badge variant="secondary" className="shrink-0">
											{req.tool}
										</Badge>
										{req.critical ? (
											<Badge variant="destructive" className="shrink-0" data-mark="critical">
												critical
											</Badge>
										) : null}
										{req.tainted ? (
											<Badge variant="destructive" className="shrink-0" data-mark="tainted">
												after outside content
											</Badge>
										) : null}
									</>
								) : null}
								{!isOpen && preview ? (
									<span
										className={cn(
											"min-w-0 flex-1 truncate text-muted-foreground",
											entry.kind === "approval" && "font-mono text-[11px]",
										)}
									>
										{preview}
									</span>
								) : null}
								{isOpen ? (
									<ChevronDownIcon className="ms-auto size-3.5 shrink-0 text-muted-foreground" />
								) : (
									<ChevronRightIcon className="ms-auto size-3.5 shrink-0 text-muted-foreground" />
								)}
							</button>

							{isOpen ? (
								<>
									<Separator />
									{isQ && q ? (
										<ScrollArea className={RAIL_QUESTION_SCROLL}>
											<ScrollContent>
												<CardContent className="py-3">
													<QuestionsCard
														key={`${q.task}:${q.draft?.nonce ?? 0}`}
														questions={q.asked}
														numbers={q.numbers}
														from={`${q.agent} asks`}
														outside={q.outside}
														autoFocus={
															isActive &&
															(q.draft?.focusCard !== undefined ? q.draft.focusCard : keyboardFree()) &&
															Boolean(q.asked[q.draft?.item ?? 0]?.options?.length || q.asked.length > 1)
														}
														initialPicked={q.draft?.picked}
														initialTyped={q.draft?.typed}
														initialItem={q.draft?.item}
														onDraftChange={(picked, typed, step) => onDraftChange?.(q.task, picked, typed, step)}
														onSend={(text) => onSendQuestions?.(text)}
													/>
												</CardContent>
											</ScrollContent>
										</ScrollArea>
									) : isChoice && req ? (
										<ScrollArea className={RAIL_QUESTION_SCROLL}>
											<ScrollContent>
												<CardContent className="py-3">
													<QuestionCard
														key={req.id}
														question={req.summary}
														from={`${req.agent} asks`}
														options={(req.choices ?? []).map((l) => ({ label: l }))}
														autoFocus={isActive && keyboardFree() && Boolean(req.choices?.length)}
														onAnswer={(picked) => onAnswerChoice?.(req, picked)}
														onNoAnswer={() => onDecide?.(req.id, false)}
													/>
												</CardContent>
											</ScrollContent>
										</ScrollArea>
									) : req ? (
										<ApprovalInlineContent key={req.id} req={req} shortcuts={isActive} onDecide={onDecide} />
									) : null}
								</>
							) : null}
						</div>
					);
				})}
			</div>

			{items.length > MAX_VISIBLE_ROWS ? (
				<button
					type="button"
					data-action="toggle-overflow"
					onClick={() => onShowAll(!showAll)}
					className="flex w-full items-center justify-between border-t bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
				>
					<span>
						{hiddenCount > 0
							? `+${hiddenCount} more waiting`
							: `Showing all ${items.length} waiting`}
					</span>
					<span className="font-medium">{hiddenCount > 0 ? "Show all" : "Show fewer"}</span>
				</button>
			) : null}
		</Card>
	);
}

/**
 * Store-connected inline dock above a conversation's composer.
 * Handles approvals, secret/token inputs, sign-in choices, and open questionnaires in one place.
 */
export function ComposerDock({ tab }: { tab: Tab }) {
	const s = useModel(store);
	useModel(tab);
	useModel(tab.draftModel);

	const raw = s.dockItems(tab);
	if (!raw.length) return null;

	const expandedId = s.expandedDockId(tab);
	const isActive = s.active === tab;

	const entries: RailEntry[] = raw.map((d) => {
		if (d.kind === "questions") {
			const asked = d.item.asked.filter(Boolean);
			const turn = tab.items.findLast((it) => it.t === "questions" && it.task === d.item.task);
			const draft = tab.questionDraft?.task === d.item.task ? tab.questionDraft : undefined;
			return {
				id: d.id,
				kind: "questions",
				questions: {
					task: d.item.task,
					agent: d.item.agent,
					asked,
					numbers: questionNumbers(turn?.t === "questions" ? turn.asked : d.item.asked, asked),
					outside: s.taints.has(`${tab.agent}:${tab.session}`),
					draft,
				},
			};
		}
		return { id: d.id, kind: d.kind, req: d.item.req };
	});

	return (
		<ComposerRailView
			items={entries}
			expandedId={expandedId}
			folded={tab.dockFolded}
			showAll={tab.dockShowAll}
			isActive={isActive}
			onToggleRow={(id) => s.toggleDockItem(tab, id)}
			onFold={(fold) => s.foldDock(tab, fold)}
			onShowAll={(show) => s.setDockShowAll(tab, show)}
			onDecide={(id, allow, always, values, persist) => void s.decide(id, allow, always, values, false, persist)}
			onAnswerChoice={(req, picked) => void s.answer(req, picked)}
			onDraftChange={(task, picked, typed, step) => s.setQuestionDraft(tab, task, picked, typed, step)}
			onSendQuestions={(text) => void s.answerQuestions(tab, text)}
		/>
	);
}

/**
 * Non-blocking in-app alert shown when another conversation tab needs the owner's input
 * (approvals, secret inputs, or unanswered questions), even while the current tab is busy.
 */
export function CrossTabWaitingBar({ current, className }: { current?: Tab; className?: string }) {
	const s = useModel(store);
	const others = s.waitingTabs(current);
	if (!others.length) return null;

	// Prioritize tabs waiting on approvals/tokens before questions-only tabs.
	const target = others.find((t) => t.approvals.size > 0) ?? others[0];
	const count = s.waitingCount(target);
	const label = s.hasTitle(target.agent, target.session) ? s.titleOf(target.agent, target.session) : target.session;
	const extra = others.length - 1;

	return (
		<Item variant="outline" size="xs" data-slot="cross-tab-waiting" className={cn("flex-nowrap bg-card", className)}>
			<ItemMedia variant="icon" className="text-warn">
				<TriangleAlertIcon />
			</ItemMedia>
			<ItemContent className="min-w-0">
				<ItemTitle className="line-clamp-1 text-xs font-normal text-muted-foreground">
					<span className="font-medium text-foreground">
						{target.agent} · {label}
					</span>{" "}
					{extra > 0
						? `and ${plural(extra, "other conversation")} waiting for you`
						: `has ${plural(count, "item")} waiting for you`}
				</ItemTitle>
			</ItemContent>
			<ItemActions className="shrink-0">
				<Button
					variant="outline"
					size="xs"
					data-action="go-waiting"
					onClick={() => {
						s.activate(target);
						if (target.dockFolded) s.foldDock(target, false);
					}}
				>
					Go there
					<ArrowRightIcon data-icon="inline-end" />
				</Button>
			</ItemActions>
		</Item>
	);
}
