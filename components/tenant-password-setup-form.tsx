"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

const apiBaseUrl = (
  process.env.NEXT_PUBLIC_API_URL ?? "/api/v1"
).replace(/\/+$/, "");

type ApiResult = { message?: string | string[] };

export function TenantPasswordSetupForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setFeedback("The passwords do not match.");
      return;
    }

    setSubmitting(true);
    setFeedback("");
    try {
      const response = await fetch(`${apiBaseUrl}/auth/tenant/setup-password`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, confirmPassword }),
      });
      const result = await response.json().catch(() => undefined) as
        | ApiResult
        | undefined;
      if (!response.ok) {
        throw new Error(
          Array.isArray(result?.message)
            ? result.message.join(". ")
            : result?.message || "We couldn't set your password. Please try again.",
        );
      }
      router.replace("/tenant");
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : "We couldn't set your password. Please try again.",
      );
      setSubmitting(false);
    }
  }

  return (
    <form className="stripe-auth-form" onSubmit={(event) => void submit(event)}>
      <div className="stripe-field">
        <label htmlFor="tenant-new-password">New PropEase password</label>
        <input
          id="tenant-new-password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          value={password}
          onChange={(event) => setPassword(event.currentTarget.value)}
        />
      </div>
      <div className="stripe-field">
        <label htmlFor="tenant-confirm-password">Confirm password</label>
        <input
          id="tenant-confirm-password"
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={128}
          required
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.currentTarget.value)}
        />
      </div>
      {feedback && (
        <p className="stripe-feedback" role="alert">
          {feedback}
        </p>
      )}
      <button className="stripe-submit" type="submit" disabled={submitting}>
        {submitting ? "Setting password…" : "Set password and continue"}
      </button>
    </form>
  );
}
