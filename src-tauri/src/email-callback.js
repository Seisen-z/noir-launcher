(async () => {
  const params = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  history.replaceState(null, "", location.pathname);
  const heading = document.getElementById("heading"), message = document.getElementById("message");
  const error = params.get("error_description");
  const access_token = params.get("access_token"), refresh_token = params.get("refresh_token");
  const result = error ? { error } : access_token && refresh_token ? { access_token, refresh_token } : { error: "The confirmation link did not include a sign-in session. Return to Noir and choose I've confirmed my email." };
  try {
    const response = await fetch(location.pathname, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(result) });
    if (!response.ok) throw Error("Noir could not receive the confirmation.");
    heading.textContent = error || result.error ? "Check your confirmation link" : "Return to Noir";
    message.textContent = error || result.error || "Your confirmation has been sent to Noir. You can close this tab and return to the app.";
  } catch {
    heading.textContent = "Return to Noir";
    message.textContent = "Open Noir and choose I've confirmed my email, then sign in. If the link has expired, request a new confirmation email.";
  }
})();
