"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { markCelebration } from "@/lib/celebrate";
import { ChevronRight, Loader2 } from "lucide-react";
import Field from "./Field";
import Notice from "./Notice";
import SubmitButton from "@/components/ui/SubmitButton";
import { apiClient } from "@/lib/api/client";
import { ApiError, fieldErrorsFrom } from "@/lib/api/errors";
import { messageForError } from "@/lib/auth/messages";
import { validateLogin, hasErrors } from "@/lib/auth/validation";
import { ROLE_LABELS, membershipsFrom } from "@/lib/auth/session";

// Sign-in in two steps. Members of one organisation go straight in. Members of several choose the
// workspace first: the list comes from the sign-in response, so only real, active memberships are
// offered, and the backend checks the choice again (403 when the membership is no longer active).
// The password is kept in memory only while the choice is open, because switching organisation
// means signing in again with organizationId. It is cleared as soon as the step ends.
export default function LoginForm({ next, onStepChange }) {
  const router = useRouter();
  const [values, setValues] = useState({ email: "", password: "" });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [pending, setPending] = useState(false);
  // Organisation step: { memberships, sessionOrgId, choosing, error }.
  const [pick, setPick] = useState(null);
  const credentials = useRef(null);
  const inFlight = useRef(false);

  // A visitor who already has a valid session goes straight to the requested page.
  useEffect(() => {
    let active = true;
    apiClient.auth.me()
      .then(() => { if (active && !credentials.current) router.replace(next); })
      .catch(() => {});
    return () => { active = false; };
  }, [next, router]);

  useEffect(() => () => { credentials.current = null; }, []);
  useEffect(() => { onStepChange?.(pick ? "organisation" : "credentials"); }, [pick, onStepChange]);

  const update = (key) => (value) => setValues((v) => ({ ...v, [key]: value }));

  const enter = () => {
    credentials.current = null;
    markCelebration("signin");
    router.replace(next);
    router.refresh();
  };

  const backToCredentials = (message = null) => {
    credentials.current = null;
    setPick(null);
    setValues((v) => ({ ...v, password: "" }));
    setFormError(message);
    setPending(false);
    inFlight.current = false;
  };

  const submit = async (event) => {
    event.preventDefault();
    if (inFlight.current) return;
    setFormError(null);
    const fieldErrors = validateLogin(values);
    setErrors(fieldErrors);
    if (hasErrors(fieldErrors)) return;

    inFlight.current = true;
    setPending(true);
    const body = { email: values.email.trim(), password: values.password };
    try {
      const data = await apiClient.auth.login(body);
      const memberships = membershipsFrom(data);
      if (memberships.length > 1) {
        credentials.current = body;
        setPick({ memberships, sessionOrgId: data?.organization?.id || null, choosing: null, error: null });
        setPending(false);
        inFlight.current = false;
        return;
      }
      enter();
    } catch (error) {
      // Correct credentials, but no active membership anywhere: say how access is granted.
      setFormError(error instanceof ApiError && error.status === 403 && error.code === "FORBIDDEN"
        ? "Your account is not a member of any active organisation. Ask an organisation administrator to add the email address you sign in with, then sign in again."
        : messageForError(error));
      setErrors(fieldErrorsFrom(error));
      setPending(false);
      inFlight.current = false;
    }
  };

  const choose = async (membership) => {
    if (inFlight.current || !pick) return;
    // The sign-in already opened this organisation.
    if (membership.id === pick.sessionOrgId) { enter(); return; }
    if (!credentials.current) { backToCredentials("Sign in again to choose an organisation."); return; }
    inFlight.current = true;
    setPick((p) => ({ ...p, choosing: membership.id, error: null }));
    try {
      // End the first session before opening the chosen one, so no unused session is left behind.
      if (pick.sessionOrgId) await apiClient.auth.logout().catch(() => {});
      const data = await apiClient.auth.login({ ...credentials.current, organizationId: membership.id });
      if (data?.organization?.id !== membership.id) throw new ApiError({ status: 500, code: "INVALID_RESPONSE", message: "The organisation could not be opened." });
      enter();
    } catch (error) {
      inFlight.current = false;
      if (error instanceof ApiError && error.status === 401) {
        backToCredentials("Your email or password is no longer accepted. Sign in again.");
        return;
      }
      if (error instanceof ApiError && error.status === 403) {
        // Refused for this organisation. Read the current memberships again and say why.
        const refreshed = await apiClient.auth.login(credentials.current).catch(() => null);
        const memberships = membershipsFrom(refreshed);
        if (!refreshed || memberships.length === 0) { backToCredentials(`You are no longer a member of ${membership.name}. Sign in again.`); return; }
        const still = memberships.some((m) => m.id === membership.id);
        setPick({
          memberships,
          sessionOrgId: refreshed.organization?.id || null,
          choosing: null,
          error: still ? `${membership.name} could not be opened. Try again.` : `You are no longer a member of ${membership.name}. Choose another organisation.`,
        });
        return;
      }
      setPick((p) => ({ ...p, sessionOrgId: null, choosing: null, error: messageForError(error) }));
    }
  };

  if (pick) {
    return (
      <div className="flex flex-col gap-5">
        {pick.error && <Notice title="The organisation could not be opened">{pick.error}</Notice>}
        <ul className="flex flex-col gap-2.5" aria-label="Your organisations">
          {pick.memberships.map((m) => {
            const busy = pick.choosing === m.id;
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => choose(m)}
                  disabled={!!pick.choosing}
                  aria-busy={busy || undefined}
                  className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3.5 text-left transition duration-150 hover:border-primary/60 hover:bg-blush focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-ink">{m.name}</span>
                    <span className="mt-0.5 block text-sm text-ink-2">{m.kind === "PERSONAL" ? "Hosptic Public" : ROLE_LABELS[m.role]}</span>
                  </span>
                  {busy ? <Loader2 size={18} className="spin shrink-0 text-rose" aria-label="Opening" /> : <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={() => backToCredentials()} disabled={!!pick.choosing} className="self-center text-sm font-semibold text-ink underline decoration-primary underline-offset-4 hover:text-rose disabled:opacity-60">
          Use a different account
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {formError && <Notice title="Sign-in failed">{formError}</Notice>}
      <Field id="email" label="Work email" type="email" autoComplete="email" value={values.email} onChange={update("email")} error={errors.email} disabled={pending} />
      <Field id="password" label="Password" type="password" autoComplete="current-password" value={values.password} onChange={update("password")} error={errors.password} disabled={pending} />
      <SubmitButton pending={pending} pendingLabel="Signing in…">Sign in</SubmitButton>
    </form>
  );
}
