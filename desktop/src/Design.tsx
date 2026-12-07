// The interactive Design pane: renders per-agent design workspaces stored in
// `agents/<agent>/designs/<workspace>/` on a single multi-frame infinite canvas.
// Every frame in the workspace — HTML artboards (each inside its own opaque-origin
// sandboxed iframe with a private MessageChannel port) and reference images — sits
// side-by-side on the same pan/zoom canvas with 1× crisp overlays, direct HTML & CSS
// token editing, 8-handle resizing, frame dragging, and live pin/selection sync.
import {
	AlignCenterIcon,
	AlignJustifyIcon,
	AlignLeftIcon,
	AlignRightIcon,
	ArrowDownIcon,
	ArrowUpIcon,
	CheckIcon,
	ChevronDownIcon,
	ChevronRightIcon,
	CopyIcon,
	DownloadIcon,
	EllipsisIcon,
	EyeIcon,
	FilePlus2Icon,
	FileTextIcon,
	FolderOpenIcon,
	ImageIcon,
	ItalicIcon,
	LayersIcon,
	Maximize2Icon,
	MessageSquarePlusIcon,
	MousePointer2Icon,
	PaletteIcon,
	PanelRightIcon,
	PencilIcon,
	PlusIcon,
	Redo2Icon,
	RotateCwIcon,
	SearchIcon,
	SendIcon,
	ShieldAlertIcon,
	SlidersHorizontalIcon,
	StrikethroughIcon,
	Trash2Icon,
	UnderlineIcon,
	Undo2Icon,
	UploadIcon,
	XIcon,
	ZoomInIcon,
	ZoomOutIcon,
} from "lucide-react";
import { type CSSProperties, memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { HoverTooltip } from "@/components/hover-tooltip";
import { ScrollContent } from "@/components/scroll-content";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
	InputGroup,
	InputGroupAddon,
	InputGroupButton,
	InputGroupInput,
	InputGroupText,
	InputGroupTextarea,
} from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Layout, usePanelRef } from "react-resizable-panels";
import { attachPanZoomGestures, clampZoom, fitCameraToRect, panCamera, resolveWheelGesture, zoomCameraAt, type WheelInput } from "@/lib/pan-zoom";
import { cn } from "@/lib/utils";
import {
	DESIGN_IMAGE_RE,
	DESIGN_PRESETS,
	type DesignFrameLayout,
	type DesignPatchOp,
	type DesignPin,
	type DesignPreset,
	type DesignSelection,
	type DesignWorkspaceInfo,
	extractTokens,
	type HtmlNode,
	instrumentHtml,
	isDesignHtmlFile,
	isDesignImageFile,
	parseHtmlSource,
	parseInlineStyle,
	patchHtml,
	selectorOf,
} from "../../src/design.ts";
import { api, media } from "./api.ts";
import { bridge } from "./bridge.ts";
import { DISK, store, type Tab, useModel } from "./model.ts";
import { errText } from "./text.ts";

type ToolMode = "select" | "annotate" | "preview";
type InspectorTab = "style" | "layers" | "tokens" | "notes";

const IMAGE_NODE_ID = "__frame__";
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;

const INSPECTOR_WIDE_AT = 640;
const INSPECTOR_W_DEFAULT = 288;
const INSPECTOR_W_MIN = 220;
const INSPECTOR_H_DEFAULT = 260;
const INSPECTOR_H_MIN = 140;
const INSPECTOR_W_KEY = "pine.design.inspectorW";
const INSPECTOR_H_KEY = "pine.design.inspectorH";

const readStoredPx = (key: string, min: number, fallback: number): number => {
	try {
		const n = Number(localStorage.getItem(key));
		return Number.isFinite(n) && n >= min ? Math.round(n) : fallback;
	} catch {
		return fallback;
	}
};

const writeStoredPx = (key: string, px: number) => {
	try {
		localStorage.setItem(key, String(Math.round(px)));
	} catch {
		// ignore storage errors in private contexts
	}
};

interface BoxRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface OverlayBox {
	file: string;
	nodeId: string;
	rect: BoxRect;
	label: string;
	dynamic?: boolean;
}

interface PendingPin {
	file: string;
	x: number;
	y: number;
	selection: DesignSelection;
}

interface FrameBundle {
	file: string;
	html: string;
	assets: Record<string, { mime: string; data: string }>;
}

const DISPLAY_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Block", value: "block" },
	{ label: "Flex", value: "flex" },
	{ label: "Inline Flex", value: "inline-flex" },
	{ label: "Grid", value: "grid" },
	{ label: "Inline Grid", value: "inline-grid" },
	{ label: "Inline Block", value: "inline-block" },
	{ label: "Inline", value: "inline" },
	{ label: "None", value: "none" },
];

const OVERFLOW_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Visible", value: "visible" },
	{ label: "Hidden", value: "hidden" },
	{ label: "Auto", value: "auto" },
	{ label: "Scroll", value: "scroll" },
	{ label: "Clip", value: "clip" },
];

const FLEX_WRAP_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "No Wrap", value: "nowrap" },
	{ label: "Wrap", value: "wrap" },
	{ label: "Reverse", value: "wrap-reverse" },
];

const JUSTIFY_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Start", value: "flex-start" },
	{ label: "Center", value: "center" },
	{ label: "End", value: "flex-end" },
	{ label: "Between", value: "space-between" },
	{ label: "Around", value: "space-around" },
	{ label: "Evenly", value: "space-evenly" },
];

const ALIGN_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Stretch", value: "stretch" },
	{ label: "Start", value: "flex-start" },
	{ label: "Center", value: "center" },
	{ label: "End", value: "flex-end" },
	{ label: "Baseline", value: "baseline" },
];

const WEIGHT_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "100 Thin", value: "100" },
	{ label: "200 Extra Light", value: "200" },
	{ label: "300 Light", value: "300" },
	{ label: "400 Regular", value: "400" },
	{ label: "500 Medium", value: "500" },
	{ label: "600 Semibold", value: "600" },
	{ label: "700 Bold", value: "700" },
	{ label: "800 Extrabold", value: "800" },
	{ label: "900 Black", value: "900" },
];

const TEXT_TRANSFORM_ITEMS = [
	{ label: "None", value: "none" },
	{ label: "Uppercase", value: "uppercase" },
	{ label: "Lowercase", value: "lowercase" },
	{ label: "Capitalize", value: "capitalize" },
];

const WHITE_SPACE_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Normal", value: "normal" },
	{ label: "No Wrap", value: "nowrap" },
	{ label: "Pre Wrap", value: "pre-wrap" },
	{ label: "Pre Line", value: "pre-line" },
];

const BORDER_STYLE_ITEMS = [
	{ label: "None", value: "none" },
	{ label: "Solid", value: "solid" },
	{ label: "Dashed", value: "dashed" },
	{ label: "Dotted", value: "dotted" },
	{ label: "Double", value: "double" },
];

const BLEND_MODE_ITEMS = [
	{ label: "Normal", value: "normal" },
	{ label: "Multiply", value: "multiply" },
	{ label: "Screen", value: "screen" },
	{ label: "Overlay", value: "overlay" },
	{ label: "Darken", value: "darken" },
	{ label: "Lighten", value: "lighten" },
];

const POSITION_ITEMS = [
	{ label: "Static", value: "static" },
	{ label: "Relative", value: "relative" },
	{ label: "Absolute", value: "absolute" },
	{ label: "Fixed", value: "fixed" },
	{ label: "Sticky", value: "sticky" },
];

const OBJECT_FIT_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Cover", value: "cover" },
	{ label: "Contain", value: "contain" },
	{ label: "Fill", value: "fill" },
	{ label: "None", value: "none" },
	{ label: "Scale Down", value: "scale-down" },
];

const SHADOW_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
	{ label: "None", value: "none" },
	{ label: "Sm", value: "0 1px 2px rgba(0,0,0,0.08)" },
	{ label: "Md", value: "0 6px 16px rgba(0,0,0,0.12)" },
	{ label: "Lg", value: "0 16px 36px rgba(0,0,0,0.18)" },
];

const PRESET_ITEMS = DESIGN_PRESETS.map((p) => ({
	value: p.id,
	label: p.width && p.height ? `${p.label} (${p.width}×${p.height})` : p.label,
}));

type ResizeDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const RESIZE_HANDLES: ReadonlyArray<{ dir: ResizeDir; pos: string; cursor: string }> = [
	{ dir: "nw", pos: "-top-1 -left-1", cursor: "cursor-nwse-resize" },
	{ dir: "n", pos: "-top-1 left-1/2 -translate-x-1/2", cursor: "cursor-ns-resize" },
	{ dir: "ne", pos: "-top-1 -right-1", cursor: "cursor-nesw-resize" },
	{ dir: "e", pos: "top-1/2 -right-1 -translate-y-1/2", cursor: "cursor-ew-resize" },
	{ dir: "se", pos: "-right-1 -bottom-1", cursor: "cursor-nwse-resize" },
	{ dir: "s", pos: "-bottom-1 left-1/2 -translate-x-1/2", cursor: "cursor-ns-resize" },
	{ dir: "sw", pos: "-bottom-1 -left-1", cursor: "cursor-nesw-resize" },
	{ dir: "w", pos: "top-1/2 -left-1 -translate-y-1/2", cursor: "cursor-ew-resize" },
];

const isHexColor = (v: string | undefined): boolean => Boolean(v && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()));

function normalizeHex(v: string | undefined): string {
	const s = (v ?? "").trim();
	if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
	if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
	return "#000000";
}

const basenameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

function sameAssets(
	a: Record<string, { mime: string; data: string }>,
	b: Record<string, { mime: string; data: string }>,
): boolean {
	const ka = Object.keys(a);
	const kb = Object.keys(b);
	if (ka.length !== kb.length) return false;
	for (const k of ka) {
		const va = a[k];
		const vb = b[k];
		if (!vb || va.mime !== vb.mime || va.data !== vb.data) return false;
	}
	return true;
}

function sameStrings(a: string[], b: string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
	const bytes = new Uint8Array(buf);
	let binary = "";
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}

const CHECKER_TILE = "color-mix(in srgb, var(--muted-foreground) 28%, transparent)";
const CHECKERBOARD_STYLE: CSSProperties = {
	backgroundColor: "var(--background)",
	backgroundImage: `linear-gradient(45deg, ${CHECKER_TILE} 25%, transparent 25%), linear-gradient(-45deg, ${CHECKER_TILE} 25%, transparent 25%), linear-gradient(45deg, transparent 75%, ${CHECKER_TILE} 75%), linear-gradient(-45deg, transparent 75%, ${CHECKER_TILE} 75%)`,
	backgroundSize: "6px 6px",
	backgroundPosition: "0 0, 0 3px, 3px -3px, -3px 0",
};

const MASONRY_ROW_PX = 2;
const MASONRY_SECTION_CLASS =
	"py-2.5 first:pt-0 last:pb-0 @xl/inspector:py-0 @xl/inspector:[grid-row-end:span_var(--masonry-span,1)]";
const SECTION_CARD_CLASS =
	"@xl/inspector:rounded-lg @xl/inspector:border @xl/inspector:border-line-soft @xl/inspector:bg-card @xl/inspector:p-2.5";

function MasonryItem({
	gap,
	className,
	children,
}: {
	gap: number;
	className?: string;
	children: ReactNode;
}) {
	const outerRef = useRef<HTMLDivElement>(null);
	const innerRef = useRef<HTMLDivElement>(null);

	useLayoutEffect(() => {
		const outer = outerRef.current;
		const inner = innerRef.current;
		if (!outer || !inner) return;
		let prev = 0;
		const sync = () => {
			const h = inner.getBoundingClientRect().height;
			const span = h > 0 ? Math.max(1, Math.ceil((h + gap) / MASONRY_ROW_PX)) : 1;
			if (span !== prev) {
				prev = span;
				outer.style.setProperty("--masonry-span", String(span));
			}
		};
		sync();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(sync);
		ro.observe(inner);
		return () => ro.disconnect();
	}, [gap]);

	return (
		<div ref={outerRef} className={cn("min-w-0", className)}>
			<div ref={innerRef} className="min-w-0">
				{children}
			</div>
		</div>
	);
}

function ColorInput({
	label,
	value,
	clearable,
	onLive,
	onCommit,
	className,
}: {
	label: string;
	value: string;
	clearable?: boolean;
	onLive?: (v: string) => void;
	onCommit: (v: string) => void;
	className?: string;
}) {
	const [draft, setDraft] = useState(value);
	const pickerRef = useRef<HTMLInputElement>(null);
	useEffect(() => setDraft(value), [value]);
	const trimmed = draft.trim();
	const isTransparent = !trimmed || trimmed.toLowerCase() === "transparent";
	return (
		<div className={cn("relative flex min-w-0 flex-col gap-1", className)}>
			<Label className="truncate text-[11px] leading-none font-normal text-muted-foreground" title={label}>
				{label}
			</Label>
			<InputGroup className="h-7 rounded-md">
				<InputGroupAddon align="inline-start" className="py-0 pr-0 pl-1.5 has-[>button]:ml-0">
					<button
						type="button"
						aria-label={`Pick ${label.toLowerCase()}`}
						onClick={() => pickerRef.current?.click()}
						className="size-4 shrink-0 cursor-pointer overflow-hidden rounded-[4px] border border-border/80 outline-none focus-visible:ring-1 focus-visible:ring-ring"
						style={CHECKERBOARD_STYLE}
					>
						{!isTransparent ? (
							<span aria-hidden className="block size-full" style={{ backgroundColor: trimmed }} />
						) : null}
					</button>
				</InputGroupAddon>
				<InputGroupInput
					aria-label={label}
					value={draft}
					placeholder="#000000"
					className="h-full min-w-0 px-1.5 font-mono text-xs md:text-xs"
					onChange={(e) => {
						setDraft(e.target.value);
						onLive?.(e.target.value.trim());
					}}
					onBlur={() => draft !== value && onCommit(draft.trim())}
					onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
				/>
				{clearable && !isTransparent ? (
					<InputGroupAddon align="inline-end" className="py-0 pr-0.5 pl-0 has-[>button]:mr-0">
						<HoverTooltip>
							<TooltipTrigger
								render={
									<InputGroupButton
										size="icon-xs"
										aria-label={`Clear ${label.toLowerCase()}`}
										onClick={() => {
											setDraft("transparent");
											onLive?.("transparent");
											onCommit("transparent");
										}}
									/>
								}
							>
								<XIcon />
							</TooltipTrigger>
							<TooltipContent>Set transparent</TooltipContent>
						</HoverTooltip>
					</InputGroupAddon>
				) : null}
			</InputGroup>
			<input
				ref={pickerRef}
				type="color"
				tabIndex={-1}
				aria-hidden="true"
				className="pointer-events-none absolute bottom-1.5 left-1.5 size-4 opacity-0"
				value={isHexColor(draft) ? normalizeHex(draft) : "#000000"}
				onChange={(e) => {
					setDraft(e.target.value);
					onLive?.(e.target.value);
					onCommit(e.target.value);
				}}
			/>
		</div>
	);
}

function AffixInput({
	prefix,
	label,
	value,
	placeholder,
	onLive,
	onCommit,
	className,
}: {
	prefix: string;
	label: string;
	value: string;
	placeholder?: string;
	onLive?: (v: string) => void;
	onCommit: (v: string) => void;
	className?: string;
}) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	return (
		<InputGroup className={cn("h-7 rounded-md", className)} title={label}>
			<InputGroupAddon align="inline-start" className="py-0 pr-0 pl-2">
				<InputGroupText className="font-mono text-[11px] font-normal text-muted-foreground">{prefix}</InputGroupText>
			</InputGroupAddon>
			<InputGroupInput
				aria-label={label}
				value={draft}
				placeholder={placeholder}
				className="h-full min-w-0 px-1.5 font-mono text-xs md:text-xs"
				onChange={(e) => {
					setDraft(e.target.value);
					onLive?.(e.target.value.trim());
				}}
				onBlur={() => draft !== value && onCommit(draft.trim())}
				onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
			/>
		</InputGroup>
	);
}

function PropInput({
	label,
	value,
	placeholder,
	onLive,
	onCommit,
	className,
}: {
	label: string;
	value: string;
	placeholder?: string;
	onLive?: (v: string) => void;
	onCommit: (v: string) => void;
	className?: string;
}) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", className)}>
			<Label className="truncate text-[11px] leading-none font-normal text-muted-foreground" title={label}>
				{label}
			</Label>
			<Input
				aria-label={label}
				value={draft}
				placeholder={placeholder}
				className="h-7 w-full rounded-md font-mono text-xs md:text-xs"
				onChange={(e) => {
					setDraft(e.target.value);
					onLive?.(e.target.value.trim());
				}}
				onBlur={() => draft !== value && onCommit(draft.trim())}
				onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
			/>
		</div>
	);
}

function SelectField({
	label,
	items,
	value,
	minWidth = "min-w-44",
	onChange,
	className,
}: {
	label: string;
	items: ReadonlyArray<{ label: string; value: string }>;
	value: string;
	minWidth?: string;
	onChange: (value: string) => void;
	className?: string;
}) {
	const matched = items.some((it) => it.value === value) ? value : (items[0]?.value ?? "");
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", className)}>
			<Label className="truncate text-[11px] leading-none font-normal text-muted-foreground" title={label}>
				{label}
			</Label>
			<Select
				items={items as Array<{ label: string; value: string }>}
				value={matched}
				onValueChange={(v) => v !== null && onChange(String(v))}
			>
				<SelectTrigger size="sm" className="h-7 w-full rounded-md text-xs">
					<SelectValue className="block min-w-0 truncate" />
				</SelectTrigger>
				<SelectContent alignItemWithTrigger={false} align="start" className={cn("w-fit", minWidth)}>
					<SelectGroup>
						{items.map((it) => (
							<SelectItem key={it.value || "__def"} value={it.value}>{it.label}</SelectItem>
						))}
					</SelectGroup>
				</SelectContent>
			</Select>
		</div>
	);
}

function InspectorSection({
	title,
	summary,
	badge,
	active,
	defaultOpen = true,
	open: controlledOpen,
	onOpenChange,
	className,
	children,
}: {
	title: string;
	summary?: string;
	badge?: string | number;
	active?: boolean;
	defaultOpen?: boolean;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	className?: string;
	children: ReactNode;
}) {
	const [uncontrolled, setUncontrolled] = useState(defaultOpen);
	const isOpen = controlledOpen ?? uncontrolled;
	const setIsOpen = (next: boolean) => {
		if (onOpenChange) onOpenChange(next);
		else setUncontrolled(next);
	};
	return (
		<Collapsible open={isOpen} onOpenChange={setIsOpen} className={cn("flex min-w-0 flex-col gap-2", className)}>
			<CollapsibleTrigger className="flex w-full items-center gap-1.5 rounded-sm py-0.5 text-left text-xs font-medium text-foreground outline-none transition-colors hover:text-foreground/80 focus-visible:ring-1 focus-visible:ring-ring">
				<ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} />
				<span className="shrink-0">{title}</span>
				{active ? <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden /> : null}
				{badge !== undefined ? (
					<Badge variant="secondary" className="h-4 px-1 font-mono text-[10px]">{badge}</Badge>
				) : null}
				{summary && !isOpen ? (
					<span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] font-normal text-muted-foreground">{summary}</span>
				) : null}
			</CollapsibleTrigger>
			<CollapsibleContent className="@container/sec flex w-full min-w-0 flex-col gap-2">
				{children}
			</CollapsibleContent>
		</Collapsible>
	);
}

function OpacityInput({
	value,
	onLive,
	onCommit,
	className,
}: {
	value: string;
	onLive: (v: string) => void;
	onCommit: (v: string) => void;
	className?: string;
}) {
	const parsed = Number.parseFloat(value);
	const pct = Number.isFinite(parsed) ? Math.round(Math.max(0, Math.min(1, parsed)) * 100) : 100;
	const [draftPct, setDraftPct] = useState(pct);
	useEffect(() => setDraftPct(pct), [pct]);
	const toCss = (p: number) => String(Math.round(Math.max(0, Math.min(100, p))) / 100);
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", className)}>
			<div className="flex items-center justify-between gap-1">
				<Label className="text-[11px] leading-none font-normal text-muted-foreground">Opacity</Label>
				<span className="font-mono text-[11px] leading-none text-muted-foreground">{draftPct}%</span>
			</div>
			<div className="flex h-7 items-center px-0.5">
				<Slider
					aria-label="Opacity"
					min={0}
					max={100}
					step={1}
					value={draftPct}
					onValueChange={(v) => {
						const n = Array.isArray(v) ? v[0] : v;
						setDraftPct(n);
						onLive(toCss(n));
					}}
					onValueCommitted={(v) => {
						const n = Array.isArray(v) ? v[0] : v;
						onCommit(toCss(n));
					}}
				/>
			</div>
		</div>
	);
}

function FourSideInput({
	label,
	shorthand,
	sides,
	placeholder,
	onLive,
	onCommit,
	className,
}: {
	label: string;
	shorthand: string;
	sides: ReadonlyArray<{ key: string; prefix: string; short: string; value: string }>;
	placeholder: string;
	onLive: (prop: string, v: string) => void;
	onCommit: (styles: Record<string, string | null>) => void;
	className?: string;
}) {
	const [expanded, setExpanded] = useState(false);
	const propName = label.toLowerCase() === "radius" ? "border-radius" : label.toLowerCase();
	const [draft, setDraft] = useState(shorthand);
	useEffect(() => setDraft(shorthand), [shorthand]);
	return (
		<div className={cn("flex min-w-0 flex-col gap-1", expanded && "col-span-full", className)}>
			<div className="flex items-center justify-between gap-1">
				<Label className="text-[11px] leading-none font-normal text-muted-foreground">{label}</Label>
				<button
					type="button"
					onClick={() => setExpanded((e) => !e)}
					className="text-[10px] leading-none text-muted-foreground transition-colors hover:text-foreground"
				>
					{expanded ? "All" : "4 sides"}
				</button>
			</div>
			{!expanded ? (
				<Input
					aria-label={label}
					value={draft}
					placeholder={placeholder}
					className="h-7 w-full rounded-md font-mono text-xs md:text-xs"
					onChange={(e) => {
						setDraft(e.target.value);
						onLive(propName, e.target.value.trim());
					}}
					onBlur={() => draft !== shorthand && onCommit({ [propName]: draft.trim() || null })}
					onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit({ [propName]: draft.trim() || null }))}
				/>
			) : (
				<div className="grid grid-cols-2 gap-1.5 @xs/sec:grid-cols-4">
					{sides.map((s) => (
						<AffixInput
							key={s.key}
							prefix={s.prefix}
							label={`${label} ${s.short}`}
							value={s.value}
							placeholder={placeholder}
							onLive={(v) => onLive(s.key, v)}
							onCommit={(v) => onCommit({ [s.key]: v || null })}
						/>
					))}
				</div>
			)}
		</div>
	);
}

