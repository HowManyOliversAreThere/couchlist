import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "wouter";

export function Page(props: {
  title?: string;
  back?: { href: string; label: string };
  /** Shown at the top right of the curtain. */
  links?: ReactNode;
  /** Shown inside the curtain, under the title. */
  header?: ReactNode;
  children: ReactNode;
}) {
  const { title, back, links, header, children } = props;
  return (
    <>
      <header className="curtain">
        <nav>
          {back ? <Link href={back.href}>‹ {back.label}</Link> : <span className="brand">Couchlist</span>}
          {links && <div className="links">{links}</div>}
        </nav>
        {title && <h1>{title}</h1>}
        {header}
      </header>
      <main>{children}</main>
    </>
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

/** A sheet that slides over the page. `children` gets a function that closes it. */
export function Sheet(props: { title: string; onClose: () => void; children: (close: () => void) => ReactNode }) {
  const { title, onClose, children } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={onClose}
      // The dialog has no padding, so a click on the element itself is a click outside its content.
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="sheet">{children(close)}</div>
    </dialog>
  );
}

/** Two people on a couch in front of a glowing screen. */
export function CouchScene() {
  return (
    <svg className="scene" viewBox="0 0 400 300" aria-hidden="true">
      <defs>
        <linearGradient id="glow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe9b0" />
          <stop offset="1" stopColor="#ffc857" />
        </linearGradient>
        <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffc857" stopOpacity=".45" />
          <stop offset="1" stopColor="#ffc857" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M62 140h276l62 160H0z" fill="url(#beam)" />
      <rect x="56" y="10" width="288" height="146" rx="10" fill="#2a0716" />
      <rect x="64" y="18" width="272" height="130" rx="5" fill="url(#glow)" />
      <circle cx="262" cy="62" r="24" fill="#fff6dd" />
      <path d="M64 120q50-52 98-16 40-40 84-6 44-22 90 6v39a5 5 0 0 1-5 5H69a5 5 0 0 1-5-5z" fill="#e2703a" />
      <path d="M64 136q60-28 128-8 70-24 144 2v13a5 5 0 0 1-5 5H69a5 5 0 0 1-5-5z" fill="#9c2f3f" />
      <circle cx="158" cy="186" r="25" fill="#3b0d20" />
      <path d="M133 180q4-28 28-27 24 2 23 31-10-14-25-13-17 0-26 9z" fill="#1f0510" />
      <circle cx="240" cy="190" r="23" fill="#54162c" />
      <path d="M215 210q-4-46 26-46 30 2 24 46-6 8-12 2-14 6-26 0-6 4-12-2z" fill="#1f0510" />
      <path d="M62 236q0-26 28-26h220q28 0 28 26v64H62z" fill="#d9486a" />
      <path d="M62 250q0-26 28-26h220q28 0 28 26v50H62z" fill="#b92f54" />
      <path d="M200 224v76" stroke="#8f1d3f" strokeWidth="3" />
      <path d="M36 300v-34q0-18 20-18t20 18v34zM324 300v-34q0-18 20-18t20 18v34z" fill="#d9486a" />
      <path d="M188 190h26l-4 30h-18z" fill="#fff6dd" />
      <path d="M194 190l2 30M201 190v30M208 190l-2 30" stroke="#b92f54" strokeWidth="3" />
      <g fill="#ffe9b0">
        <circle cx="191" cy="187" r="6" />
        <circle cx="200" cy="183" r="7" />
        <circle cx="210" cy="187" r="6" />
      </g>
    </svg>
  );
}
