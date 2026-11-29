"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";

type AuthFormProps = { mode: "login" | "register" };
type Feedback = { kind: "success" | "error" | "info"; message: string };
type ApiError = { message?: string | string[] };

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [invitationToken, setInvitationToken] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [loginMethod, setLoginMethod] = useState<"choice" | "password" | "otp">(
    mode === "login" ? "choice" : "password",
  );
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [googleLinkPending, setGoogleLinkPending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const isRegister = mode === "register";

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (isRegister) setInvitationToken(params.get("invitation"));
    if (params.get("googleLink") === "required") {
      setEmail(params.get("email") ?? "");
      setLoginMethod("otp");
      setOtpRequested(true);
      setGoogleLinkPending(true);
      setResendCooldown(60);
      setFeedback({
        kind: "success",
        message:
          "Enter the verification code sent to your email to securely link Google to your PropEase account.",
      });
    } else if (params.get("googleFallback") === "otp") {
      setLoginMethod("otp");
      setOtpRequested(false);
      setOtpCode("");
      setFeedback({
        kind: "info",
        message:
          "Google couldn't sign in silently in this browser. Enter your PropEase email to continue with a verification code.",
      });
    } else if (params.get("sessionExpired") === "1") {
      setFeedback({
        kind: "error",
        message: "Your session has expired. Please sign in again.",
      });
    } else if (params.get("noAccess") === "1") {
      setFeedback({
        kind: "error",
        message: "This account does not currently have an active PropEase workspace.",
      });
    } else if (params.get("authError") === "google") {
      setFeedback({
        kind: "error",
        message:
          "Google sign-in could not be completed. Try again, or use your email and password.",
      });
    }
  }, [isRegister]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(
      () => setResendCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  async function continueWithGoogle() {
    if (isSubmitting) return;
    const form = formRef.current;
    const values = form ? new FormData(form) : null;
    const currentInvitation =
      invitationToken ??
      new URLSearchParams(window.location.search).get("invitation");
    const payload = {
      flow: isRegister ? "register" : "login",
      ...(isRegister
        ? {
            name: String(values?.get("name") ?? "").trim(),
            ...(currentInvitation
              ? { invitationToken: currentInvitation }
              : {
                  organisationName: String(
                    values?.get("organisationName") ?? "",
                  ).trim(),
                  organisationType: String(
                    values?.get("organisationType") ?? "",
                  ),
                }),
          }
        : {}),
    };

    if (isRegister) {
      const requiredFields = currentInvitation
        ? ["auth-name"]
        : ["auth-name", "auth-organisation", "auth-organisation-type"];
      const invalid = requiredFields
        .map((id) => form?.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`))
        .find((field) => !field || !field.checkValidity());
      if (invalid) {
        invalid?.reportValidity();
        return;
      }
    }

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch(`${apiBaseUrl}/auth/google/start`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let result: (ApiError & { authorizationUrl?: string }) | undefined;
      try {
        result = (await response.json()) as ApiError & {
          authorizationUrl?: string;
        };
      } catch {
        throw new Error(
          response.status >= 500
            ? "Google sign-in is temporarily unavailable. Please make sure the API is running and try again."
            : "Google sign-in returned an unexpected response. Please try again.",
        );
      }
      if (!response.ok || !result?.authorizationUrl) {
        const apiMessage = Array.isArray(result?.message)
          ? result.message.join(". ")
          : result?.message;
        throw new Error(
          apiMessage ||
            (response.status >= 500
              ? "Google sign-in is temporarily unavailable. Please try again."
              : "Google sign-in is currently unavailable."),
        );
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof TypeError
            ? "Couldn't reach the PropEase API. Make sure it is running and try again."
            : error instanceof Error
              ? error.message
              : "Google sign-in could not be started.",
      });
      setIsSubmitting(false);
    }
  }

  async function submitEmailCode(verifyCode: boolean) {
    if (!email.trim()) {
      setFeedback({ kind: "error", message: "Enter your email address first." });
      return;
    }
    if (verifyCode && !/^\d{6}$/.test(otpCode)) {
      setFeedback({ kind: "error", message: "Enter the 6-digit verification code." });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const response = await fetch(
        `${apiBaseUrl}/auth/email-code/${verifyCode ? "verify" : "request"}`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            verifyCode ? { email: email.trim(), code: otpCode } : { email: email.trim() },
          ),
        },
      );
      let responseBody: ApiError | undefined;
      try {
        responseBody = (await response.json()) as ApiError;
      } catch {
        responseBody = undefined;
      }
      if (!response.ok) {
        const apiMessage = Array.isArray(responseBody?.message)
          ? responseBody.message.join(". ")
          : responseBody?.message;
        throw new Error(
          apiMessage ||
            (response.status >= 500
              ? "The service is temporarily unavailable. Please try again."
              : "We couldn't complete your request. Check your details and try again."),
        );
      }

      if (verifyCode) {
        router.replace("/auth-redirect");
        return;
      }
      setOtpRequested(true);
      setOtpCode("");
      setResendCooldown(60);
      setFeedback({
        kind: "success",
        message:
          typeof responseBody?.message === "string"
            ? responseBody.message
            : "If an account exists with this email, a verification code has been sent.",
      });
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof TypeError
            ? "Couldn't reach the PropEase API. Make sure it is running and try again."
            : error instanceof Error
              ? error.message
              : "Something went wrong. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    setFeedback(null);
    if (!isRegister && loginMethod === "otp") {
      await submitEmailCode(otpRequested);
      return;
    }
    const formData = new FormData(event.currentTarget);
    const password = String(formData.get("password") ?? "");

    if (isRegister && password !== String(formData.get("confirmPassword") ?? "")) {
      const confirmationField =
        event.currentTarget.elements.namedItem("confirmPassword");
      if (confirmationField instanceof HTMLInputElement) {
        confirmationField.focus();
      }
      setFeedback({ kind: "error", message: "Passwords do not match." });
      return;
    }

    const payload = isRegister
      ? {
          name: String(formData.get("name") ?? "").trim(),
          email: String(formData.get("email") ?? "").trim(),
          password,
          ...(invitationToken
            ? { invitationToken }
            : {
                organisationName: String(
                  formData.get("organisationName") ?? "",
                ).trim(),
                organisationType: String(formData.get("organisationType") ?? ""),
              }),
        }
      : {
          email: String(formData.get("email") ?? "").trim(),
          password,
        };

    setIsSubmitting(true);

    try {
      const response = await fetch(
        `${apiBaseUrl}/auth/${isRegister ? "register" : "login"}`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      let responseBody: ApiError | undefined;
      try {
        responseBody = (await response.json()) as ApiError;
      } catch {
        responseBody = undefined;
      }

      if (!response.ok) {
        const apiMessage = Array.isArray(responseBody?.message)
          ? responseBody.message.join(". ")
          : responseBody?.message;
        throw new Error(
          apiMessage ||
            (response.status >= 500
              ? "The service is temporarily unavailable. Please try again."
              : "We couldn't complete your request. Check your details and try again."),
        );
      }

      router.replace("/auth-redirect");
    } catch (error) {
      setFeedback({
        kind: "error",
        message:
          error instanceof TypeError
            ? "Couldn't reach the PropEase API. Make sure it is running and try again."
            : error instanceof Error
              ? error.message
              : "Something went wrong. Please try again.",
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} ref={formRef}>
      {isRegister && (
        <>
          <div className="form-field">
            <label htmlFor="auth-name">Full name <span className="required-field-marker" aria-hidden="true">*</span></label>
            <input
              id="auth-name"
              name="name"
              autoComplete="name"
              placeholder="Your name"
              minLength={2}
              maxLength={160}
              required
            />
          </div>
          {invitationToken ? (
            <p className="auth-intro">
              You were invited to a landlord workspace. Register with the email
              address that received the invitation to join it.
            </p>
          ) : (
            <>
          <div className="form-field">
            <label htmlFor="auth-organisation">Organisation name <span className="required-field-marker" aria-hidden="true">*</span></label>
            <input
              id="auth-organisation"
              name="organisationName"
              autoComplete="organization"
              placeholder="Your business or portfolio name"
              minLength={2}
              maxLength={180}
              required
            />
          </div>
          <div className="form-field">
            <label htmlFor="auth-organisation-type">I am a <span className="required-field-marker" aria-hidden="true">*</span></label>
            <select
              id="auth-organisation-type"
              name="organisationType"
              defaultValue="LANDLORD"
              required
            >
              <option value="LANDLORD">Landlord</option>
              <option value="PROPERTY_MANAGEMENT_COMPANY">
                Property management company
              </option>
            </select>
          </div>
            </>
          )}
        </>
      )}
      {!googleLinkPending && (isRegister || loginMethod === "choice") && (
        <>
          <button
            type="button"
            className="auth-google-button"
            disabled={isSubmitting}
            onClick={() => void continueWithGoogle()}
          >
            <span className="auth-google-mark" aria-hidden="true">G</span>
            {isSubmitting ? "Connecting to Google..." : "Continue with Google"}
          </button>
          <div className="auth-divider">
            <span>{isRegister ? "or continue with email" : "or"}</span>
          </div>
          {!isRegister && (
            <button
              type="button"
              className="auth-login-choice-button"
              onClick={() => {
                setLoginMethod("password");
                setFeedback(null);
              }}
            >
              Use email and password
            </button>
          )}
        </>
      )}
      {(isRegister || loginMethod !== "choice") && (
        <div className="form-field">
          <label htmlFor="auth-email">{invitationToken ? "Invited email address" : "Email address"} <span className="required-field-marker" aria-hidden="true">*</span></label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            maxLength={320}
            required
            value={email}
            onChange={(event) => {
              setEmail(event.currentTarget.value);
              if (loginMethod === "otp" && otpRequested && !googleLinkPending) {
                setOtpRequested(false);
                setOtpCode("");
                setResendCooldown(0);
              }
            }}
            readOnly={googleLinkPending}
          />
        </div>
      )}
      {isRegister || loginMethod === "password" ? (
        <div className="form-field">
          <label htmlFor="auth-password">Password <span className="required-field-marker" aria-hidden="true">*</span></label>
          <span className="auth-password-input">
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
            <button
              className="auth-password-toggle"
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((visible) => !visible)}
            >
              {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
            </button>
          </span>
        </div>
      ) : otpRequested ? (
        <div className="form-field">
          <label htmlFor="auth-code">6-digit verification code</label>
          <div className="auth-code-input-shell">
            <div className="auth-code-cells" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => (
                <span
                  key={index}
                  className={`auth-code-cell${otpCode[index] ? " is-filled" : ""}${Math.min(otpCode.length, 5) === index ? " is-active" : ""}`}
                >
                  {otpCode[index] || <span className="auth-code-placeholder">·</span>}
                </span>
              ))}
            </div>
            <input
              id="auth-code"
              className="auth-code-native-input"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={otpCode}
              onChange={(event) => setOtpCode(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
            />
          </div>
        </div>
      ) : null}
      {isRegister && (
        <div className="form-field">
          <label htmlFor="auth-confirm-password">Confirm password <span className="required-field-marker" aria-hidden="true">*</span></label>
          <input
            id="auth-confirm-password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            placeholder="Re-enter your password"
            required
          />
        </div>
      )}
      {(isRegister || loginMethod !== "choice") && (
        <button
          type="submit"
          className="button button-primary button-large"
          disabled={isSubmitting}
        >
          {isSubmitting
            ? isRegister
              ? "Creating account..."
              : loginMethod === "otp"
                ? otpRequested
                  ? "Verifying code..."
                  : "Sending code..."
                : "Signing in..."
            : isRegister
              ? "Create account"
              : loginMethod === "otp"
                ? otpRequested
                  ? "Verify code"
                  : "Continue"
                : "Sign In"}{" "}
          {!isSubmitting && <span>→</span>}
        </button>
      )}
      {!isRegister && !googleLinkPending && loginMethod !== "choice" && (
        <button
          type="button"
          className="auth-login-choice-button"
          disabled={isSubmitting}
          onClick={() => {
            setLoginMethod(loginMethod === "otp" ? "password" : "otp");
            setOtpRequested(false);
            setOtpCode("");
            setFeedback(null);
          }}
        >
          {loginMethod === "otp"
            ? "Use email and password instead"
            : "Continue with Email (OTP)"}
        </button>
      )}
      {!isRegister && !googleLinkPending && loginMethod !== "choice" && (
        <button
          type="button"
          className="auth-login-choice-button"
          disabled={isSubmitting}
          onClick={() => {
            setLoginMethod("choice");
            setOtpRequested(false);
            setOtpCode("");
            setResendCooldown(0);
            setFeedback(null);
          }}
        >
          Back to sign-in options
        </button>
      )}
      {!isRegister && loginMethod === "otp" && otpRequested && (
        <button
          type="button"
          className="auth-switch"
          disabled={isSubmitting || resendCooldown > 0}
          onClick={() => void submitEmailCode(false)}
        >
          {resendCooldown > 0
            ? `Resend code in ${resendCooldown}s`
            : "Resend code"}
        </button>
      )}
      {feedback && (
        <p
          className={`auth-feedback auth-feedback-${feedback.kind}`}
          role={feedback.kind === "error" ? "alert" : "status"}
        >
          {feedback.message}
        </p>
      )}
    </form>
  );
}
