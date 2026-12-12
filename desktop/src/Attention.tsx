import {
	ArrowUpRightIcon,
	BellIcon,
	CheckIcon,
	ChevronRightIcon,
	FolderIcon,
	KeyRoundIcon,
	MessageCircleQuestionIcon,
	ShieldAlertIcon,
	XIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemDescription, ItemFooter, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentAvatar } from "@/components/agent-avatar";
import { HoverTooltip } from "@/components/hover-tooltip";
import { ScrollContent } from "@/components/scroll-content";
import { SideSheet } from "@/components/side-sheet";
import type { Approval, KeptQuestion } from "./api.ts";
import { ApprovalBody, labelParts, Why } from "./ApprovalDialog.tsx";
import { approvalHeadline } from "./approval-view.ts";
import {
	type AttentionFilter,
	type AttentionItem,
	matchesAttentionFilter,
	summarizeAttention,
} from "./attention.ts";
import { store, useModel } from "./model.ts";
import { oneLine, shortcut } from "./text.ts";

/** How long after a new permission arrives before bulk Allow unlocks so an in-flight click cannot approve it. */
const SETTLE_MS = 500;
/** Maximum floating toast cards shown at once in the bottom-right stack. */
const MAX_TOASTS = 2;

/** Remaining minutes/seconds before an unanswered approval times out. */
function expiresText(expires?: number): string | undefined {
	if (!expires || expires <= 0) return undefined;
	const secs = Math.max(0, Math.round((expires - Date.now()) / 1000));
	if (secs < 60) return `${secs}s left`;
	const mins = Math.ceil(secs / 60);
	return `${mins}m left`;
}

/** Shared explanation of why pine asks and what each yes covers. */
function WhyLines({ req }: { req: Approval }) {
	return (
		<div className="flex flex-col gap-1 text-xs text-muted-foreground">
			<Why req={req} />
		</div>
	);
}

/** Single-line preview for collapsed drawer rows and the trigger hover overview. */
function itemPreview(item: AttentionItem): string {
	if (item.req) return oneLine(approvalHeadline(item.req));
	return oneLine(item.turn?.questions[0]?.question ?? "Waiting for your answer");
}

/**
 * Full provenance breadcrumb shown consistently on every toast and drawer item:
 * Agent avatar + name › Group › Folder (branch) › Session ↗
 */
function ProvenanceLine({
	item,
	onJump,
}: {
	item: AttentionItem;
	onJump?: () => void;
}) {
	const s = useModel(store);
	const agentInfo = s.agent(item.avatarAgent);
	const parts: React.ReactNode[] = [];
	const push = (node: React.ReactNode, key: string) => {
		if (parts.length) parts.push(<span key={`sep-${key}`} className="text-faint" aria-hidden="true">›</span>);
		parts.push(<span key={key} className="inline-flex min-w-0 items-center gap-1">{node}</span>);
	};

	push(
		<>
			<AgentAvatar agent={{ id: item.avatarAgent, color: agentInfo?.color, initials: agentInfo?.initials, main: agentInfo?.main }} size="xs" />
			<span className="truncate font-medium text-foreground">{item.agent}</span>
		</>,
		"agent",
	);
	if (item.group) {
		push(<span className="truncate text-muted-foreground" title={`Group: ${item.group}`}>{item.group}</span>, "group");
	}
	if (item.folderLabel) {
		push(
			<>
				<FolderIcon className="size-3 shrink-0 text-muted-foreground" />
				<span className="truncate font-mono text-xs text-foreground/90" title={item.folder}>
					{item.folderLabel}
					{item.branch ? <span className="text-faint"> ({item.branch})</span> : null}
				</span>
			</>,
			"folder",
		);
	}
	if (item.sessionTitle) {
		push(
			onJump ? (
				<button
					type="button"
					data-action="jump-session"
					className="inline-flex min-w-0 items-center gap-0.5 truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
					title={`Open ${item.avatarAgent} · ${item.sessionTitle}`}
					onClick={(e) => {
						e.stopPropagation();
						onJump();
					}}
				>
					<span className="truncate">{item.sessionTitle}</span>
					<ArrowUpRightIcon className="size-3 shrink-0" />
				</button>
			) : (
				<span className="truncate text-muted-foreground">{item.sessionTitle}</span>
			),
			"session",
		);
	}

	return <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">{parts}</div>;
}

