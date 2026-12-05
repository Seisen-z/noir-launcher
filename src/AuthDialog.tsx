import { useToastMessage } from "./Toasts";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { ShieldCheck, Mail } from "lucide-react";
import { Modal } from "./components";
import { cloud, configured } from "./cloud";
import { desktop, native } from "./native";
type Ticket = { id: string; url: string };
type Callback = {
  access_token?: string;
  refresh_token?: string;
  error?: string;
} | null;
const errorMessage = (error: unknown) => {
  const value = error as { code?: string; message?: string };
  if (
    value?.code === "email_not_confirmed" ||
    /^Email not confirmed$/i.test(value?.message || "")
  )
    return "Your email is not confirmed yet. Open the latest confirmation email and click its link, then try again.";
  if (
    value?.code === "over_email_send_rate_limit" ||
    value?.code === "over_request_rate_limit"
  )
    return "Too many email requests. Wait before requesting another confirmation email.";
  if (value?.code === "email_address_not_authorized")
    return "Supabase's default email service can send only to this project's authorized email addresses. Use your project account email.";
  return value?.message || String(error);
};
export function AuthDialog({
  onClose,
  onAuthenticated,
}: {
  onClose: () => void;
  onAuthenticated: (notice: string) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin"),
    [email, setEmail] = useState(""),
    [password, setPassword] = useState("");
  const [confirmationEmail, setConfirmationEmail] = useState<string | null>(
      null,
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useToastMessage("error"),
    [notice, setNotice] = useToastMessage("info", "Email confirmation");
  const [resendAt, setResendAt] = useState(0),
    [now, setNow] = useState(Date.now());
  const pending = useRef(false),
    link = useRef<Ticket | null>(null),
    savedPassword = useRef(""),
    expectedEmail = useRef("");
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= resendAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  useEffect(
    () => () => {
      savedPassword.current = "";
      const current = link.current;
      if (current)
        native("auth_link_cancel", { id: current.id }).catch(() => {});
    },
    [],
  );
  const cooldown = () => {
    const time = Date.now();
    setNow(time);
    setResendAt(time + 60000);
  };
  const run = async (task: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!desktop) throw Error("Open the Noir desktop app to sign in.");
      if (!configured)
        throw Error("Noir's account connection is not configured.");
      await task();
    } catch (error) {
      setError(errorMessage(error));
      const value = error as { code?: string };
      if (
        value?.code === "over_email_send_rate_limit" ||
        value?.code === "over_request_rate_limit"
      )
        cooldown();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const ensureLink = async (address: string, renew = false) => {
    if (renew || expectedEmail.current !== address || !link.current) {
      if (link.current)
        await native("auth_link_cancel", { id: link.current.id });
      link.current = await native<Ticket>("auth_link_start");
      expectedEmail.current = address;
    }
    return link.current!;
  };
  const finish = () => {
    savedPassword.current = "";
    setPassword("");
    onAuthenticated("Email confirmed. Signed in to Noir.");
  };
  const acceptCallback = async (value: Callback) => {
    if (!value) return false;
    if (value.error) {
      const current = link.current;
      link.current = null;
      if (current) await native("auth_link_cancel", { id: current.id });
      throw Error(value.error);
    }
    if (!value.access_token || !value.refresh_token)
      throw Error(
        "The confirmation did not include a sign-in session. Sign in after confirming your email.",
      );
    const { data, error } = await cloud.auth.getUser(value.access_token);
    if (error) throw error;
    if (
      data.user.email?.toLowerCase() !== expectedEmail.current.toLowerCase() ||
      !data.user.email_confirmed_at
    )
      throw Error(
        "This confirmation belongs to a different email or has not been verified. Sign in with your own account.",
      );
    const session = await cloud.auth.setSession({
      access_token: value.access_token,
      refresh_token: value.refresh_token,
    });
    if (session.error) throw session.error;
    if (!session.data.session)
      throw Error(
        "Confirmation succeeded but sign-in could not finish. Sign in again.",
      );
    finish();
    return true;
  };
  useEffect(() => {
    if (!confirmationEmail || !desktop) return;
    let active = true;
    const receive = async () => {
      if (!active || pending.current || !link.current) return;
      const current = link.current;
      try {
        const value = await native<Callback>("auth_link_result", {
          id: current.id,
        });
        if (active && value && link.current?.id === current.id)
          await run(() => acceptCallback(value).then(() => {}));
      } catch (error) {
        if (active) setError(errorMessage(error));
      }
    };
    const listener = listen<{ id: string }>("panther-email-link", (event) => {
      if (event.payload.id === link.current?.id) void receive();
    });
    listener
      .then(() => {
        if (active) void receive();
      })
      .catch((error) => {
        if (active) setError(errorMessage(error));
      });
    return () => {
      active = false;
      listener.then((stop) => stop()).catch(() => {});
    };
  }, [confirmationEmail]);
  const resend = async (address: string) => {
    const current = await ensureLink(address, true);
    const { error } = await cloud.auth.resend({
      type: "signup",
      email: address,
      options: { emailRedirectTo: current.url },
    });
    if (error) throw error;
    cooldown();
    setNotice(
      "A new confirmation email was requested. Check your inbox and spam folder.",
    );
  };
  const enterConfirmation = () =>
    run(async () => {
      const address = email.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address))
        throw Error("Enter your account email first.");
      savedPassword.current = password;
      setPassword("");
      setConfirmationEmail(address);
      if (wait === 0) await resend(address);
    });
  const authenticate = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      const address = email.trim();
      if (mode === "signin") {
        const result = await cloud.auth.signInWithPassword({
          email: address,
          password,
        });
        if (
          result.error?.code === "email_not_confirmed" ||
          /^Email not confirmed$/i.test(result.error?.message || "")
        ) {
          savedPassword.current = password;
          setPassword("");
          setConfirmationEmail(address);
          await resend(address);
          return;
        }
        if (result.error) throw result.error;
        if (!result.data.session)
          throw Error("Sign-in did not return a session. Please try again.");
        setPassword("");
        onAuthenticated("Signed in to Noir.");
      } else {
        const current = await ensureLink(address);
        const result = await cloud.auth.signUp({
          email: address,
          password,
          options: { emailRedirectTo: current.url },
        });
        if (result.error) throw result.error;
        if (result.data.session) {
          setPassword("");
          onAuthenticated("Signed in to Noir.");
          return;
        }
        savedPassword.current = password;
        setPassword("");
        setConfirmationEmail(address);
        cooldown();
      }
    });
  };
  const checkConfirmation = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      if (!confirmationEmail) return;
      if (link.current) {
        const value = await native<Callback>("auth_link_result", {
          id: link.current.id,
        });
        if (value && !value.error && (await acceptCallback(value))) return;
      }
      const secret = savedPassword.current || password;
      if (!secret)
        throw Error(
          "Enter your password to sign in after confirming your email.",
        );
      const { data, error } = await cloud.auth.signInWithPassword({
        email: confirmationEmail,
        password: secret,
      });
      if (error) throw error;
      if (!data.session)
        throw Error("Sign-in did not return a session. Please try again.");
      finish();
    });
  };
  const back = () => {
    if (pending.current) return;
    const current = link.current;
    link.current = null;
    if (current) native("auth_link_cancel", { id: current.id }).catch(() => {});
    savedPassword.current = "";
    setConfirmationEmail(null);
    setPassword("");
    setError("");
    setNotice("");
    setMode("signin");
  };
  const switchMode = (value: "signin" | "signup") => {
    if (pending.current) return;
    setMode(value);
    setPassword("");
    setError("");
    setNotice("");
  };
  return (
    <Modal
      title={
        confirmationEmail
          ? "Check your confirmation email"
          : mode === "signin"
            ? "Welcome to Noir."
            : "Your collection awaits."
      }
      onClose={() => {
        if (!pending.current) onClose();
      }}
    >
      {confirmationEmail ? (
        <section className="confirmation-panel">
          <div className="confirmation-recipient">
            <span className="confirmation-icon">
              <Mail size={22} aria-hidden="true" />
            </span>
            <div>
              <p>Check the inbox for</p>
              <strong>{confirmationEmail}</strong>
            </div>
          </div>
          <p className="confirmation-instructions">
            Open the confirmation link in your email. Keep Noir open to sign
            in automatically when you return.
          </p>
          <div className="confirmation-waiting">
            <span aria-hidden="true" />
            Waiting for email confirmation
          </div>
          <form onSubmit={checkConfirmation}>
            {!savedPassword.current && (
              <label className="field">
                <span>Password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                  placeholder="Your password"
                />
              </label>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="button primary full" disabled={busy || !desktop}>
              {busy ? "Checking..." : "I've confirmed my email"}
            </button>
          </form>
          <div className="confirmation-actions">
            <button
              className="button subtle"
              disabled={busy || wait > 0}
              onClick={() => run(() => resend(confirmationEmail))}
            >
              {wait > 0
                ? `Resend email in ${wait}s`
                : "Resend confirmation email"}
            </button>
            <button className="button subtle" disabled={busy} onClick={back}>
              Back to sign in
            </button>
          </div>
          <div className="confirmation-help">
            <p>
              No email yet? Check your spam folder before requesting another.
            </p>
            <p>
              Confirmed on another device? Use the button above to finish
              signing in.
            </p>
          </div>
        </section>
      ) : (
        <>
          <p className="modal-intro">
            One account for your library, settings, playtime, and private saves.
          </p>
          <div className="auth-tabs">
            <button
              className={mode === "signin" ? "active" : ""}
              disabled={busy}
              onClick={() => switchMode("signin")}
            >
              Sign in
            </button>
            <button
              className={mode === "signup" ? "active" : ""}
              disabled={busy}
              onClick={() => switchMode("signup")}
            >
              Create account
            </button>
          </div>
          <form onSubmit={authenticate}>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={busy}
                placeholder="you@example.com"
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                type="password"
                autoComplete={
                  mode === "signin" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={mode === "signup" ? 8 : 1}
                disabled={busy}
                placeholder={
                  mode === "signup" ? "At least 8 characters" : "Your password"
                }
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button className="button primary full" disabled={busy || !desktop}>
              {busy
                ? "Connecting..."
                : mode === "signin"
                  ? "Sign in to Noir"
                  : "Create account"}
            </button>
            <p className="form-note">
              <ShieldCheck size={14} />
              Your account and save files stay private.
            </p>
          </form>
          {mode === "signin" && (
            <button
              className="button subtle full"
              disabled={busy}
              onClick={enterConfirmation}
            >
              Resend account confirmation
            </button>
          )}
        </>
      )}
    </Modal>
  );
}
