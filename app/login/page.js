import LoginPanel from "@/components/auth/LoginPanel";
import { apiConfigured } from "@/lib/api/config";
import { safeNextPath } from "@/lib/auth/redirect";

export const metadata = { title: "Sign in" };

const BANNERS = {
  unconfigured: { tone: "error", title: "Sign-in is not connected", text: "The sign-in service has not been configured for this deployment. Contact your administrator." },
  expired: { tone: "info", title: "Sign in to continue", text: "Your session is not active. Sign in to open your organisation's workspace." },
  signedOut: { tone: "success", title: "You have signed out", text: "Your session has ended on this device." },
  signedOutLocal: { tone: "info", title: "Signed out on this device", text: "We could not confirm that the session ended on the server. Sign out again when the service is available." },
};

export default async function LoginPage({ searchParams }) {
  const params = await searchParams;
  const next = safeNextPath(params?.next);

  const banner = !apiConfigured() ? BANNERS.unconfigured
    : params?.signedOut === "1" ? BANNERS.signedOut
    : params?.signedOut === "local" ? BANNERS.signedOutLocal
    : params?.reason === "expired" ? BANNERS.expired
    : null;

  return <LoginPanel next={next} banner={banner} />;
}
