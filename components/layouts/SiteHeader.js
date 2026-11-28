"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Logo from "@/components/Logo";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { NAV_LINKS } from "@/lib/landing-content";

export default function SiteHeader() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  // Transparent over the hero scene; solid once the page scrolls.
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`sticky top-0 z-40 border-b transition-colors duration-200 ${solid || open ? "border-line bg-canvas/95" : "border-transparent bg-transparent"}`}>
      <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center gap-6 px-5 sm:px-8">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="Hosptic home" onClick={close}>
          <Logo size={34} title="Hosptic" />
          <span className="text-[20px] font-extrabold tracking-[-0.02em] text-ink">
            Hosptic
          </span>
        </Link>

        <nav aria-label="Primary" className="mx-auto hidden items-center gap-1 lg:flex">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="rounded-full px-4 py-2 text-[15px] font-semibold text-ink transition hover:bg-surface/70 hover:text-cta">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 lg:flex">
          <Button href="/login" variant="outline" size="sm">Sign In</Button>
          <Button href="/register" variant="primary" size="sm">Get Started</Button>
        </div>

        <button
          type="button"
          className="ml-auto grid size-10 place-items-center rounded-full border border-line bg-surface text-ink lg:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((o) => !o)}
        >
          <Icon name={open ? "X" : "Menu"} size={18} />
        </button>
      </div>

      {open && (
        <div id="mobile-nav" className="border-t border-line bg-surface lg:hidden">
          <nav aria-label="Mobile" className="mx-auto flex w-full max-w-[1200px] flex-col gap-1 px-5 py-4">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={close} className="rounded-xl px-3 py-3 text-base font-medium text-ink hover:bg-blush">
                {l.label}
              </a>
            ))}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Button href="/login" variant="secondary" size="sm" className="h-11">Sign In</Button>
              <Button href="/register" variant="primary" size="sm" className="h-11">Get Started</Button>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
