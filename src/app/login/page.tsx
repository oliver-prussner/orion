import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNextPath } from "@/core/auth/config";
import { LINK_FAILED_MESSAGE } from "@/core/auth/magic-link-messages";
import { LoginForm } from "./login-form";
import { PasskeySignIn } from "./passkey-sign-in";
import { StandAlone } from "@/app/_shell/stand-alone";

export const metadata: Metadata = { title: "Sign in" };

async function LinkError({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { error } = await searchParams;
  if (!error) return null;
  return (
    <p role="alert" className="mb-5 rounded border border-negative px-3.5 py-3 text-[0.9375rem]">
      {LINK_FAILED_MESSAGE}
    </p>
  );
}

/** Both sign-in methods, the quick one first, returning to the connector consent page when that is where sign-in began. */
async function SignInForms({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { next } = await searchParams;
  const target = safeNextPath(typeof next === "string" ? next : null);
  return (
    <>
      <PasskeySignIn next={target} />
      <LoginForm next={target} />
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <StandAlone title="Sign in" intro="Orion is private. Only invited people can sign in.">
      <Suspense>
        <LinkError searchParams={searchParams} />
      </Suspense>
      <Suspense
        fallback={
          <>
            <PasskeySignIn next="/" />
            <LoginForm next="/" />
          </>
        }
      >
        <SignInForms searchParams={searchParams} />
      </Suspense>
    </StandAlone>
  );
}
