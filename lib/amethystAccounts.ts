// How Amethyst's Users page reaches AstroFit's accounts (see accountsCore.ts).
import type { ManagedAccounts } from "./accountsCore";
import { db } from "./db";
import { checkUsername, deleteUser } from "./repo/users";
import { signOutEverywhere } from "./signIns";
import { accounts } from "./ssoFlow";

type Row = { id: number; username: string; is_admin: number; disabled: number; amethyst_id: string | null; role_at: number; nopw: number };

export const managed: ManagedAccounts = {
  ...accounts,
  list: () => (db.prepare("SELECT id, username, is_admin, disabled, amethyst_id, role_at, password LIKE '!sso-%' nopw FROM users ORDER BY id").all() as Row[])
    .map(r => ({ id: r.id, username: r.username, role: r.is_admin ? "admin" : "user", disabled: !!r.disabled, ext: r.amethyst_id, roleAt: r.role_at, hasPassword: !r.nopw })),
  rename: (id, username) => { db.prepare("UPDATE users SET username = ? WHERE id = ?").run(checkUsername(username, id), id); },
  setPasswordHash: (id, hash) => { db.prepare("UPDATE users SET password = ?, token_version = token_version + 1 WHERE id = ?").run(hash, id); },
  passwordHash: id => (db.prepare("SELECT password FROM users WHERE id = ?").get(id) as { password: string }).password,
  signOut: id => { signOutEverywhere(id); },
  remove: id => deleteUser(0, id),
  all: fn => db.transaction(fn)(),
};