/** Inline secret/token input form used inside both toasts and drawer cards. */
function TokenBody({ req, onDone }: { req: Approval; onDone?: () => void }) {
	const fields = req.inputs ?? [];
	const [values, setValues] = useState<Record<string, string>>({});
	const [tried, setTried] = useState(false);
	const [sending, setSending] = useState(false);
	const prefix = useId();
	const firstRef = useRef<HTMLInputElement>(null);
	const missing = (name: string) => tried && !values[name]?.trim();

	const submit = async () => {
		if (sending) return;
		setTried(true);
		const empty = fields.find((f) => !values[f.name]?.trim());
		if (empty) {
			document.getElementById(`${prefix}-${empty.name}`)?.focus();
			return;
		}
		setSending(true);
		try {
			await store.decide(req.id, true, false, Object.fromEntries(fields.map((f) => [f.name, values[f.name].trim()])));
			onDone?.();
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<ApprovalBody req={req} />
			<div className="text-xs text-muted-foreground">{req.why}</div>
			<FieldGroup className="gap-3">
				{fields.map((f, i) => {
					const [name, about] = labelParts(f.label ?? f.name);
					const id = `${prefix}-${f.name}`;
					return (
						<Field key={f.name} data-invalid={missing(f.name) || undefined}>
							<FieldLabel htmlFor={id}>
								{name}
								{fields.length > 1 ? <span className="text-faint"> · {i + 1} of {fields.length}</span> : null}
							</FieldLabel>
							{about ? <FieldDescription>{about}</FieldDescription> : null}
							<Input
								id={id}
								ref={i === 0 ? firstRef : undefined}
								aria-invalid={missing(f.name) || undefined}
								type={f.secret !== false ? "password" : "text"}
								autoComplete="off"
								spellCheck={false}
								value={values[f.name] ?? ""}
								onChange={(e) => setValues((prev) => ({ ...prev, [f.name]: e.target.value }))}
								onKeyDown={(e) => e.key === "Enter" && void submit()}
							/>
							{i === fields.length - 1 ? (
								<FieldDescription>
									{fields.some((x) => x.secret !== false)
										? "What you type stays hidden. It is saved in pine's .env file and never reaches the agent or the model."
										: "pine cannot allow this without it."}
								</FieldDescription>
							) : null}
						</Field>
					);
				})}
			</FieldGroup>
			<div className="flex items-center justify-end gap-2">
				<Button size="sm" variant="destructive" data-action="deny" disabled={sending} onClick={() => void store.decide(req.id, false)}>
					Deny
				</Button>
				<Button size="sm" data-action="allow" disabled={sending} onClick={() => void submit()}>
					Save and allow
				</Button>
			</div>
		</div>
	);
}

/** Inline sign-in choice card body (`Approval.choices`). */
function ChoiceBody({ req }: { req: Approval }) {
	const choices = req.choices ?? [];
	const [picked, setPicked] = useState<number>(1);
	const [sending, setSending] = useState(false);

	const send = async () => {
		if (sending || !choices.length) return;
		setSending(true);
		try {
			await store.answer(req, [picked]);
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="flex flex-col gap-3">
			<div className="text-sm font-medium text-foreground">{req.summary}</div>
			{req.why ? <div className="text-xs text-muted-foreground">{req.why}</div> : null}
			<div className="flex flex-col gap-1.5" role="radiogroup" aria-label={req.summary}>
				{choices.map((label, i) => {
					const num = i + 1;
					const on = picked === num;
					return (
						<Button
							key={label}
							type="button"
							variant={on ? "secondary" : "outline"}
							size="sm"
							role="radio"
							aria-checked={on}
							className="h-auto justify-start gap-2 py-2 text-left whitespace-normal"
							onClick={() => setPicked(num)}
						>
							<span className={cn("grid size-4 shrink-0 place-items-center rounded-full border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
								{on ? <CheckIcon className="size-2.5" /> : null}
							</span>
							<span className="min-w-0 flex-1">{label}</span>
						</Button>
					);
				})}
			</div>
			<div className="flex items-center justify-end gap-2">
				<Button size="sm" variant="ghost" data-action="deny" disabled={sending} onClick={() => void store.decide(req.id, false)}>
					Cancel
				</Button>
				<Button size="sm" data-action="allow" disabled={sending} onClick={() => void send()}>
					Continue
				</Button>
			</div>
		</div>
	);
}

/** Formats multi-question answers consistently with `QuestionsCard` (`Q1: ...\nQ2: ...`). */
function formatTurnAnswers(questions: KeptQuestion[], answers: string[]): string {
	if (questions.length === 1) return answers[0]?.trim() ?? "";
	return questions
		.map((q, i) => {
			const a = answers[i]?.trim();
			return a ? `Q${q.at + 1}: ${a}` : "";
		})
		.filter(Boolean)
		.join("\n");
}

/** Inline multi-question / single-question answering body usable from both toasts and the drawer. */
function QuestionTurnBody({ turn }: { turn: { agent: string; session: string; task: number; questions: KeptQuestion[] } }) {
	const { questions } = turn;
	const [step, setStep] = useState(0);
	const [picked, setPicked] = useState<number[][]>(() => questions.map((q) => (q.options?.length && !q.multiSelect ? [0] : [])));
	const [typed, setTyped] = useState<string[]>(() => questions.map(() => ""));
	const [sending, setSending] = useState(false);

	const idx = Math.min(step, Math.max(0, questions.length - 1));
	const q = questions[idx];
	if (!q) return null;

	const sel = picked[idx] ?? [];
	const custom = typed[idx] ?? "";
	const toggleOption = (optIdx: number) => {
		setPicked((prev) => {
			const next = [...prev];
			const cur = next[idx] ?? [];
			if (q.multiSelect) {
				next[idx] = cur.includes(optIdx) ? cur.filter((x) => x !== optIdx) : [...cur, optIdx].sort((a, b) => a - b);
			} else {
				next[idx] = [optIdx];
			}
			return next;
		});
		if (!q.multiSelect) {
			setTyped((prev) => {
				const next = [...prev];
				next[idx] = "";
				return next;
			});
		}
	};

	const setCustomText = (value: string) => {
		setTyped((prev) => {
			const next = [...prev];
			next[idx] = value;
			return next;
		});
		if (value.trim() && !q.multiSelect) {
			setPicked((prev) => {
				const next = [...prev];
				next[idx] = [];
				return next;
			});
		}
	};

	const resolvedPerQuestion = questions.map((item, i) => {
		const own = typed[i]?.trim();
		const labels = (picked[i] ?? []).map((o) => item.options?.[o]?.label).filter((x): x is string => Boolean(x));
		if (item.multiSelect) return [...labels, ...(own ? [own] : [])].join(", ");
		return own || labels[0] || "";
	});
	const combined = formatTurnAnswers(questions, resolvedPerQuestion);
	const isLast = idx >= questions.length - 1;

	const send = async () => {
		if (sending || !combined) return;
		setSending(true);
		try {
			await store.answerAttentionQuestion(turn, combined);
		} finally {
			setSending(false);
		}
	};

	return (
		<div className="flex flex-col gap-2.5">
			<div className="flex items-center gap-2">
				{q.header ? <Badge variant="secondary">{q.header}</Badge> : null}
				{questions.length > 1 ? <span className="text-xs text-muted-foreground tabular-nums">Question {idx + 1} of {questions.length}</span> : null}
				{q.multiSelect ? <span className="text-xs text-faint">Pick any</span> : null}
			</div>
			<div className="text-sm font-medium text-foreground">{q.question}</div>
			{q.options?.length ? (
				<div className="flex flex-col gap-1.5">
					{q.options.map((opt, oIdx) => {
						const on = sel.includes(oIdx);
						return (
							<Button
								key={`${opt.label}-${oIdx}`}
								type="button"
								variant={on ? "secondary" : "outline"}
								size="sm"
								className="h-auto flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
								onClick={() => toggleOption(oIdx)}
							>
								<span className="flex w-full items-center gap-2">
									<span className={cn("grid size-3.5 shrink-0 place-items-center border", q.multiSelect ? "rounded-[4px]" : "rounded-full", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
										{on ? <CheckIcon className="size-2.5" /> : null}
									</span>
									<span className="font-medium text-foreground">{opt.label}</span>
									{oIdx === 0 && !q.multiSelect ? <Badge variant="secondary" className="ml-auto">Recommended</Badge> : null}
								</span>
								{opt.description ? <span className="pl-5.5 text-xs font-normal text-muted-foreground">{opt.description}</span> : null}
							</Button>
						);
					})}
				</div>
			) : null}
			<Input
				placeholder={q.options?.length ? "Or type your own answer…" : "Type your answer…"}
				value={custom}
				onChange={(e) => setCustomText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key !== "Enter") return;
					e.preventDefault();
					if (!isLast) setStep(idx + 1);
					else void send();
				}}
			/>
			<div className="flex items-center gap-2">
				{questions.length > 1 && idx > 0 ? (
					<Button size="sm" variant="ghost" onClick={() => setStep(idx - 1)}>Back</Button>
				) : null}
				<Button size="sm" variant="ghost" data-action="dismiss-question" disabled={sending} onClick={() => void store.dismissAttentionQuestion(turn)}>
					No answer
				</Button>
				<span className="flex-1" />
				{!isLast ? (
					<Button size="sm" onClick={() => setStep(idx + 1)}>Next</Button>
				) : (
					<Button size="sm" data-action="send-answer" disabled={sending || !combined} onClick={() => void send()}>
						Send answer
					</Button>
				)}
			</div>
		</div>
	);
}

// ---- Top-bar trigger -------------------------------------------------------------------------

/**
 * Compact top-bar pill (`BellIcon` + waiting count) reachable from every tab and window layout.
 * Hidden while the Attention drawer is open. Hovering opens an overview card (matching `ContextUsage`)
 * with counts by type and a per-agent breakdown; clicking opens the docked Attention drawer (`⇧⌘N`).
 */
export function AttentionTrigger({ noDrag }: { noDrag?: boolean }) {
	const s = useModel(store);
	if (s.attentionOpen) return null;
	const items = s.attentionItems();
	const summary = summarizeAttention(items);
	const count = summary.total;
	const label = count > 0 ? `Needs you (${count})` : "Attention";
	const previewAgents = summary.byAgent.slice(0, 5);
	const extraAgents = Math.max(0, summary.byAgent.length - previewAgents.length);

	return (
		<HoverCard>
			<HoverCardTrigger
				delay={10}
				closeDelay={100}
				render={
					<Button
						variant={count > 0 ? "outline" : "ghost"}
						size={count > 0 ? "sm" : "icon-sm"}
						data-slot="attention-trigger"
						data-count={count}
						aria-label={label}
						className={cn("shrink-0", noDrag && "[-webkit-app-region:no-drag]")}
						onClick={() => s.openAttention()}
					/>
				}
			>
				<BellIcon data-icon={count > 0 ? "inline-start" : undefined} className={cn(count > 0 && "text-destructive")} />
				{count > 0 ? (
					<>
						<span className="hidden sm:inline">Needs you</span>
						<Badge variant="destructive" className="tabular-nums">{count}</Badge>
					</>
				) : null}
			</HoverCardTrigger>
			<HoverCardContent align="end" className="flex w-80 flex-col gap-2.5">
				<div className="flex items-center gap-2">
					<BellIcon className={cn("size-3.5 shrink-0", count > 0 ? "text-destructive" : "text-muted-foreground")} />
					<span className="text-xs font-medium text-foreground">Attention</span>
					{count > 0 ? <Badge variant="destructive" className="h-4 px-1.5 text-[11px] tabular-nums">{count}</Badge> : null}
					<Kbd className="ml-auto">{shortcut("⇧⌘N")}</Kbd>
				</div>
				{count === 0 ? (
					<p className="text-xs text-muted-foreground">
						Nothing waiting. Approvals, token prompts, and questions from all agents show up here.
					</p>
				) : (
					<>
						<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs tabular-nums">
							{summary.permCount > 0 ? (
								<>
									<dt className="text-muted-foreground">Permissions</dt>
									<dd className="text-right text-foreground">
										{summary.permCount}
										{summary.guardedPermIds.length > 0 ? (
											<span className="text-destructive"> · {summary.guardedPermIds.length} flagged</span>
										) : null}
									</dd>
								</>
							) : null}
							{summary.tokenCount > 0 ? (
								<>
									<dt className="text-muted-foreground">Tokens</dt>
									<dd className="text-right text-foreground">{summary.tokenCount}</dd>
								</>
							) : null}
							{summary.questionCount > 0 ? (
								<>
									<dt className="text-muted-foreground">Questions</dt>
									<dd className="text-right text-foreground">{summary.questionCount}</dd>
								</>
							) : null}
						</dl>
						<Separator />
						<div className="flex flex-col gap-1">
							{previewAgents.map((entry) => {
								const agentInfo = s.agent(entry.avatarAgent);
								const contextHint = [entry.groups[0], entry.folders[0]].filter(Boolean).join(" · ");
								return (
									<button
										key={entry.agent}
										type="button"
										className="-mx-1.5 flex flex-col gap-0.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-accent"
										onClick={() => s.openAttention(entry.sample.key)}
									>
										<div className="flex items-center gap-1.5 text-xs">
											<AgentAvatar
												agent={{ id: entry.avatarAgent, color: agentInfo?.color, initials: agentInfo?.initials, main: agentInfo?.main }}
												size="xs"
											/>
											<span className="truncate font-medium text-foreground">{entry.agent}</span>
											{contextHint ? <span className="truncate text-muted-foreground">· {contextHint}</span> : null}
											<span className="ml-auto shrink-0 text-muted-foreground tabular-nums">{entry.count}</span>
										</div>
										<div className="truncate pl-5 font-mono text-xs text-muted-foreground">
											{itemPreview(entry.sample)}
										</div>
									</button>
								);
							})}
							{extraAgents > 0 ? (
								<div className="px-0.5 text-xs text-muted-foreground">
									+{extraAgents} more agent{extraAgents === 1 ? "" : "s"} waiting
								</div>
							) : null}
						</div>
						<p className="text-xs text-muted-foreground">Click to open Attention.</p>
					</>
				)}
			</HoverCardContent>
		</HoverCard>
	);
}

// ---- Non-blocking floating toast stack -------------------------------------------------------

function AttentionToastCard({ item }: { item: AttentionItem }) {
	const [expanded, setExpanded] = useState(false);
	const req = item.req;
	const jump = item.session ? () => void store.openAttentionSource(item.avatarAgent, item.session) : undefined;

	return (
		<Card
			size="sm"
			data-slot="attention-toast"
			data-key={item.key}
			data-kind={item.kind}
			className={cn("bg-popover text-popover-foreground shadow-lg", item.guarded && "ring-destructive/45")}
		>
			<CardHeader className="gap-1.5">
				<ProvenanceLine item={item} onJump={jump} />
				<div className="flex flex-wrap items-center gap-1.5">
					{item.kind === "perm" && req ? <Badge variant="secondary">{req.tool}</Badge> : null}
					{item.kind === "token" && req ? (
						<Badge variant="secondary">
							<KeyRoundIcon data-icon="inline-start" />
							token · {req.tool}
						</Badge>
					) : null}
					{item.kind === "choice" ? (
						<Badge variant="secondary">
							<MessageCircleQuestionIcon data-icon="inline-start" />
							sign-in choice
						</Badge>
					) : null}
					{item.kind === "question" ? (
						<Badge variant="secondary">
							<MessageCircleQuestionIcon data-icon="inline-start" />
							question{item.turn && item.turn.questions.length > 1 ? ` (${item.turn.questions.length})` : ""}
						</Badge>
					) : null}
					{req?.critical ? <Badge variant="destructive">critical</Badge> : null}
					{req?.tainted ? <Badge variant="destructive">external origin</Badge> : null}
					{req?.holds ? <Badge variant="secondary">for {req.holds}</Badge> : null}
				</div>
				<CardAction className="flex items-center gap-0.5">
					{expanded && item.kind !== "perm" ? (
						<Button size="xs" variant="ghost" onClick={() => setExpanded(false)}>
							Less
						</Button>
					) : null}
					<HoverTooltip>
						<TooltipTrigger
							render={
								<Button
									variant="ghost"
									size="icon-xs"
									aria-label="Snooze notification"
									data-action="snooze"
									onClick={() => store.snoozeToast(item.key)}
								/>
							}
						>
							<XIcon />
						</TooltipTrigger>
						<TooltipContent side="left">Hide toast (stays in Attention)</TooltipContent>
					</HoverTooltip>
				</CardAction>
			</CardHeader>

			<CardContent className="flex flex-col gap-2.5">
				{!expanded ? (
					<div className={cn("line-clamp-2 text-xs text-foreground/90", req && "font-mono")}>
						{itemPreview(item)}
					</div>
				) : item.kind === "perm" && req ? (
					<div className="flex max-h-56 flex-col gap-2.5 overflow-y-auto pr-0.5">
						<ApprovalBody req={req} />
						<WhyLines req={req} />
					</div>
				) : item.kind === "token" && req ? (
					<div className="max-h-72 overflow-y-auto pr-0.5">
						<TokenBody req={req} />
					</div>
				) : item.kind === "choice" && req ? (
					<div className="max-h-72 overflow-y-auto pr-0.5">
						<ChoiceBody req={req} />
					</div>
				) : item.turn ? (
					<div className="max-h-72 overflow-y-auto pr-0.5">
						<QuestionTurnBody turn={item.turn} />
					</div>
				) : null}
			</CardContent>

			{item.kind === "perm" && req ? (
				<CardFooter className="flex-wrap gap-1.5">
					<Button size="xs" variant="ghost" onClick={() => setExpanded((v) => !v)}>
						{expanded ? "Less" : "Details"}
					</Button>
					<span className="flex-1" />
					<Button size="xs" variant="destructive" data-action="deny" onClick={() => void store.decide(req.id, false)}>
						Deny
					</Button>
					{expanded && req.remember ? (
						<Button size="xs" variant="outline" data-action="always" onClick={() => void store.decide(req.id, true, true)}>
							Always here
						</Button>
					) : null}
					{req.persist ? (
						<HoverTooltip>
							<TooltipTrigger
								render={
									<Button size="xs" variant="outline" data-action="persist" onClick={() => void store.decide(req.id, true, false, undefined, false, true)} />
								}
							>
								Always allow
							</TooltipTrigger>
							<TooltipContent side="top">Save rule for {req.persist.label}</TooltipContent>
						</HoverTooltip>
					) : null}
					<Button size="xs" data-action="allow" onClick={() => void store.decide(req.id, true)}>
						{req.holds ? "Allow" : "Allow once"}
					</Button>
				</CardFooter>
			) : !expanded ? (
				<CardFooter className="flex-wrap gap-1.5">
					<span className="flex-1" />
					{item.kind === "token" && req ? (
						<>
							<Button size="xs" variant="destructive" data-action="deny" onClick={() => void store.decide(req.id, false)}>
								Deny
							</Button>
							<Button size="xs" data-action="expand-toast" onClick={() => setExpanded(true)}>
								Enter token
							</Button>
						</>
					) : item.kind === "choice" && req ? (
						<>
							<Button size="xs" variant="ghost" data-action="deny" onClick={() => void store.decide(req.id, false)}>
								Cancel
							</Button>
							<Button size="xs" data-action="expand-toast" onClick={() => setExpanded(true)}>
								Choose
							</Button>
						</>
					) : item.turn ? (
						<>
							<Button size="xs" variant="ghost" data-action="dismiss-question" onClick={() => void store.dismissAttentionQuestion(item.turn!)}>
								No answer
							</Button>
							<Button size="xs" data-action="expand-toast" onClick={() => setExpanded(true)}>
								Answer
							</Button>
						</>
					) : null}
				</CardFooter>
			) : null}
		</Card>
	);
}

/**
 * Non-blocking floating notification stack anchored at the bottom-right of the workspace.
 * Clamped below the title bar (`max-h-[calc(100vh-4rem)]`) so stacked or expanded cards can never
 * cover top-bar controls or clip off-screen, and automatically hides while the Attention drawer is open.
 */
export function AttentionToasts() {
	const s = useModel(store);
	if (s.attentionOpen) return null;
	const unSnoozed = s.toastItems();
	const total = s.attentionCount();
	if (!unSnoozed.length) return null;
	const shown = unSnoozed.slice(0, MAX_TOASTS);
	const more = Math.max(0, total - shown.length);

	return (
		<aside
			data-slot="attention-toasts"
			aria-label="Incoming requests"
			className="pointer-events-none fixed right-2 bottom-2 z-30 flex max-h-[calc(100vh-4rem)] w-[25rem] max-w-[calc(100vw-1rem)] flex-col gap-2 overflow-y-auto p-2"
		>
			{shown.map((item) => (
				<div key={item.key} className="pointer-events-auto shrink-0">
					<AttentionToastCard item={item} />
				</div>
			))}
			{more > 0 ? (
				<div className="pointer-events-auto shrink-0">
					<Card size="sm" className="bg-popover text-popover-foreground shadow-lg">
						<CardContent className="flex items-center justify-between gap-2">
							<span className="text-xs text-muted-foreground">
								<strong className="font-medium text-foreground">+{more} more</strong> waiting in Attention
							</span>
							<Button size="xs" variant="outline" data-action="open-attention" onClick={() => s.openAttention()}>
								Open Attention <Kbd>{shortcut("⇧⌘N")}</Kbd>
							</Button>
						</CardContent>
					</Card>
				</div>
			) : null}
		</aside>
	);
}

// ---- Docked Attention Drawer -----------------------------------------------------------------

function DrawerRow({
	item,
	checked,
	onToggleCheck,
	defaultOpen,
}: {
	item: AttentionItem;
	checked: boolean;
	onToggleCheck: (id: string, next: boolean) => void;
	defaultOpen: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const req = item.req;
	const jump = item.session ? () => void store.openAttentionSource(item.avatarAgent, item.session) : undefined;
	const left = expiresText(req?.expires);

	useEffect(() => {
		if (defaultOpen) setOpen(true);
	}, [defaultOpen]);

	return (
		<Collapsible open={open} onOpenChange={setOpen} role="listitem" data-attention-item={item.key} data-kind={item.kind}>
			<Item variant="outline" size="sm" className={cn("flex-col items-stretch gap-2", item.guarded && "border-destructive/45")}>
				<div className="flex items-start gap-2">
					<div className="flex pt-0.5">
						{item.kind === "perm" && req ? (
							<HoverTooltip>
								<TooltipTrigger
									render={
										<span className="inline-flex">
											<Checkbox
												aria-label={`Select ${req.tool} from ${item.agent}`}
												checked={checked}
												onCheckedChange={(v) => onToggleCheck(req.id, v === true)}
											/>
										</span>
									}
								/>
								<TooltipContent side="left">
									{item.guarded ? "Flagged: skipped by Select all. Tick to include." : "Include in bulk Allow/Deny"}
								</TooltipContent>
							</HoverTooltip>
						) : item.kind === "token" ? (
							<ItemMedia variant="icon" className="size-5">
								<KeyRoundIcon className="size-3.5 text-warn" />
							</ItemMedia>
						) : (
							<ItemMedia variant="icon" className="size-5">
								<MessageCircleQuestionIcon className="size-3.5 text-info" />
							</ItemMedia>
						)}
					</div>

					<div className="flex min-w-0 flex-1 flex-col gap-1">
						<ProvenanceLine item={item} onJump={jump} />
						<CollapsibleTrigger
							render={
								<button
									type="button"
									className="group/row flex min-w-0 flex-col gap-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-ring"
								/>
							}
						>
							<ItemTitle className="flex-wrap">
								<ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
								{item.kind === "perm" && req ? <Badge variant="secondary">{req.tool}</Badge> : null}
								{item.kind === "token" && req ? <Badge variant="secondary">token · {req.tool}</Badge> : null}
								{item.kind === "choice" ? <Badge variant="secondary">sign-in choice</Badge> : null}
								{item.kind === "question" ? (
									<Badge variant="secondary">
										question{item.turn && item.turn.questions.length > 1 ? ` · ${item.turn.questions.length}` : ""}
									</Badge>
								) : null}
								{req?.critical ? <Badge variant="destructive" data-mark="critical">critical</Badge> : null}
								{req?.tainted ? <Badge variant="destructive" data-mark="tainted">external origin</Badge> : null}
								{req?.holds ? <Badge variant="secondary" data-mark="holds">for {req.holds}</Badge> : null}
							</ItemTitle>
							{!open ? (
								<ItemDescription className="truncate font-mono text-xs">
									{itemPreview(item)}
								</ItemDescription>
							) : null}
						</CollapsibleTrigger>
					</div>

					{item.kind === "perm" && req && !open ? (
						<ItemActions className="shrink-0">
							<Button size="xs" variant="destructive" data-action="deny" onClick={() => void store.decide(req.id, false)}>
								Deny
							</Button>
							<Button size="xs" variant="outline" data-action="allow" onClick={() => void store.decide(req.id, true)}>
								Allow
							</Button>
						</ItemActions>
					) : null}
				</div>

				<CollapsibleContent className="flex flex-col gap-2.5 pl-6 select-text">
					{item.kind === "perm" && req ? (
						<>
							<ApprovalBody req={req} />
							{item.guarded ? (
								<Alert variant="destructive">
									<ShieldAlertIcon />
									<AlertDescription>
										Held out of Select all by default. Confirm individually or tick the checkbox to include it.
									</AlertDescription>
								</Alert>
							) : null}
							<WhyLines req={req} />
							<ItemFooter className="flex-wrap items-center justify-end gap-2">
								{left ? <span className="mr-auto text-xs text-faint tabular-nums">{left}</span> : null}
								<Button size="sm" variant="destructive" data-action="deny" onClick={() => void store.decide(req.id, false)}>
									Deny
								</Button>
								{req.remember ? (
									<Button size="sm" variant="outline" data-action="always" onClick={() => void store.decide(req.id, true, true)}>
										Always here
									</Button>
								) : null}
								{req.persist ? (
									<HoverTooltip>
										<TooltipTrigger
											render={
												<Button size="sm" variant="outline" data-action="persist" onClick={() => void store.decide(req.id, true, false, undefined, false, true)} />
											}
										>
											Always allow
										</TooltipTrigger>
										<TooltipContent side="top">Save rule for {req.persist.label}</TooltipContent>
									</HoverTooltip>
								) : null}
								<Button size="sm" data-action="allow" onClick={() => void store.decide(req.id, true)}>
									{req.holds ? "Allow" : "Allow once"}
								</Button>
							</ItemFooter>
						</>
					) : item.kind === "token" && req ? (
						<TokenBody req={req} />
					) : item.kind === "choice" && req ? (
						<ChoiceBody req={req} />
					) : item.turn ? (
						<QuestionTurnBody turn={item.turn} />
					) : null}
				</CollapsibleContent>
			</Item>
		</Collapsible>
	);
}

/**
 * Unified Attention drawer: shows every waiting permission, token dialog, sign-in choice, and
 * questionnaire across all agents in one universal format (agent, group, folder/branch, session),
 * with type filter tabs and Select All / Deselect All bulk triage for yes/no permissions.
 */
export function AttentionDrawer() {
	const s = useModel(store);
	const allItems = s.attentionItems();
	const allSummary = useMemo(() => summarizeAttention(allItems), [allItems]);
	const visible = useMemo(() => allItems.filter((it) => matchesAttentionFilter(it, s.attentionFilter)), [allItems, s.attentionFilter]);
	const visibleSummary = useMemo(() => summarizeAttention(visible), [visible]);
	const selectAllId = useId();

	// Track explicit user checkbox overrides (`id -> checked`). Unflagged permissions default to checked;
	// flagged (`critical` / `tainted`) default to unchecked so they cannot be rubber-stamped accidentally.
	const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
	const selected = useMemo(() => {
		const set = new Set<string>();
		for (const item of visible) {
			if (item.kind !== "perm" || !item.req) continue;
			const picked = overrides.has(item.req.id) ? overrides.get(item.req.id)! : !item.guarded;
			if (picked) set.add(item.req.id);
		}
		return set;
	}, [visible, overrides]);

	// 500ms settle guard whenever a new plain permission arrives so an in-flight bulk Allow click cannot sweep it in.
	const permSignature = allSummary.allPermIds.join(",");
	const [settledSig, setSettledSig] = useState<string>(permSignature);
	const settled = settledSig === permSignature;
	useEffect(() => {
		if (!permSignature) return setSettledSig("");
		const timer = window.setTimeout(() => setSettledSig(permSignature), SETTLE_MS);
		return () => window.clearTimeout(timer);
	}, [permSignature]);

	const [sending, setSending] = useState(false);
	const runBulk = (ids: string[], allow: boolean) => {
		if (sending || !ids.length || (allow && !settled)) return;
		setSending(true);
		void s.decideMany(ids, allow).finally(() => setSending(false));
	};

	const toggleCheck = (id: string, next: boolean) => {
		setOverrides((prev) => {
			const copy = new Map(prev);
			copy.set(id, next);
			return copy;
		});
	};

	const selectAllSafe = () => {
		setOverrides((prev) => {
			const copy = new Map(prev);
			for (const id of visibleSummary.safePermIds) copy.set(id, true);
			return copy;
		});
	};

	const deselectAllVisible = () => {
		setOverrides((prev) => {
			const copy = new Map(prev);
			for (const id of visibleSummary.allPermIds) copy.set(id, false);
			return copy;
		});
	};

	if (!s.attentionOpen) return null;

	const selectedIds = [...selected];
	const selectedSafeCount = visibleSummary.safePermIds.filter((id) => selected.has(id)).length;
	const allSafeSelected = visibleSummary.safePermIds.length > 0 && selectedSafeCount === visibleSummary.safePermIds.length;
	const heldOutCount = visibleSummary.guardedPermIds.filter((id) => !selected.has(id)).length;
	const showFilterBar =
		allSummary.total > 0 ||
		s.attentionFilter !== "all";

	const bar = (
		<>
			<BellIcon className="size-4 shrink-0 text-muted-foreground" />
			<span className="font-medium text-foreground">Attention</span>
			{allSummary.total > 0 ? <Badge variant="secondary" className="tabular-nums">{allSummary.total}</Badge> : null}
			<span className="flex-1" />
			<HoverTooltip>
				<TooltipTrigger
					render={
						<Button
							variant="ghost"
							size="icon-xs"
							className="[-webkit-app-region:no-drag]"
							aria-label="Close Attention"
							onClick={() => s.closeAttention()}
						/>
					}
				>
					<XIcon />
				</TooltipTrigger>
				<TooltipContent side="bottom">Close Attention<Kbd>{shortcut("⇧⌘N")}</Kbd></TooltipContent>
			</HoverTooltip>
		</>
	);

	const drawer = (
		<SideSheet
			slot="attention-drawer"
			title="Attention"
			sheet={s.sheets}
			bar={bar}
			barClassName={!s.sheets ? cn("[-webkit-app-region:drag]", s.platform !== "darwin" && "pr-window-controls") : undefined}
			onClose={() => s.closeAttention()}
		>
			{showFilterBar ? (
				<div className="flex flex-none items-center overflow-x-auto border-b border-line-soft px-3 pt-1.5 pb-1">
					<Tabs value={s.attentionFilter} onValueChange={(v) => v && s.setAttentionFilter(v as AttentionFilter)}>
						<TabsList variant="line" aria-label="Filter request type" className="h-8 justify-start gap-1 px-0">
							<TabsTrigger value="all" className="flex-none px-2 text-xs">
								All
								{allSummary.total > 0 ? <Badge variant="secondary" className="h-4 px-1.5 text-[11px] tabular-nums">{allSummary.total}</Badge> : null}
							</TabsTrigger>
							{allSummary.permCount > 0 || s.attentionFilter === "perm" ? (
								<TabsTrigger value="perm" className="flex-none px-2 text-xs">
									Permissions
									<Badge variant="secondary" className="h-4 px-1.5 text-[11px] tabular-nums">{allSummary.permCount}</Badge>
								</TabsTrigger>
							) : null}
							{allSummary.tokenCount > 0 || s.attentionFilter === "token" ? (
								<TabsTrigger value="token" className="flex-none px-2 text-xs">
									Tokens
									<Badge variant="secondary" className="h-4 px-1.5 text-[11px] tabular-nums">{allSummary.tokenCount}</Badge>
								</TabsTrigger>
							) : null}
							{allSummary.questionCount > 0 || s.attentionFilter === "question" ? (
								<TabsTrigger value="question" className="flex-none px-2 text-xs">
									Questions
									<Badge variant="secondary" className="h-4 px-1.5 text-[11px] tabular-nums">{allSummary.questionCount}</Badge>
								</TabsTrigger>
							) : null}
						</TabsList>
					</Tabs>
				</div>
			) : null}

			{visibleSummary.allPermIds.length > 0 ? (
				<div className="flex flex-none items-center gap-2 border-b border-line-soft px-3 py-1.5" data-slot="attention-select-bar">
					<Checkbox
						id={selectAllId}
						aria-label={allSafeSelected ? "Deselect all permissions" : "Select all safe permissions"}
						checked={allSafeSelected}
						disabled={visibleSummary.safePermIds.length === 0 && selectedIds.length === 0}
						onCheckedChange={(checked) => {
							if (checked === true && visibleSummary.safePermIds.length > 0) selectAllSafe();
							else deselectAllVisible();
						}}
					/>
					<label htmlFor={selectAllId} className="min-w-0 flex-1 cursor-pointer truncate text-xs text-muted-foreground tabular-nums">
						{visibleSummary.safePermIds.length === 0 && selectedIds.length === 0 ? (
							<span>{visibleSummary.guardedPermIds.length} flagged · tick individually</span>
						) : (
							<>
								<span className="font-medium text-foreground">{selectedIds.length}</span> of {visibleSummary.allPermIds.length} selected
								{heldOutCount > 0 ? <span className="text-destructive"> · {heldOutCount} flagged held out</span> : null}
							</>
						)}
					</label>
					<div className="flex shrink-0 items-center gap-1">
						{visibleSummary.safePermIds.length > 0 && !allSafeSelected ? (
							<Button size="xs" variant="ghost" data-action="select-all" onClick={selectAllSafe}>
								Select all
							</Button>
						) : null}
						{selectedIds.length > 0 ? (
							<Button size="xs" variant="ghost" data-action="deselect-all" onClick={deselectAllVisible}>
								Deselect all
							</Button>
						) : null}
					</div>
				</div>
			) : null}

			<ScrollArea className="flex min-h-0 flex-1 flex-col *:data-[slot=scroll-area-viewport]:scroll-fade">
				<ScrollContent className="flex flex-col gap-2 p-3">
					{visible.length ? (
						<ItemGroup className="gap-2">
							{visible.map((item) => (
								<DrawerRow
									key={item.key}
									item={item}
									checked={item.req ? selected.has(item.req.id) : false}
									onToggleCheck={toggleCheck}
									defaultOpen={item.key === s.attentionFocus || item.kind === "token" || item.kind === "question" || item.kind === "choice"}
								/>
							))}
						</ItemGroup>
					) : (
						<Empty className="py-12">
							<EmptyHeader>
								<EmptyMedia variant="icon"><BellIcon /></EmptyMedia>
								<EmptyTitle>Nothing waiting</EmptyTitle>
								<EmptyDescription>
									{allItems.length > 0
										? "No items match this filter. Switch back to All to see the rest."
										: "Permissions, token requests, and agent questionnaires from every agent appear here."}
								</EmptyDescription>
							</EmptyHeader>
						</Empty>
					)}
				</ScrollContent>
			</ScrollArea>

			{visibleSummary.allPermIds.length > 0 ? (
				<>
					<Separator />
					<div className="flex items-center gap-2 px-3 py-2.5" data-slot="attention-bulk-footer">
						<div className="min-w-0 flex-1">
							<div className="truncate text-xs font-medium text-foreground">
								{selectedIds.length
									? `${selectedIds.length} permission${selectedIds.length === 1 ? "" : "s"} selected`
									: "No permissions selected"}
							</div>
							<div className="truncate text-xs text-muted-foreground">
								{heldOutCount > 0 ? `${heldOutCount} flagged held out · ` : ""}
								{!settled ? "Allow unlocks in a moment…" : "Tokens & questions answered individually"}
							</div>
						</div>
						<Button
							size="sm"
							variant="destructive"
							data-action="bulk-deny"
							disabled={sending || !selectedIds.length}
							onClick={() => runBulk(selectedIds, false)}
						>
							Deny{selectedIds.length ? ` ${selectedIds.length}` : ""}
						</Button>
						<Button
							size="sm"
							data-action="bulk-allow"
							disabled={sending || !settled || !selectedIds.length}
							onClick={() => runBulk(selectedIds, true)}
						>
							Allow{selectedIds.length ? ` ${selectedIds.length}` : ""}
						</Button>
					</div>
				</>
			) : null}
		</SideSheet>
	);

	if (s.sheets) return drawer;
	return (
		<div className="flex w-[28rem] max-w-[44vw] flex-none py-1.5 pr-1.5">
			{drawer}
		</div>
	);
}
