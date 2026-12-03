// An app that named its user table `user` and binds it as `user`.
import { authTables } from "@wwchen/stack/auth/better-auth";

export const { appUser: user, session, account, verification } = authTables({ userTable: "user" });
