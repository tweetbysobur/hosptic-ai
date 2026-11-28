import Link from "next/link";

const BASE =
  "inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-full px-6 text-[15px] font-semibold transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose active:scale-[0.98]";

const VARIANTS = {
  // #D23A5E keeps white text at 4.66:1. Pure coral would be 2.9:1.
  primary: "bg-cta text-white shadow-[0_8px_20px_-8px_rgba(210,58,94,0.55)] hover:bg-cta-hover",
  secondary: "border border-line bg-surface text-ink hover:border-primary/50 hover:bg-blush",
  outline: "border border-cta/70 bg-surface/70 text-cta hover:bg-blush",
  ghost: "text-ink-2 hover:text-ink",
};

export default function Button({ href, variant = "primary", size = "md", className = "", children, ...rest }) {
  const sizing = size === "sm" ? "h-10 px-5 text-sm" : "";
  return (
    <Link href={href} className={`${BASE} ${VARIANTS[variant]} ${sizing} ${className}`} {...rest}>
      {children}
    </Link>
  );
}