function SizeBlock({
	width,
	height,
	minWidth,
	maxWidth,
	minHeight,
	maxHeight,
	aspectRatio,
	onLive,
	onCommit,
}: {
	width: string;
	height: string;
	minWidth: string;
	maxWidth: string;
	minHeight: string;
	maxHeight: string;
	aspectRatio: string;
	onLive: (prop: string, v: string) => void;
	onCommit: (styles: Record<string, string | null>) => void;
}) {
	const hasConstraints = Boolean(minWidth || maxWidth || minHeight || maxHeight || aspectRatio);
	const [showConstraints, setShowConstraints] = useState(hasConstraints);
	useEffect(() => {
		if (hasConstraints) setShowConstraints(true);
	}, [hasConstraints]);
	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<div className="flex items-center justify-between gap-1">
				<Label className="text-[11px] leading-none font-normal text-muted-foreground">Size</Label>
				<button
					type="button"
					onClick={() => setShowConstraints((v) => !v)}
					className="text-[10px] leading-none text-muted-foreground transition-colors hover:text-foreground"
				>
					{showConstraints ? "Hide min / max" : "Min / Max"}
				</button>
			</div>
			<div className="grid grid-cols-2 gap-1.5">
				<AffixInput
					prefix="W"
					label="Width"
					value={width}
					placeholder="auto"
					onLive={(v) => onLive("width", v)}
					onCommit={(v) => onCommit({ width: v || null })}
				/>
				<AffixInput
					prefix="H"
					label="Height"
					value={height}
					placeholder="auto"
					onLive={(v) => onLive("height", v)}
					onCommit={(v) => onCommit({ height: v || null })}
				/>
			</div>
			{showConstraints ? (
				<div className="flex flex-col gap-1.5">
					<div className="grid grid-cols-2 gap-1.5 @sm/sec:grid-cols-4">
						<AffixInput
							prefix="Min W"
							label="Min width"
							value={minWidth}
							placeholder="auto"
							onLive={(v) => onLive("min-width", v)}
							onCommit={(v) => onCommit({ "min-width": v || null })}
						/>
						<AffixInput
							prefix="Max W"
							label="Max width"
							value={maxWidth}
							placeholder="none"
							onLive={(v) => onLive("max-width", v)}
							onCommit={(v) => onCommit({ "max-width": v || null })}
						/>
						<AffixInput
							prefix="Min H"
							label="Min height"
							value={minHeight}
							placeholder="auto"
							onLive={(v) => onLive("min-height", v)}
							onCommit={(v) => onCommit({ "min-height": v || null })}
						/>
						<AffixInput
							prefix="Max H"
							label="Max height"
							value={maxHeight}
							placeholder="none"
							onLive={(v) => onLive("max-height", v)}
							onCommit={(v) => onCommit({ "max-height": v || null })}
						/>
					</div>
					<div className="grid grid-cols-1 gap-1.5 @[240px]/sec:grid-cols-2">
						<AffixInput
							prefix="Ratio"
							label="Aspect ratio"
							value={aspectRatio}
							placeholder="16 / 9"
							onLive={(v) => onLive("aspect-ratio", v)}
							onCommit={(v) => onCommit({ "aspect-ratio": v || null })}
						/>
					</div>
				</div>
			) : null}
		</div>
	);
}

function QuickNoteBar({
	value,
	placeholder,
	onChange,
	onPin,
	onSend,
}: {
	value: string;
	placeholder: string;
	onChange: (value: string) => void;
	onPin: () => void;
	onSend: () => void;
}) {
	const empty = !value.trim();
	return (
		<InputGroup className="max-w-2xl items-end">
			<InputGroupTextarea
				rows={1}
				aria-label="Point out to agent"
				value={value}
				onChange={(e) => onChange(e.target.value)}
				placeholder={placeholder}
				className="min-h-8 max-h-24 py-2 text-xs leading-4 md:text-xs"
				onKeyDown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !empty) {
						e.preventDefault();
						onSend();
					}
				}}
			/>
			<InputGroupAddon align="inline-end" className="gap-1 py-1 pr-1.5 pl-0 has-[>button]:mr-0">
				<HoverTooltip>
					<TooltipTrigger
						render={
							<InputGroupButton
								size="xs"
								variant="outline"
								aria-label="Pin note"
								disabled={empty}
								onClick={onPin}
							/>
						}
					>
						<MessageSquarePlusIcon data-icon="inline-start" />
						<span className="hidden @xs/inspector:inline">Pin</span>
					</TooltipTrigger>
					<TooltipContent>Pin note to this selection</TooltipContent>
				</HoverTooltip>
				<HoverTooltip>
					<TooltipTrigger
						render={
							<InputGroupButton
								size="xs"
								variant="default"
								aria-label="Send note to agent"
								disabled={empty}
								onClick={onSend}
							/>
						}
					>
						<SendIcon data-icon="inline-start" />
						<span className="hidden @xs/inspector:inline">Send</span>
					</TooltipTrigger>
					<TooltipContent>Pin &amp; send to agent</TooltipContent>
				</HoverTooltip>
			</InputGroupAddon>
		</InputGroup>
	);
}

function InlineStylesEditor({
	entries,
	onLive,
	onCommit,
	onClearAll,
}: {
	entries: Array<[string, string]>;
	onLive: (prop: string, value: string) => void;
	onCommit: (styles: Record<string, string | null>) => void;
	onClearAll: () => void;
}) {
	const [newProp, setNewProp] = useState("");
	const [newVal, setNewVal] = useState("");
	const addProp = () => {
		const k = newProp.trim().toLowerCase();
		const v = newVal.trim();
		if (!k || !v) return;
		onLive(k, v);
		onCommit({ [k]: v });
		setNewProp("");
		setNewVal("");
	};
	return (
		<div className="flex flex-col gap-2">
			{entries.length ? (
				<div className="flex flex-col gap-1.5">
					{entries.map(([k, v]) => (
						<div key={k} className="flex items-center gap-1">
							<span className="w-24 shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={k}>{k}</span>
							<InlineStyleValue
								prop={k}
								value={v}
								onLive={(next) => onLive(k, next)}
								onCommit={(next) => onCommit({ [k]: next || null })}
							/>
							<Button
								variant="ghost"
								size="icon-xs"
								className="size-6 shrink-0 text-muted-foreground hover:text-destructive"
								aria-label={`Remove ${k}`}
								onClick={() => {
									onLive(k, "");
									onCommit({ [k]: null });
								}}
							>
								<XIcon />
							</Button>
						</div>
					))}
				</div>
			) : (
				<p className="text-[11px] text-muted-foreground">No inline style overrides yet. Add any CSS property below.</p>
			)}
			<div className="flex items-center gap-1">
				<Input
					value={newProp}
					onChange={(e) => setNewProp(e.target.value)}
					placeholder="property"
					className="h-7 min-w-0 flex-1 rounded-md font-mono text-xs md:text-xs"
					onKeyDown={(e) => e.key === "Enter" && addProp()}
				/>
				<Input
					value={newVal}
					onChange={(e) => setNewVal(e.target.value)}
					placeholder="value"
					className="h-7 min-w-0 flex-1 rounded-md font-mono text-xs md:text-xs"
					onKeyDown={(e) => e.key === "Enter" && addProp()}
				/>
				<Button
					variant="outline"
					size="icon-xs"
					className="size-7 shrink-0"
					aria-label="Add CSS property"
					disabled={!newProp.trim() || !newVal.trim()}
					onClick={addProp}
				>
					<PlusIcon />
				</Button>
			</div>
			{entries.length > 1 ? (
				<Button variant="ghost" size="xs" className="self-end text-[11px] text-muted-foreground" onClick={onClearAll}>
					Reset inline styles
				</Button>
			) : null}
		</div>
	);
}

function InlineStyleValue({
	prop,
	value,
	onLive,
	onCommit,
}: {
	prop: string;
	value: string;
	onLive: (v: string) => void;
	onCommit: (v: string) => void;
}) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	return (
		<Input
			aria-label={prop}
			value={draft}
			className="h-6 min-w-0 flex-1 rounded-md px-1.5 font-mono text-[11px] md:text-[11px]"
			onChange={(e) => {
				setDraft(e.target.value);
				onLive(e.target.value.trim());
			}}
			onBlur={() => draft !== value && onCommit(draft.trim())}
			onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
		/>
	);
}

/** Live text editor: pushes every keystroke straight to the artboard at 0ms and debounces HTML saves. */
function LiveTextInput({
	nodeId,
	value,
	onLive,
	onCommit,
}: {
	nodeId: string;
	value: string;
	onLive: (text: string) => void;
	onCommit: (text: string) => void;
}) {
	const [draft, setDraft] = useState(value);
	const focusedRef = useRef(false);
	const draftRef = useRef(value);
	const committedRef = useRef(value);
	const onCommitRef = useRef(onCommit);
	onCommitRef.current = onCommit;
	const timerRef = useRef<number | undefined>(undefined);

	useEffect(() => {
		if (timerRef.current !== undefined) {
			window.clearTimeout(timerRef.current);
			timerRef.current = undefined;
		}
		setDraft(value);
		draftRef.current = value;
		committedRef.current = value;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [nodeId]);

	useEffect(() => {
		if (!focusedRef.current && value !== draftRef.current) {
			setDraft(value);
			draftRef.current = value;
			committedRef.current = value;
		}
	}, [value]);

	const flush = useCallback(() => {
		if (timerRef.current !== undefined) {
			window.clearTimeout(timerRef.current);
			timerRef.current = undefined;
		}
		if (draftRef.current !== committedRef.current) {
			committedRef.current = draftRef.current;
			onCommitRef.current(draftRef.current);
		}
	}, []);

	useEffect(() => () => flush(), [flush]);

	return (
		<div className="flex flex-col gap-1">
			<Label className="text-xs text-muted-foreground">Text</Label>
			<Textarea
				data-slot="design-text-input"
				value={draft}
				rows={2}
				className="min-h-12 resize-y text-xs"
				onFocus={() => {
					focusedRef.current = true;
				}}
				onChange={(e) => {
					const next = e.target.value;
					setDraft(next);
					draftRef.current = next;
					onLive(next);
					if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
					timerRef.current = window.setTimeout(flush, 320);
				}}
				onBlur={() => {
					focusedRef.current = false;
					flush();
				}}
				onKeyDown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
						e.preventDefault();
						flush();
					}
				}}
			/>
		</div>
	);
}

