"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import AuthLayout from "./AuthLayout";
import RegisterForm from "./RegisterForm";
import PersonalRegisterForm from "./PersonalRegisterForm";

const linkClass = "font-semibold text-ink underline decoration-primary underline-offset-4 hover:text-rose";
const signInFooter = <>Already have an account? <Link href="/login" className={linkClass}>Sign in</Link></>;
const primaryButton = "inline-flex h-12 w-full items-center justify-center rounded-full bg-primary px-6 text-[15px] font-semibold text-ink transition duration-200 hover:bg-[#ff7596] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose";

const PRODUCTS = [
  {
    id: "provider",
    title: "Hosptic Provider",
    description: "For hospitals, healthcare institutions, researchers and teams working with healthcare data.",
    points: ["Manage healthcare data within an organisation", "Collaborate with your team", "Generate statistical insights and reports", "Manage members and access permissions"],
    action: "Continue with Provider",
  },
  {
    id: "public",
    title: "Hosptic Public",
    description: "For individuals who want to explore, analyse and understand healthcare data independently.",
    points: ["Create your personal workspace", "Analyse datasets independently", "Generate insights and reports", "No organisation required"],
    action: "Continue with Public",
  },
];

const STEPS = ["product", "provider", "create", "join", "public"];

// Registration starts with the product. Provider keeps the organisation paths: create one (the
// person becomes its administrator) or join one an administrator has added them to. Public creates
// a personal account with its own private workspace and never asks about organisations.
// ?start=provider|create|join|public opens a step directly.
export default function RegisterPanel({ initialStep = "product" }) {
  const [step, setStep] = useState(STEPS.includes(initialStep) ? initialStep : "product");
  const back = (to, label) => (
    <button type="button" onClick={() => setStep(to)} className="mb-5 inline-flex items-center gap-1.5 text-sm font-semibold text-ink-2 hover:text-rose">
      <ArrowLeft size={15} aria-hidden="true" /> {label}
    </button>
  );

  if (step === "public") {
    return (
      <AuthLayout title="Create your personal Hosptic account" description="Start exploring your healthcare data with your own private workspace." footer={signInFooter}>
        {back("product", "Hosptic Provider or Public")}
        <PersonalRegisterForm />
      </AuthLayout>
    );
  }

  if (step === "create") {
    return (
      <AuthLayout
        title="Create your organisation"
        description="Your account and organisation are created together. You will be the organisation's first administrator."
        footer={signInFooter}
      >
        {back("provider", "Provider options")}
        <RegisterForm />
      </AuthLayout>
    );
  }

  if (step === "join") {
    return (
      <AuthLayout title="Join an existing organisation" description="An organisation administrator adds you to their workspace. There is no invitation code to enter.">
        {back("provider", "Provider options")}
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
        <Link href="/login" className={`mt-7 ${primaryButton}`}>Sign in</Link>
        <p className="mt-6 text-sm leading-relaxed text-ink-2">
          No Hosptic account yet? Every new Provider account is created with an organisation of its own.{" "}
          <button type="button" onClick={() => setStep("create")} className={linkClass}>Create one</button>, then send its email address to your administrator.
        </p>
      </AuthLayout>
    );
  }

  if (step === "provider") {
    const option = "flex w-full items-center gap-3 rounded-xl border px-4 py-4 text-left transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose";
    return (
      <AuthLayout title="How would you like to get started?" footer={signInFooter}>
        {back("product", "Hosptic Provider or Public")}
        <ul className="flex flex-col gap-3" aria-label="Ways to get started with Hosptic Provider">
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

  return (
    <AuthLayout wide title="How would you like to use Hosptic?" description="Choose the experience that fits your needs. You can get started in a few steps." footer={signInFooter}>
      <div className="grid gap-4 md:grid-cols-2" role="list" aria-label="Hosptic experiences">
        {PRODUCTS.map((p) => (
          <section key={p.id} role="listitem" aria-labelledby={`product-${p.id}`} className="flex flex-col rounded-xl border border-line bg-surface p-5 sm:p-6">
            <h2 id={`product-${p.id}`} className="text-[18px] font-bold tracking-[-0.01em] text-ink">{p.title}</h2>
            <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">{p.description}</p>
            <ul className="mt-5 flex flex-1 flex-col gap-2.5 text-[14.5px] text-ink">
              {p.points.map((t) => (
                <li key={t} className="flex gap-2.5">
                  <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setStep(p.id)} className={`mt-6 ${primaryButton}`}>{p.action}</button>
          </section>
        ))}
      </div>
    </AuthLayout>
  );
}
