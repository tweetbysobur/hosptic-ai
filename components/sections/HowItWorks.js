import Icon from "@/components/ui/Icon";
import { HOW_IT_WORKS } from "@/lib/landing-content";

export default function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-20 px-4 py-16 sm:px-8 sm:py-24">
      <div className="land-panel mx-auto max-w-[1200px]">
        <div>
          <h2 id="how-title" className="max-w-[560px] text-balance text-[28px] font-extrabold leading-[1.12] tracking-[-0.025em] text-white sm:text-[38px]">
            {HOW_IT_WORKS.title}
          </h2>
          <p className="mt-4 max-w-[520px] text-[16px] leading-[1.6] text-white">{HOW_IT_WORKS.description}</p>
          <ol className="mt-10 grid gap-3 sm:grid-cols-3 sm:gap-4">
            {HOW_IT_WORKS.steps.map((s) => (
              <li key={s.title} className="step-card">
                <Icon name={s.icon} size={26} className="text-cta" />
                <h3 className="mt-4 text-[16px] font-bold text-ink">{s.title}</h3>
                <p className="mt-1.5 text-[14px] leading-[1.55] text-ink-2">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
