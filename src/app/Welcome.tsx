import { useSyncExternalStore } from "react";
import { auth } from "./api";
import { readSetting, subscribe, writeSetting } from "./offline";
import { Sheet } from "./ui";

/** A short introduction, shown once per person the first time they open a list. */
export function Welcome({ name }: { name: string }) {
  const seen = useSyncExternalStore(subscribe, () => readSetting<boolean>("welcomed"));
  if (seen) return null;
  const finish = () => {
    // Saved here as well, so it stays closed even if the request doesn't get through.
    writeSetting("welcomed", true);
    void auth.updateUser({ welcomed: true }).catch(() => {});
  };
  return (
    <Sheet title="Welcome to Couchlist" onClose={finish}>
      {(close) => (
        <>
          <h2 tabIndex={-1}>Welcome, {name}!</h2>
          <p>Everyone on this list sees the same movies and shows.</p>
          <ul className="tips">
            <li>
              <strong>Add something to watch</strong>
              Tap <b>+ Add</b> and search for a movie or show.
            </li>
            <li>
              <strong>Mark it watched</strong>
              Tap a poster for details, to leave a note, or to mark it watched.
            </li>
            <li>
              <strong>See what you can stream</strong>
              Tap <b>Our services</b> and choose the ones you have.
            </li>
            <li>
              <strong>Share the couch</strong>
              Tap <b>People</b> to invite someone with a link.
            </li>
          </ul>
          <button onClick={close}>Got it</button>
        </>
      )}
    </Sheet>
  );
}
