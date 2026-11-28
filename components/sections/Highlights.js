import Icon from "@/components/ui/Icon";
import Eyebrow from "@/components/sections/Eyebrow";
import { HIGHLIGHTS, SECURITY } from "@/lib/landing-content";

// Four cards: three with a real Hosptic screen, and the security commitments.
export default function Highlights() {
  return (
    <section aria-label="Datasets, reports, team and security" className="px-4 pb-16 sm:px-8 sm:pb-24">
      <div className="mx-auto grid max-w-[1200px] gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {HIGHLIGHTS.map((h) => (
          <article key={h.id} className="hl-card" aria-labelledby={`hl-${h.id}`}>
            <Eyebrow>{h.eyebrow}</Eyebrow>
            <h3 id={`hl-${h.id}`} className="mt-2.5 text-balance text-[20px] font-extrabold leading-[1.2] tracking-[-0.02em] text-ink">{h.title}</h3>
            <p className="mt-2.5 mb-6 text-[14px] leading-[1.55] text-ink-2">{h.text}</p>
            <div className="hl-screen">
              <img src={h.image.src} width={h.image.width} height={h.image.height} alt={h.image.alt} className={h.image.zoom ? "hl-zoom" : undefined} loading="lazy" decoding="async" />
            </div>
          </article>
        ))}
        <article id="security" className="hl-card scroll-mt-24" aria-labelledby="hl-security">
          <div className="flex items-start justify-between gap-3">
            <Eyebrow>{SECURITY.eyebrow}</Eyebrow>
            <Icon name="ShieldCheck" size={30} className="text-cta" />
          </div>
          <h3 id="hl-security" className="mt-2.5 text-balance text-[20px] font-extrabold leading-[1.2] tracking-[-0.02em] text-ink">{SECURITY.title}</h3>
          <p className="mt-2.5 text-[14px] leading-[1.55] text-ink-2">{SECURITY.text}</p>
          <ul className="mt-5 grid gap-3">
            {SECURITY.points.map((p) => (
              <li key={p} className="flex gap-2.5 text-[14px] font-semibold leading-[1.45] text-ink">
                <Icon name="Check" size={18} strokeWidth={2.5} className="mt-px shrink-0 text-cta" />
                {p}
              </li>
            ))}
          </ul>
          <p className="mt-auto pt-5 text-[12px] leading-[1.5] text-muted">{SECURITY.note}</p>
        </article>
      </div>
    </section>
  );
}
