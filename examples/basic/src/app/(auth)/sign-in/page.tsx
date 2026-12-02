import { safeNext } from "@wwchen/stack/auth";
import { Banner, Button, TextField } from "@wwchen/stack/ui";
import { redirect } from "next/navigation";
import { requestMagicLink } from "@/app/(auth)/actions";
import { auth } from "@/lib/auth";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

type Notice = { status: "success" | "error"; text: string };

/**
 * The page says only fixed sentences, chosen by the short codes the actions and Better Auth put in
 * the URL. Nothing from the URL is ever rendered, and nothing says whether an address was added.
 */
function noticeFor(params: Record<string, string | string[] | undefined>): Notice | null {
  const failed = first(params.failed);
  const error = first(params.error);
  if (failed === "rate_limited") {
    return { status: "error", text: "Too many sign-in requests from here. Try again later." };
  }
  if (failed === "invalid_email") {
    return { status: "error", text: "Enter a valid email address." };
  }
  if (failed !== undefined) {
    return { status: "error", text: "Sign-in is unavailable right now. Try again shortly." };
  }
  if (error !== undefined) {
    return {
      status: "error",
      text: "That link has expired or was already used. Ask for a new one.",
    };
  }
  if (first(params.sent) === "1") {
    return {
      status: "success",
      text: "Check your email. If this address can sign in here, a link is on its way.",
    };
  }
  return null;
}

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNext(first(params.next));
  // Already signed in: nothing to do here.
  if (await auth.getSession()) redirect(next);

  const notice = noticeFor(params);

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-6 p-6">
      <h1 className="text-headline">Sign in to Basic</h1>
      {notice ? <Banner status={notice.status}>{notice.text}</Banner> : null}
      <form action={requestMagicLink} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <TextField label="Email" name="email" type="email" autoComplete="email" required />
        <Button type="submit" iconStart="mail">
          Email me a link
        </Button>
      </form>
    </main>
  );
}
