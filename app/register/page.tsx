import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/auth-form";

export const metadata: Metadata = { title: "Create an account" };

export default function RegisterPage() {
  return (
    <section className="auth-entry-page">
      <div className="stripe-auth-card auth-entry-card">
        <div className="auth-entry-content">
          <h1>Create your account</h1>
          <p className="auth-entry-subtitle">Create your account to start managing your property portfolio.</p>
          <AuthForm mode="register" />
          <div className="stripe-auth-footer">
            Already have an account? <Link href="/login">Sign in</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
