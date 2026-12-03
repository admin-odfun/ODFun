import type { Metadata } from "next";
import { MfaChallengeForm } from "@/components/auth/AuthForms";

export const metadata: Metadata = {
  title: "Two-Step Verification",
  robots: { index: false, follow: false },
};

export default function MfaPage() {
  return <MfaChallengeForm />;
}
