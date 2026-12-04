import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { PHONE, SMALL_PHONE } from "@wwchen/stack-fe/storybook";
import { Welcome } from "./welcome.tsx";

const member = { email: "someone@example.com", role: "user" };
const admin = { ...member, role: "admin" };

/** Every state of the home page's greeting, wide and narrow, in light and dark. */
const meta = {
  component: Welcome,
  args: { user: member },
} satisfies Meta<typeof Welcome>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Member: Story = {};

export const Admin: Story = { args: { user: admin } };

/** An app without sign-in: no one is signed in. */
export const NoSignIn: Story = { args: { user: undefined } };

export const Dark: Story = { args: { user: admin }, globals: { theme: "dark" } };

export const Narrow: Story = { args: { user: admin }, globals: PHONE };

/** The 320px floor, with an address long enough to wrap. */
export const Narrowest: Story = {
  args: { user: { email: "a.rather.long.address@subdomain.example.com", role: "admin" } },
  globals: SMALL_PHONE,
};
