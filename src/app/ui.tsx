import { type ReactNode, useState } from "react";
import { Link } from "wouter";

export function Page({ title, back, children }: { title?: string; back?: { href: string; label: string }; children: ReactNode }) {
  return (
    <main>
      <nav>{back ? <Link href={back.href}>‹ {back.label}</Link> : <span className="brand">Couchlist</span>}</nav>
      {title && <h1>{title}</h1>}
      {children}
    </main>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p className="error" role="alert">
      {children}
    </p>
  );
}

/** Runs an action, tracking whether it is busy and whether it failed. */
export function useAction() {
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
