/** The marketplace's two ways to the sign-in page. Both bring the person back to the page they were on (returnTo.ts). */
import { forwardRef, useState, type ComponentPropsWithoutRef } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { rememberReturnPath } from "@/lib/marketplace/returnTo";

/** A link to sign in, for use inside a Button. */
export const SignInLink = forwardRef<HTMLAnchorElement, Omit<ComponentPropsWithoutRef<typeof Link>, "to">>(
  function SignInLink({ onClick, ...rest }, ref) {
    const { pathname, search } = useLocation();
    return <Link ref={ref} {...rest} to="/login" onClick={(e) => { rememberReturnPath(pathname + search); onClick?.(e); }} />;
  },
);

/** For a page that only a signed-in member can use. `to` "/signup" = the Join Now page (it links to sign in as well). */
export function SignInRedirect({ to = "/login" }: { to?: "/login" | "/signup" }) {
  const { pathname, search } = useLocation();
  useState(() => rememberReturnPath(pathname + search)); // before the redirect, once
  return <Navigate to={to} replace />;
}
