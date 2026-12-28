import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNextPath } from "@/core/auth/config";
import { LINK_FAILED_MESSAGE } from "@/core/auth/magic-link-messages";
import { LoginForm } from "./login-form";
import { PasskeySignIn } from "./passkey-sign-in";

export const metadata: Metadata = { title: "Sign in" };

async function LinkError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  if (!error) return null;
  return (
    <p role="alert" className="mb-4 text-sm text-negative">
      {LINK_FAILED_MESSAGE}
    </p>
  );
}

/** Both sign-in methods, returning to the connector consent page when that is where sign-in began. */
async function SignInForms({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  return (
    <>
      <LoginForm next={target} />
      <PasskeySignIn next={target} />
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="px-6 py-8">
      <h1 className="mb-2 text-2xl font-semibold">Sign in</h1>
      <p className="mb-6 text-sm text-muted">Orion is private. Only invited people can sign in.</p>
      <Suspense>
        <LinkError searchParams={searchParams} />
      </Suspense>
      <Suspense
        fallback={
          <>
            <LoginForm next="/" />
            <PasskeySignIn next="/" />
          </>
        }
      >
        <SignInForms searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
