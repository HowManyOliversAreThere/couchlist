import { type FormEvent, type ReactNode, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { ApiError, api, auth, useApi } from "./api";

type User = { id: string; name: string; email: string };
type Role = "owner" | "admin";
type ListSummary = { id: string; name: string; role: Role; memberCount: number };
type ListDetail = {
  id: string;
  name: string;
  role: Role;
  members: (User & { role: Role })[];
  invites: { id: string; invitedBy: string; expiresAt: number }[];
};

export function App() {
  const session = auth.useSession();
  if (session.isPending) return <Page>Loading…</Page>;
  const user = session.data?.user;
  return (
    <Switch>
      <Route path="/invite/:token">{({ token }) => <Invite key={token} token={token} user={user} />}</Route>
      <Route path="/lists/:id">{({ id }) => (user ? <List key={id} id={id} user={user} /> : <SignIn />)}</Route>
      <Route path="/">{user ? <Home user={user} /> : <SignIn />}</Route>
      <Route>
        <Page title="Page not found">
          <Link href="/">Go to your lists</Link>
        </Page>
      </Route>
    </Switch>
  );
}

function Page({ title, back, children }: { title?: string; back?: boolean; children: ReactNode }) {
  return (
    <main>
      <nav>{back ? <Link href="/">‹ All lists</Link> : <span className="brand">Couchlist</span>}</nav>
      {title && <h1>{title}</h1>}
      {children}
    </main>
  );
}

function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="error" role="alert">
      {children}
    </p>
  );
}

/** Runs an action, tracking whether it is busy and whether it failed. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const error = failed && <ErrorNote>That didn't work. Check your connection and try again.</ErrorNote>;
  return { busy, run, error };
}

const SIGN_IN_ERRORS: Record<string, string> = {
  signup_not_allowed: "This Google account isn't approved yet. Ask someone with a list to send you an invite link.",
  email_not_verified: "Google hasn't verified this account's email address, so it can't be used here.",
};

function GoogleButton() {
  const { busy, run, error } = useAction();
  return (
    <>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            const { pathname } = window.location;
            const res = await auth.signIn.social({ provider: "google", callbackURL: pathname, errorCallbackURL: pathname });
            if (res.error) throw new Error(res.error.message);
          })
        }
      >
        Continue with Google
      </button>
      {error}
    </>
  );
}

function SignInError() {
  const code = new URLSearchParams(window.location.search).get("error");
  return code && <ErrorNote>{SIGN_IN_ERRORS[code] ?? "Sign-in didn't finish. Please try again."}</ErrorNote>;
}

function SignIn() {
  return (
    <Page title="What are we watching?">
      <p>One list of movies and shows, shared with the people on your couch.</p>
      <SignInError />
      <GoogleButton />
    </Page>
  );
}

function Invite({ token, user }: { token: string; user?: User }) {
  const invite = useApi<{ listName: string; invitedBy: string }>(`/invites/${encodeURIComponent(token)}`);
  const [, navigate] = useLocation();
  const { busy, run, error } = useAction();

  if (invite.error instanceof ApiError && invite.error.status === 404) {
    return (
      <Page title="This invite can't be used">
        <p>It may have expired, been cancelled, or already been used. Ask for a new link.</p>
        <Link href="/">Go to Couchlist</Link>
      </Page>
    );
  }
  if (invite.error) {
    return (
      <Page>
        <ErrorNote>Couldn't load this invite.</ErrorNote>
        <button onClick={invite.reload}>Try again</button>
      </Page>
    );
  }
  if (!invite.data) return <Page>Loading…</Page>;
  return (
    <Page title={`Join “${invite.data.listName}”`}>
      <p>{invite.data.invitedBy} invited you to share this list. You'll be able to edit it and invite others.</p>
      <SignInError />
      {user ? (
        <>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const { listId } = await api<{ listId: string }>(`/invites/${encodeURIComponent(token)}/accept`, "POST");
                navigate(`/lists/${listId}`, { replace: true });
              })
            }
          >
            Join list
          </button>
          {error}
          <p className="muted">Signed in as {user.email}</p>
        </>
      ) : (
        <GoogleButton />
      )}
    </Page>
  );
}

function Home({ user }: { user: User }) {
  const lists = useApi<ListSummary[]>("/lists");
  const [, navigate] = useLocation();
  const [name, setName] = useState("");
  const { busy, run, error } = useAction();

  function create(e: FormEvent) {
    e.preventDefault();
    run(async () => {
      const { id } = await api<{ id: string }>("/lists", "POST", { name });
      navigate(`/lists/${id}`);
    });
  }

  return (
    <Page title="Your lists">
      {lists.error && <ErrorNote>Couldn't load your lists.</ErrorNote>}
      {lists.data?.length === 0 && <p>You don't have any lists yet. Name your first one below.</p>}
      <ul>
        {lists.data?.map((l) => (
          <li key={l.id}>
            <Link href={`/lists/${l.id}`} className="row">
              <strong>{l.name}</strong>
              <span className="muted">{l.memberCount === 1 ? "Just you" : `${l.memberCount} people`}</span>
            </Link>
          </li>
        ))}
      </ul>
      <form onSubmit={create}>
        <label htmlFor="name">New list name</label>
        <input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoComplete="off" />
        <button disabled={busy || !name.trim()}>Create list</button>
      </form>
      {error}
      <footer>
        <span className="muted">{user.email}</span>
        <button className="quiet" onClick={() => auth.signOut()}>
          Sign out
        </button>
      </footer>
    </Page>
  );
}

function List({ id, user }: { id: string; user: User }) {
  const list = useApi<ListDetail>(`/lists/${id}`);
  const [, navigate] = useLocation();
  const [link, setLink] = useState<string>();
  const [copied, setCopied] = useState(false);
  const { busy, run, error } = useAction();

  if (list.error) {
    return (
      <Page back title="Couldn't open this list">
        <p>It may have been deleted, or you may no longer be a member.</p>
      </Page>
    );
  }
  if (!list.data) return <Page back>Loading…</Page>;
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
    <Page back title={name}>
      <p>Movies and shows are coming next. For now you can get everyone on the list.</p>

      <h2>People</h2>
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
