import Icon from "@/components/ui/Icon";
import Eyebrow from "@/components/sections/Eyebrow";
import MacBook from "@/components/landing/MacBook";
import { FEATURES } from "@/lib/landing-content";

export default function Product() {
  return (
    <section id="product" aria-labelledby="product-title" className="scroll-mt-20 px-4 pb-16 sm:px-8 sm:pb-24">
      <div className="land-panel mx-auto grid max-w-[1200px] items-center gap-12 lg:grid-cols-[0.85fr_1.15fr]">
        <div>
          <Eyebrow>{FEATURES.eyebrow}</Eyebrow>
          <h2 id="product-title" className="mt-3 text-balance text-[28px] font-extrabold leading-[1.12] tracking-[-0.025em] text-ink sm:text-[38px]">
            {FEATURES.title}
          </h2>
          <p className="mt-4 text-[16px] leading-[1.6] text-ink-2">{FEATURES.description}</p>
          <ul className="mt-8 grid gap-6">
            {FEATURES.items.map((f) => (
              <li key={f.title} className="flex gap-4">
                <Icon name={f.icon} size={24} className="mt-0.5 shrink-0 text-cta" />
                <div>
                  <h3 className="text-[16px] font-bold text-ink">{f.title}</h3>
                  <p className="mt-1 text-[14.5px] leading-[1.55] text-ink-2">{f.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0">
          <MacBook
            src="/landing/analytics-box.webp"
            width={1544}
            height={798}
            alt="Box plot of length of stay for vaginal, caesarean and assisted deliveries, with caesarean highlighted as the highest."
          />
        </div>
      </div>
    </section>
  );
}
