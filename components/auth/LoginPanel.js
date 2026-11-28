"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import AuthLayout from "./AuthLayout";
import LoginForm from "./LoginForm";
import Notice from "./Notice";

// Sign-in page body. The heading follows the step: credentials first, then the organisation
// choice for members of more than one organisation.
export default function LoginPanel({ next, banner }) {
  const [step, setStep] = useState("credentials");
  const onStepChange = useCallback((s) => setStep(s), []);
  const choosing = step === "organisation";
  return (
    <AuthLayout
      title={choosing ? "Choose an organisation" : "Sign in to Hosptic"}
      description={choosing ? "Your account belongs to more than one organisation. Choose the workspace to open." : "Use your work email and password to open your organisation's workspace."}
      footer={choosing ? null : <p>New to Hosptic? <Link href="/register" className="font-semibold text-ink underline decoration-primary underline-offset-4 hover:text-rose">Create an account</Link></p>}
    >
      <div className="flex flex-col gap-5">
        {banner && !choosing && <Notice tone={banner.tone} title={banner.title}>{banner.text}</Notice>}
        <LoginForm next={next} onStepChange={onStepChange} />
      </div>
    </AuthLayout>
  );
}
