import type { ConnectionProvider } from "@wwchen/stack-connections";
import { env } from "@/lib/env";

/** The calendar service people connect. */
export const calendar: ConnectionProvider = {
  id: "calendar",
  authorizeUrl: ({ redirectUri, state }) =>
    `https://calendar.example.invalid/oauth/authorize?client_id=${env.CALENDAR_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
  async exchange({ code, redirectUri, fetch }) {
    const response = await fetch("https://calendar.example.invalid/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ code, redirect_uri: redirectUri }),
    });
    const body = (await response.json()) as { access_token: string; account: string };
    return { token: body.access_token, subject: body.account, name: null };
  },
};
