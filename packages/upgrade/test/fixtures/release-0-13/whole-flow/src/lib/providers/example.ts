import type { ConnectionProvider } from "@wwchen/stack/connections";
import { env } from "@/lib/env";

/** The service people connect. */
export const example: ConnectionProvider = {
  id: "example",
  authorizeUrl: ({ redirectUri, state }) =>
    `https://provider.example.invalid/oauth/authorize?client_id=${env.EXAMPLE_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
  async exchange({ code, redirectUri, fetch }) {
    const response = await fetch("https://provider.example.invalid/oauth/token", {
      method: "POST",
      body: new URLSearchParams({ code, redirect_uri: redirectUri }),
    });
    const body = (await response.json()) as { access_token: string; account: string };
    return { token: body.access_token, subject: body.account, name: null };
  },
};
