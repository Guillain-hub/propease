"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

export default function TenantLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeRequested, setCodeRequested] = useState(false);
  const [passwordMode, setPasswordMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleLinkPending, setGoogleLinkPending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("googleLink") === "required") {
      setEmail(params.get("email") ?? "");
      setCodeRequested(true);
      setGoogleLinkPending(true);
      setResendCooldown(60);
      setMessage(
        "Enter the verification code sent to your email to securely link Google to your PropEase account.",
      );
    } else if (params.get("googleFallback") === "otp") {
      setMessage(
        "Google couldn't sign in silently in this browser. Enter the email on your lease to continue with a verification code.",
      );
    } else if (params.get("noAccess") === "1") {
      setError("This account does not have an active tenant profile.");
    } else if (params.get("sessionExpired") === "1") {
      setError("Your session has expired. Please sign in again.");
    } else if (params.get("authError") === "google") {
      setError(
        "Google sign-in could not be completed. Confirm the email on your lease or try another sign-in method.",
      );
    }
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const loginRes = await fetch(`${API}/auth/tenant-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });

      if (!loginRes.ok) {
        const data = await loginRes.json().catch(() => ({}));
        throw new Error(data?.message ?? "Invalid email or password.");
      }

      router.replace("/auth-redirect?flow=tenant");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    setMessage(null);
    if (!email.trim()) {
      setError("Enter the email address registered on your tenancy.");
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(`${API}/auth/tenant-login/request-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const apiMessage = Array.isArray(data?.message)
          ? data.message.join(". ")
          : data?.message;
        throw new Error(apiMessage ?? "A sign-in code could not be sent.");
      }
      setCodeRequested(true);
      setCode("");
      setResendCooldown(60);
      setMessage(data.message ?? "If an account exists with this email, a verification code has been sent.");
    } catch (requestError: unknown) {
      setError(requestError instanceof Error ? requestError.message : "A sign-in code could not be sent.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      const response = await fetch(`${API}/auth/tenant-login/verify-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, code }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const apiMessage = Array.isArray(data?.message)
          ? data.message.join(". ")
          : data?.message;
        throw new Error(apiMessage ?? "The sign-in code is invalid or expired.");
      }
      router.replace("/auth-redirect?flow=tenant");
    } catch (requestError: unknown) {
      setError(requestError instanceof Error ? requestError.message : "The sign-in code is invalid or expired.");
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleLogin() {
    setError(null);
    setMessage(null);
    setGoogleLoading(true);
    try {
      const res = await fetch(`${API}/auth/google/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ flow: "tenant" }),
      });
      if (!res.ok) throw new Error("Could not start Google sign-in.");
      const { authorizationUrl } = await res.json();
      window.location.href = authorizationUrl;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Google sign-in failed.");
      setGoogleLoading(false);
    }
  }

  return (
    <section className="auth-page">
      {/* Left: auth card */}
      <div className="auth-card">
        <span className="brand">
          <span className="brand-icon">
            <span />
            <span />
          </span>
          PropEase
        </span>

        <span className="eyebrow" style={{ marginTop: 20 }}>
          <span className="eyebrow-dot" />
          TENANT PORTAL
        </span>

        <h1>Welcome to PropEase</h1>
        <p className="auth-intro">
          Enter the email on your lease and we’ll send you a sign-in code. No password needed.
        </p>

        <form
          className="auth-form"
          onSubmit={(event) => {
            if (passwordMode) void handleEmailLogin(event);
            else if (codeRequested) void handleVerifyCode(event);
            else void handleRequestCode(event);
          }}
        >
          {!googleLinkPending && <button
            type="button"
            className="auth-google-button"
            onClick={handleGoogleLogin}
            disabled={googleLoading || loading}
          >
            <span className="auth-google-mark">G</span>
            {googleLoading ? "Redirecting…" : "Continue with Google"}
          </button>}

          {!googleLinkPending && <span className="auth-divider">or continue with an email code</span>}

          <div className="form-field">
            <label htmlFor="tenant-email">Email address</label>
            <input
              id="tenant-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setCodeRequested(false);
                setCode("");
                setResendCooldown(0);
                setMessage(null);
              }}
              placeholder="you@example.com"
              disabled={loading || googleLoading}
              readOnly={googleLinkPending}
            />
          </div>

          {passwordMode ? (
            <div className="form-field">
              <label htmlFor="tenant-password">Password</label>
              <input
                id="tenant-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                disabled={loading || googleLoading}
              />
            </div>
          ) : codeRequested ? (
            <div className="form-field">
              <label htmlFor="tenant-code">6-digit email code</label>
              <input
                id="tenant-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Enter your code"
                disabled={loading || googleLoading}
              />
            </div>
          ) : null}

          {error && (
            <div className="auth-feedback auth-feedback-error">{error}</div>
          )}
          {message && (
            <div className="auth-feedback auth-feedback-success" role="status">{message}</div>
          )}

          <button
            type="submit"
            className="button button-primary"
            disabled={loading || googleLoading}
          >
            {loading
              ? passwordMode ? "Signing in…" : codeRequested ? "Verifying…" : "Sending code…"
              : passwordMode ? "Sign in" : codeRequested ? "Verify code" : "Send sign-in code"}
          </button>
        </form>

        {!googleLinkPending && <div className="tenant-login-method-toggle">
          <button type="button" onClick={() => {
            setPasswordMode((current) => !current);
            setCodeRequested(false);
            setCode("");
            setError(null);
            setMessage(null);
          }}>
            {passwordMode ? "Use email code instead" : "Use password instead"}
          </button>
          {passwordMode && <Link href="/forgot-password">Forgot password?</Link>}
          {!passwordMode && codeRequested && (
            <button type="button" disabled={loading || googleLoading || resendCooldown > 0} onClick={() => void handleRequestCode()}>
              {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend code"}
            </button>
          )}
        </div>}
        {googleLinkPending && (
          <div className="tenant-login-method-toggle">
            <button type="button" disabled={loading || googleLoading || resendCooldown > 0} onClick={() => void handleRequestCode()}>
              {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : "Resend code"}
            </button>
          </div>
        )}

        <p className="auth-switch">
          Are you a property manager?{" "}
          <Link href="/login">Manager login →</Link>
        </p>
      </div>

      {/* Right: decorative side panel */}
      <div className="auth-side">
        <div className="auth-side-decoration">
          <span />
          <span />
        </div>
        <span className="eyebrow">
          <span className="eyebrow-dot" />
          YOUR RENTAL, SIMPLIFIED
        </span>
        <h2>
          Everything about your home.{" "}
          <span>Right here.</span>
        </h2>
        <p>
          View your lease, track payments, report repairs, and stay connected
          with your property manager.
        </p>
        <div className="auth-side-mark">T</div>
      </div>
    </section>
  );
}
