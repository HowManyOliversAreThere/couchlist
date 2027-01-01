import type { SessionUser } from "./auth";

export type Role = "owner" | "admin";
export type App = { Bindings: Env; Variables: { user: SessionUser; role: Role } };
