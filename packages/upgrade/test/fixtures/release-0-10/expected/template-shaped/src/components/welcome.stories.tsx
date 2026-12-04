import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { PHONE, SMALL_PHONE } from "@wwchen/stack-fe/storybook";
import { Welcome } from "./welcome.tsx";

/** Every state of the home page's greeting, wide and narrow, in light and dark. */
const meta = {
  component: Welcome,
  args: { email: "someone@example.com", admin: false },
} satisfies Meta<typeof Welcome>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Member: Story = {};

export const Admin: Story = { args: { admin: true } };

export const Dark: Story = { args: { admin: true }, globals: { theme: "dark" } };

export const Narrow: Story = { args: { admin: true }, globals: PHONE };

/** The 320px floor, with an address long enough to wrap. */
export const Narrowest: Story = {
  args: { email: "a.rather.long.address@subdomain.example.com", admin: true },
  globals: SMALL_PHONE,
};
