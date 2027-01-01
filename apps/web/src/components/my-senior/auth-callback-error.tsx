"use client";

export function AuthCallbackError({ failed }: { failed: boolean }) {
  if (!failed) return null;
  return (
    <div className="empty-state" role="alert">
      <h2>Sign-in did not complete</h2>
      <p>
        The sign-in link is invalid or expired. Request a new link to continue. Guest research on
        this device is unchanged.
      </p>
      <p>
        <a
          className="button button--primary"
          href="#senior-account-email"
          onClick={(event) => {
            const field = document.getElementById("senior-account-email");
            if (!(field instanceof HTMLElement)) return;
            event.preventDefault();
            if (typeof field.scrollIntoView === "function") {
              field.scrollIntoView({ block: "center" });
            }
            field.focus();
          }}
        >
          Request a new sign-in link
        </a>
      </p>
    </div>
  );
}
