"use client";

import type { ReactNode } from "react";
import { signOut } from "@/app/(auth)/actions";
import { detachDevice } from "@/lib/push-client";

/** Signing out also stops this device from receiving the account's notifications. */
export function SignOutForm({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <form className={className} action={async () => {
      await detachDevice().catch(() => undefined);
      await signOut();
    }}>
      {children}
    </form>
  );
}
