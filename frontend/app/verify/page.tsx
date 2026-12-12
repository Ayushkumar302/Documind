import VerifyView from "./verify-view";

// The link in the confirmation email opens this page. It runs in the browser
// only (it saves the session in localStorage), so opt out of instant validation.
export const instant = false;

export default function VerifyPage() {
  return <VerifyView />;
}
