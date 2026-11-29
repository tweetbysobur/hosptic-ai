"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { markCelebration } from "@/lib/celebrate";
import Field from "./Field";
import Notice from "./Notice";
import SubmitButton from "@/components/ui/SubmitButton";
import { apiClient } from "@/lib/api/client";
import { fieldErrorsFrom } from "@/lib/api/errors";
import { messageForError } from "@/lib/auth/messages";
import { validatePersonalRegistration, hasErrors } from "@/lib/auth/validation";

// Hosptic Public: creates the account and its private workspace in one request
// (POST /auth/register/personal). No organisation details are asked for or sent.
export default function PersonalRegisterForm() {
  const router = useRouter();
  const [values, setValues] = useState({ fullName: "", email: "", password: "", confirmPassword: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);

  const update = (key) => (value) => setValues((v) => ({ ...v, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    setFormError(null);
    const fieldErrors = validatePersonalRegistration(values);
    setErrors(fieldErrors);
    if (hasErrors(fieldErrors)) return;

    inFlight.current = true;
    setPending(true);
    try {
      await apiClient.auth.registerPersonal({ fullName: values.fullName.trim(), email: values.email.trim(), password: values.password });
      markCelebration("signup");
      router.replace("/app");
      router.refresh();
    } catch (error) {
      setFormError(messageForError(error));
      setErrors(fieldErrorsFrom(error));
      setPending(false);
      inFlight.current = false;
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {formError && <Notice title="Account not created">{formError}</Notice>}
      <Field id="fullName" label="Full name" autoComplete="name" value={values.fullName} onChange={update("fullName")} error={errors.fullName} disabled={pending} maxLength={120} />
      <Field id="email" label="Email" type="email" autoComplete="email" value={values.email} onChange={update("email")} error={errors.email} disabled={pending} />
      <Field id="password" label="Password" type="password" autoComplete="new-password" value={values.password} onChange={update("password")} error={errors.password} disabled={pending} hint="At least 10 characters, with a letter and a number." maxLength={128} />
      <Field id="confirmPassword" label="Confirm password" type="password" autoComplete="new-password" value={values.confirmPassword} onChange={update("confirmPassword")} error={errors.confirmPassword} disabled={pending} maxLength={128} />
      <SubmitButton pending={pending} pendingLabel="Creating account…">Create personal account</SubmitButton>
    </form>
  );
}
