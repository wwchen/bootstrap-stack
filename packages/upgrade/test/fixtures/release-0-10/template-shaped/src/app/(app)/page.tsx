import { Welcome } from "@/components/welcome";
import { auth } from "@/lib/auth";

export default async function HomePage() {
  const { user } = await auth.requireSession();

  return (
    <section className="flex flex-col gap-4">
      <h1 className="text-headline">Home</h1>
      <Welcome email={user.email} admin={user.role === "admin"} />
    </section>
  );
}
