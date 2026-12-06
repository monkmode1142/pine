import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, waitFor } from "storybook/test";
import { Button } from "@/components/ui/button";
import { MessageScrollerButton, MessageScrollerItem, MessageScrollerProvider } from "@/components/ui/message-scroller";
import { usesNativeMessageScrollbar } from "@/lib/message-scroll";
import { MessageScrollArea, MessageScrollContent, MessageScrollViewport } from "./message-scroll-area.tsx";

function Demo() {
	const [many, setMany] = useState(true);
	const items = many ? Array.from({ length: 18 }, (_, i) => `message-${i + 1}`) : ["message-1", "message-2"];
	return (
		<div className="flex w-72 flex-col gap-2">
			<Button size="sm" variant="outline" data-action="toggle" onClick={() => setMany((v) => !v)}>
				{many ? "Shorten" : "Expand"}
			</Button>
			<div className="flex h-48 flex-col rounded-md border">
				<MessageScrollerProvider autoScroll defaultScrollPosition="end">
					<MessageScrollArea className="flex-1">
						<MessageScrollViewport>
							<MessageScrollContent className="gap-1 p-2">
								{items.map((item) => (
									<MessageScrollerItem key={item} messageId={item} className="text-sm">
										{item}
									</MessageScrollerItem>
								))}
							</MessageScrollContent>
						</MessageScrollViewport>
						<MessageScrollerButton size="icon-xs" />
					</MessageScrollArea>
				</MessageScrollerProvider>
			</div>
		</div>
	);
}

const meta = {
	title: "Components/MessageScrollArea",
	component: Demo,
	parameters: { layout: "centered" },
} satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Uses Base UI's overlay `ScrollBar` on non-WebKit engines and the native compositor scrollbar on WebKit. */
export const OverlayScrollbar: Story = {
	play: async ({ canvasElement, userEvent }) => {
		const viewport = await waitFor(() => canvasElement.querySelector<HTMLElement>("[data-slot=message-scroller-viewport]")!);
		const content = canvasElement.querySelector<HTMLElement>("[data-slot=message-scroller-content]")!;
		const scrollbar = () => canvasElement.querySelector("[data-slot=scroll-area-scrollbar][data-message-scrollbar][data-orientation=vertical]");

		await expect(content.getAttribute("role")).toBe("log");
		if (usesNativeMessageScrollbar()) {
			await expect(scrollbar()).toBeNull();
			await expect(viewport.classList.contains("base-ui-disable-scrollbar")).toBe(false);
			return;
		}
		await expect(getComputedStyle(viewport).scrollbarWidth).toBe("none");
		await waitFor(() => expect(scrollbar()).not.toBeNull());

		await userEvent.click(canvasElement.querySelector("[data-action=toggle]")!);
		await waitFor(() => expect(viewport.scrollHeight).toBeLessThanOrEqual(viewport.clientHeight));
		await waitFor(() => expect(scrollbar()).toBeNull());

		await userEvent.click(canvasElement.querySelector("[data-action=toggle]")!);
		await waitFor(() => expect(scrollbar()).not.toBeNull());
	},
};
