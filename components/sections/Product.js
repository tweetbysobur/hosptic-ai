import Icon from "@/components/ui/Icon";
import MacBook from "@/components/landing/MacBook";
import { FEATURES } from "@/lib/landing-content";

export default function Product() {
  return (
    <section id="product" aria-labelledby="product-title" className="scroll-mt-20 px-4 pb-16 sm:px-8 sm:pb-24">
      <div className="land-panel mx-auto grid max-w-[1200px] items-center gap-12 lg:grid-cols-[0.85fr_1.15fr]">
        <div>
          <h2 id="product-title" className="text-balance text-[28px] font-extrabold leading-[1.12] tracking-[-0.025em] text-white sm:text-[38px]">
            {FEATURES.title}
          </h2>
          <p className="mt-4 text-[16px] leading-[1.6] text-white">{FEATURES.description}</p>
          <ul className="mt-8 grid gap-6">
            {FEATURES.items.map((f) => (
              <li key={f.title} className="flex gap-4">
                <Icon name={f.icon} size={24} className="mt-0.5 shrink-0 text-white" />
                <div>
                  <h3 className="text-[16px] font-bold text-white">{f.title}</h3>
                  <p className="mt-1 text-[14.5px] leading-[1.55] text-white">{f.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0">
          <MacBook
            src="/landing/analytics-scatter.webp"
            width={1544}
            height={800}
            alt="Scatter plot of birth weight against maternal age, one dot per delivery."
          />
        </div>
      </div>
    </section>
  );
}
