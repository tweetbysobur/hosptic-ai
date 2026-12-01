import Link from "next/link";
import Logo from "@/components/Logo";
import FooterScene from "@/components/landing/FooterScene";
import { FOOTER_LINKS } from "@/lib/landing-content";

// The page ends on the illustration: brand, links and copyright sit on a card over its ground.
// One horizontal row on desktop. Stacks and centres on phones.
export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <FooterScene className="site-footer-art" />
      <div className="relative w-full px-4 pb-5 sm:px-8">
        <div className="site-footer-card mx-auto flex w-full max-w-[1200px] flex-col items-center gap-5 px-5 py-6 sm:px-8 lg:flex-row lg:justify-between lg:gap-10 lg:py-5">
          <Link href="/" className="inline-flex shrink-0 items-center gap-2.5" aria-label="Hosptic home">
            <Logo size={28} title="Hosptic" />
            <span className="text-[19px] font-extrabold tracking-[-0.02em] text-rose">Hosptic</span>
          </Link>

          <nav aria-label="Footer">
            <ul className="flex flex-wrap items-center justify-center gap-x-7 gap-y-1">
              {FOOTER_LINKS.map((l) => (
                <li key={l.label}>
                  <a href={l.href} className="inline-flex min-h-9 items-center text-sm text-ink-2 transition-colors hover:text-rose">{l.label}</a>
                </li>
              ))}
            </ul>
          </nav>

          <p className="shrink-0 text-sm text-ink-2">© 2026 Hosptic. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
