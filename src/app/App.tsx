import { type FormEvent, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import { Add } from "./Add";
import { ApiError, api, auth, type Role, type User, useApi } from "./api";
import { Import } from "./Import";
import { People } from "./People";
import { ErrorNote, Page, useAction } from "./ui";
import { Watchlist } from "./Watchlist";

type ListSummary = { id: string; name: string; role: Role; memberCount: number };
export function App() {
  const session = auth.useSession();
  if (session.isPending) return <Page>Loading…</Page>;
  const user = session.data?.user;
  return (
    <Switch>
      <Route path="/invite/:token">{({ token }) => <Invite key={token} token={token} user={user} />}</Route>
      <Route path="/lists/:id">{({ id }) => (user ? <Watchlist key={id} id={id} /> : <SignIn />)}</Route>
      <Route path="/lists/:id/add">{({ id }) => (user ? <Add key={id} id={id} /> : <SignIn />)}</Route>
      <Route path="/lists/:id/import">{({ id }) => (user ? <Import key={id} id={id} /> : <SignIn />)}</Route>
      <Route path="/lists/:id/people">{({ id }) => (user ? <People key={id} id={id} user={user} /> : <SignIn />)}</Route>
      <Route path="/">{user ? <Home user={user} /> : <SignIn />}</Route>
      <Route>
        <Page title="Page not found">
          <Link href="/">Go to your lists</Link>
        </Page>
      </Route>
    </Switch>
  );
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
      <p className="muted small">
        This product uses the <a href="https://www.themoviedb.org">TMDB</a> API but is not endorsed or certified by TMDB. Streaming
        availability by <a href="https://www.justwatch.com">JustWatch</a>.
      </p>
    </Page>
  );
}
