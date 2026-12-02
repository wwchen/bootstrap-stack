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

const FOURSQUARE_OAUTH = "https://foursquare.com/oauth2";
const FOURSQUARE_API = "https://api.foursquare.com/v2";
export const FOURSQUARE_API_VERSION = "20240101";

/**
 * Foursquare (Swarm). Its tokens do not expire. `subject` is the Foursquare user id, read from the
 * legacy v2 `users/self`, the endpoint family that also returns a person's own check-ins.
 */
export function foursquare(opts: { clientId: string; clientSecret: string }): ConnectionProvider {
  return {
    id: "foursquare",
    authorizeUrl({ redirectUri, state }) {
      const params = new URLSearchParams({
        client_id: opts.clientId,
        response_type: "code",
        redirect_uri: redirectUri,
        state,
      });
      return `${FOURSQUARE_OAUTH}/authenticate?${params}`;
    },
    async exchange({ code, redirectUri, fetch }) {
      const params = new URLSearchParams({
        client_id: opts.clientId,
        client_secret: opts.clientSecret,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
      });
      const res = await fetch(`${FOURSQUARE_OAUTH}/access_token?${params}`);
      const body = (await res.json().catch(() => null)) as {
        access_token?: unknown;
        error?: unknown;
      } | null;
      const token = typeof body?.access_token === "string" ? body.access_token : "";
      if (!token) {
        const reason = typeof body?.error === "string" ? body.error : "no token returned";
        throw new Error(`Foursquare token exchange failed (HTTP ${res.status}): ${reason}`);
      }

      const self = new URLSearchParams({ oauth_token: token, v: FOURSQUARE_API_VERSION });
      const me = await fetch(`${FOURSQUARE_API}/users/self?${self}`);
      const user = (
        (await me.json().catch(() => null)) as {
          response?: { user?: { id?: unknown; firstName?: unknown; lastName?: unknown } };
        } | null
      )?.response?.user;
      if (typeof user?.id !== "string" || !user.id) {
        throw new Error(`Foursquare did not say who connected (HTTP ${me.status})`);
      }
      const name = [user.firstName, user.lastName]
        .filter((part): part is string => typeof part === "string" && part.length > 0)
        .join(" ");
      return { token, subject: user.id, name: name || null };
    },
  };
}
