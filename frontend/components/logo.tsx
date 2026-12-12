// DocuMind's mark: a chat bubble shaped like a page (folded corner = document,
// bubble tail = chat) with an orange bookmark ribbon (= the page citation).
// The same drawing is used for the favicon in app/icon.svg.

export function LogoMark({
  className = "size-7",
  animated = false, // ribbon drops in when the mark appears
  thinking = false, // ribbon bobs while an answer is being written
}: {
  className?: string;
  animated?: boolean;
  thinking?: boolean;
}) {
  const ribbon = thinking ? "ribbon-think" : animated ? "ribbon-drop" : "";
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#0b0f14" />
      {/* Page-shaped speech bubble */}
      <path
        d="M10 6.5h9.5L25 12v9a2.5 2.5 0 0 1-2.5 2.5H15l-4.5 4v-4H10A2.5 2.5 0 0 1 7.5 21V9A2.5 2.5 0 0 1 10 6.5Z"
        fill="#e8f3f8"
      />
      {/* Folded corner */}
      <path d="M19.5 6.5 25 12h-3.5a2 2 0 0 1-2-2Z" fill="#a6d8ec" />
      {/* Lines of text */}
      <rect x="11" y="17" width="10" height="1.7" rx="0.85" fill="#0b0f14" opacity="0.75" />
      <rect x="11" y="20" width="6.5" height="1.7" rx="0.85" fill="#0b0f14" opacity="0.75" />
      {/* Orange bookmark ribbon: the citation */}
      <path className={ribbon} d="M11 5.5h4.2v8.3l-2.1-1.7-2.1 1.7Z" fill="#ff8f3f" />
    </svg>
  );
}
