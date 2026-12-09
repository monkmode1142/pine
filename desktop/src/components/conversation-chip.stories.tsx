import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ConversationChip } from "./conversation-chip.tsx";

const meta = { title: "Components/ConversationChip", component: ConversationChip } satisfies Meta<typeof ConversationChip>;
export default meta;
type Story = StoryObj<typeof meta>;

const ref = { agent: "dev", session: "4f2a91", title: "Stripe checkout", group: "covrflow", last: Date.now() - 2 * 86_400_000 };

/** In the composer: with remove button and click-to-open. */
export const InComposer: Story = {
	args: {
		reference: ref,
		preview: { text: "Done: checkout session created server-side, webhook verifies signature, tests pass.", last: ref.last },
		onOpen: fn(),
		onRemove: fn(),
	},
};

/** In a sent message: no remove button, hover preview card. */
export const Sent: Story = {
	args: {
		reference: ref,
		preview: { text: "Done: checkout session created server-side, webhook verifies signature, tests pass.", last: ref.last },
		onOpen: fn(),
	},
};

/** Without a group: shows agent id alone. */
export const NoGroup: Story = {
	args: {
		reference: { agent: "finance", session: "main", title: "Q4 tax planning" },
		onOpen: fn(),
		onRemove: fn(),
	},
};
