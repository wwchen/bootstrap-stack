import { auth } from "@/lib/auth";

export default async function HomePage() {
  const { user } = await auth.requireSession();

  return (
    <section className="flex flex-col gap-2">
      <h1 className="text-headline">Home</h1>
      <p className="text-fg-subdued">
        You are signed in as {user.email}
        {user.role === "admin" ? ", an admin" : ""}.
      </p>
    </section>
  );
}
