// Loads the database's branch helpers only when a branch is asked for.
export const branches = () => import("@wwchen/stack-db/branches");
