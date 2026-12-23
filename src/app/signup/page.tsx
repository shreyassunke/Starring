import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "Create an account" };

export default function SignupPage() {
  return (
    <Page>
      <AuthForm mode="signup" />
    </Page>
  );
}
