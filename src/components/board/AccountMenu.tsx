"use client";

import { useClerk } from "@clerk/nextjs";
import { ChevronDown, LogOut, Settings } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { firstName, initials } from "@/lib/format";
import { Spinner } from "../ui/Feedback";
import { TrustedBadge } from "../ui/TrustedBadge";

export interface Me {
  _id: string;
  name: string;
  role: "user" | "admin";
  isTrustedLender: boolean;
}

/**
 * The top-bar account menu, built on the native Popover API (`popover="auto"`): the
 * browser handles the top layer, Esc and click-outside dismissal. Motion is CSS only.
 *
 * In demo mode the accounts are shared, so there is no link into Clerk's profile and
 * password editor: the menu shows who you are and lets you sign out, nothing else.
 */
export function AccountMenu({ me, demoMode }: { me: Me | null; demoMode: boolean }) {
  const clerk = useClerk();
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [signingOut, setSigningOut] = useState(false);

  // The popover lives in the top layer, so it is placed from the trigger's box.
  function place() {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const box = trigger.getBoundingClientRect();
    menu.style.setProperty("--menu-top", `${Math.round(box.bottom + 8)}px`);
    menu.style.setProperty(
      "--menu-right",
      `${Math.max(8, Math.round(document.documentElement.clientWidth - box.right))}px`
    );
  }

  useEffect(() => {
    const close = () => {
      const menu = menuRef.current;
      if (menu?.matches(":popover-open")) menu.hidePopover();
    };
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, []);

  if (!me) {
    return <span className="account-trigger account-trigger--loading" aria-hidden="true" />;
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await clerk.signOut({ redirectUrl: "/" });
    } catch {
      setSigningOut(false);
    }
  }

  return (
    <div className="account">
      <button
        ref={triggerRef}
        type="button"
        className="account-trigger"
        popoverTarget={menuId}
        aria-label={`Account menu, signed in as ${me.name}`}
        onClick={place}
      >
        <span className="avatar" aria-hidden="true">
          {initials(me.name)}
        </span>
        <span className="account-name">{firstName(me.name)}</span>
        <ChevronDown aria-hidden="true" size={15} className="account-chevron" />
      </button>

      <div ref={menuRef} id={menuId} popover="auto" className="menu-popover" onBeforeToggle={place}>
        <div className="menu-identity">
          <p className="menu-name">{me.name}</p>
          <div className="menu-badges">
            <span className="role-badge" data-role={me.role}>
              {me.role === "admin" ? "Admin" : "Member"}
            </span>
            {me.isTrustedLender ? <TrustedBadge /> : null}
          </div>
        </div>

        {demoMode ? (
          <p className="menu-note">
            This is a shared demo account, so its profile and password can&rsquo;t be edited here.
          </p>
        ) : (
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              menuRef.current?.hidePopover();
              clerk.openUserProfile();
            }}
          >
            <Settings aria-hidden="true" size={16} />
            Manage Account
          </button>
        )}

        <button type="button" className="menu-item" disabled={signingOut} onClick={signOut}>
          {signingOut ? <Spinner /> : <LogOut aria-hidden="true" size={16} />}
          {signingOut ? "Signing out…" : "Sign Out"}
        </button>
      </div>
    </div>
  );
}
