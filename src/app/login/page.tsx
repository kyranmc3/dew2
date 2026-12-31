import { cookies } from "next/headers";
import { RETURN_COOKIE, returnPath } from "@/lib/attendance/link";
import SignInButton from "./SignInButton";

const ERRORS: Record<string, string> = {
  "not-allowed": "That Google account doesn't have access to dew.",
  "sign-in-failed": "Sign-in didn't finish. Try again.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error } = await searchParams;
  const message = typeof error === "string" ? ERRORS[error] : undefined;
  const answering = returnPath((await cookies()).get(RETURN_COOKIE)?.value)?.includes("answer=");
  return (
    <main className="center">
      <h1 className="logo">dew</h1>
      {message && <p role="alert">{message}</p>}
      {answering && <p id="answering">Sign in and dew will save your answer.</p>}
      <SignInButton />
    </main>
  );
}
