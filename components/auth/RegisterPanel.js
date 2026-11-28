"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import AuthLayout from "./AuthLayout";
import RegisterForm from "./RegisterForm";

const linkClass = "font-semibold text-ink underline decoration-primary underline-offset-4 hover:text-rose";
const signInFooter = <>Already have an account? <Link href="/login" className={linkClass}>Sign in</Link></>;

// Registration starts with one choice. Creating an organisation continues into the existing form,
// where the person registering becomes its first administrator. Joining has no self-service path
// on the backend (no invitations or join codes), so that branch explains how access is granted
// and leads to sign-in. Nothing is registered on that branch.
export default function RegisterPanel({ initialStep = "choose" }) {
  const [step, setStep] = useState(["create", "join"].includes(initialStep) ? initialStep : "choose");
  const back = (
    <button type="button" onClick={() => setStep("choose")} className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-rose">
      <ArrowLeft size={15} aria-hidden="true" /> All options
    </button>
  );

  if (step === "create") {
    return (
      <AuthLayout
        title="Create your organisation"
        description="Your account and organisation are created together. You will be the organisation's first administrator."
        footer={signInFooter}
      >
        {back}
        <RegisterForm />
      </AuthLayout>
    );
  }

  if (step === "join") {
    return (
      <AuthLayout title="Join an existing organisation" description="An organisation administrator adds you to their workspace. There is no invitation code to enter.">
        {back}
        <ol className="flex flex-col gap-4 text-[15px] leading-relaxed text-ink">
          <li className="flex gap-3">
            <span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary" />
            <span>Give your administrator the email address of your Hosptic account. They add it in Settings, under Members, and choose your role.</span>
          </li>
          <li className="flex gap-3">
            <span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary" />
            <span>Sign in with that account. If you belong to more than one organisation, you choose the workspace after signing in.</span>
          </li>
        </ol>
        <Link href="/login" className="mt-7 inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-6 text-[15px] font-semibold text-ink transition duration-200 hover:bg-[#ff7596] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose">
          Sign in
        </Link>
        <p className="mt-6 text-sm leading-relaxed text-ink-2">
          No Hosptic account yet? Every new account is created with a workspace of its own.{" "}
          <button type="button" onClick={() => setStep("create")} className={linkClass}>Create one</button>, then send its email address to your administrator.
        </p>
      </AuthLayout>
    );
  }

  const option = "flex w-full items-center gap-3 rounded-xl border px-4 py-4 text-left transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose";
  return (
    <AuthLayout title="How would you like to get started with Hosptic?" footer={signInFooter}>
      <ul className="flex flex-col gap-3" aria-label="Ways to get started">
        <li>
          <button type="button" onClick={() => setStep("create")} className={`${option} border-primary/70 bg-blush hover:border-rose`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold text-ink">Create an organisation</span>
              <span className="mt-1 block text-sm leading-relaxed text-ink-2">Set up a workspace for your hospital, clinic, research institution or healthcare team.</span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-rose" aria-hidden="true" />
          </button>
        </li>
        <li>
          <button type="button" onClick={() => setStep("join")} className={`${option} border-line bg-surface hover:border-primary/60 hover:bg-blush`}>
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-bold text-ink">Join an existing organisation</span>
              <span className="mt-1 block text-sm leading-relaxed text-ink-2">Access a Hosptic workspace you&rsquo;ve already been added to.</span>
            </span>
            <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </AuthLayout>
  );
}
