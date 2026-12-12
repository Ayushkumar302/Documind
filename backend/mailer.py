"""Sending emails (only used for account verification).

With RESEND_API_KEY set, emails go out through Resend's HTTP API.
Without it (local development) the email is printed to the server log, so you
can copy the verification link from the terminal.
"""

import json
import urllib.request

from config import EMAIL_FROM, RESEND_API_KEY


def send_email(to: str, subject: str, text: str) -> None:
    if not RESEND_API_KEY:
        print(f"\n[mailer] (dev, not sent) To: {to}\nSubject: {subject}\n{text}\n")
        return
    request = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps({"from": EMAIL_FROM, "to": [to], "subject": subject, "text": text}).encode(),
        headers={"Authorization": f"Bearer {RESEND_API_KEY}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=15):
            pass
    except Exception as e:
        # Never crash a request because email failed; the user can ask for a new link.
        print(f"[mailer] failed to send to {to}: {e}")