/** Recursive DOM layer row for the Layers tab. */
const LayerRows = memo(function LayerRows({
	nodes,
	depth,
	selectedId,
	onPick,
}: {
	nodes: HtmlNode[];
	depth: number;
	selectedId?: string;
	onPick: (node: HtmlNode) => void;
}) {
	return (
		<>
			{nodes.map((node) => {
				if (node.tag === "head" || node.tag === "script" || node.tag === "style" || node.tag === "meta" || node.tag === "link" || node.tag === "title") return null;
				if (node.tag === "html") return <LayerRows key={node.nodeId} nodes={node.children} depth={depth} selectedId={selectedId} onPick={onPick} />;
				const id = node.attrs.find((a) => a.name === "id")?.value;
				const cls = node.attrs.find((a) => a.name === "class")?.value.trim().split(/\s+/)[0];
				const active = node.nodeId === selectedId;
				return (
					<div key={node.nodeId}>
						<button
							type="button"
							data-layer-id={node.nodeId}
							onClick={() => onPick(node)}
							style={{ paddingLeft: `${8 + depth * 12}px` }}
							className={cn(
								"flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors hover:bg-accent",
								active && "bg-primary/12 text-foreground font-medium",
							)}
						>
							<span className="shrink-0 font-mono text-primary">&lt;{node.tag}&gt;</span>
							{id ? <span className="shrink-0 font-mono text-muted-foreground">#{id}</span> : cls ? <span className="shrink-0 font-mono text-muted-foreground">.{cls}</span> : null}
							{node.textPreview ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{node.textPreview}</span> : <span className="min-w-0 flex-1" />}
							<span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">L{node.lineStart}</span>
						</button>
						{node.children.length ? <LayerRows nodes={node.children} depth={depth + 1} selectedId={selectedId} onPick={onPick} /> : null}
					</div>
				);
			})}
		</>
	);
});

/**
 * Memoized HTML artboard frame stage (`sandbox="allow-scripts"` opaque-origin OOPIF).
 * Isolated from streaming token updates so Chromium/Metal never flashes the GPU layer.
 */
const HtmlFrameStage = memo(function HtmlFrameStage({
	file,
	frameKey,
	width,
	height,
	setStageEl,
	setIframeEl,
}: {
	file: string;
	frameKey: number;
	width: number;
	height: number;
	setStageEl: (file: string, el: HTMLDivElement | null) => void;
	setIframeEl: (file: string, el: HTMLIFrameElement | null) => void;
}) {
	const stageStyle = useMemo<React.CSSProperties>(
		() => ({
			width: `${width}px`,
			height: `${height}px`,
			transformOrigin: "0 0",
			willChange: "transform",
			backfaceVisibility: "hidden",
		}),
		[width, height],
	);
	const frameStyle = useMemo<React.CSSProperties>(
		() => ({
			width: `${width}px`,
			height: `${height}px`,
		}),
		[width, height],
	);
	return (
		<div
			ref={(el) => setStageEl(file, el)}
			data-slot="design-stage"
			data-frame-file={file}
			data-frame-kind="html"
			style={stageStyle}
			className="absolute top-0 left-0 bg-white shadow-md ring-1 ring-black/10 dark:ring-white/15"
		>
			<iframe
				key={frameKey}
				ref={(el) => setIframeEl(file, el)}
				src="design.html"
				title={file}
				sandbox="allow-scripts"
				style={frameStyle}
				className="block border-0 bg-white"
			/>
		</div>
	);
});

/**
 * Memoized image frame stage: displays a reference image directly on the infinite canvas.
 */
const ImageFrameStage = memo(function ImageFrameStage({
	file,
	src,
	width,
	height,
	setStageEl,
}: {
	file: string;
	src: string;
	width: number;
	height: number;
	setStageEl: (file: string, el: HTMLDivElement | null) => void;
}) {
	const stageStyle = useMemo<React.CSSProperties>(
		() => ({
			width: `${width}px`,
			height: `${height}px`,
			transformOrigin: "0 0",
			willChange: "transform",
			backfaceVisibility: "hidden",
		}),
		[width, height],
	);
	return (
		<div
			ref={(el) => setStageEl(file, el)}
			data-slot="design-stage"
			data-frame-file={file}
			data-frame-kind="image"
			style={stageStyle}
			className="absolute top-0 left-0 overflow-hidden bg-muted/40 shadow-md ring-1 ring-black/10 dark:ring-white/15"
		>
			<img
				src={src}
				alt={file}
				draggable={false}
				className="pointer-events-none block size-full object-contain select-none"
			/>
		</div>
	);
});

export function DesignPanel({ tab }: { tab: Tab }) {
	useModel(tab);
	useModel(store);
	useModel(DISK);

	const fileInputRef = useRef<HTMLInputElement>(null);
	const fileInputTargetRef = useRef<"current" | "new">("current");
	const zoomReadoutRef = useRef<HTMLButtonElement>(null);
	const hoverBoxRef = useRef<HTMLDivElement>(null);
	const hoverTagRef = useRef<HTMLDivElement>(null);
	const selectBoxRef = useRef<HTMLDivElement>(null);
	const selectTagRef = useRef<HTMLDivElement>(null);

	// Per-frame imperative DOM refs (zero React re-renders during pan/zoom/frame-drag).
	const stageElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
	const headerElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
	const iframeElsRef = useRef<Map<string, HTMLIFrameElement>>(new Map());
	const pinElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

	// Per-HTML-frame MessageChannel ports & boot tracking.
	const portsRef = useRef<Map<string, MessagePort>>(new Map());
	const portBoundKeysRef = useRef<Map<string, number>>(new Map());
	const hasScriptsRef = useRef<Map<string, boolean>>(new Map());
	const lastRenderedRef = useRef<Map<string, { bootSeq: number; html: string; assets: Record<string, { mime: string; data: string }> }>>(new Map());

	const [canvasEl, setCanvasEl] = useState<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLDivElement | null>(null);
	canvasRef.current = canvasEl;

	// Track container width so the inspector switches smoothly between right (horizontal) and below (vertical) with a drag divider in both.
	const [panelEl, setPanelEl] = useState<HTMLDivElement | null>(null);
	const [inspectorWide, setInspectorWide] = useState(true);
	const inspectorPanelRef = usePanelRef();
	useEffect(() => {
		if (!panelEl) return;
		const update = () => setInspectorWide(panelEl.clientWidth >= INSPECTOR_WIDE_AT);
		update();
		const ro = new ResizeObserver(update);
		ro.observe(panelEl);
		return () => ro.disconnect();
	}, [panelEl]);

	const keepInspectorSize = useCallback(
		(layout: Layout) => {
			const panel = document.getElementById("design-inspector-panel");
			const share = layout["design-inspector-panel"];
			if (!panel?.parentElement || share === undefined) return;
			const room = [...panel.parentElement.children]
				.filter((el) => el.hasAttribute("data-panel"))
				.reduce((sum, el) => sum + (inspectorWide ? el.getBoundingClientRect().width : el.getBoundingClientRect().height), 0);
			const px = (share * room) / 100;
			if (inspectorWide) {
				if (px >= INSPECTOR_W_MIN) writeStoredPx(INSPECTOR_W_KEY, px);
			} else if (px >= INSPECTOR_H_MIN) {
				writeStoredPx(INSPECTOR_H_KEY, px);
			}
		},
		[inspectorWide],
	);

	// Workspace list & active workspace state.
	const [workspaces, setWorkspaces] = useState<DesignWorkspaceInfo[]>([]);
	const [workspace, setWorkspace] = useState<DesignWorkspaceInfo>();
	const workspaceRef = useRef<DesignWorkspaceInfo | undefined>(undefined);
	workspaceRef.current = workspace;
	const [loadError, setLoadError] = useState<string>();
	const [pickerOpen, setPickerOpen] = useState(false);
	const [pickerQuery, setPickerQuery] = useState("");

	// Per-HTML-frame bundles, iframe keys, boot sequence, external scripts, and undo/redo history.
	const [bundles, setBundles] = useState<Record<string, FrameBundle>>({});
	const bundlesRef = useRef<Record<string, FrameBundle>>({});
	bundlesRef.current = bundles;
	const [frameKeys, setFrameKeys] = useState<Record<string, number>>({});
	const frameKeysRef = useRef<Record<string, number>>({});
	frameKeysRef.current = frameKeys;
	const [bootSeqs, setBootSeqs] = useState<Record<string, number>>({});
	const [extScriptsByFile, setExtScriptsByFile] = useState<Record<string, string[]>>({});
	const [dismissedExtBanner, setDismissedExtBanner] = useState(false);
	const [historyByFile, setHistoryByFile] = useState<Record<string, { past: string[]; future: string[] }>>({});
	const [assetTick, setAssetTick] = useState(0);

	// Tool, inspector, dialogs, pin popover.
	const [mode, setMode] = useState<ToolMode>("select");
	const modeRef = useRef<ToolMode>(mode);
	modeRef.current = mode;
	const [inspectorOpen, setInspectorOpen] = useState(true);
	const [inspectorTab, setInspectorTab] = useState<InspectorTab>("style");
	const [inlineEditing, setInlineEditing] = useState(false);
	const inlineEditingRef = useRef(false);
	inlineEditingRef.current = inlineEditing;
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [draggingPan, setDraggingPan] = useState(false);
	const [droppingFile, setDroppingFile] = useState(false);
	const [deletingWorkspace, setDeletingWorkspace] = useState(false);
	const [deletingFrame, setDeletingFrame] = useState<string>();
	const [pendingPin, setPendingPin] = useState<PendingPin>();
	const [pinDraft, setPinDraft] = useState("");
	const [quickNote, setQuickNote] = useState("");
	const [saving, setSaving] = useState(false);
	const [exporting, setExporting] = useState<string>();

	// Live frame coordinates (updated during 60fps frame drag / image resize, synced from workspace.frames).
	const liveFramesRef = useRef<DesignFrameLayout[]>([]);
	const cameraRef = useRef({ x: 32, y: 48, zoom: 1 });
	const hoverOverlayRef = useRef<OverlayBox | null>(null);
	const selectOverlayRef = useRef<OverlayBox | null>(null);
	const hoveredFrameRef = useRef<string | undefined>(undefined);
	const pinRectsRef = useRef<Map<string, Record<string, BoxRect>>>(new Map());
	const rafRef = useRef<number | undefined>(undefined);
	const hoverRafRef = useRef<number | undefined>(undefined);
	const pendingHoverRef = useRef<{ file: string; x: number; y: number } | null>(null);
	const lastWrittenRef = useRef<Map<string, string>>(new Map());

	const activeSlug = tab.design.workspace;
	const frames = workspace?.frames ?? [];
	const frameMap = useMemo(() => new Map(frames.map((f) => [f.file, f])), [frames]);
	const activeFile = tab.design.activeFile && frameMap.has(tab.design.activeFile) ? tab.design.activeFile : frames[0]?.file;
	const activeFileRef = useRef<string | undefined>(undefined);
	activeFileRef.current = activeFile;
	const activeFrame = activeFile ? frameMap.get(activeFile) : undefined;
	const activeBundle = activeFile ? bundles[activeFile] : undefined;

	const selection = tab.design.selection && frameMap.has(tab.design.selection.file) ? tab.design.selection : undefined;
	const selectionRef = useRef<DesignSelection | undefined>(undefined);
	selectionRef.current = selection;

	const workspacePins = useMemo(
		() => tab.design.pins.filter((p) => frameMap.has(p.file)),
		[tab.design.pins, frameMap],
	);
	const workspacePinsRef = useRef<DesignPin[]>(workspacePins);
	workspacePinsRef.current = workspacePins;

	// Sync liveFramesRef whenever workspace.frames updates (unless actively dragging/resizing a frame).
	const frameDragActiveRef = useRef(false);
	useEffect(() => {
		if (!frameDragActiveRef.current) {
			liveFramesRef.current = frames.map((f) => ({ ...f }));
		}
	}, [frames]);

	const parsedByFile = useMemo(() => {
		const map = new Map<string, ReturnType<typeof parseHtmlSource>>();
		for (const [file, b] of Object.entries(bundles)) {
			map.set(file, parseHtmlSource(b.html));
		}
		return map;
	}, [bundles]);
	const parsedByFileRef = useRef(parsedByFile);
	parsedByFileRef.current = parsedByFile;

	const activeParsed = activeFile ? parsedByFile.get(activeFile) : undefined;
	const activeTokens = useMemo(() => (activeBundle ? extractTokens(activeBundle.html) : []), [activeBundle]);

	const allExternalScripts = useMemo(() => {
		const set = new Set<string>();
		for (const list of Object.values(extScriptsByFile)) for (const s of list) set.add(s);
		return [...set];
	}, [extScriptsByFile]);

	const sendToFrame = useCallback((file: string, msg: Record<string, unknown>) => {
		portsRef.current.get(file)?.postMessage(msg);
	}, []);

	const setStageEl = useCallback((file: string, el: HTMLDivElement | null) => {
		if (el) stageElsRef.current.set(file, el);
		else stageElsRef.current.delete(file);
	}, []);

	const setIframeEl = useCallback((file: string, el: HTMLIFrameElement | null) => {
		if (el) iframeElsRef.current.set(file, el);
		else iframeElsRef.current.delete(file);
	}, []);

	// Paint every frame stage, every 1× frame header, and all crisp 1× screen-space overlays in one rAF.
	const paintCamera = useCallback(() => {
		rafRef.current = undefined;
		const { x, y, zoom } = cameraRef.current;
		const list = liveFramesRef.current;
		const byFile = new Map<string, DesignFrameLayout>();
		for (const f of list) {
			byFile.set(f.file, f);
			const sx = x + f.x * zoom;
			const sy = y + f.y * zoom;
			const stage = stageElsRef.current.get(f.file);
			if (stage) {
				stage.style.transform = `translate3d(${sx}px, ${sy}px, 0) scale(${zoom})`;
				stage.style.width = `${f.width}px`;
				stage.style.height = `${f.height}px`;
			}
			const header = headerElsRef.current.get(f.file);
			if (header) {
				const w = Math.max(0, Math.round(f.width * zoom));
				header.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
				header.style.width = `${w}px`;
				header.style.visibility = w < 28 ? "hidden" : "visible";
			}
		}
		if (zoomReadoutRef.current) {
			const txt = `${Math.round(zoom * 100)}%`;
			if (zoomReadoutRef.current.textContent !== txt) zoomReadoutRef.current.textContent = txt;
		}
		const showOverlays = modeRef.current !== "preview";
		const placeScreenBox = (box: HTMLDivElement | null, tag: HTMLDivElement | null, data: OverlayBox | null, hide: boolean) => {
			if (!box) return;
			const frame = data ? byFile.get(data.file) : undefined;
			if (!data || !frame || hide || (data.rect.width <= 0 && data.rect.height <= 0)) {
				box.style.display = "none";
				return;
			}
			const sx = x + (frame.x + data.rect.x) * zoom;
			const sy = y + (frame.y + data.rect.y) * zoom;
			const sw = Math.max(1, data.rect.width * zoom);
			const sh = Math.max(1, data.rect.height * zoom);
			box.style.display = "block";
			box.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
			box.style.width = `${sw}px`;
			box.style.height = `${sh}px`;
			if (tag) {
				if (tag.textContent !== data.label) tag.textContent = data.label;
				tag.style.top = sy < 28 ? `${sh + 4}px` : "-22px";
			}
		};

		const sel = selectOverlayRef.current;
		const hov = hoverOverlayRef.current;
		const editing = inlineEditingRef.current;
		placeScreenBox(selectBoxRef.current, selectTagRef.current, sel, !showOverlays || editing);
		placeScreenBox(
			hoverBoxRef.current,
			hoverTagRef.current,
			hov && !(sel && hov.file === sel.file && hov.nodeId === sel.nodeId) ? hov : null,
			!showOverlays || editing,
		);

		if (selectBoxRef.current && sel && showOverlays && !editing) {
			const sw = Math.max(1, sel.rect.width * zoom);
			const sh = Math.max(1, sel.rect.height * zoom);
			const hideAll = Boolean(sel.dynamic || sel.nodeId.startsWith("dyn"));
			for (const h of selectBoxRef.current.querySelectorAll<HTMLElement>("[data-handle]")) {
				const dir = h.dataset.handle;
				if (hideAll) h.style.display = "none";
				else if ((dir === "n" || dir === "s") && sw < 20) h.style.display = "none";
				else if ((dir === "e" || dir === "w") && sh < 20) h.style.display = "none";
				else h.style.display = "block";
			}
		}

		// Position 1× screen-space numbered annotation pins across ALL frames in the workspace.
		for (const pin of workspacePinsRef.current) {
			const btn = pinElsRef.current.get(pin.id);
			if (!btn) continue;
			const frame = byFile.get(pin.file);
			if (!showOverlays || !frame) {
				btn.style.display = "none";
				continue;
			}
			const elRect = pin.nodeId && pin.nodeId !== IMAGE_NODE_ID ? pinRectsRef.current.get(pin.file)?.[pin.nodeId] : undefined;
			const lx = elRect ? elRect.x + elRect.width - 4 : pin.x;
			const ly = elRect ? elRect.y + 4 : pin.y;
			btn.style.display = "flex";
			btn.style.transform = `translate3d(${x + (frame.x + lx) * zoom}px, ${y + (frame.y + ly) * zoom}px, 0) translate(-50%, -50%)`;
		}
	}, []);

	const schedulePaint = useCallback(() => {
		if (rafRef.current === undefined) {
			rafRef.current = requestAnimationFrame(paintCamera);
		}
	}, [paintCamera]);

	const clearSelection = useCallback(() => {
		const prevFile = selectOverlayRef.current?.file ?? selectionRef.current?.file;
		selectOverlayRef.current = null;
		selectionRef.current = undefined;
		schedulePaint();
		if (prevFile) sendToFrame(prevFile, { type: "select", nodeId: undefined });
		void store.updateDesign(tab, { selection: null });
	}, [schedulePaint, sendToFrame, tab]);

	useEffect(() => () => {
		if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current);
		if (hoverRafRef.current !== undefined) cancelAnimationFrame(hoverRafRef.current);
	}, []);

	// Close all ports when canvas unmounts (e.g. closing workspace to empty state).
	useEffect(() => {
		if (canvasEl) return;
		for (const port of portsRef.current.values()) {
			port.onmessage = null;
			port.close();
		}
		portsRef.current.clear();
		portBoundKeysRef.current.clear();
		hasScriptsRef.current.clear();
		lastRenderedRef.current.clear();
		setBootSeqs({});
	}, [canvasEl]);

	// Re-apply imperative transforms right after layout updates.
	useLayoutEffect(() => {
		paintCamera();
	}, [canvasEl, workspace?.slug, frames, mode, inlineEditing, workspacePins, paintCamera]);

	// Sync external selection clears (e.g. clicking X on Composer chip).
	useEffect(() => {
		if (!selection) {
			const prevFile = selectOverlayRef.current?.file;
			selectOverlayRef.current = null;
			if (prevFile) sendToFrame(prevFile, { type: "select", nodeId: undefined });
			schedulePaint();
		}
	}, [selection, schedulePaint, sendToFrame]);

	// Load agent's list of design workspaces.
	const refreshWorkspaces = useCallback(async () => {
		const agent = tab.agent;
		try {
			const res = await api.designWorkspaces(agent);
			if (tab.agent !== agent) return;
			setWorkspaces(res.workspaces);
		} catch {
			if (tab.agent === agent) setWorkspaces([]);
		}
	}, [tab.agent]);

	useEffect(() => {
		void refreshWorkspaces();
	}, [refreshWorkspaces, tab.codeTick, store.diskTick, tab.design.workspace, tab.design.updatedAt]);

	// Load active workspace + all its HTML frame bundles (guarded against stale async responses).
	const loadSeqRef = useRef(0);
	const loadWorkspace = useCallback(
		async (slug: string, resetState = false) => {
			const seq = ++loadSeqRef.current;
			if (resetState) {
				setLoadError(undefined);
				setDismissedExtBanner(false);
				setExtScriptsByFile({});
			}
			try {
				const { workspace: ws } = await api.designWorkspace(tab.agent, slug);
				if (seq !== loadSeqRef.current) return;
				setWorkspace(ws);
				setLoadError(undefined);
				const htmlFrames = ws.frames.filter((f) => f.kind === "html");
				const nextFiles = new Set(ws.frames.map((f) => f.file));

				// Close ports for frames that were removed.
				for (const [f, port] of [...portsRef.current.entries()]) {
					if (!nextFiles.has(f)) {
						port.onmessage = null;
						port.close();
						portsRef.current.delete(f);
						portBoundKeysRef.current.delete(f);
						hasScriptsRef.current.delete(f);
						lastRenderedRef.current.delete(f);
					}
				}

				const loaded = await Promise.all(
					htmlFrames.map(async (f) => {
						try {
							const b = await api.designBundle(tab.agent, slug, f.file);
							return [f.file, { file: b.file, html: b.html, assets: b.assets }] as const;
						} catch {
							return undefined;
						}
					}),
				);
				if (seq !== loadSeqRef.current) return;
				setBundles((prev) => {
					const next: Record<string, FrameBundle> = {};
					let changed = false;
					for (const item of loaded) {
						if (!item) continue;
						const [file, b] = item;
						const old = prev[file];
						if (old && old.html === b.html && sameAssets(old.assets, b.assets)) {
							next[file] = old;
						} else {
							next[file] = b;
							changed = true;
						}
					}
					if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
					return next;
				});
				if (resetState) {
					setHistoryByFile({});
				}
				setAssetTick((t) => t + 1);
			} catch (e) {
				if (seq !== loadSeqRef.current) return;
				const msg = errText(e);
				if (resetState || workspaceRef.current?.slug !== slug) {
					setLoadError(msg);
					setWorkspace(undefined);
					setBundles({});
				}
			}
		},
		[tab.agent],
	);

	// Switch workspace cleanly when `tab.design.workspace` changes.
	const prevLoadedSlugRef = useRef<string | undefined>(undefined);
	const lastFitSlugRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!activeSlug) {
			loadSeqRef.current++;
			prevLoadedSlugRef.current = undefined;
			lastFitSlugRef.current = undefined;
			selectOverlayRef.current = null;
			hoverOverlayRef.current = null;
			setWorkspace(undefined);
			setBundles({});
			setLoadError(undefined);
			return;
		}
		const switched = prevLoadedSlugRef.current !== activeSlug;
		prevLoadedSlugRef.current = activeSlug;
		if (switched) {
			lastFitSlugRef.current = undefined;
			selectOverlayRef.current = null;
			hoverOverlayRef.current = null;
			setPendingPin(undefined);
			schedulePaint();
		}
		void loadWorkspace(activeSlug, switched);
	}, [activeSlug, tab.agent, loadWorkspace, schedulePaint]);

	// Hot-reload active workspace when disk changes or daemon updates design state.
	const hotReloadTickRef = useRef<string>("");
	useEffect(() => {
		if (!activeSlug) return;
		const key = `${tab.codeTick}:${store.diskTick}:${tab.design.updatedAt}`;
		if (!hotReloadTickRef.current) {
			hotReloadTickRef.current = key;
			return;
		}
		if (hotReloadTickRef.current === key) return;
		hotReloadTickRef.current = key;
		void loadWorkspace(activeSlug, false);
	}, [tab.codeTick, store.diskTick, tab.design.updatedAt, activeSlug, loadWorkspace]);

	// Push instrumented HTML to each booted HTML iframe when its bundle changes.
	useEffect(() => {
		if (!workspace) return;
		for (const f of workspace.frames) {
			if (f.kind !== "html") continue;
			const bootSeq = bootSeqs[f.file] ?? 0;
			const b = bundles[f.file];
			if (!bootSeq || !b) continue;

			const assetPlaceholders: Record<string, string> = {};
			for (const rel of Object.keys(b.assets)) assetPlaceholders[rel] = `pine-asset://${rel}`;
			const inst = instrumentHtml(b.html, { baseFile: b.file, assetMap: assetPlaceholders, stripScripts: false });

			const prev = lastRenderedRef.current.get(f.file);
			if (prev && prev.bootSeq === bootSeq && prev.html === inst.html && sameAssets(prev.assets, b.assets)) {
				continue;
			}
			// Remount only this iframe if it already ran scripts and its document changed.
			if (prev && prev.bootSeq === bootSeq && hasScriptsRef.current.get(f.file)) {
				lastRenderedRef.current.delete(f.file);
				hasScriptsRef.current.set(f.file, false);
				const port = portsRef.current.get(f.file);
				if (port) {
					port.onmessage = null;
					port.close();
					portsRef.current.delete(f.file);
				}
				setFrameKeys((cur) => ({ ...cur, [f.file]: (cur[f.file] ?? 0) + 1 }));
				continue;
			}
			lastRenderedRef.current.set(f.file, { bootSeq, html: inst.html, assets: b.assets });
			const framePins = workspacePinsRef.current.filter((p) => p.file === f.file);
			sendToFrame(f.file, {
				type: "render",
				file: b.file,
				html: inst.html,
				assets: b.assets,
				selectedId: selectionRef.current?.file === f.file ? selectionRef.current.nodeId : undefined,
				mode: modeRef.current,
				pinNodeIds: framePins.map((p) => p.nodeId).filter((id): id is string => Boolean(id)),
			});
		}
	}, [workspace, bundles, bootSeqs, sendToFrame]);

	// Sync tool mode to all booted HTML iframes.
	useEffect(() => {
		for (const file of portsRef.current.keys()) {
			sendToFrame(file, { type: "mode", mode });
		}
		if (mode === "preview") {
			hoverOverlayRef.current = null;
			setInlineEditing(false);
		}
		schedulePaint();
	}, [mode, schedulePaint, sendToFrame]);

	// Re-measure pin anchor elements across all booted HTML iframes when pins or selection change.
	useEffect(() => {
		for (const file of portsRef.current.keys()) {
			const ids = workspacePins
				.filter((p) => p.file === file)
				.map((p) => p.nodeId)
				.filter((id): id is string => Boolean(id));
			sendToFrame(file, {
				type: "measure",
				selectedId: selection?.file === file ? selection.nodeId : undefined,
				pinNodeIds: ids,
			});
		}
	}, [workspacePins, selection?.file, selection?.nodeId, sendToFrame]);

	// Camera helpers (shared camera math from `@/lib/pan-zoom`).
	const zoomBounds = { min: MIN_ZOOM, max: MAX_ZOOM };

	const setCamera = useCallback(
		(nextZoom: number, nextPan: { x: number; y: number }) => {
			cameraRef.current = {
				x: nextPan.x,
				y: nextPan.y,
				zoom: clampZoom(nextZoom, zoomBounds),
			};
			schedulePaint();
		},
		[schedulePaint],
	);

	const panBy = useCallback(
		(dx: number, dy: number) => {
			cameraRef.current = panCamera(cameraRef.current, dx, dy);
			schedulePaint();
		},
		[schedulePaint],
	);

	const zoomByFactor = useCallback(
		(factor: number, focal: { x: number; y: number; space: "viewport" | "world" }) => {
			const next = zoomCameraAt(cameraRef.current, factor, focal, zoomBounds);
			if (next === cameraRef.current) return;
			cameraRef.current = next;
			schedulePaint();
		},
		[schedulePaint],
	);

	const zoomToCenter = useCallback(
		(nextZoom: number) => {
			const el = canvasRef.current;
			const c = cameraRef.current;
			const clamped = clampZoom(nextZoom, zoomBounds);
			if (!el) return setCamera(clamped, { x: c.x, y: c.y });
			zoomByFactor(clamped / c.zoom, { x: el.clientWidth / 2, y: el.clientHeight / 2, space: "viewport" });
		},
		[setCamera, zoomByFactor],
	);

	const applyWheel = useCallback(
		(w: WheelInput) => {
			const act = resolveWheelGesture(w);
			if (act.kind === "zoom") zoomByFactor(act.factor, act.focal);
			else panBy(act.dx, act.dy);
		},
		[panBy, zoomByFactor],
	);

	// Fit & center ALL frames of the active workspace inside the canvas viewport.
	const fitAllFrames = useCallback(() => {
		const el = canvasRef.current;
		const list = liveFramesRef.current;
		if (!el || el.clientWidth < 40 || el.clientHeight < 40 || !list.length) return;
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const f of list) {
			if (f.x < minX) minX = f.x;
			if (f.y < minY) minY = f.y;
			if (f.x + f.width > maxX) maxX = f.x + f.width;
			if (f.y + f.height > maxY) maxY = f.y + f.height;
		}
		const fit = fitCameraToRect(
			{ width: el.clientWidth, height: el.clientHeight },
			{ x: minX, y: minY, width: Math.max(100, maxX - minX), height: Math.max(100, maxY - minY) },
			{ padLeft: 28, padRight: 28, padTop: 52, padBottom: 36, minZoom: MIN_ZOOM, maxZoom: 1, roundZoom: true },
		);
		setCamera(fit.zoom, { x: Math.round(fit.x), y: Math.round(fit.y) });
	}, [setCamera]);

	// Center camera on a single frame (e.g. clicking a pin/selection chip for another frame).
	const panToFrame = useCallback(
		(file: string) => {
			const el = canvasRef.current;
			const frame = liveFramesRef.current.find((f) => f.file === file);
			if (!el || !frame) return;
			const z = cameraRef.current.zoom;
			const x = Math.round(el.clientWidth / 2 - (frame.x + frame.width / 2) * z);
			const y = Math.round(el.clientHeight / 2 - (frame.y + frame.height / 2) * z);
			setCamera(z, { x, y });
		},
		[setCamera],
	);

	// Auto-fit once when opening/switching to a workspace.
	useEffect(() => {
		if (!canvasEl || !workspace || !workspace.frames.length) return;
		if (lastFitSlugRef.current === workspace.slug) return;
		if (canvasEl.clientWidth >= 40 && canvasEl.clientHeight >= 40) {
			lastFitSlugRef.current = workspace.slug;
			liveFramesRef.current = workspace.frames.map((f) => ({ ...f }));
			fitAllFrames();
			return;
		}
		const ro = new ResizeObserver(() => {
			if (canvasEl.clientWidth >= 40 && canvasEl.clientHeight >= 40 && lastFitSlugRef.current !== workspace.slug) {
				lastFitSlugRef.current = workspace.slug;
				liveFramesRef.current = workspace.frames.map((f) => ({ ...f }));
				fitAllFrames();
				ro.disconnect();
			}
		});
		ro.observe(canvasEl);
		return () => ro.disconnect();
	}, [canvasEl, workspace, fitAllFrames]);

	// Jump to & pulse an element when clicked in Composer chips or Notes tab.
	useEffect(() => {
		const focus = tab.designFocus;
		if (!focus || !workspace) return;
		const targetFile = focus.file;
		if (!targetFile || !frameMap.has(targetFile)) return;
		panToFrame(targetFile);
		if (focus.nodeId && focus.nodeId !== IMAGE_NODE_ID) {
			sendToFrame(targetFile, { type: "select", nodeId: focus.nodeId, scroll: true });
		}
	}, [tab.designFocus?.seq, workspace, frameMap, panToFrame, sendToFrame]);

	// Persist HTML edits for a specific HTML frame.
	const commitHtml = useCallback(
		async (file: string, nextHtml: string, pushUndo = true) => {
			const ws = workspaceRef.current;
			const cur = bundlesRef.current[file];
			if (!ws || !cur || nextHtml === cur.html) return;
			const prevHtml = cur.html;
			if (pushUndo) {
				setHistoryByFile((h) => {
					const entry = h[file] ?? { past: [], future: [] };
					return { ...h, [file]: { past: [...entry.past.slice(-39), prevHtml], future: [] } };
				});
			}
			lastWrittenRef.current.set(file, nextHtml);
			setBundles((prev) => ({ ...prev, [file]: { ...cur, html: nextHtml } }));
			setSaving(true);
			try {
				await api.writeDesignFrame(tab.agent, ws.slug, file, nextHtml);
				tab.codeTick++;
				tab.touch();
			} catch (e) {
				store.flash(`Could not save design edit: ${errText(e)}`, "bad");
				setBundles((prev) => ({ ...prev, [file]: { ...cur, html: prevHtml } }));
			} finally {
				setSaving(false);
			}
		},
		[tab],
	);

	const applyPatch = useCallback(
		(file: string, op: DesignPatchOp) => {
			const cur = bundlesRef.current[file];
			if (!cur) return;
			const res = patchHtml(cur.html, op);
			if (!res.changed) return;
			if (op.op === "delete") clearSelection();
			void commitHtml(file, res.html, true);
		},
		[clearSelection, commitHtml],
	);

	const activeHistory = activeFile ? historyByFile[activeFile] : undefined;

	const undo = useCallback(() => {
		if (!activeFile || !activeBundle) return;
		const entry = historyByFile[activeFile];
		if (!entry?.past.length) return;
		const prev = entry.past[entry.past.length - 1];
		setHistoryByFile((h) => ({
			...h,
			[activeFile]: { past: entry.past.slice(0, -1), future: [activeBundle.html, ...entry.future.slice(0, 39)] },
		}));
		void commitHtml(activeFile, prev, false);
	}, [activeFile, activeBundle, historyByFile, commitHtml]);

	const redo = useCallback(() => {
		if (!activeFile || !activeBundle) return;
		const entry = historyByFile[activeFile];
		if (!entry?.future.length) return;
		const next = entry.future[0];
		setHistoryByFile((h) => ({
			...h,
			[activeFile]: { past: [...entry.past.slice(-39), activeBundle.html], future: entry.future.slice(1) },
		}));
		void commitHtml(activeFile, next, false);
	}, [activeFile, activeBundle, historyByFile, commitHtml]);

	// Persist frame layout updates (`x`, `y`, `width`, `height`, `label`, `preset`).
	const persistFrames = useCallback(
		async (nextFrames: DesignFrameLayout[]) => {
			const ws = workspaceRef.current;
			if (!ws) return;
			liveFramesRef.current = nextFrames.map((f) => ({ ...f }));
			setWorkspace((cur) => (cur && cur.slug === ws.slug ? { ...cur, frames: nextFrames } : cur));
			schedulePaint();
			try {
				const res = await api.updateDesignLayout(tab.agent, ws.slug, nextFrames);
				setWorkspace(res.workspace);
			} catch (e) {
				store.flash(`Could not save layout: ${errText(e)}`, "bad");
			}
		},
		[tab.agent, schedulePaint],
	);

	// Select an image frame on the canvas.
	const selectImageFrame = useCallback(
		(frame: DesignFrameLayout) => {
			const prevFile = selectionRef.current?.file;
			if (prevFile && prevFile !== frame.file) sendToFrame(prevFile, { type: "select", nodeId: undefined });
			const rect = { x: 0, y: 0, width: frame.width, height: frame.height };
			selectOverlayRef.current = {
				file: frame.file,
				nodeId: IMAGE_NODE_ID,
				rect,
				label: `${frame.label || basenameOf(frame.file)} · ${Math.round(frame.width)}×${Math.round(frame.height)}`,
			};
			const sel: DesignSelection = {
				file: frame.file,
				nodeId: IMAGE_NODE_ID,
				tag: "img",
				classes: [],
				selector: frame.file,
				rect,
				source: "canvas",
			};
			selectionRef.current = sel;
			schedulePaint();
			void store.updateDesign(tab, { open: true, activeFile: frame.file, selection: sel });
			setInspectorOpen(true);
			setInspectorTab("style");
		},
		[schedulePaint, sendToFrame, tab],
	);

	// Handle validated messages arriving exclusively over a frame's private MessageChannel port.
	const onFrameMessageRef = useRef<(file: string, m: Record<string, unknown>) => void>(() => {});
	onFrameMessageRef.current = (file: string, m: Record<string, unknown>) => {
		if (m.type === "rendered") {
			hasScriptsRef.current.set(file, Boolean(m.hasScripts));
			const ext = Array.isArray(m.externalScripts) ? m.externalScripts.map(String) : [];
			setExtScriptsByFile((prev) => (sameStrings(prev[file] ?? [], ext) ? prev : { ...prev, [file]: ext }));
			const wanted = selectionRef.current;
			if (wanted && wanted.file === file) {
				const selBox = m.selected && typeof m.selected === "object" ? (m.selected as Omit<OverlayBox, "file">) : null;
				selectOverlayRef.current = selBox && selBox.nodeId === wanted.nodeId ? { ...selBox, file } : null;
			}
			if (m.pinRects && typeof m.pinRects === "object") {
				pinRectsRef.current.set(file, m.pinRects as Record<string, BoxRect>);
			}
			schedulePaint();
			return;
		}
		if (m.type === "rects") {
			const wanted = selectionRef.current;
			if (wanted && wanted.file === file) {
				const selBox = m.selected && typeof m.selected === "object" ? (m.selected as Omit<OverlayBox, "file">) : null;
				selectOverlayRef.current = selBox && selBox.nodeId === wanted.nodeId ? { ...selBox, file } : null;
			}
			if (m.pinRects && typeof m.pinRects === "object") {
				pinRectsRef.current.set(file, m.pinRects as Record<string, BoxRect>);
			}
			schedulePaint();
			return;
		}
		if (m.type === "hovered") {
			if (hoveredFrameRef.current && hoveredFrameRef.current !== file) return;
			const target = m.target && typeof m.target === "object" ? (m.target as Omit<OverlayBox, "file">) : null;
			hoverOverlayRef.current = target ? { ...target, file } : null;
			schedulePaint();
			return;
		}
		if (m.type === "selected-rect" && m.rect && typeof m.nodeId === "string") {
			if (selectionRef.current?.file !== file || selectionRef.current?.nodeId !== m.nodeId) return;
			selectOverlayRef.current = {
				file,
				nodeId: m.nodeId,
				rect: m.rect as BoxRect,
				label: typeof m.label === "string" ? m.label : selectOverlayRef.current?.label ?? "",
				dynamic: Boolean(m.dynamic),
			};
			schedulePaint();
			return;
		}
		if (m.type === "editing") {
			setInlineEditing(Boolean(m.active));
			if (m.active) hoverOverlayRef.current = null;
			schedulePaint();
			return;
		}
		if (m.type === "wheel") {
			const frame = liveFramesRef.current.find((f) => f.file === file);
			applyWheel({
				deltaX: Number(m.deltaX ?? 0),
				deltaY: Number(m.deltaY ?? 0),
				deltaMode: Number(m.deltaMode ?? 0),
				ctrlKey: Boolean(m.ctrlKey),
				metaKey: Boolean(m.metaKey),
				shiftKey: Boolean(m.shiftKey),
				x: (frame?.x ?? 0) + Number(m.clientX ?? 0),
				y: (frame?.y ?? 0) + Number(m.clientY ?? 0),
				space: "world",
			});
			return;
		}
		if (m.type === "pinch" && typeof m.factor === "number") {
			const frame = liveFramesRef.current.find((f) => f.file === file);
			zoomByFactor(m.factor, {
				x: (frame?.x ?? 0) + Number(m.clientX ?? 0),
				y: (frame?.y ?? 0) + Number(m.clientY ?? 0),
				space: "world",
			});
			return;
		}
		if (m.type === "pan-delta") {
			panBy(Number(m.dx ?? 0), Number(m.dy ?? 0));
			return;
		}
		if (m.type === "space") {
			setSpaceHeld(Boolean(m.held));
			return;
		}
		if (m.type === "selected") {
			if (!m.selection) {
				if (!m.silent && selectionRef.current?.file === file) clearSelection();
				return;
			}
			const raw = m.selection as Record<string, unknown>;
			const nodeId = typeof raw.nodeId === "string" ? raw.nodeId : undefined;
			if (m.silent && !m.pulse && (selectionRef.current?.file !== file || selectionRef.current?.nodeId !== nodeId)) return;
			const prevFile = selectionRef.current?.file;
			if (prevFile && prevFile !== file) sendToFrame(prevFile, { type: "select", nodeId: undefined });
			const parsed = parsedByFileRef.current.get(file);
			const parsedNode = nodeId ? parsed?.byId.get(nodeId) : undefined;
			const rect = typeof raw.rect === "object" && raw.rect ? (raw.rect as BoxRect) : undefined;
			const dynamic = Boolean(raw.dynamic || nodeId?.startsWith("dyn"));
			if (nodeId && rect) {
				selectOverlayRef.current = {
					file,
					nodeId,
					rect,
					label: typeof raw.label === "string" ? raw.label : `${String(raw.tag ?? "div")} · ${Math.round(rect.width)}×${Math.round(rect.height)}`,
					dynamic,
				};
				schedulePaint();
			}
			const nextSel: DesignSelection = {
				file,
				nodeId,
				tag: String(raw.tag ?? parsedNode?.tag ?? "div"),
				id: typeof raw.id === "string" ? raw.id : undefined,
				classes: Array.isArray(raw.classes) ? raw.classes.map(String) : [],
				selector: String(raw.selector ?? (parsedNode && parsed ? selectorOf(parsedNode, parsed.byId) : "element")),
				lines: parsedNode ? { start: parsedNode.lineStart, end: parsedNode.lineEnd } : undefined,
				text: typeof raw.text === "string" ? raw.text : undefined,
				html: typeof raw.html === "string" ? raw.html : undefined,
				attrs: typeof raw.attrs === "object" && raw.attrs ? (raw.attrs as Record<string, string>) : undefined,
				styles: typeof raw.styles === "object" && raw.styles ? (raw.styles as Record<string, string>) : undefined,
				rect,
				source: "canvas",
			};
			selectionRef.current = nextSel;
			void store.updateDesign(tab, { open: true, activeFile: file, selection: nextSel });
			if (!m.silent) {
				setInspectorOpen(true);
				setInspectorTab("style");
			}
			return;
		}
		if (m.type === "text-edit" && typeof m.nodeId === "string" && typeof m.text === "string") {
			applyPatch(file, { op: "setText", nodeId: m.nodeId, text: m.text });
			return;
		}
		if (m.type === "resize" && typeof m.nodeId === "string") {
			const styles: Record<string, string | null> = {};
			if (typeof m.width === "string") styles.width = m.width;
			if (typeof m.height === "string") styles.height = m.height;
			if (typeof m.left === "string") styles.left = m.left;
			if (typeof m.top === "string") styles.top = m.top;
			if (Object.keys(styles).length) applyPatch(file, { op: "setStyle", nodeId: m.nodeId, styles });
			return;
		}
		if (m.type === "pin-at" && m.selection) {
			const raw = m.selection as Record<string, unknown>;
			const nodeId = typeof raw.nodeId === "string" ? raw.nodeId : undefined;
			const parsed = parsedByFileRef.current.get(file);
			const parsedNode = nodeId ? parsed?.byId.get(nodeId) : undefined;
			const rect = typeof raw.rect === "object" && raw.rect ? (raw.rect as BoxRect) : undefined;
			const dynamic = Boolean(raw.dynamic || nodeId?.startsWith("dyn"));
			if (nodeId && rect) {
				selectOverlayRef.current = {
					file,
					nodeId,
					rect,
					label: typeof raw.label === "string" ? raw.label : String(raw.tag ?? "div"),
					dynamic,
				};
				schedulePaint();
			}
			const sel: DesignSelection = {
				file,
				nodeId,
				tag: String(raw.tag ?? "div"),
				id: typeof raw.id === "string" ? raw.id : undefined,
				classes: Array.isArray(raw.classes) ? raw.classes.map(String) : [],
				selector: String(raw.selector ?? "element"),
				lines: parsedNode ? { start: parsedNode.lineStart, end: parsedNode.lineEnd } : undefined,
				text: typeof raw.text === "string" ? raw.text : undefined,
				html: typeof raw.html === "string" ? raw.html : undefined,
				styles: typeof raw.styles === "object" && raw.styles ? (raw.styles as Record<string, string>) : undefined,
				rect,
				source: "canvas",
			};
			selectionRef.current = sel;
			void store.updateDesign(tab, { open: true, activeFile: file, selection: sel });
			setPendingPin({ file, x: Number(m.x ?? 0), y: Number(m.y ?? 0), selection: sel });
			setPinDraft("");
			return;
		}
		if (m.type === "pin-click") {
			setInspectorOpen(true);
			setInspectorTab("notes");
			return;
		}
		if (m.type === "context-action" && typeof m.nodeId === "string") {
			if (m.action === "delete") applyPatch(file, { op: "delete", nodeId: m.nodeId });
			else if (m.action === "duplicate") applyPatch(file, { op: "duplicate", nodeId: m.nodeId });
		}
	};

	// One-time bootstrap handshake per HTML iframe mount: binds a private MessageChannel port per frame.
	useEffect(() => {
		const onBootstrap = (e: MessageEvent) => {
			const m = e.data;
			if (!m || typeof m !== "object" || m.type !== "booted") return;
			let matchedFile: string | undefined;
			let matchedWin: Window | null = null;
			for (const [file, iframe] of iframeElsRef.current.entries()) {
				if (iframe.contentWindow && iframe.contentWindow === e.source) {
					matchedFile = file;
					matchedWin = iframe.contentWindow;
					break;
				}
			}
			if (!matchedFile || !matchedWin) return;
			const curKey = frameKeysRef.current[matchedFile] ?? 0;
			if (portBoundKeysRef.current.get(matchedFile) === curKey) return;
			portBoundKeysRef.current.set(matchedFile, curKey);
			const oldPort = portsRef.current.get(matchedFile);
			if (oldPort) {
				oldPort.onmessage = null;
				oldPort.close();
			}
			const channel = new MessageChannel();
			portsRef.current.set(matchedFile, channel.port1);
			const fileForPort = matchedFile;
			channel.port1.onmessage = (pe: MessageEvent) => {
				const pm = pe.data;
				if (!pm || typeof pm !== "object") return;
				if (pm.type === "port-ready") {
					setBootSeqs((cur) => ({ ...cur, [fileForPort]: (cur[fileForPort] ?? 0) + 1 }));
					return;
				}
				onFrameMessageRef.current(fileForPort, pm as Record<string, unknown>);
			};
			channel.port1.start();
			matchedWin.postMessage({ type: "init-port" }, "*", [channel.port2]);
		};
		window.addEventListener("message", onBootstrap);
		return () => {
			window.removeEventListener("message", onBootstrap);
			for (const port of portsRef.current.values()) {
				port.onmessage = null;
				port.close();
			}
			portsRef.current.clear();
		};
	}, []);

	// Attach non-passive wheel, WebKit gesture pinch, and mobile two-finger touch listeners directly to the canvas.
	useEffect(() => {
		if (!canvasEl) return;
		return attachPanZoomGestures(canvasEl, {
			onWheel: applyWheel,
			onZoom: (factor, focal) => zoomByFactor(factor, { x: focal.x, y: focal.y, space: "viewport" }),
			onPan: panBy,
		});
	}, [canvasEl, applyWheel, zoomByFactor, panBy]);

	// Space-pan + keyboard shortcuts (Delete, Duplicate, Escape).
	useEffect(() => {
		const isEditable = (t: EventTarget | null) => {
			if (!(t instanceof HTMLElement)) return false;
			const tag = t.tagName.toLowerCase();
			return tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable;
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (inlineEditing || isEditable(e.target)) return;
			if (e.code === "Space" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
				setSpaceHeld(true);
				return;
			}
			const insideDesign = canvasRef.current && (e.target === canvasRef.current || canvasRef.current.contains(e.target as Node));
			if (!insideDesign) return;
			const sel = selectionRef.current;
			if (e.key === "Escape" && sel) {
				clearSelection();
			} else if ((e.key === "Backspace" || e.key === "Delete") && sel?.nodeId && sel.nodeId !== IMAGE_NODE_ID && !sel.nodeId.startsWith("dyn")) {
				e.preventDefault();
				applyPatch(sel.file, { op: "delete", nodeId: sel.nodeId });
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && sel?.nodeId && sel.nodeId !== IMAGE_NODE_ID && !sel.nodeId.startsWith("dyn")) {
				e.preventDefault();
				applyPatch(sel.file, { op: "duplicate", nodeId: sel.nodeId });
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code === "Space") setSpaceHeld(false);
		};
		const onBlur = () => setSpaceHeld(false);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
		};
	}, [applyPatch, clearSelection, inlineEditing]);

	// Convert screen pointer coords to world coords & find which frame (if any) was hit.
	const hitTestCanvas = useCallback((clientX: number, clientY: number) => {
		const el = canvasRef.current;
		if (!el) return null;
		const rect = el.getBoundingClientRect();
		const c = cameraRef.current;
		const wx = (clientX - rect.left - c.x) / c.zoom;
		const wy = (clientY - rect.top - c.y) / c.zoom;
		const list = liveFramesRef.current;
		for (let i = list.length - 1; i >= 0; i--) {
			const f = list[i];
			if (wx >= f.x && wy >= f.y && wx <= f.x + f.width && wy <= f.y + f.height) {
				return { wx, wy, frame: f, lx: wx - f.x, ly: wy - f.y };
			}
		}
		return { wx, wy, frame: undefined, lx: 0, ly: 0 };
	}, []);

	// Canvas pointer interaction shield (pan, rAF hover, click-to-select/annotate, dblclick-to-edit).
	const pointerSessionRef = useRef<
		| {
				pointerId: number;
				kind: "pan" | "pick";
				startX: number;
				startY: number;
				lastX: number;
				lastY: number;
				moved: boolean;
		  }
		| undefined
	>(undefined);

	const onShieldPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		canvasRef.current?.focus({ preventScroll: true });
		const isMiddle = e.button === 1;
		const isSpaceDrag = e.button === 0 && spaceHeld;
		if (isMiddle || isSpaceDrag) {
			e.preventDefault();
			pointerSessionRef.current = { pointerId: e.pointerId, kind: "pan", startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: true };
			setDraggingPan(true);
			try {
				e.currentTarget.setPointerCapture(e.pointerId);
			} catch {}
			return;
		}
		if (e.button !== 0) return;
		const hit = hitTestCanvas(e.clientX, e.clientY);
		pointerSessionRef.current = {
			pointerId: e.pointerId,
			kind: hit?.frame ? "pick" : "pan",
			startX: e.clientX,
			startY: e.clientY,
			lastX: e.clientX,
			lastY: e.clientY,
			moved: false,
		};
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const onShieldPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const sess = pointerSessionRef.current;
		if (sess && sess.pointerId === e.pointerId) {
			const dx = e.clientX - sess.lastX;
			const dy = e.clientY - sess.lastY;
			sess.lastX = e.clientX;
			sess.lastY = e.clientY;
			if (!sess.moved && Math.hypot(e.clientX - sess.startX, e.clientY - sess.startY) >= 4) {
				sess.moved = true;
				if (sess.kind === "pan") setDraggingPan(true);
			}
			if (sess.kind === "pan" && sess.moved && (dx || dy)) panBy(dx, dy);
			return;
		}
		if (modeRef.current === "preview" || inlineEditing) return;
		const hit = hitTestCanvas(e.clientX, e.clientY);
		if (!hit || !hit.frame) {
			if (hoveredFrameRef.current) {
				sendToFrame(hoveredFrameRef.current, { type: "hover-clear" });
				hoveredFrameRef.current = undefined;
			}
			if (hoverOverlayRef.current) {
				hoverOverlayRef.current = null;
				schedulePaint();
			}
			pendingHoverRef.current = null;
			return;
		}
		const prevHov = hoveredFrameRef.current;
		if (prevHov && prevHov !== hit.frame.file) {
			sendToFrame(prevHov, { type: "hover-clear" });
		}
		hoveredFrameRef.current = hit.frame.file;
		if (hit.frame.kind === "image") {
			pendingHoverRef.current = null;
			hoverOverlayRef.current = {
				file: hit.frame.file,
				nodeId: IMAGE_NODE_ID,
				rect: { x: 0, y: 0, width: hit.frame.width, height: hit.frame.height },
				label: hit.frame.label || basenameOf(hit.frame.file),
			};
			schedulePaint();
			return;
		}
		pendingHoverRef.current = { file: hit.frame.file, x: hit.lx, y: hit.ly };
		if (hoverRafRef.current === undefined) {
			hoverRafRef.current = requestAnimationFrame(() => {
				hoverRafRef.current = undefined;
				const next = pendingHoverRef.current;
				if (next) sendToFrame(next.file, { type: "hover", x: next.x, y: next.y });
			});
		}
	};

	const onShieldPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		const sess = pointerSessionRef.current;
		if (!sess || sess.pointerId !== e.pointerId) return;
		pointerSessionRef.current = undefined;
		setDraggingPan(false);
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
		if (sess.moved) return;
		const hit = hitTestCanvas(e.clientX, e.clientY);
		if (!hit?.frame) {
			if (selectionRef.current || selectOverlayRef.current) clearSelection();
			return;
		}
		const f = hit.frame;
		if (f.kind === "image") {
			if (modeRef.current === "annotate") {
				const sel: DesignSelection = {
					file: f.file,
					nodeId: IMAGE_NODE_ID,
					tag: "img",
					classes: [],
					selector: f.file,
					rect: { x: 0, y: 0, width: f.width, height: f.height },
					source: "canvas",
				};
				selectImageFrame(f);
				setPendingPin({ file: f.file, x: Math.round(hit.lx), y: Math.round(hit.ly), selection: sel });
				setPinDraft("");
			} else {
				selectImageFrame(f);
			}
			return;
		}
		if (activeFileRef.current !== f.file) {
			void store.updateDesign(tab, { activeFile: f.file });
		}
		sendToFrame(f.file, { type: "pick", x: hit.lx, y: hit.ly, annotate: modeRef.current === "annotate" });
	};

	const onShieldPointerLeave = () => {
		pendingHoverRef.current = null;
		if (hoveredFrameRef.current) {
			sendToFrame(hoveredFrameRef.current, { type: "hover-clear" });
			hoveredFrameRef.current = undefined;
		}
		if (hoverOverlayRef.current) {
			hoverOverlayRef.current = null;
			schedulePaint();
		}
	};

	const onShieldDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (modeRef.current !== "select") return;
		const hit = hitTestCanvas(e.clientX, e.clientY);
		if (!hit?.frame || hit.frame.kind !== "html") return;
		sendToFrame(hit.frame.file, { type: "dblclick", x: hit.lx, y: hit.ly });
	};

	// Frame header drag-to-move on the infinite canvas.
	const frameDragRef = useRef<
		| {
				pointerId: number;
				file: string;
				startX: number;
				startY: number;
				origX: number;
				origY: number;
				moved: boolean;
		  }
		| undefined
	>(undefined);

	const onFrameHeaderPointerDown = (file: string) => (e: React.PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		if ((e.target as HTMLElement).closest("button")) return;
		const frame = liveFramesRef.current.find((f) => f.file === file);
		if (!frame) return;
		e.preventDefault();
		e.stopPropagation();
		frameDragActiveRef.current = true;
		frameDragRef.current = {
			pointerId: e.pointerId,
			file,
			startX: e.clientX,
			startY: e.clientY,
			origX: frame.x,
			origY: frame.y,
			moved: false,
		};
		if (activeFileRef.current !== file) {
			void store.updateDesign(tab, { activeFile: file });
		}
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const onFrameHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = frameDragRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		e.stopPropagation();
		const z = cameraRef.current.zoom || 1;
		const dx = (e.clientX - d.startX) / z;
		const dy = (e.clientY - d.startY) / z;
		if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) >= 3) {
			d.moved = true;
		}
		if (!d.moved) return;
		const frame = liveFramesRef.current.find((f) => f.file === d.file);
		if (!frame) return;
		frame.x = Math.round(d.origX + dx);
		frame.y = Math.round(d.origY + dy);
		schedulePaint();
	};

	const onFrameHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = frameDragRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		e.stopPropagation();
		frameDragRef.current = undefined;
		frameDragActiveRef.current = false;
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
		if (d.moved) {
			void persistFrames(liveFramesRef.current.map((f) => ({ ...f })));
		} else {
			const frame = liveFramesRef.current.find((f) => f.file === d.file);
			if (frame?.kind === "image") selectImageFrame(frame);
		}
	};

	// Crisp 1× screen-space 8-handle resize (works for BOTH HTML elements and image frames).
	const resizeDragRef = useRef<
		| {
				pointerId: number;
				file: string;
				dir: ResizeDir;
				nodeId: string;
				startX: number;
				startY: number;
				startW: number;
				startH: number;
				origFrameX: number;
				origFrameY: number;
				positioned: boolean;
				startLeft: number;
				startTop: number;
				lastW?: string;
				lastH?: string;
				lastLeft?: string;
				lastTop?: string;
				moved?: boolean;
		  }
		| undefined
	>(undefined);

	const onHandlePointerDown = (dir: ResizeDir) => (e: React.PointerEvent<HTMLDivElement>) => {
		const sel = selectOverlayRef.current;
		if (!sel || sel.dynamic || sel.nodeId.startsWith("dyn") || modeRef.current !== "select") return;
		e.preventDefault();
		e.stopPropagation();
		const frame = liveFramesRef.current.find((f) => f.file === sel.file);
		const pos = selectionRef.current?.styles?.position;
		const positioned = pos === "absolute" || pos === "fixed" || pos === "relative";
		const startLeft = Number.parseFloat(selectionRef.current?.styles?.left ?? "") || 0;
		const startTop = Number.parseFloat(selectionRef.current?.styles?.top ?? "") || 0;
		if (sel.nodeId === IMAGE_NODE_ID) frameDragActiveRef.current = true;
		resizeDragRef.current = {
			pointerId: e.pointerId,
			file: sel.file,
			dir,
			nodeId: sel.nodeId,
			startX: e.clientX,
			startY: e.clientY,
			startW: sel.rect.width,
			startH: sel.rect.height,
			origFrameX: frame?.x ?? 0,
			origFrameY: frame?.y ?? 0,
			positioned,
			startLeft,
			startTop,
		};
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const r = resizeDragRef.current;
		if (!r || r.pointerId !== e.pointerId) return;
		e.stopPropagation();
		const z = cameraRef.current.zoom || 1;
		const dx = (e.clientX - r.startX) / z;
		const dy = (e.clientY - r.startY) / z;
		const hasE = r.dir === "e" || r.dir === "ne" || r.dir === "se";
		const hasW = r.dir === "w" || r.dir === "nw" || r.dir === "sw";
		const hasS = r.dir === "s" || r.dir === "se" || r.dir === "sw";
		const hasN = r.dir === "n" || r.dir === "ne" || r.dir === "nw";

		if (r.nodeId === IMAGE_NODE_ID) {
			const frame = liveFramesRef.current.find((f) => f.file === r.file);
			if (!frame) return;
			r.moved = true;
			let nextW = r.startW;
			let nextH = r.startH;
			let nextX = r.origFrameX;
			let nextY = r.origFrameY;
			if (hasE) nextW = Math.max(40, Math.round(r.startW + dx));
			else if (hasW) {
				nextW = Math.max(40, Math.round(r.startW - dx));
				nextX = Math.round(r.origFrameX + (r.startW - nextW));
			}
			if (hasS) nextH = Math.max(40, Math.round(r.startH + dy));
			else if (hasN) {
				nextH = Math.max(40, Math.round(r.startH - dy));
				nextY = Math.round(r.origFrameY + (r.startH - nextH));
			}
			frame.x = nextX;
			frame.y = nextY;
			frame.width = nextW;
			frame.height = nextH;
			selectOverlayRef.current = {
				file: frame.file,
				nodeId: IMAGE_NODE_ID,
				rect: { x: 0, y: 0, width: nextW, height: nextH },
				label: `${frame.label || basenameOf(frame.file)} · ${nextW}×${nextH}`,
			};
			schedulePaint();
			return;
		}

		let width: string | undefined;
		let height: string | undefined;
		let left: string | undefined;
		let top: string | undefined;
		if (hasE) {
			width = `${Math.max(16, Math.round(r.startW + dx))}px`;
		} else if (hasW) {
			const nextW = Math.max(16, Math.round(r.startW - dx));
			width = `${nextW}px`;
			if (r.positioned) left = `${Math.round(r.startLeft + (r.startW - nextW))}px`;
		}
		if (hasS) {
			height = `${Math.max(16, Math.round(r.startH + dy))}px`;
		} else if (hasN) {
			const nextH = Math.max(16, Math.round(r.startH - dy));
			height = `${nextH}px`;
			if (r.positioned) top = `${Math.round(r.startTop + (r.startH - nextH))}px`;
		}
		r.lastW = width;
		r.lastH = height;
		r.lastLeft = left;
		r.lastTop = top;
		sendToFrame(r.file, { type: "resize-preview", nodeId: r.nodeId, width, height, left, top });
	};

	const onHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		const r = resizeDragRef.current;
		if (!r || r.pointerId !== e.pointerId) return;
		e.stopPropagation();
		resizeDragRef.current = undefined;
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
		if (r.nodeId === IMAGE_NODE_ID) {
			frameDragActiveRef.current = false;
			if (r.moved) {
				void persistFrames(liveFramesRef.current.map((f) => ({ ...f })));
			}
			return;
		}
		if (r.lastW !== undefined || r.lastH !== undefined || r.lastLeft !== undefined || r.lastTop !== undefined) {
			sendToFrame(r.file, { type: "resize-commit", nodeId: r.nodeId, width: r.lastW, height: r.lastH, left: r.lastLeft, top: r.lastTop });
		}
	};

	// Workspace & Frame CRUD actions.
	const createNewWorkspace = async (chosenPreset: DesignPreset = "flyer-a4") => {
		const label =
			chosenPreset === "flyer-a4" || chosenPreset === "flyer-letter"
				? "Untitled Flyer"
				: chosenPreset === "slide"
					? "Untitled Slide"
					: chosenPreset === "square" || chosenPreset === "story"
						? "Untitled Post"
						: "Untitled Design";
		try {
			const res = await api.createDesignWorkspace(tab.agent, { name: label, preset: chosenPreset });
			await refreshWorkspaces();
			await store.openDesign(tab, res.workspace.slug, res.workspace.frames[0]?.file);
			store.flash(`Created "${res.workspace.name}"`, "good", 2000);
		} catch (e) {
			store.flash(`Could not create design: ${errText(e)}`, "bad");
		}
	};

	const addFrameToWorkspace = async (chosenPreset: DesignPreset) => {
		if (!workspace) return createNewWorkspace(chosenPreset);
		try {
			const res = await api.createDesignFrame(tab.agent, { workspace: workspace.slug, preset: chosenPreset });
			setWorkspace(res.workspace);
			await loadWorkspace(workspace.slug, false);
			await store.updateDesign(tab, { open: true, activeFile: res.frame.file, files: res.workspace.frames.map((f) => f.file) });
			await refreshWorkspaces();
			store.flash(`Added ${res.frame.file}`, "good", 1800);
		} catch (e) {
			store.flash(`Could not add frame: ${errText(e)}`, "bad");
		}
	};

	const importLocalFiles = async (files: FileList | File[], target: "current" | "new") => {
		const accepted = [...files].filter(
			(f) => isDesignHtmlFile(f.name) || isDesignImageFile(f.name) || f.type === "text/html" || f.type.startsWith("image/"),
		);
		if (!accepted.length) {
			store.flash("Pick an HTML file or image (PNG, JPG, WebP, SVG, GIF) to load into Design.", "warn", 3200);
			return;
		}
		try {
			let targetWorkspace = target === "current" ? workspaceRef.current?.slug : undefined;
			let lastWorkspace: DesignWorkspaceInfo | undefined;
			let firstFrame: DesignFrameLayout | undefined;
			for (const file of accepted) {
				const isImg = isDesignImageFile(file.name) || (!isDesignHtmlFile(file.name) && file.type.startsWith("image/"));
				const data = isImg ? arrayBufferToBase64(await file.arrayBuffer()) : await file.text();
				const res = await api.importDesignFile(tab.agent, {
					...(targetWorkspace ? { workspace: targetWorkspace } : {}),
					name: file.name,
					data,
					encoding: isImg ? "base64" : "utf8",
				});
				targetWorkspace = res.workspace.slug;
				lastWorkspace = res.workspace;
				if (!firstFrame) firstFrame = res.frame;
			}
			if (lastWorkspace) {
				await refreshWorkspaces();
				setWorkspace(lastWorkspace);
				await store.openDesign(tab, lastWorkspace.slug, firstFrame?.file ?? lastWorkspace.frames[0]?.file);
				await loadWorkspace(lastWorkspace.slug, false);
				store.flash(
					accepted.length === 1 ? `Loaded ${firstFrame?.file ?? accepted[0].name}` : `Loaded ${accepted.length} files`,
					"good",
					2200,
				);
			}
		} catch (e) {
			store.flash(`Could not load file: ${errText(e)}`, "bad", 5000);
		}
	};

	const openFolderIntoDesign = async () => {
		const chosen = await store.chooseFolder("Choose a folder to load into Design");
		if (!chosen) return;
		try {
			const res = await api.importDesignFolder(tab.agent, chosen);
			await refreshWorkspaces();
			await store.openDesign(tab, res.workspace.slug, res.workspace.frames[0]?.file);
			store.flash(`Loaded "${res.workspace.name}" into Design`, "good", 2400);
		} catch (e) {
			store.flash(errText(e), "bad", 6000);
		}
	};

	const renameCurrentWorkspace = async () => {
		if (!workspace) return;
		const typed = await store.pick({
			title: `Rename "${workspace.name}"`,
			items: [],
			free: true,
			placeholder: "Workspace name",
			initial: workspace.name,
			selected: workspace.name.length,
		});
		if (!typed?.trim() || typed.trim() === workspace.name) return;
		try {
			const res = await api.renameDesignWorkspace(tab.agent, workspace.slug, typed.trim());
			setWorkspace(res.workspace);
			await refreshWorkspaces();
			store.flash(`Renamed workspace to "${res.workspace.name}"`, "good", 2000);
		} catch (e) {
			store.flash(`Could not rename workspace: ${errText(e)}`, "bad");
		}
	};

	const confirmDeleteWorkspace = async () => {
		if (!workspace) return;
		const slug = workspace.slug;
		const name = workspace.name;
		try {
			await api.deleteDesignWorkspace(tab.agent, slug);
			selectOverlayRef.current = null;
			hoverOverlayRef.current = null;
			setWorkspace(undefined);
			setBundles({});
			await store.updateDesign(tab, { open: true, workspace: null, activeFile: null, files: [], selection: null, pins: [] });
			await refreshWorkspaces();
			store.flash(`Deleted "${name}"`, "good", 2200);
		} catch (e) {
			store.flash(`Could not delete workspace: ${errText(e)}`, "bad");
		}
	};

	const renameFrame = async (file: string) => {
		if (!workspace) return;
		const dot = file.lastIndexOf(".");
		const typed = await store.pick({
			title: `Rename ${file}`,
			items: [],
			free: true,
			placeholder: "New file name",
			initial: file,
			selected: dot > 0 ? dot : file.length,
		});
		if (!typed?.trim() || typed.trim() === file) return;
		try {
			const res = await api.renameDesignFrame(tab.agent, workspace.slug, file, typed.trim());
			const nextPins = tab.design.pins.map((p) => (p.file === file ? { ...p, file: res.file } : p));
			setWorkspace(res.workspace);
			await store.updateDesign(tab, {
				open: true,
				activeFile: activeFile === file ? res.file : activeFile,
				files: res.workspace.frames.map((f) => f.file),
				pins: nextPins,
				selection: selection?.file === file ? null : selection,
			});
			await loadWorkspace(workspace.slug, false);
			store.flash(`Renamed to ${res.file}`, "good", 1800);
		} catch (e) {
			store.flash(`Could not rename frame: ${errText(e)}`, "bad");
		}
	};

	const duplicateFrame = async (file: string) => {
		if (!workspace) return;
		try {
			const res = await api.duplicateDesignFrame(tab.agent, workspace.slug, file);
			setWorkspace(res.workspace);
			await store.updateDesign(tab, { open: true, activeFile: res.frame.file, files: res.workspace.frames.map((f) => f.file) });
			await loadWorkspace(workspace.slug, false);
			await refreshWorkspaces();
			store.flash(`Duplicated as ${res.frame.file}`, "good", 1800);
		} catch (e) {
			store.flash(`Could not duplicate frame: ${errText(e)}`, "bad");
		}
	};

	const confirmDeleteFrame = async (file: string) => {
		if (!workspace) return;
		try {
			const res = await api.deleteDesignFrame(tab.agent, workspace.slug, file);
			if (selectionRef.current?.file === file) {
				selectOverlayRef.current = null;
				selectionRef.current = undefined;
			}
			const nextPins = tab.design.pins.filter((p) => p.file !== file);
			setWorkspace(res.workspace);
			await store.updateDesign(tab, {
				open: true,
				activeFile: activeFile === file ? (res.workspace.frames[0]?.file ?? null) : activeFile,
				files: res.workspace.frames.map((f) => f.file),
				pins: nextPins,
				selection: selection?.file === file ? null : selection,
			});
			await loadWorkspace(workspace.slug, false);
			await refreshWorkspaces();
			store.flash(`Deleted ${file}`, "good", 1800);
		} catch (e) {
			store.flash(`Could not delete frame: ${errText(e)}`, "bad");
		}
	};

	const exportFrameHtml = async (file: string) => {
		if (!workspace) return;
		try {
			const res = await api.designExport(tab.agent, workspace.slug, file);
			const blob = new Blob([res.html], { type: "text/html; charset=utf-8" });
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = res.name;
			a.click();
			URL.revokeObjectURL(url);
			store.flash(`Exported ${res.name}`, "good", 2000);
		} catch (e) {
			store.flash(`Export failed: ${errText(e)}`, "bad");
		}
	};

	const exportFrameFile = async (file: string, format: "pdf" | "png", scale?: number) => {
		if (!workspace || exporting) return;
		const frame = frameMap.get(file);
		const stem = basenameOf(file).replace(/\.html?$/i, "") || "design";
		const suggestedName = `${stem}.${format}`;
		const body = {
			workspace: workspace.slug,
			file,
			format,
			...(frame ? { width: Math.round(frame.width), height: Math.round(frame.height) } : {}),
			...(scale ? { scale } : {}),
		};
		setExporting(format.toUpperCase());
		try {
			if (typeof bridge.download === "function") {
				const saved = await bridge.download(`/agents/${encodeURIComponent(tab.agent)}/design/export`, body, suggestedName);
				if (!saved) return;
				const label = saved.split(/[/\\]/).pop() || suggestedName;
				store.flash(`Exported ${label}`, "good", 2400);
				return;
			}
			const res = await api.designExportFile(tab.agent, body);
			const raw = atob(res.base64);
			const bytes = new Uint8Array(raw.length);
			for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
			const blob = new Blob([bytes], { type: res.mime || (format === "pdf" ? "application/pdf" : "image/png") });
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = suggestedName;
			a.click();
			URL.revokeObjectURL(url);
			store.flash(`Exported ${suggestedName}`, "good", 2400);
		} catch (e) {
			store.flash(`Export failed: ${errText(e)}`, "bad", 6000);
		} finally {
			setExporting(undefined);
		}
	};

	const updateFrameMeta = (file: string, patch: Partial<DesignFrameLayout>) => {
		if (!workspace) return;
		const next = workspace.frames.map((f) => (f.file === file ? { ...f, ...patch } : f));
		void persistFrames(next);
	};

	const applyFramePreset = (file: string, chosenPreset: DesignPreset) => {
		const p = DESIGN_PRESETS.find((x) => x.id === chosenPreset);
		if (!p || !workspace) return;
		updateFrameMeta(file, {
			preset: chosenPreset,
			...(p.width ? { width: p.width } : {}),
			...(p.height ? { height: p.height } : {}),
		});
	};

	// Pins & quick notes.
	const savePendingPin = async (sendNow = false) => {
		if (!pendingPin || !pinDraft.trim()) return;
		const s = pendingPin.selection;
		const note = pinDraft.trim();
		setPendingPin(undefined);
		setPinDraft("");
		await store.addDesignPin(tab, {
			file: s.file,
			nodeId: s.nodeId === IMAGE_NODE_ID ? undefined : s.nodeId,
			tag: s.tag,
			selector: s.selector,
			lines: s.lines,
			text: s.text,
			html: s.html,
			styles: s.styles,
			note,
			x: pendingPin.x,
			y: pendingPin.y,
			rect: s.rect,
			source: "canvas",
		});
		if (sendNow) {
			await store.submit(tab, "Apply the pinned design annotations.");
		}
	};

	const addQuickNoteForSelection = async (sendNow = false) => {
		if (!selection || !quickNote.trim()) return;
		const note = quickNote.trim();
		setQuickNote("");
		await store.addDesignPin(tab, {
			file: selection.file,
			nodeId: selection.nodeId === IMAGE_NODE_ID ? undefined : selection.nodeId,
			tag: selection.tag,
			selector: selection.selector,
			lines: selection.lines,
			text: selection.text,
			html: selection.html,
			styles: selection.styles,
			note,
			x: selection.rect ? Math.round(selection.rect.x + selection.rect.width / 2) : 24,
			y: selection.rect ? Math.round(selection.rect.y + 24) : 24,
			rect: selection.rect,
			source: "canvas",
		});
		if (sendNow) {
			await store.submit(tab, "Apply the design feedback on the pointed-out element.");
		}
	};

	const selectLayerNode = (node: HtmlNode) => {
		if (!activeFile || !activeParsed) return;
		sendToFrame(activeFile, { type: "select", nodeId: node.nodeId, scroll: true });
		const sel: DesignSelection = {
			file: activeFile,
			nodeId: node.nodeId,
			tag: node.tag,
			id: node.attrs.find((a) => a.name === "id")?.value,
			classes: (node.attrs.find((a) => a.name === "class")?.value ?? "").split(/\s+/).filter(Boolean),
			selector: selectorOf(node, activeParsed.byId),
			lines: { start: node.lineStart, end: node.lineEnd },
			text: node.textPreview,
			source: "canvas",
		};
		selectionRef.current = sel;
		void store.updateDesign(tab, { open: true, activeFile, selection: sel });
	};

	// Selected element details (HTML element vs image frame).
	const isImageSelection = selection?.nodeId === IMAGE_NODE_ID;
	const selectedParsed = selection ? parsedByFile.get(selection.file) : undefined;
	const selectedNode = selection?.nodeId && !isImageSelection ? selectedParsed?.byId.get(selection.nodeId) : undefined;
	const selectedDynamic = Boolean(!isImageSelection && selection?.nodeId && (selection.nodeId.startsWith("dyn") || !selectedNode));
	const selectedIdAttr = selectedNode?.attrs.find((a) => a.name === "id")?.value ?? selection?.id ?? "";
	const selectedClass = selectedNode?.attrs.find((a) => a.name === "class")?.value ?? selection?.classes.join(" ") ?? "";
	const selectedSrc = selectedNode?.attrs.find((a) => a.name === "src")?.value ?? selection?.attrs?.src ?? "";
	const selectedAlt = selectedNode?.attrs.find((a) => a.name === "alt")?.value ?? selection?.attrs?.alt ?? "";
	const selectedHref = selectedNode?.attrs.find((a) => a.name === "href")?.value ?? selection?.attrs?.href ?? "";
	const selectedTarget = selectedNode?.attrs.find((a) => a.name === "target")?.value ?? selection?.attrs?.target ?? "";
	const selectedPlaceholder = selectedNode?.attrs.find((a) => a.name === "placeholder")?.value ?? selection?.attrs?.placeholder ?? "";
	const selectedType = selectedNode?.attrs.find((a) => a.name === "type")?.value ?? selection?.attrs?.type ?? "";
	const selectedInlineStyleRaw = selectedNode?.attrs.find((a) => a.name === "style")?.value ?? selection?.attrs?.style ?? "";
	const inlineStyleEntries = useMemo(() => parseInlineStyle(selectedInlineStyleRaw), [selectedInlineStyleRaw]);

	const liveStyle = (prop: string, value: string) => {
		if (!selection?.nodeId || isImageSelection || selectedDynamic) return;
		sendToFrame(selection.file, { type: "live-style", nodeId: selection.nodeId, styles: { [prop]: value } });
	};

	const commitStyles = (styles: Record<string, string | null>) => {
		if (!selection?.nodeId || isImageSelection || selectedDynamic) return;
		applyPatch(selection.file, { op: "setStyle", nodeId: selection.nodeId, styles });
	};

	const filteredWorkspaces = useMemo(() => {
		const q = pickerQuery.trim().toLowerCase();
		if (!q) return workspaces;
		return workspaces.filter((w) => w.name.toLowerCase().includes(q) || w.slug.toLowerCase().includes(q));
	}, [workspaces, pickerQuery]);

	const triggerFilePicker = (target: "current" | "new") => {
		fileInputTargetRef.current = target;
		fileInputRef.current?.click();
	};

	const acceptAttr = `.html,.htm,text/html,${DESIGN_IMAGE_RE.source ? "image/*" : "image/*"}`;

	return (
		<div
			ref={setPanelEl}
			data-slot="design-panel"
			className="@container relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
			onDragOver={(e) => {
				if (e.dataTransfer.types.includes("Files")) {
					e.preventDefault();
					e.dataTransfer.dropEffect = "copy";
					if (!droppingFile) setDroppingFile(true);
				}
			}}
			onDragLeave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDroppingFile(false);
			}}
			onDrop={(e) => {
				e.preventDefault();
				setDroppingFile(false);
				if (e.dataTransfer.files?.length) {
					void importLocalFiles(e.dataTransfer.files, workspace ? "current" : "new");
				}
			}}
		>
			<input
				ref={fileInputRef}
				type="file"
				accept={acceptAttr}
				multiple
				className="hidden"
				onChange={(e) => {
					const picked = e.target.files;
					if (picked?.length) void importLocalFiles(picked, fileInputTargetRef.current);
					e.target.value = "";
				}}
			/>

			{droppingFile ? (
				<div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-background/80 backdrop-blur-xs">
					<div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-primary bg-card px-8 py-6 text-center shadow-lg">
						<UploadIcon className="size-6 text-primary" />
						<p className="text-sm font-medium">Drop HTML or image files</p>
						<p className="text-xs text-muted-foreground">
							{workspace ? `Adds to "${workspace.name}"` : `Copies into ${tab.agent}'s designs`}
						</p>
					</div>
				</div>
			) : null}

			{/* Single clean toolbar row: Workspace picker, + actions, workspace menu, tool modes, zoom, undo/redo, inspector */}
			<div data-slot="design-toolbar" className="flex flex-none flex-wrap items-center gap-1.5 border-b border-line-soft bg-background px-2.5 py-1.5">
				{/* Searchable Workspace Switcher */}
				<Popover
					open={pickerOpen}
					onOpenChange={(open) => {
						setPickerOpen(open);
						if (open) setPickerQuery("");
					}}
				>
					<PopoverTrigger
						render={
							<Button
								variant="outline"
								size="xs"
								data-slot="design-workspace-picker"
								className="h-7 max-w-52 justify-between gap-1.5 px-2 font-medium"
							/>
						}
					>
						<span className="truncate">{workspace ? workspace.name : "Workspaces"}</span>
						{workspace ? (
							<Badge variant="secondary" className="px-1 py-0 font-mono text-[10px]">{workspace.frames.length}</Badge>
						) : null}
						<ChevronDownIcon className="size-3.5 shrink-0 opacity-60" />
					</PopoverTrigger>
					<PopoverContent align="start" className="w-72 p-2">
						<div className="relative">
							<SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
							<Input
								autoFocus
								data-slot="design-workspace-search"
								value={pickerQuery}
								onChange={(e) => setPickerQuery(e.target.value)}
								placeholder="Search workspaces…"
								className="h-7 pl-8 text-xs"
							/>
						</div>
						<ScrollArea className="max-h-60">
							<div className="flex flex-col gap-0.5 py-1">
								{filteredWorkspaces.length ? (
									filteredWorkspaces.map((w) => {
										const isCurrent = w.slug === workspace?.slug;
										return (
											<button
												key={w.slug}
												type="button"
												data-workspace-item={w.slug}
												onClick={() => {
													setPickerOpen(false);
													void store.openDesign(tab, w.slug, w.frames[0]?.file);
												}}
												className={cn(
													"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent",
													isCurrent && "bg-accent/70 font-medium",
												)}
											>
												<span className="min-w-0 flex-1 truncate">{w.name}</span>
												<span className="shrink-0 font-mono text-[10px] text-muted-foreground">
													{w.frames.length === 1 ? "1 frame" : `${w.frames.length} frames`}
												</span>
												{isCurrent ? <CheckIcon className="size-3.5 shrink-0 text-primary" /> : null}
											</button>
										);
									})
								) : (
									<p className="px-2 py-4 text-center text-xs text-muted-foreground">
										{workspaces.length ? "No matching workspaces." : "No saved workspaces yet."}
									</p>
								)}
							</div>
						</ScrollArea>
						<Separator />
						<div className="flex items-center gap-1 pt-0.5">
							<Button
								size="xs"
								variant="ghost"
								className="flex-1 justify-start"
								onClick={() => {
									setPickerOpen(false);
									void createNewWorkspace("flyer-a4");
								}}
							>
								<PlusIcon data-icon="inline-start" />
								New design
							</Button>
							{workspace ? (
								<Button
									size="xs"
									variant="ghost"
									onClick={() => {
										setPickerOpen(false);
										void store.updateDesign(tab, { workspace: null, activeFile: null, files: [], selection: null });
									}}
								>
									Close
								</Button>
							) : null}
						</div>
					</PopoverContent>
				</Popover>

				{/* + Add / Load Menu */}
				<DropdownMenu>
					<DropdownMenuTrigger
						render={<Button variant="ghost" size="icon-xs" data-action="design-add" aria-label="New design, load file, or open folder" />}
					>
						<PlusIcon />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="w-fit min-w-60 max-w-80">
						{workspace ? (
							<>
								<DropdownMenuGroup>
									<DropdownMenuLabel className="truncate">Add to {workspace.name}</DropdownMenuLabel>
									<DropdownMenuItem className="whitespace-nowrap" onClick={() => void addFrameToWorkspace("flyer-a4")}>
										<FilePlus2Icon />
										Add A4 Flyer
									</DropdownMenuItem>
									<DropdownMenuItem className="whitespace-nowrap" onClick={() => void addFrameToWorkspace("desktop")}>
										<FilePlus2Icon />
										Add Webpage
									</DropdownMenuItem>
									<DropdownMenuItem className="whitespace-nowrap" onClick={() => void addFrameToWorkspace("slide")}>
										<FilePlus2Icon />
										Add Slide (16:9)
									</DropdownMenuItem>
									<DropdownMenuItem className="whitespace-nowrap" onClick={() => void addFrameToWorkspace("square")}>
										<FilePlus2Icon />
										Add Social Post
									</DropdownMenuItem>
									<DropdownMenuItem className="whitespace-nowrap" onClick={() => triggerFilePicker("current")}>
										<UploadIcon />
										Load file (HTML or image)…
									</DropdownMenuItem>
								</DropdownMenuGroup>
								<DropdownMenuSeparator />
							</>
						) : null}
						<DropdownMenuGroup>
							<DropdownMenuLabel>{workspace ? "New workspace" : "Create or load"}</DropdownMenuLabel>
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => void createNewWorkspace("flyer-a4")}>
								<FilePlus2Icon />
								New design (A4 Flyer)
							</DropdownMenuItem>
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => void createNewWorkspace("desktop")}>
								<FilePlus2Icon />
								New design (Webpage)
							</DropdownMenuItem>
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => void createNewWorkspace("slide")}>
								<FilePlus2Icon />
								New design (Slide 16:9)
							</DropdownMenuItem>
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => void createNewWorkspace("square")}>
								<FilePlus2Icon />
								New design (Social Post)
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => triggerFilePicker("new")}>
								<UploadIcon />
								{workspace ? "Load file as new workspace…" : "Load file (HTML or image)…"}
							</DropdownMenuItem>
							<DropdownMenuItem className="whitespace-nowrap" onClick={() => void openFolderIntoDesign()}>
								<FolderOpenIcon />
								Open folder…
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>

				{/* Workspace actions menu */}
				{workspace ? (
					<DropdownMenu>
						<DropdownMenuTrigger
							render={<Button variant="ghost" size="icon-xs" data-action="design-workspace-menu" aria-label="Workspace actions" />}
						>
							<EllipsisIcon />
						</DropdownMenuTrigger>
						<DropdownMenuContent align="start" className="w-fit min-w-52">
							<DropdownMenuGroup>
								<DropdownMenuItem className="whitespace-nowrap" onClick={() => void renameCurrentWorkspace()}>
									<PencilIcon />
									Rename workspace…
								</DropdownMenuItem>
								<DropdownMenuItem className="whitespace-nowrap" onClick={() => void loadWorkspace(workspace.slug, false)}>
									<RotateCwIcon />
									Refresh
								</DropdownMenuItem>
								<DropdownMenuItem className="whitespace-nowrap" onClick={fitAllFrames}>
									<Maximize2Icon />
									Fit all frames
								</DropdownMenuItem>
							</DropdownMenuGroup>
							<DropdownMenuSeparator />
							<DropdownMenuGroup>
								<DropdownMenuItem variant="destructive" className="whitespace-nowrap" onClick={() => setDeletingWorkspace(true)}>
									<Trash2Icon />
									Delete workspace…
								</DropdownMenuItem>
							</DropdownMenuGroup>
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}

				{workspace ? (
					<>
						<Separator orientation="vertical" className="mx-0.5 h-4" />

						{/* Tool Mode (uses the same segmented Tabs active state as LensBar) */}
						<Tabs
							data-slot="design-mode"
							data-mode={mode}
							value={mode}
							onValueChange={(v) => setMode(v as ToolMode)}
						>
							<TabsList aria-label="Canvas mode" className="h-7">
								<HoverTooltip>
									<TooltipTrigger render={<TabsTrigger value="select" aria-label="Select & Edit" className="min-w-7 px-1.5 [&_svg:not([class*='size-'])]:size-3.5" />}>
										<MousePointer2Icon />
									</TooltipTrigger>
									<TooltipContent>Select & edit — click elements to style, double-click text</TooltipContent>
								</HoverTooltip>
								<HoverTooltip>
									<TooltipTrigger render={<TabsTrigger value="annotate" aria-label="Annotate" className="min-w-7 px-1.5 [&_svg:not([class*='size-'])]:size-3.5" />}>
										<MessageSquarePlusIcon />
									</TooltipTrigger>
									<TooltipContent>Annotate — click anywhere to pin feedback for the agent</TooltipContent>
								</HoverTooltip>
								<HoverTooltip>
									<TooltipTrigger render={<TabsTrigger value="preview" aria-label="Interactive Preview" className="min-w-7 px-1.5 [&_svg:not([class*='size-'])]:size-3.5" />}>
										<EyeIcon />
									</TooltipTrigger>
									<TooltipContent>Interactive preview — interact with the page (hides overlays & pins)</TooltipContent>
								</HoverTooltip>
							</TabsList>
						</Tabs>

						{/* Zoom Controls */}
						<ButtonGroup>
							<Button variant="ghost" size="icon-xs" aria-label="Zoom out" onClick={() => zoomToCenter(cameraRef.current.zoom - 0.1)}>
								<ZoomOutIcon />
							</Button>
							<Button
								ref={zoomReadoutRef}
								variant="ghost"
								size="xs"
								className="min-w-11 px-1.5 font-mono text-xs"
								title="Fit all frames"
								onClick={fitAllFrames}
							>
								100%
							</Button>
							<Button variant="ghost" size="icon-xs" aria-label="Zoom in" onClick={() => zoomToCenter(cameraRef.current.zoom + 0.1)}>
								<ZoomInIcon />
							</Button>
						</ButtonGroup>

						{/* Undo / Redo for focused HTML frame */}
						<ButtonGroup>
							<HoverTooltip>
								<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Undo" disabled={!activeHistory?.past.length} onClick={undo} />}><Undo2Icon /></TooltipTrigger>
								<TooltipContent>Undo edit</TooltipContent>
							</HoverTooltip>
							<HoverTooltip>
								<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Redo" disabled={!activeHistory?.future.length} onClick={redo} />}><Redo2Icon /></TooltipTrigger>
								<TooltipContent>Redo edit</TooltipContent>
							</HoverTooltip>
						</ButtonGroup>

						<span className="flex-1" />

						{saving ? <Badge variant="secondary" className="text-[11px]">Saving…</Badge> : null}
						{exporting ? <Badge variant="secondary" className="text-[11px]">Exporting {exporting}…</Badge> : null}

						{workspacePins.length ? (
							<Button
								variant="secondary"
								size="xs"
								onClick={() => {
									setInspectorOpen(true);
									setInspectorTab("notes");
								}}
							>
								<MessageSquarePlusIcon data-icon="inline-start" />
								{workspacePins.length} {workspacePins.length === 1 ? "pin" : "pins"}
							</Button>
						) : null}

						{activeFrame?.kind === "html" ? (
							<DropdownMenu>
								<DropdownMenuTrigger
									render={
										<Button
											variant="ghost"
											size="icon-xs"
											data-action="design-export"
											title={`Export ${activeFrame.label || activeFrame.file} (PDF, PNG, HTML)`}
											aria-label={`Export ${activeFrame.label || activeFrame.file}`}
											disabled={Boolean(exporting)}
										/>
									}
								>
									{exporting ? <Spinner /> : <DownloadIcon />}
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" className="w-fit min-w-52">
									<DropdownMenuGroup>
										<DropdownMenuLabel className="truncate">Export {activeFrame.label || activeFrame.file}</DropdownMenuLabel>
										<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(activeFrame.file, "pdf")}>
											<FileTextIcon />
											Export PDF
										</DropdownMenuItem>
										<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(activeFrame.file, "png", 2)}>
											<ImageIcon />
											Export PNG (2×)
										</DropdownMenuItem>
										<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(activeFrame.file, "png", 1)}>
											<ImageIcon />
											Export PNG (1×)
										</DropdownMenuItem>
										<DropdownMenuItem className="whitespace-nowrap" onClick={() => void exportFrameHtml(activeFrame.file)}>
											<DownloadIcon />
											Export standalone HTML
										</DropdownMenuItem>
									</DropdownMenuGroup>
								</DropdownMenuContent>
							</DropdownMenu>
						) : null}

						<HoverTooltip>
							<TooltipTrigger
								render={
									<Button
										variant={inspectorOpen ? "secondary" : "ghost"}
										size="icon-xs"
										aria-label="Toggle Inspector"
										onClick={() => setInspectorOpen((o) => !o)}
									/>
								}
							>
								<PanelRightIcon />
							</TooltipTrigger>
							<TooltipContent>{inspectorOpen ? "Hide Inspector" : "Show Inspector"}</TooltipContent>
						</HoverTooltip>
					</>
				) : null}
			</div>

			{/* Main Area: Multi-Frame Canvas + Resizable Inspector (right when wide, below when narrow) */}
			<ResizablePanelGroup
				orientation={inspectorWide ? "horizontal" : "vertical"}
				className="min-h-0 flex-1 [&:has([data-separator=active])_iframe]:pointer-events-none"
				onLayoutChanged={(layout, meta) => meta.isUserInteraction && keepInspectorSize(layout)}
			>
				<ResizablePanel id="design-canvas-panel" minSize={160} className="relative flex min-h-0 min-w-0 flex-col overflow-hidden bg-muted/35">
					{/* Floating External Scripts Notice */}
					{workspace && allExternalScripts.length > 0 && !dismissedExtBanner ? (
						<div className="flex flex-none items-center gap-2 border-b border-line-soft bg-amber-500/10 px-3 py-1.5 text-xs text-foreground">
							<ShieldAlertIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
							<span className="min-w-0 flex-1 truncate">
								External scripts blocked by sandbox ({allExternalScripts.length}). Bundle scripts locally for offline preview.
							</span>
							<Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setDismissedExtBanner(true)}>
								<XIcon />
							</Button>
						</div>
					) : null}

					{/* Pending Pin Popover */}
					{pendingPin ? (
						<div className="absolute top-3 left-1/2 z-30 w-80 max-w-[calc(100%-1.5rem)] -translate-x-1/2 rounded-xl border border-line bg-popover p-3 shadow-lg">
							<div className="mb-1.5 flex items-center justify-between gap-2">
								<span className="truncate font-mono text-xs font-medium text-foreground">
									Pin on {basenameOf(pendingPin.file)} · &lt;{pendingPin.selection.tag}&gt;
								</span>
								<Button variant="ghost" size="icon-xs" aria-label="Cancel pin" onClick={() => setPendingPin(undefined)}>
									<XIcon />
								</Button>
							</div>
							<Textarea
								autoFocus
								value={pinDraft}
								onChange={(e) => setPinDraft(e.target.value)}
								placeholder="What should change here?"
								rows={2}
								className="min-h-14 resize-none text-xs"
								onKeyDown={(e) => {
									if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
										e.preventDefault();
										void savePendingPin(true);
									} else if (e.key === "Escape") {
										setPendingPin(undefined);
									}
								}}
							/>
							<div className="mt-2 flex items-center justify-end gap-1.5">
								<Button size="xs" variant="ghost" onClick={() => setPendingPin(undefined)}>Cancel</Button>
								<Button size="xs" variant="outline" disabled={!pinDraft.trim()} onClick={() => void savePendingPin(false)}>Pin</Button>
								<Button size="xs" disabled={!pinDraft.trim()} onClick={() => void savePendingPin(true)}>
									<SendIcon data-icon="inline-start" />
									Pin & send
								</Button>
							</div>
						</div>
					) : null}

					{!activeSlug ? (
						<Empty data-state="no-workspace" className="m-auto max-w-md">
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<PaletteIcon />
								</EmptyMedia>
								<EmptyTitle>Design canvas</EmptyTitle>
								<EmptyDescription>
									Create HTML artboards, load HTML or image files, or import a folder with an <code className="font-mono">index.html</code> to work side by side on one infinite canvas.
								</EmptyDescription>
							</EmptyHeader>
							<EmptyContent className="flex flex-col items-center gap-3">
								<div className="flex flex-wrap justify-center gap-2">
									<Button size="sm" data-action="design-new" onClick={() => void createNewWorkspace("flyer-a4")}>
										<PlusIcon data-icon="inline-start" />
										New design
									</Button>
									<Button size="sm" variant="outline" data-action="design-load-file" onClick={() => triggerFilePicker("new")}>
										<UploadIcon data-icon="inline-start" />
										Load file…
									</Button>
									<Button size="sm" variant="outline" data-action="design-open-folder" onClick={() => void openFolderIntoDesign()}>
										<FolderOpenIcon data-icon="inline-start" />
										Open folder…
									</Button>
								</div>
								{workspaces.length ? (
									<div data-slot="design-recent" className="flex w-full flex-col gap-1.5 pt-2">
										<span className="text-center text-xs text-muted-foreground">Saved workspaces for {tab.agent}</span>
										<div className="flex flex-wrap justify-center gap-1.5">
											{workspaces.slice(0, 8).map((w) => (
												<Button
													key={w.slug}
													size="xs"
													variant="secondary"
													className="max-w-56 text-xs"
													onClick={() => void store.openDesign(tab, w.slug, w.frames[0]?.file)}
												>
													<span className="truncate">{w.name}</span>
													<span className="ml-1 font-mono text-[10px] text-muted-foreground">{w.frames.length}</span>
												</Button>
											))}
										</div>
									</div>
								) : null}
							</EmptyContent>
						</Empty>
					) : loadError && !workspace ? (
						<Empty className="m-auto max-w-md">
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<PaletteIcon />
								</EmptyMedia>
								<EmptyTitle>Could not open workspace</EmptyTitle>
								<EmptyDescription>{loadError}</EmptyDescription>
							</EmptyHeader>
							<EmptyContent className="flex-row flex-wrap justify-center gap-2">
								<Button size="sm" variant="outline" onClick={() => void loadWorkspace(activeSlug, true)}>Try again</Button>
								<Button size="sm" variant="ghost" onClick={() => void store.updateDesign(tab, { workspace: null, activeFile: null, files: [] })}>
									Back to workspaces
								</Button>
							</EmptyContent>
						</Empty>
					) : !workspace ? (
						<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
							<Skeleton className="h-6 w-48" />
							<Skeleton className="h-96 w-full max-w-2xl rounded-xl" />
						</div>
					) : workspace.frames.length === 0 ? (
						<Empty data-state="empty-workspace" className="m-auto max-w-md">
							<EmptyHeader>
								<EmptyMedia variant="icon">
									<PaletteIcon />
								</EmptyMedia>
								<EmptyTitle>{workspace.name} is empty</EmptyTitle>
								<EmptyDescription>Add a blank HTML artboard or load an HTML or image file into this workspace.</EmptyDescription>
							</EmptyHeader>
							<EmptyContent className="flex-row flex-wrap justify-center gap-2">
								<Button size="sm" onClick={() => void addFrameToWorkspace("flyer-a4")}>
									<PlusIcon data-icon="inline-start" />
									Add artboard
								</Button>
								<Button size="sm" variant="outline" onClick={() => triggerFilePicker("current")}>
									<UploadIcon data-icon="inline-start" />
									Load file…
								</Button>
							</EmptyContent>
						</Empty>
					) : (
						<div
							ref={setCanvasEl}
							tabIndex={-1}
							data-slot="design-canvas"
							className="relative isolate min-h-0 min-w-0 flex-1 overflow-hidden select-none touch-none outline-none"
						>
							{/* All workspace frames rendered side by side on the infinite canvas */}
							{frames.map((f) =>
								f.kind === "html" ? (
									<HtmlFrameStage
										key={f.file}
										file={f.file}
										frameKey={frameKeys[f.file] ?? 0}
										width={f.width}
										height={f.height}
										setStageEl={setStageEl}
										setIframeEl={setIframeEl}
									/>
								) : (
									<ImageFrameStage
										key={f.file}
										file={f.file}
										src={media.designAsset(tab.agent, workspace.slug, f.file, assetTick)}
										width={f.width}
										height={f.height}
										setStageEl={setStageEl}
									/>
								),
							)}

							{/* Transparent canvas interaction shield across the whole infinite canvas */}
							<div
								data-slot="design-shield"
								onPointerDown={onShieldPointerDown}
								onPointerMove={onShieldPointerMove}
								onPointerUp={onShieldPointerUp}
								onPointerCancel={onShieldPointerUp}
								onPointerLeave={onShieldPointerLeave}
								onDoubleClick={onShieldDoubleClick}
								className={cn(
									"absolute inset-0 z-10",
									(mode === "preview" && !spaceHeld && !draggingPan) || inlineEditing ? "pointer-events-none" : "pointer-events-auto",
									draggingPan ? "cursor-grabbing" : spaceHeld ? "cursor-grab" : mode === "annotate" ? "cursor-crosshair" : "",
								)}
							/>

							{/* Crisp 1× draggable frame headers (above the interaction shield so dragging headers always works) */}
							{frames.map((f) => {
								const focused = f.file === activeFile;
								return (
									<div
										key={`hdr:${f.file}`}
										ref={(el) => {
											if (el) headerElsRef.current.set(f.file, el);
											else headerElsRef.current.delete(f.file);
										}}
										data-slot="design-frame-header"
										data-frame-file={f.file}
										onPointerDown={onFrameHeaderPointerDown(f.file)}
										onPointerMove={onFrameHeaderPointerMove}
										onPointerUp={onFrameHeaderPointerUp}
										onPointerCancel={onFrameHeaderPointerUp}
										className={cn(
											"@container absolute top-0 left-0 z-15 -mt-7 flex h-6 cursor-grab items-center justify-between gap-1.5 overflow-hidden rounded-t px-1 text-xs active:cursor-grabbing",
											focused ? "font-medium text-primary" : "text-muted-foreground hover:text-foreground",
										)}
									>
										<span
											className="flex min-w-0 flex-1 items-center gap-1 truncate font-mono"
											title={`${f.label || f.file} · ${Math.round(f.width)}×${Math.round(f.height)}`}
										>
											{f.kind === "image" ? <ImageIcon className="size-3 shrink-0 opacity-75" /> : null}
											<span className="truncate">{f.label || f.file}</span>
										</span>
										<div className="flex shrink-0 items-center gap-1">
											<span className="hidden font-mono text-[11px] opacity-75 @[175px]:inline">
												{Math.round(f.width)}×{Math.round(f.height)}
											</span>
											<DropdownMenu>
												<DropdownMenuTrigger
													render={
														<Button
															variant="ghost"
															size="icon-xs"
															className="hidden size-5 opacity-70 hover:opacity-100 @[56px]:inline-flex"
															aria-label={`Actions for ${f.file}`}
														/>
													}
												>
													<EllipsisIcon className="size-3" />
												</DropdownMenuTrigger>
												<DropdownMenuContent align="end" className="w-fit min-w-56">
													<DropdownMenuGroup>
														<DropdownMenuItem className="whitespace-nowrap" onClick={() => void renameFrame(f.file)}>
															<PencilIcon />
															Rename frame…
														</DropdownMenuItem>
														<DropdownMenuItem className="whitespace-nowrap" onClick={() => void duplicateFrame(f.file)}>
															<CopyIcon />
															Duplicate frame
														</DropdownMenuItem>
													</DropdownMenuGroup>
													{f.kind === "html" ? (
														<>
															<DropdownMenuSeparator />
															<DropdownMenuGroup>
																<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(f.file, "pdf")}>
																	<FileTextIcon />
																	Export PDF
																</DropdownMenuItem>
																<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(f.file, "png", 2)}>
																	<ImageIcon />
																	Export PNG (2×)
																</DropdownMenuItem>
																<DropdownMenuItem className="whitespace-nowrap" disabled={Boolean(exporting)} onClick={() => void exportFrameFile(f.file, "png", 1)}>
																	<ImageIcon />
																	Export PNG (1×)
																</DropdownMenuItem>
																<DropdownMenuItem className="whitespace-nowrap" onClick={() => void exportFrameHtml(f.file)}>
																	<DownloadIcon />
																	Export standalone HTML
																</DropdownMenuItem>
															</DropdownMenuGroup>
														</>
													) : null}
													<DropdownMenuSeparator />
													<DropdownMenuGroup>
														<DropdownMenuItem variant="destructive" className="whitespace-nowrap" onClick={() => setDeletingFrame(f.file)}>
															<Trash2Icon />
															Delete frame…
														</DropdownMenuItem>
													</DropdownMenuGroup>
												</DropdownMenuContent>
											</DropdownMenu>
										</div>
									</div>
								);
							})}

							{/* Crisp 1× screen-space overlays: hover box, selection ring + 8 handles, workspace pins */}
							<div data-slot="design-overlays" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
								<div
									ref={hoverBoxRef}
									data-slot="design-hover-box"
									className="pointer-events-none absolute top-0 left-0 hidden box-border border-[1.5px] border-dashed border-sky-500 bg-sky-500/5"
								>
									<div
										ref={hoverTagRef}
										className="pointer-events-none absolute -top-5 left-0 rounded bg-sky-600 px-1.5 py-0.5 font-mono text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-xs"
									/>
								</div>

								<div
									ref={selectBoxRef}
									data-slot="design-select-box"
									className="pointer-events-none absolute top-0 left-0 hidden box-border border-2 border-blue-600 bg-blue-600/5"
								>
									<div
										ref={selectTagRef}
										className="pointer-events-none absolute -top-6 -left-0.5 rounded bg-blue-600 px-1.5 py-0.5 font-mono text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-xs"
									/>
									{mode === "select" && !inlineEditing
										? RESIZE_HANDLES.map((h) => (
												<div
													key={h.dir}
													data-handle={h.dir}
													onPointerDown={onHandlePointerDown(h.dir)}
													onPointerMove={onHandlePointerMove}
													onPointerUp={onHandlePointerUp}
													onPointerCancel={onHandlePointerUp}
													className={cn(
														"pointer-events-auto absolute size-2 rounded-[2px] border-[1.5px] border-blue-600 bg-white shadow-xs",
														h.pos,
														h.cursor,
													)}
												/>
											))
										: null}
								</div>

								{workspacePins.map((pin, idx) => (
									<button
										key={pin.id}
										type="button"
										data-pin-id={pin.id}
										title={`${pin.file}: ${pin.note}`}
										ref={(el) => {
											if (el) pinElsRef.current.set(pin.id, el);
											else pinElsRef.current.delete(pin.id);
										}}
										onClick={(e) => {
											e.stopPropagation();
											setInspectorOpen(true);
											setInspectorTab("notes");
										}}
										className="pointer-events-auto absolute top-0 left-0 hidden h-[22px] min-w-[22px] cursor-pointer items-center justify-center rounded-full border-2 border-white bg-amber-500 px-1 text-[11px] font-bold text-zinc-950 shadow-md transition-colors hover:bg-blue-600 hover:text-white"
									>
										{idx + 1}
									</button>
								))}
							</div>
						</div>
					)}
				</ResizablePanel>

				{/* Resizable Inspector Panel (right on wide viewports, bottom on narrow viewports) */}
				{inspectorOpen && workspace ? (
					<>
						{/* Keyed by side: moving between right and below mounts it afresh at its stored size. Resizing it from an
						    effect instead threw ("Panel constraints not found") when it had only just mounted, before the group
						    registered it, and that blanked the whole window. */}
						<ResizableHandle
							key={inspectorWide ? "handle-right" : "handle-below"}
							data-slot="design-inspector-handle"
							withHandle
							disableDoubleClick
							title="Drag to resize the inspector (double-click to reset)"
							onDoubleClick={() => {
								const def = inspectorWide ? INSPECTOR_W_DEFAULT : INSPECTOR_H_DEFAULT;
								inspectorPanelRef.current?.resize(def);
								writeStoredPx(inspectorWide ? INSPECTOR_W_KEY : INSPECTOR_H_KEY, def);
							}}
						/>
						<ResizablePanel
							key={inspectorWide ? "inspector-right" : "inspector-below"}
							id="design-inspector-panel"
							panelRef={inspectorPanelRef}
							defaultSize={
								inspectorWide
									? readStoredPx(INSPECTOR_W_KEY, INSPECTOR_W_MIN, INSPECTOR_W_DEFAULT)
									: readStoredPx(INSPECTOR_H_KEY, INSPECTOR_H_MIN, INSPECTOR_H_DEFAULT)
							}
							minSize={inspectorWide ? INSPECTOR_W_MIN : INSPECTOR_H_MIN}
							maxSize={inspectorWide ? "60%" : "70%"}
							groupResizeBehavior="preserve-pixel-size"
							className="flex min-h-0 min-w-0 flex-col bg-background text-sm"
						>
					<div data-slot="design-inspector" className="@container/inspector flex min-h-0 flex-1 flex-col bg-background text-sm">
						<div className="flex flex-none items-center border-b border-line-soft px-2 pt-1.5 pb-1">
							<Tabs value={inspectorTab} onValueChange={(v) => setInspectorTab(v as InspectorTab)} className="w-full">
								<TabsList variant="line" className="w-full @sm/inspector:w-fit">
									<TabsTrigger value="style" className="text-xs">
										<SlidersHorizontalIcon className="hidden size-3.5 @3xs/inspector:block" />
										Style
									</TabsTrigger>
									<TabsTrigger value="layers" className="text-xs">
										<LayersIcon className="hidden size-3.5 @3xs/inspector:block" />
										Layers
									</TabsTrigger>
									<TabsTrigger value="tokens" className="text-xs">
										<PaletteIcon className="hidden size-3.5 @3xs/inspector:block" />
										Tokens
									</TabsTrigger>
									<TabsTrigger value="notes" className="text-xs">
										Notes
										{workspacePins.length ? <Badge variant="secondary" className="ml-1 px-1 py-0 text-[10px]">{workspacePins.length}</Badge> : null}
									</TabsTrigger>
								</TabsList>
							</Tabs>
						</div>

						<ScrollArea className="flex min-h-0 flex-1 flex-col">
							<ScrollContent className="flex flex-col gap-2.5 p-2.5 @sm/inspector:p-3">
								{inspectorTab === "style" ? (
									<>
										{/* Focused Frame Properties (collapses to 1-line summary when an element is selected) */}
										{activeFrame ? (
											<InspectorSection
												key={`frame:${activeFrame.file}:${selection ? "sel" : "none"}`}
												title="Frame"
												summary={`${activeFrame.label || activeFrame.file} · ${Math.round(activeFrame.width)}×${Math.round(activeFrame.height)}`}
												defaultOpen={!selection}
												className="border-b border-line-soft pb-2"
											>
												<div className="flex items-center justify-between gap-1.5">
													<span className="truncate font-mono text-[11px] text-muted-foreground" title={activeFrame.file}>
														{activeFrame.file}
													</span>
													<Badge variant="outline" className="shrink-0 text-[10px] uppercase">{activeFrame.kind}</Badge>
												</div>
												<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2 @md/sec:grid-cols-4">
													<PropInput
														label="Label"
														value={activeFrame.label ?? ""}
														placeholder={activeFrame.file}
														className={activeFrame.kind !== "html" ? "@[240px]/sec:col-span-2" : undefined}
														onCommit={(v) => updateFrameMeta(activeFrame.file, { label: v || undefined })}
													/>
													{activeFrame.kind === "html" ? (
														<SelectField
															label="Size preset"
															items={PRESET_ITEMS}
															value={activeFrame.preset ?? "auto"}
															minWidth="min-w-52"
															onChange={(v) => v && applyFramePreset(activeFrame.file, v as DesignPreset)}
														/>
													) : null}
													<AffixInput
														prefix="W"
														label="Frame width"
														value={String(Math.round(activeFrame.width))}
														placeholder="794"
														onCommit={(v) => {
															const n = Number.parseInt(v, 10);
															if (Number.isFinite(n) && n >= 40) updateFrameMeta(activeFrame.file, { width: Math.min(8000, n) });
														}}
													/>
													<AffixInput
														prefix="H"
														label="Frame height"
														value={String(Math.round(activeFrame.height))}
														placeholder="1123"
														onCommit={(v) => {
															const n = Number.parseInt(v, 10);
															if (Number.isFinite(n) && n >= 40) updateFrameMeta(activeFrame.file, { height: Math.min(8000, n) });
														}}
													/>
												</div>
											</InspectorSection>
										) : null}

										{/* Selection Inspector: HTML element OR image frame */}
										{selection && isImageSelection ? (
											<div className="flex flex-col gap-2">
												<div className="flex items-center justify-between gap-2">
													<div className="flex min-w-0 items-center gap-1.5">
														<Badge variant="secondary" className="shrink-0 font-mono text-xs">image</Badge>
														<span className="truncate font-mono text-xs text-muted-foreground">{selection.file}</span>
													</div>
													<Button variant="ghost" size="icon-xs" aria-label="Clear selection" onClick={clearSelection}>
														<XIcon />
													</Button>
												</div>
												<QuickNoteBar
													value={quickNote}
													placeholder="Reference note about this image…"
													onChange={setQuickNote}
													onPin={() => void addQuickNoteForSelection(false)}
													onSend={() => void addQuickNoteForSelection(true)}
												/>
											</div>
										) : selection && selection.nodeId ? (
											(() => {
												const st = selection.styles ?? {};
												const isFlex = st.display === "flex" || st.display === "inline-flex";
												const isGrid = st.display === "grid" || st.display === "inline-grid";
												const isPositioned = Boolean(st.position && st.position !== "static");
												const hasEffects = Boolean(st.boxShadow || st.textShadow || st.filter || st.backdropFilter || st.transform);
												const isItalic = st.fontStyle === "italic" || st.fontStyle === "oblique";
												const hasUnderline = Boolean(st.textDecoration?.includes("underline"));
												const hasStrike = Boolean(st.textDecoration?.includes("line-through"));
												const textStyleValues: string[] = [];
												if (isItalic) textStyleValues.push("italic");
												if (hasUnderline) textStyleValues.push("underline");
												if (hasStrike) textStyleValues.push("line-through");
												const alignVal = ["left", "center", "right", "justify"].includes(st.textAlign ?? "")
													? st.textAlign!
													: st.textAlign === "start"
														? "left"
														: st.textAlign === "end"
															? "right"
															: "left";
												const flexDirVal = ["row", "column", "row-reverse", "column-reverse"].includes(st.flexDirection ?? "")
													? st.flexDirection!
													: "row";
												const matchedShadow = !st.boxShadow
													? "none"
													: (SHADOW_PRESETS.find((p) => p.value === st.boxShadow)?.value ?? "");
												return (
													<>
														<div className="flex flex-col gap-2 border-b border-line-soft pb-2.5">
															<div className="flex flex-col gap-1">
																<div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
																	<div className="flex min-w-0 items-center gap-1.5">
																		<Badge variant="secondary" className="shrink-0 font-mono text-xs">&lt;{selection.tag}&gt;</Badge>
																		{selectedDynamic ? <Badge variant="outline" className="shrink-0 text-[10px]">JS</Badge> : null}
																		{selection.lines ? <span className="shrink-0 font-mono text-xs text-muted-foreground">L{selection.lines.start}–{selection.lines.end}</span> : null}
																	</div>
																	<div className="ml-auto flex shrink-0 items-center gap-0.5">
																		{!selectedDynamic ? (
																			<>
																				<HoverTooltip>
																					<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Move element up" onClick={() => applyPatch(selection.file, { op: "move", nodeId: selection.nodeId!, direction: "up" })} />}><ArrowUpIcon /></TooltipTrigger>
																					<TooltipContent>Move earlier</TooltipContent>
																				</HoverTooltip>
																				<HoverTooltip>
																					<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Move element down" onClick={() => applyPatch(selection.file, { op: "move", nodeId: selection.nodeId!, direction: "down" })} />}><ArrowDownIcon /></TooltipTrigger>
																					<TooltipContent>Move later</TooltipContent>
																				</HoverTooltip>
																				<HoverTooltip>
																					<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Duplicate element" onClick={() => applyPatch(selection.file, { op: "duplicate", nodeId: selection.nodeId! })} />}><CopyIcon /></TooltipTrigger>
																					<TooltipContent>Duplicate</TooltipContent>
																				</HoverTooltip>
																				<HoverTooltip>
																					<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Delete element" className="text-destructive" onClick={() => applyPatch(selection.file, { op: "delete", nodeId: selection.nodeId! })} />}><Trash2Icon /></TooltipTrigger>
																					<TooltipContent>Delete element</TooltipContent>
																				</HoverTooltip>
																			</>
																		) : null}
																		<HoverTooltip>
																			<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Clear selection" onClick={clearSelection} />}><XIcon /></TooltipTrigger>
																			<TooltipContent>Clear selection</TooltipContent>
																		</HoverTooltip>
																	</div>
																</div>
																<p className="truncate font-mono text-[11px] text-muted-foreground" title={selection.selector}>
																	{selection.selector}
																</p>
															</div>

															<QuickNoteBar
																value={quickNote}
																placeholder="Describe what to change on this element…"
																onChange={setQuickNote}
																onPin={() => void addQuickNoteForSelection(false)}
																onSend={() => void addQuickNoteForSelection(true)}
															/>
														</div>

														{selectedDynamic ? (
															<p className="text-xs leading-relaxed text-muted-foreground">
																This element is rendered by JavaScript. Pin a note above or ask the agent in chat to change it in source.
															</p>
														) : (
															<div className="grid grid-cols-1 items-start divide-y divide-line-soft @xl/inspector:-mb-2.5 @xl/inspector:auto-rows-[2px] @xl/inspector:grid-cols-2 @xl/inspector:gap-x-2.5 @xl/inspector:gap-y-0 @xl/inspector:divide-y-0 @4xl/inspector:grid-cols-3">
																{/* Content & Attributes */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection title="Content & Attributes" defaultOpen className={SECTION_CARD_CLASS}>
																	{selectedNode && !selectedNode.void && !selectedNode.selfClosing && selectedNode.children.length === 0 ? (
																		<LiveTextInput
																			nodeId={`${selection.file}:${selection.nodeId}`}
																			value={selection.text ?? ""}
																			onLive={(text) => sendToFrame(selection.file, { type: "live-text", nodeId: selection.nodeId!, text })}
																			onCommit={(text) => applyPatch(selection.file, { op: "setText", nodeId: selection.nodeId!, text })}
																		/>
																	) : null}

																	<div className="grid grid-cols-2 gap-1.5">
																		<AffixInput
																			prefix="#"
																			label="ID"
																			value={selectedIdAttr}
																			placeholder="hero"
																			onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "id", value: v || null })}
																		/>
																		<AffixInput
																			prefix="."
																			label="Classes"
																			value={selectedClass}
																			placeholder="title bold"
																			onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "class", value: v || null })}
																		/>
																	</div>

																	{selection.tag === "img" ? (
																		<div className="flex flex-col gap-2">
																			<PropInput
																				label="Image src"
																				value={selectedSrc}
																				placeholder="./photo.png"
																				onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "src", value: v || null })}
																			/>
																			<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2">
																				<PropInput
																					label="Alt text"
																					value={selectedAlt}
																					placeholder="Description"
																					onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "alt", value: v || null })}
																				/>
																				<SelectField
																					label="Object fit"
																					items={OBJECT_FIT_ITEMS}
																					value={st.objectFit ?? ""}
																					onChange={(v) => commitStyles({ "object-fit": v || null })}
																				/>
																			</div>
																		</div>
																	) : null}

																	{selection.tag === "a" ? (
																		<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2">
																			<PropInput
																				label="Link href"
																				value={selectedHref}
																				placeholder="https://…"
																				onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "href", value: v || null })}
																			/>
																			<PropInput
																				label="Target"
																				value={selectedTarget}
																				placeholder="_blank"
																				onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "target", value: v || null })}
																			/>
																		</div>
																	) : null}

																	{selection.tag === "input" || selection.tag === "textarea" ? (
																		<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2">
																			<PropInput
																				label="Placeholder"
																				value={selectedPlaceholder}
																				placeholder="Enter text…"
																				onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "placeholder", value: v || null })}
																			/>
																			{selection.tag === "input" ? (
																				<PropInput
																					label="Type"
																					value={selectedType}
																					placeholder="text"
																					onCommit={(v) => applyPatch(selection.file, { op: "setAttr", nodeId: selection.nodeId!, name: "type", value: v || null })}
																				/>
																			) : null}
																		</div>
																	) : null}
																	</InspectorSection>
																</MasonryItem>

																{/* Layout & Spacing */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection title="Layout & Spacing" defaultOpen className={SECTION_CARD_CLASS}>
																	<div className="grid grid-cols-2 items-end gap-2">
																		<SelectField
																			label="Display"
																			items={DISPLAY_ITEMS}
																			value={st.display ?? ""}
																			onChange={(v) => commitStyles({ display: v || null })}
																		/>
																		<SelectField
																			label="Overflow"
																			items={OVERFLOW_ITEMS}
																			value={st.overflow ?? ""}
																			onChange={(v) => commitStyles({ overflow: v || null })}
																		/>
																	</div>

																	{isFlex ? (
																		<div className="flex flex-col gap-2 rounded-md border border-line-soft bg-muted/25 p-2">
																			<div className="flex flex-col gap-1">
																				<Label className="text-[11px] leading-none font-normal text-muted-foreground">Direction</Label>
																				<ToggleGroup
																					variant="outline"
																					size="sm"
																					spacing={0}
																					aria-label="Flex direction"
																					className="w-full"
																					value={[flexDirVal]}
																					onValueChange={(v) => {
																						const next = v[0];
																						if (!next) return;
																						liveStyle("flex-direction", next);
																						commitStyles({ "flex-direction": next });
																					}}
																				>
																					<ToggleGroupItem value="row" className="min-w-0 flex-1 text-xs group-data-[spacing=0]/toggle-group:px-1">Row</ToggleGroupItem>
																					<ToggleGroupItem value="column" className="min-w-0 flex-1 text-xs group-data-[spacing=0]/toggle-group:px-1">Col</ToggleGroupItem>
																					<ToggleGroupItem value="row-reverse" className="min-w-0 flex-1 text-xs group-data-[spacing=0]/toggle-group:px-1">Row ←</ToggleGroupItem>
																					<ToggleGroupItem value="column-reverse" className="min-w-0 flex-1 text-xs group-data-[spacing=0]/toggle-group:px-1">Col ↑</ToggleGroupItem>
																				</ToggleGroup>
																			</div>
																			<div className="grid grid-cols-2 items-end gap-2 @sm/sec:grid-cols-4">
																				<SelectField
																					label="Justify"
																					items={JUSTIFY_ITEMS}
																					value={st.justifyContent ?? ""}
																					onChange={(v) => commitStyles({ "justify-content": v || null })}
																				/>
																				<SelectField
																					label="Align"
																					items={ALIGN_ITEMS}
																					value={st.alignItems ?? ""}
																					onChange={(v) => commitStyles({ "align-items": v || null })}
																				/>
																				<SelectField
																					label="Wrap"
																					items={FLEX_WRAP_ITEMS}
																					value={st.flexWrap ?? ""}
																					onChange={(v) => commitStyles({ "flex-wrap": v || null })}
																				/>
																				<PropInput
																					label="Gap"
																					value={st.gap === "normal" ? "" : (st.gap ?? "")}
																					placeholder="12px"
																					onLive={(v) => liveStyle("gap", v)}
																					onCommit={(v) => commitStyles({ gap: v || null })}
																				/>
																			</div>
																		</div>
																	) : null}

																	{isGrid ? (
																		<div className="flex flex-col gap-2 rounded-md border border-line-soft bg-muted/25 p-2">
																			<div className="grid grid-cols-1 gap-2 @[240px]/sec:grid-cols-2">
																				<PropInput
																					label="Grid columns"
																					value={st.gridTemplateColumns ?? ""}
																					placeholder="repeat(3, 1fr)"
																					onLive={(v) => liveStyle("grid-template-columns", v)}
																					onCommit={(v) => commitStyles({ "grid-template-columns": v || null })}
																				/>
																				<PropInput
																					label="Grid rows"
																					value={st.gridTemplateRows ?? ""}
																					placeholder="auto"
																					onLive={(v) => liveStyle("grid-template-rows", v)}
																					onCommit={(v) => commitStyles({ "grid-template-rows": v || null })}
																				/>
																			</div>
																			<div className="grid grid-cols-2 items-end gap-2">
																				<PropInput
																					label="Gap"
																					value={st.gap === "normal" ? "" : (st.gap ?? "")}
																					placeholder="12px"
																					onLive={(v) => liveStyle("gap", v)}
																					onCommit={(v) => commitStyles({ gap: v || null })}
																				/>
																				<SelectField
																					label="Align"
																					items={ALIGN_ITEMS}
																					value={st.alignItems ?? ""}
																					onChange={(v) => commitStyles({ "align-items": v || null })}
																				/>
																			</div>
																		</div>
																	) : null}

																	<SizeBlock
																		key={`size:${selection.file}:${selection.nodeId}`}
																		width={st.width ?? ""}
																		height={st.height ?? ""}
																		minWidth={st.minWidth === "0px" || st.minWidth === "auto" ? "" : (st.minWidth ?? "")}
																		maxWidth={st.maxWidth === "none" ? "" : (st.maxWidth ?? "")}
																		minHeight={st.minHeight === "0px" || st.minHeight === "auto" ? "" : (st.minHeight ?? "")}
																		maxHeight={st.maxHeight === "none" ? "" : (st.maxHeight ?? "")}
																		aspectRatio={st.aspectRatio === "auto" ? "" : (st.aspectRatio ?? "")}
																		onLive={liveStyle}
																		onCommit={commitStyles}
																	/>

																	<div className="grid grid-cols-1 gap-2 @[240px]/sec:grid-cols-2">
																		<FourSideInput
																			label="Padding"
																			shorthand={st.padding ?? ""}
																			placeholder="0px"
																			sides={[
																				{ key: "padding-top", prefix: "T", short: "Top", value: st.paddingTop ?? "" },
																				{ key: "padding-right", prefix: "R", short: "Right", value: st.paddingRight ?? "" },
																				{ key: "padding-bottom", prefix: "B", short: "Bottom", value: st.paddingBottom ?? "" },
																				{ key: "padding-left", prefix: "L", short: "Left", value: st.paddingLeft ?? "" },
																			]}
																			onLive={liveStyle}
																			onCommit={commitStyles}
																		/>

																		<FourSideInput
																			label="Margin"
																			shorthand={st.margin ?? ""}
																			placeholder="0px"
																			sides={[
																				{ key: "margin-top", prefix: "T", short: "Top", value: st.marginTop ?? "" },
																				{ key: "margin-right", prefix: "R", short: "Right", value: st.marginRight ?? "" },
																				{ key: "margin-bottom", prefix: "B", short: "Bottom", value: st.marginBottom ?? "" },
																				{ key: "margin-left", prefix: "L", short: "Left", value: st.marginLeft ?? "" },
																			]}
																			onLive={liveStyle}
																			onCommit={commitStyles}
																		/>
																	</div>

																	{!isFlex && !isGrid ? (
																		<div className="grid grid-cols-1 gap-2 @[240px]/sec:grid-cols-2">
																			<AffixInput
																				prefix="Gap"
																				label="Gap"
																				value={st.gap === "normal" ? "" : (st.gap ?? "")}
																				placeholder="0px"
																				onLive={(v) => liveStyle("gap", v)}
																				onCommit={(v) => commitStyles({ gap: v || null })}
																			/>
																		</div>
																	) : null}
																	</InspectorSection>
																</MasonryItem>

																{/* Typography */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection title="Typography" defaultOpen className={SECTION_CARD_CLASS}>
																	<div className="grid grid-cols-1 items-end gap-2 @xs/sec:grid-cols-2">
																		<PropInput
																			label="Font family"
																			value={st.fontFamily ?? ""}
																			placeholder="Inter, system-ui, sans-serif"
																			onLive={(v) => liveStyle("font-family", v)}
																			onCommit={(v) => commitStyles({ "font-family": v || null })}
																		/>
																		<ColorInput
																			label="Text color"
																			value={st.color ?? ""}
																			onLive={(v) => liveStyle("color", v)}
																			onCommit={(v) => commitStyles({ color: v || null })}
																		/>
																	</div>
																	<div className="grid grid-cols-2 items-end gap-2 @sm/sec:grid-cols-4">
																		<PropInput
																			label="Size"
																			value={st.fontSize ?? ""}
																			placeholder="16px"
																			onLive={(v) => liveStyle("font-size", v)}
																			onCommit={(v) => commitStyles({ "font-size": v || null })}
																		/>
																		<SelectField
																			label="Weight"
																			items={WEIGHT_ITEMS}
																			value={st.fontWeight ?? ""}
																			onChange={(v) => commitStyles({ "font-weight": v || null })}
																		/>
																		<PropInput
																			label="Line"
																			value={st.lineHeight ?? ""}
																			placeholder="1.4"
																			onLive={(v) => liveStyle("line-height", v)}
																			onCommit={(v) => commitStyles({ "line-height": v || null })}
																		/>
																		<PropInput
																			label="Tracking"
																			value={st.letterSpacing === "normal" ? "" : (st.letterSpacing ?? "")}
																			placeholder="0px"
																			onLive={(v) => liveStyle("letter-spacing", v)}
																			onCommit={(v) => commitStyles({ "letter-spacing": v || null })}
																		/>
																	</div>
																	<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2 @sm/sec:grid-cols-4">
																		<div className="flex min-w-0 flex-col gap-1">
																			<Label className="text-[11px] leading-none font-normal text-muted-foreground">Align</Label>
																			<ToggleGroup
																				variant="outline"
																				size="sm"
																				spacing={0}
																				aria-label="Text align"
																				className="w-full"
																				value={[alignVal]}
																				onValueChange={(v) => {
																					const next = v[0];
																					if (!next) return;
																					liveStyle("text-align", next);
																					commitStyles({ "text-align": next });
																				}}
																			>
																				<ToggleGroupItem value="left" aria-label="Align left" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><AlignLeftIcon /></ToggleGroupItem>
																				<ToggleGroupItem value="center" aria-label="Align center" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><AlignCenterIcon /></ToggleGroupItem>
																				<ToggleGroupItem value="right" aria-label="Align right" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><AlignRightIcon /></ToggleGroupItem>
																				<ToggleGroupItem value="justify" aria-label="Justify" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><AlignJustifyIcon /></ToggleGroupItem>
																			</ToggleGroup>
																		</div>
																		<div className="flex min-w-0 flex-col gap-1">
																			<Label className="text-[11px] leading-none font-normal text-muted-foreground">Style</Label>
																			<ToggleGroup
																				multiple
																				variant="outline"
																				size="sm"
																				spacing={0}
																				aria-label="Text style"
																				className="w-full"
																				value={textStyleValues}
																				onValueChange={(next) => {
																					const set = new Set(next);
																					const nextItalic = set.has("italic");
																					const nextUnder = set.has("underline");
																					const nextStrike = set.has("line-through");
																					const patch: Record<string, string | null> = {};
																					if (nextItalic !== isItalic) {
																						const v = nextItalic ? "italic" : "normal";
																						liveStyle("font-style", v);
																						patch["font-style"] = v;
																					}
																					if (nextUnder !== hasUnderline || nextStrike !== hasStrike) {
																						const dec = [nextUnder && "underline", nextStrike && "line-through"].filter(Boolean).join(" ") || "none";
																						liveStyle("text-decoration", dec);
																						patch["text-decoration"] = dec;
																					}
																					if (Object.keys(patch).length) commitStyles(patch);
																				}}
																			>
																				<ToggleGroupItem value="italic" aria-label="Italic" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><ItalicIcon /></ToggleGroupItem>
																				<ToggleGroupItem value="underline" aria-label="Underline" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><UnderlineIcon /></ToggleGroupItem>
																				<ToggleGroupItem value="line-through" aria-label="Strikethrough" className="min-w-0 flex-1 group-data-[spacing=0]/toggle-group:px-0"><StrikethroughIcon /></ToggleGroupItem>
																			</ToggleGroup>
																		</div>
																		<SelectField
																			label="Transform"
																			items={TEXT_TRANSFORM_ITEMS}
																			value={st.textTransform ?? "none"}
																			onChange={(v) => commitStyles({ "text-transform": v === "none" ? null : v })}
																		/>
																		<SelectField
																			label="White space"
																			items={WHITE_SPACE_ITEMS}
																			value={st.whiteSpace ?? ""}
																			onChange={(v) => commitStyles({ "white-space": v || null })}
																		/>
																	</div>
																	</InspectorSection>
																</MasonryItem>

																{/* Fill & Background */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection title="Fill & Background" defaultOpen className={SECTION_CARD_CLASS}>
																	<div className="grid grid-cols-1 items-end gap-2 @[240px]/sec:grid-cols-2 @sm/sec:grid-cols-3">
																		<ColorInput
																			label="Background"
																			value={st.backgroundColor ?? ""}
																			clearable
																			onLive={(v) => liveStyle("background-color", v)}
																			onCommit={(v) => commitStyles({ "background-color": v || null })}
																		/>
																		<OpacityInput
																			value={st.opacity ?? "1"}
																			onLive={(v) => liveStyle("opacity", v)}
																			onCommit={(v) => commitStyles({ opacity: v === "1" ? null : v })}
																		/>
																		<SelectField
																			label="Blend mode"
																			items={BLEND_MODE_ITEMS}
																			value={st.mixBlendMode ?? "normal"}
																			onChange={(v) => commitStyles({ "mix-blend-mode": v === "normal" ? null : v })}
																		/>
																	</div>
																	<PropInput
																		label="Gradient / Image"
																		value={st.backgroundImage ?? ""}
																		placeholder="linear-gradient(135deg, #111, #333)"
																		onLive={(v) => liveStyle("background-image", v)}
																		onCommit={(v) => commitStyles({ "background-image": v || null })}
																	/>
																	</InspectorSection>
																</MasonryItem>

																{/* Border & Radius */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection title="Border & Radius" defaultOpen className={SECTION_CARD_CLASS}>
																	<div className="grid grid-cols-2 items-end gap-2 @sm/sec:grid-cols-4">
																		<PropInput
																			label="Width"
																			value={st.borderWidth ?? "0px"}
																			placeholder="1px"
																			onLive={(v) => {
																				liveStyle("border-width", v);
																				if (v && v !== "0" && v !== "0px" && (!st.borderStyle || st.borderStyle === "none")) {
																					liveStyle("border-style", "solid");
																				}
																			}}
																			onCommit={(v) => {
																				const patch: Record<string, string | null> = { "border-width": v || null };
																				if (v && v !== "0" && v !== "0px" && (!st.borderStyle || st.borderStyle === "none")) {
																					patch["border-style"] = "solid";
																				}
																				commitStyles(patch);
																			}}
																		/>
																		<SelectField
																			label="Style"
																			items={BORDER_STYLE_ITEMS}
																			value={st.borderStyle ?? "none"}
																			onChange={(v) => {
																				const patch: Record<string, string | null> = { "border-style": v === "none" ? "none" : v };
																				if (v !== "none" && (!st.borderWidth || st.borderWidth === "0px")) {
																					patch["border-width"] = "1px";
																				}
																				commitStyles(patch);
																			}}
																		/>
																		<ColorInput
																			label="Color"
																			value={st.borderColor ?? ""}
																			onLive={(v) => liveStyle("border-color", v)}
																			onCommit={(v) => commitStyles({ "border-color": v || null })}
																		/>
																		<FourSideInput
																			label="Radius"
																			shorthand={st.borderRadius ?? ""}
																			placeholder="8px"
																			sides={[
																				{ key: "border-top-left-radius", prefix: "TL", short: "Top-Left", value: st.borderTopLeftRadius ?? "" },
																				{ key: "border-top-right-radius", prefix: "TR", short: "Top-Right", value: st.borderTopRightRadius ?? "" },
																				{ key: "border-bottom-right-radius", prefix: "BR", short: "Bottom-Right", value: st.borderBottomRightRadius ?? "" },
																				{ key: "border-bottom-left-radius", prefix: "BL", short: "Bottom-Left", value: st.borderBottomLeftRadius ?? "" },
																			]}
																			onLive={liveStyle}
																			onCommit={commitStyles}
																		/>
																	</div>
																	</InspectorSection>
																</MasonryItem>

																{/* Effects & Transform */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection
																		key={`fx:${selection.file}:${selection.nodeId}`}
																		title="Effects & Transform"
																		active={hasEffects}
																		defaultOpen={hasEffects}
																		className={SECTION_CARD_CLASS}
																	>
																	<div className="flex flex-col gap-1">
																		<Label className="text-[11px] leading-none font-normal text-muted-foreground">Shadow presets</Label>
																		<ToggleGroup
																			variant="outline"
																			size="sm"
																			spacing={0}
																			aria-label="Shadow presets"
																			className="w-full"
																			value={matchedShadow ? [matchedShadow] : []}
																			onValueChange={(v) => {
																				const next = v[0];
																				if (!next) return;
																				liveStyle("box-shadow", next);
																				commitStyles({ "box-shadow": next === "none" ? null : next });
																			}}
																		>
																			{SHADOW_PRESETS.map((preset) => (
																				<ToggleGroupItem
																					key={preset.label}
																					value={preset.value}
																					className="min-w-0 flex-1 text-xs group-data-[spacing=0]/toggle-group:px-1"
																				>
																					{preset.label}
																				</ToggleGroupItem>
																			))}
																		</ToggleGroup>
																	</div>
																	<div className="grid grid-cols-1 gap-2 @xs/sec:grid-cols-2">
																		<PropInput
																			label="Box shadow"
																			value={st.boxShadow ?? ""}
																			placeholder="0 8px 24px rgba(0,0,0,0.12)"
																			onLive={(v) => liveStyle("box-shadow", v)}
																			onCommit={(v) => commitStyles({ "box-shadow": v || null })}
																		/>
																		<PropInput
																			label="Text shadow"
																			value={st.textShadow ?? ""}
																			placeholder="0 2px 6px rgba(0,0,0,0.2)"
																			onLive={(v) => liveStyle("text-shadow", v)}
																			onCommit={(v) => commitStyles({ "text-shadow": v || null })}
																		/>
																	</div>
																	<div className="grid grid-cols-2 items-end gap-2">
																		<PropInput
																			label="Filter"
																			value={st.filter ?? ""}
																			placeholder="blur(4px)"
																			onLive={(v) => liveStyle("filter", v)}
																			onCommit={(v) => commitStyles({ filter: v || null })}
																		/>
																		<PropInput
																			label="Backdrop"
																			value={st.backdropFilter ?? ""}
																			placeholder="blur(12px)"
																			onLive={(v) => liveStyle("backdrop-filter", v)}
																			onCommit={(v) => commitStyles({ "backdrop-filter": v || null })}
																		/>
																	</div>
																	<PropInput
																		label="Transform"
																		value={st.transform ?? ""}
																		placeholder="rotate(-2deg) scale(1.02)"
																		onLive={(v) => liveStyle("transform", v)}
																		onCommit={(v) => commitStyles({ transform: v || null })}
																	/>
																	</InspectorSection>
																</MasonryItem>

																{/* Position */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection
																		key={`pos:${selection.file}:${selection.nodeId}`}
																		title="Position"
																		active={isPositioned}
																		defaultOpen={isPositioned}
																		className={SECTION_CARD_CLASS}
																	>
																	<div className="grid grid-cols-2 items-end gap-2">
																		<SelectField
																			label="Position"
																			items={POSITION_ITEMS}
																			value={st.position ?? "static"}
																			onChange={(v) => commitStyles({ position: v === "static" ? null : v })}
																		/>
																		<AffixInput
																			prefix="Z"
																			label="Z-index"
																			value={st.zIndex === "auto" ? "" : (st.zIndex ?? "")}
																			placeholder="auto"
																			onLive={(v) => liveStyle("z-index", v)}
																			onCommit={(v) => commitStyles({ "z-index": v || null })}
																		/>
																	</div>
																	<div className="grid grid-cols-2 gap-1.5 @xs/sec:grid-cols-4">
																		<AffixInput
																			prefix="T"
																			label="Top"
																			value={st.top === "auto" ? "" : (st.top ?? "")}
																			placeholder="auto"
																			onLive={(v) => liveStyle("top", v)}
																			onCommit={(v) => commitStyles({ top: v || null })}
																		/>
																		<AffixInput
																			prefix="R"
																			label="Right"
																			value={st.right === "auto" ? "" : (st.right ?? "")}
																			placeholder="auto"
																			onLive={(v) => liveStyle("right", v)}
																			onCommit={(v) => commitStyles({ right: v || null })}
																		/>
																		<AffixInput
																			prefix="B"
																			label="Bottom"
																			value={st.bottom === "auto" ? "" : (st.bottom ?? "")}
																			placeholder="auto"
																			onLive={(v) => liveStyle("bottom", v)}
																			onCommit={(v) => commitStyles({ bottom: v || null })}
																		/>
																		<AffixInput
																			prefix="L"
																			label="Left"
																			value={st.left === "auto" ? "" : (st.left ?? "")}
																			placeholder="auto"
																			onLive={(v) => liveStyle("left", v)}
																			onCommit={(v) => commitStyles({ left: v || null })}
																		/>
																	</div>
																	</InspectorSection>
																</MasonryItem>

																{/* Custom Inline CSS (any arbitrary CSS property) */}
																<MasonryItem gap={10} className={MASONRY_SECTION_CLASS}>
																	<InspectorSection
																		title="Custom CSS"
																		badge={inlineStyleEntries.length || undefined}
																		defaultOpen={false}
																		className={SECTION_CARD_CLASS}
																	>
																		<InlineStylesEditor
																			entries={inlineStyleEntries}
																			onLive={liveStyle}
																			onCommit={commitStyles}
																			onClearAll={() => {
																				const clearMap: Record<string, string | null> = {};
																				for (const [k] of inlineStyleEntries) {
																					liveStyle(k, "");
																					clearMap[k] = null;
																				}
																				commitStyles(clearMap);
																			}}
																		/>
																	</InspectorSection>
																</MasonryItem>
															</div>
														)}
													</>
												);
											})()
										) : (
											<Empty className="py-8">
												<EmptyHeader>
													<EmptyMedia variant="icon"><MousePointer2Icon /></EmptyMedia>
													<EmptyTitle>No element selected</EmptyTitle>
													<EmptyDescription>Click any element on an HTML artboard or click an image frame to inspect, edit, or pin feedback.</EmptyDescription>
												</EmptyHeader>
											</Empty>
										)}
									</>
								) : inspectorTab === "layers" ? (
									activeParsed?.roots.length ? (
										<div className="flex max-w-xl flex-col gap-0.5">
											<span className="mb-1 truncate font-mono text-[11px] text-muted-foreground">{activeFile}</span>
											<LayerRows
												nodes={activeParsed.roots}
												depth={0}
												selectedId={selection?.file === activeFile ? selection.nodeId : undefined}
												onPick={selectLayerNode}
											/>
										</div>
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><LayersIcon /></EmptyMedia>
												<EmptyTitle>No layers</EmptyTitle>
												<EmptyDescription>Click an HTML artboard on the canvas to browse its element tree.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								) : inspectorTab === "tokens" ? (
									activeTokens.length && activeFile ? (
										(() => {
											const colorTokens = activeTokens.filter((t) => isHexColor(t.value));
											const otherTokens = activeTokens.filter((t) => !isHexColor(t.value));
											const showGroupLabels = colorTokens.length > 0 && otherTokens.length > 0;
											return (
												<div className="flex flex-col gap-3">
													<p className="text-xs text-muted-foreground">
														Theme variables in <code className="font-mono">:root</code> of <code className="font-mono">{activeFile}</code>.
													</p>
													{colorTokens.length ? (
														<div className="flex flex-col gap-1.5">
															{showGroupLabels ? (
																<span className="text-[11px] font-medium text-muted-foreground">Colors</span>
															) : null}
															<div className="grid grid-cols-1 gap-2 @[250px]/inspector:grid-cols-2 @md/inspector:grid-cols-3 @2xl/inspector:grid-cols-4">
																{colorTokens.map((tok) => (
																	<ColorInput
																		key={tok.name}
																		label={tok.name}
																		value={tok.value}
																		onCommit={(v) => v && applyPatch(activeFile, { op: "setToken", name: tok.name, value: v })}
																	/>
																))}
															</div>
														</div>
													) : null}
													{otherTokens.length ? (
														<div className="flex flex-col gap-1.5">
															{showGroupLabels ? (
																<span className="text-[11px] font-medium text-muted-foreground">Values</span>
															) : null}
															<div className="grid grid-cols-1 gap-2 @sm/inspector:grid-cols-2 @xl/inspector:grid-cols-3">
																{otherTokens.map((tok) => (
																	<PropInput
																		key={tok.name}
																		label={tok.name}
																		value={tok.value}
																		onCommit={(v) => v && applyPatch(activeFile, { op: "setToken", name: tok.name, value: v })}
																	/>
																))}
															</div>
														</div>
													) : null}
												</div>
											);
										})()
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><PaletteIcon /></EmptyMedia>
												<EmptyTitle>No CSS tokens</EmptyTitle>
												<EmptyDescription>Define custom properties inside <code className="font-mono">:root {"{ --accent: ... }"}</code> to edit colors and fonts globally here.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								) : workspacePins.length ? (
									<div className="flex flex-col gap-2.5">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="text-xs text-muted-foreground">
												{workspacePins.length} {workspacePins.length === 1 ? "annotation" : "annotations"}
											</span>
											<div className="flex items-center gap-1.5">
												<Button size="xs" variant="outline" onClick={() => void store.clearDesignPins(tab)}>
													Clear
												</Button>
												<Button
													size="xs"
													onClick={() => void store.submit(tab, "Apply these design annotations.")}
												>
													<SendIcon data-icon="inline-start" />
													Send all ({workspacePins.length})
												</Button>
											</div>
										</div>
										<div className="grid grid-cols-1 items-start gap-y-2 @md/inspector:-mb-2 @md/inspector:auto-rows-[2px] @md/inspector:grid-cols-2 @md/inspector:gap-x-2 @md/inspector:gap-y-0 @2xl/inspector:grid-cols-3">
											{workspacePins.map((pin: DesignPin, idx: number) => (
												<MasonryItem key={pin.id} gap={8} className="@md/inspector:[grid-row-end:span_var(--masonry-span,1)]">
													<div className="flex min-w-0 flex-col gap-1 rounded-lg border border-line-soft bg-muted/30 p-2.5">
														<div className="flex items-center justify-between gap-1.5">
															<button
																type="button"
																className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
																onClick={() => store.focusDesignElement(tab, pin.file, pin.nodeId)}
															>
																<Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">#{idx + 1}</Badge>
																<span className="truncate font-mono text-xs">&lt;{pin.tag}&gt; {pin.selector}</span>
															</button>
															<Button
																variant="ghost"
																size="icon-xs"
																aria-label="Remove pin"
																onClick={() => void store.removeDesignPin(tab, pin.id)}
															>
																<XIcon />
															</Button>
														</div>
														<p className="text-xs text-foreground">{pin.note}</p>
														<span className="truncate font-mono text-[10px] text-muted-foreground">
															{pin.file}{pin.lines ? ` · L${pin.lines.start}–${pin.lines.end}` : ""}
														</span>
													</div>
												</MasonryItem>
											))}
										</div>
									</div>
								) : (
									<Empty className="py-10">
										<EmptyHeader>
											<EmptyMedia variant="icon"><MessageSquarePlusIcon /></EmptyMedia>
											<EmptyTitle>No annotations yet</EmptyTitle>
											<EmptyDescription>Switch to Annotate mode and click anywhere on an artboard or image to pin notes for the agent.</EmptyDescription>
										</EmptyHeader>
									</Empty>
								)}
							</ScrollContent>
						</ScrollArea>
					</div>
						</ResizablePanel>
					</>
				) : null}
			</ResizablePanelGroup>

			<ConfirmDialog
				open={deletingWorkspace}
				onOpenChange={setDeletingWorkspace}
				title={workspace ? `Delete "${workspace.name}"?` : "Delete workspace?"}
				description={workspace ? `This permanently deletes the workspace and all ${workspace.frames.length} ${workspace.frames.length === 1 ? "frame" : "frames"} inside it.` : undefined}
				confirmLabel="Delete"
				confirmAction="design-delete-workspace-confirm"
				onConfirm={() => {
					setDeletingWorkspace(false);
					void confirmDeleteWorkspace();
				}}
			/>

			<ConfirmDialog
				open={Boolean(deletingFrame)}
				onOpenChange={(open) => !open && setDeletingFrame(undefined)}
				title={deletingFrame ? `Delete ${deletingFrame}?` : "Delete frame?"}
				description={deletingFrame && workspace ? `This permanently removes ${deletingFrame} from "${workspace.name}".` : undefined}
				confirmLabel="Delete"
				confirmAction="design-delete-frame-confirm"
				onConfirm={() => {
					const target = deletingFrame;
					setDeletingFrame(undefined);
					if (target) void confirmDeleteFrame(target);
				}}
			/>
		</div>
	);
}
