/**
 * A service people connect: how to send them to approve access, and how to turn the code it hands
 * back into a token and the account it belongs to. Errors never carry the token, the code or a URL
 * that holds either.
 */
export type ConnectionProvider = {
  id: string;
  authorizeUrl(opts: { redirectUri: string; state: string }): string;
  exchange(opts: {
    code: string;
    redirectUri: string;
    fetch: typeof fetch;
  }): Promise<{ token: string; subject: string; name: string | null }>;
};
