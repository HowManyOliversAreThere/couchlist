import { useState } from "react";
import { useLocation } from "wouter";
import { api, type Role, type User, useApi } from "./api";
import { Page, useAction } from "./ui";

type ListDetail = {
  id: string;
  name: string;
  role: Role;
  members: (User & { role: Role })[];
  invites: { id: string; invitedBy: string; expiresAt: number }[];
};

export function People({ id, user }: { id: string; user: User }) {
  const list = useApi<ListDetail>(`/lists/${id}`);
  const back = { href: `/lists/${id}`, label: list.data?.name ?? "Back" };
  const [, navigate] = useLocation();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);
  const { busy, run, error } = useAction();

  if (list.error) {
    return (
      <Page back={{ href: "/", label: "All lists" }} title="Couldn't open this list">
        <p>It may have been deleted, or you may no longer be a member.</p>
      </Page>
    );
  }
  if (!list.data) return <Page back={back}>Loading…</Page>;
  const { name, role, members, invites } = list.data;
  const isOwner = role === "owner";

  const invite = () =>
    run(async () => {
      const { url } = await api<{ url: string }>(`/lists/${id}/invites`, "POST");
      setLink(url);
      setCopied(false);
      await list.reload();
    });

  const share = () =>
    run(async () => {
      if (navigator.share) {
        // Closing the share sheet rejects with AbortError, which is not a failure.
        await navigator.share({ title: `Join “${name}” on Couchlist`, url: link }).catch((e: Error) => {
          if (e.name !== "AbortError") throw e;
        });
      } else {
        await navigator.clipboard.writeText(link!);
        setCopied(true);
      }
    });

  const rename = () => {
    const next = window.prompt("Rename list", name)?.trim();
    if (next && next !== name) run(async () => (await api(`/lists/${id}`, "PATCH", { name: next }), list.reload()));
  };

  const removeMember = (memberId: string, question: string) => {
    if (!window.confirm(question)) return;
    run(async () => {
      await api(`/lists/${id}/members/${memberId}`, "DELETE");
      if (memberId === user.id) navigate("/");
      else await list.reload();
    });
  };

  const deleteList = () => {
    if (!window.confirm(`Delete “${name}” for everyone? This can't be undone.`)) return;
    run(async () => {
      await api(`/lists/${id}`, "DELETE");
      navigate("/");
    });
  };

  return (
    <Page back={back} title="People and settings">
      <ul>
        {members.map((m) => (
          <li key={m.id} className="row">
            <span>
              <strong>{m.id === user.id ? `${m.name} (you)` : m.name}</strong>
              <br />
              <span className="muted">{m.role === "owner" ? "Owner" : "Admin"}</span>
            </span>
            {isOwner && m.id !== user.id && (
              <button className="quiet" disabled={busy} onClick={() => removeMember(m.id, `Remove ${m.name} from “${name}”?`)}>
                Remove
              </button>
            )}
          </li>
        ))}
        {invites.map((i) => (
          <li key={i.id} className="row">
            <span>
              <strong>Unused invite</strong>
              <br />
              <span className="muted">
                From {i.invitedBy}, expires {new Date(i.expiresAt).toLocaleDateString()}
              </span>
            </span>
            <button
              className="quiet"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api(`/lists/${id}/invites/${i.id}`, "DELETE");
                  setLink(undefined);
                  await list.reload();
                })
              }
            >
              Cancel
            </button>
          </li>
        ))}
      </ul>

      {link ? (
        <div className="panel">
          <label htmlFor="link">Invite link</label>
          <input id="link" readOnly value={link} onFocus={(e) => e.target.select()} />
          <button disabled={busy} onClick={share}>
            {copied ? "Copied" : "share" in navigator ? "Share link" : "Copy link"}
          </button>
          <p className="muted">Works for one person, for 7 days. You won't be able to see it again after leaving this page.</p>
        </div>
      ) : (
        <button disabled={busy} onClick={invite}>
          Invite someone
        </button>
      )}
      {error}

      <footer>
        <button className="quiet" disabled={busy} onClick={rename}>
          Rename list
        </button>
        {isOwner ? (
          <button className="quiet danger" disabled={busy} onClick={deleteList}>
            Delete list
          </button>
        ) : (
          <button className="quiet danger" disabled={busy} onClick={() => removeMember(user.id, `Leave “${name}”?`)}>
            Leave list
          </button>
        )}
      </footer>
    </Page>
  );
}
