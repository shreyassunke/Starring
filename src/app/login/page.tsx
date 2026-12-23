import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { Page } from "@/components/page";

export const metadata: Metadata = { title: "Log in" };

export default function LoginPage() {
  return (
    <Page>
      <AuthForm mode="login" />
    </Page>
  );
}
