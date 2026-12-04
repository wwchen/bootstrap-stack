import { Banner, Tag } from "@wwchen/stack/ui";

/** Who is signed in, in an app with sign-in. */
type SignedIn = { email: string; role: string };

/**
 * The home page's greeting: who is signed in (with sign-in), and where the app's own home page goes. Its stories (`welcome.stories.tsx`) show it in light and dark, wide and narrow.
 */
export function Welcome({ user }: { user?: SignedIn }) {
  return (
    <div className="flex flex-col gap-3">
      {user ? (
        <p className="flex flex-wrap items-center gap-2 text-fg-subdued">
          <span className="min-w-0 break-all">You are signed in as {user.email}.</span>
          {user.role === "admin" ? <Tag status="info">Admin</Tag> : null}
        </p>
      ) : null}
      <Banner status="info" title="This is the app's home page">
        Replace it with the app's own in src/app/(app)/page.tsx.
      </Banner>
    </div>
  );
}
