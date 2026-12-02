// A side-effect module for a Vitest `setupFiles` entry: it must run before anything that loads
// `.env`, so it imports only the one function it runs. See `isolateTestEnv`.
import { isolateTestEnv } from "../../env/testing.ts";

isolateTestEnv();
