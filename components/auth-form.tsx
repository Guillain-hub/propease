"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, Mail } from "lucide-react";

type AuthFormProps = { mode: "login" | "register" };
type ApiError = { message?: string | string[] };

async function readApiResponse<T>(response: Response): Promise<T> {
  const body = await response.text();
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(
      response.status >= 500
        ? `The PropEase API returned an unexpected response (HTTP ${response.status}). Check that the API server is running and review its logs.`
        : `The PropEase API returned a non-JSON response (HTTP ${response.status}).`,
    );
  }
}

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [invitationToken, setInvitationToken] = useState("");
  const [loginMethod, setLoginMethod] = useState<"choice" | "password" | "otp">(
    "choice",
  );
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [email, setEmail] = useState("");
  const [otpLinkRequired, setOtpLinkRequired] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [tenantFlow, setTenantFlow] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const isRegister = mode === "register";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setTenantFlow(params.get("flow") === "tenant");
    setInvitationToken(params.get("invitation") ?? "");
    if (!isRegister && params.get("googleFallback") === "otp") {
      setExpanded(true);
      setLoginMethod("otp");
    }
    if (!isRegister && params.get("googleLink") === "required") {
      setExpanded(true);
      setLoginMethod("otp");
      setOtpRequested(true);
      setOtpLinkRequired(true);
      setEmail(params.get("email") ?? "");
      setResendCooldown(60);
      setFeedback("Enter the verification code sent to your email to securely link Google to your PropEase account.");
    }
    if (params.get("authError") === "google") {
      setFeedback("Google sign-in could not be completed. Try again or use email and password.");
    } else if (params.get("sessionExpired") === "1") {
      setFeedback("Your session has expired. Please sign in again.");
    } else if (params.get("noAccess") === "1") {
      setFeedback("No active tenant profile is linked to this account. Contact your property manager.");
    }
  }, [isRegister]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function continueWithGoogle() {
    setSubmitting(true);
    setFeedback("");
    try {
      const response = await fetch(`${apiBaseUrl}/auth/google/start`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flow: isRegister ? "register" : tenantFlow ? "tenant" : "login",
          ...(invitationToken ? { invitationToken } : {}),
        }),
      });
      const result = await readApiResponse<ApiError & { authorizationUrl?: string }>(response);
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(
          Array.isArray(result.message)
            ? result.message.join(". ")
            : result.message || "Google sign-in is currently unavailable.",
        );
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not start Google sign-in.");
      setSubmitting(false);
    }
  }

  async function submitEmailCode(verifyOverride?: boolean) {
    const verifyCode = verifyOverride ?? otpRequested;
    if (!email.trim()) {
      setFeedback("Enter your email address first.");
      return;
    }
    if (verifyCode && !/^\d{6}$/.test(otpCode)) {
      setFeedback("Enter the 6-digit verification code.");
      return;
    }

    setSubmitting(true);
    setFeedback("");
    try {
      const codeEndpoint = tenantFlow
        ? `${apiBaseUrl}/auth/tenant-login/${verifyCode ? "verify-code" : "request-code"}`
        : `${apiBaseUrl}/auth/email-code/${verifyCode ? "verify" : "request"}`;
      const response = await fetch(codeEndpoint, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            verifyCode
              ? { email: email.trim(), code: otpCode }
              : { email: email.trim() },
          ),
      });
      const result = await readApiResponse<ApiError>(response);
      if (!response.ok) {
        throw new Error(
          Array.isArray(result.message)
            ? result.message.join(". ")
            : result.message || "We couldn't complete your request.",
        );
      }
      if (verifyCode) {
        router.replace(
          isRegister
            ? "/onboarding"
            : tenantFlow
              ? "/auth-redirect?flow=tenant"
              : "/auth-redirect",
        );
        return;
      }
      setOtpRequested(true);
      setOtpCode("");
      setResendCooldown(60);
      setFeedback("If an account exists with this email, a 6-digit code has been sent.");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Could not send the verification code.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isRegister && loginMethod === "otp") {
      await submitEmailCode(otpRequested);
      return;
    }
    setSubmitting(true);
    setFeedback("");
    const formData = new FormData(event.currentTarget);
    const password = String(formData.get("password") ?? "");
    if (isRegister) {
      const confirmPassword = String(formData.get("confirmPassword") ?? "");
      if (password !== confirmPassword) {
        setFeedback("Passwords do not match.");
        setSubmitting(false);
        return;
      }
    }

    const payload = isRegister
      ? {
          name: String(formData.get("name") ?? "").trim(),
          email: String(formData.get("email") ?? "").trim(),
          password,
          ...(invitationToken ? { invitationToken } : {}),
        }
      : {
          email: String(formData.get("email") ?? "").trim(),
          password,
        };

    try {
      const authRoute = isRegister
        ? "register"
        : tenantFlow
          ? "tenant-login"
          : "login";
      const response = await fetch(`${apiBaseUrl}/auth/${authRoute}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await readApiResponse<ApiError>(response);
      if (!response.ok) {
        throw new Error(
          Array.isArray(result.message)
            ? result.message.join(". ")
            : result.message || "We couldn't complete your request.",
        );
      }
      if (isRegister) {
        window.location.assign("/onboarding");
        return;
      }
      router.replace(tenantFlow ? "/auth-redirect?flow=tenant" : "/auth-redirect");
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Something went wrong.");
      setSubmitting(false);
    }
  }

  return (
    <form className="stripe-auth-form" onSubmit={handleSubmit} ref={formRef}>
      {!expanded ? (
        <div className="stripe-auth-options">
          <button type="button" className="stripe-google-button" onClick={() => void continueWithGoogle()} disabled={submitting}>
            <span className="stripe-google-icon" aria-hidden="true">
              <svg viewBox="0 0 18 18" width="18" height="18">
                <path fill="#4285F4" d="M17.64 9.2c0-.63-.06-1.23-.16-1.8H9v3.4h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.71-1.57 2.68-3.88 2.68-6.58z"/>
                <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.22l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18z"/>
                <path fill="#FBBC05" d="M3.96 10.67A5.41 5.41 0 0 1 3.68 9c0-.58.1-1.15.28-1.67V4.99H.96A9 9 0 0 0 0 9c0 1.45.35 2.82.96 4.01l3-2.34z"/>
                <path fill="#EA4335" d="M9 3.58c1.32 0 2.51.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.99l3 2.34C4.67 5.16 6.66 3.58 9 3.58z"/>
              </svg>
            </span>
            Continue with Google
          </button>
          <button type="button" className="stripe-email-button" onClick={() => { setExpanded(true); setLoginMethod(tenantFlow ? "otp" : "password"); }}>
            <Mail size={18} aria-hidden="true" />
            {tenantFlow ? "Continue with email code" : "Continue with email & password"}
          </button>
        </div>
      ) : (
        <>
          <button type="button" className="stripe-back-button" onClick={() => { setExpanded(false); setLoginMethod("choice"); setOtpRequested(false); setOtpCode(""); setFeedback(""); }}>
            <ArrowLeft size={16} aria-hidden="true" />
            All options
          </button>
          {isRegister && (
            <div className="stripe-field">
              <label htmlFor="auth-name">Full name</label>
              <input id="auth-name" name="name" autoComplete="name" minLength={2} maxLength={160} placeholder="Your full name" required />
            </div>
          )}
          <div className="stripe-field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="email"
              maxLength={320}
              placeholder="you@example.com"
              required
              value={email}
              readOnly={otpLinkRequired}
              onChange={(event) => {
                setEmail(event.currentTarget.value);
                if (!otpLinkRequired) {
                  setOtpRequested(false);
                  setOtpCode("");
                  setResendCooldown(0);
                }
              }}
            />
          </div>
          {!isRegister && (
            <button
              type="button"
              className="stripe-back-button"
              onClick={() => {
                setLoginMethod((method) => method === "otp" ? "password" : "otp");
                setOtpRequested(false);
                setOtpCode("");
                setFeedback("");
              }}
            >
              {loginMethod === "otp" ? "Use password instead" : "Use an email code instead"}
            </button>
          )}
          {!isRegister && loginMethod === "otp" && otpRequested ? (
            <div className="stripe-field">
              <label htmlFor="auth-code">6-digit verification code</label>
              <div className="stripe-otp-control">
                <div className="stripe-otp-digits" aria-hidden="true">
                  {Array.from({ length: 6 }, (_, index) => (
                    <span
                      key={index}
                      className={`${otpCode[index] ? "is-filled" : ""}${Math.min(otpCode.length, 5) === index ? " is-active" : ""}`}
                    >
                      {otpCode[index] || ""}
                    </span>
                  ))}
                </div>
                <input
                  id="auth-code"
                  className="stripe-otp-input"
                  name="code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={otpCode}
                  onChange={(event) => setOtpCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
                  aria-label="6-digit verification code"
                  required
                />
              </div>
              <button
                type="button"
                className="stripe-back-button"
                disabled={resendCooldown > 0}
                onClick={() => {
                  void submitEmailCode(false);
                }}
              >
                {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : "Resend code"}
              </button>
            </div>
          ) : !isRegister && loginMethod === "otp" ? null : (
          <div className="stripe-field">
            <div className="stripe-label-row">
              <label htmlFor="auth-password">Password</label>
              {!isRegister && <a href="/forgot-password">Forgot your password?</a>}
            </div>
            <div className="stripe-password">
              <input
                id="auth-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete={isRegister ? "new-password" : "current-password"}
                minLength={12}
                maxLength={128}
                placeholder={isRegister ? "At least 12 characters" : "Your password"}
                required
              />
              <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          )}
          {isRegister && (
            <div className="stripe-field">
              <label htmlFor="auth-confirm-password">Confirm password</label>
              <input id="auth-confirm-password" name="confirmPassword" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
            </div>
          )}
          {!isRegister && loginMethod === "password" && (
            <label className="stripe-checkbox">
              <input type="checkbox" name="staySignedIn" defaultChecked />
              <span>Stay signed in for a week</span>
            </label>
          )}
          {feedback && <div className="stripe-feedback" role="alert">{feedback}</div>}
          <button type="submit" className="stripe-submit" disabled={submitting}>
            {submitting
              ? (isRegister ? "Creating account..." : otpRequested ? "Verifying code..." : loginMethod === "otp" ? "Sending code..." : "Signing in...")
              : (isRegister ? "Continue" : loginMethod === "otp" ? otpRequested ? "Verify code" : "Send code" : "Sign in")}
          </button>
        </>
      )}
      {!expanded && feedback && <div className="stripe-feedback" role="alert">{feedback}</div>}
    </form>
  );
}
