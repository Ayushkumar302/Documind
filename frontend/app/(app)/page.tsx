import LibraryView from "./library-view";

// The library renders in the browser only (the login token lives in
// localStorage), so it can't be part of an instant static shell. Opt out of
// Next's instant-navigation validation for this page.
export const instant = false;

export default function LibraryPage() {
  return <LibraryView />;
}
