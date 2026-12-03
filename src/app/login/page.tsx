import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/AuthForms";
import { getAuthenticatedActor } from "@/server/auth/session";
import { ROLE_DASHBOARD_PATH } from "@/server/rbac/hierarchy";

const OAUTH_ERROR_MAP: Record<string, string> = {
  google_state_invalid: "Google sign-in state expired. Please retry.",
  google_state_mismatch: "Security check failed for Google sign-in.",
  google_email_unverified: "Your Google email is not verified.",
  account_not_provisioned: "No provisioned OD Fun account found for this Google email.",
  account_disabled: "Account is suspended or locked.",
  google_auth_failed: "Google Sign-In could not be completed.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await getAuthenticatedActor();
  if (actor) {
    redirect(ROLE_DASHBOARD_PATH[actor.role]);
  }

  const params = await searchParams;
  const initialError = params.error ? OAUTH_ERROR_MAP[params.error] ?? "Authentication failed." : undefined;

  return <LoginForm initialError={initialError} />;
}
