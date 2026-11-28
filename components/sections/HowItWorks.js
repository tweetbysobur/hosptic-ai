import Icon from "@/components/ui/Icon";
import Eyebrow from "@/components/sections/Eyebrow";
import { InsightArt } from "@/components/landing/Illustrations";
import { HOW_IT_WORKS } from "@/lib/landing-content";

export default function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-20 px-4 py-16 sm:px-8 sm:py-24">
      <div className="land-panel mx-auto grid max-w-[1200px] items-center gap-10 lg:grid-cols-[1.35fr_0.65fr]">
        <div>
          <Eyebrow>{HOW_IT_WORKS.eyebrow}</Eyebrow>
          <h2 id="how-title" className="mt-3 max-w-[560px] text-balance text-[28px] font-extrabold leading-[1.12] tracking-[-0.025em] text-ink sm:text-[38px]">
            {HOW_IT_WORKS.title}
          </h2>
          <p className="mt-4 max-w-[520px] text-[16px] leading-[1.6] text-ink-2">{HOW_IT_WORKS.description}</p>
          <ol className="mt-9 grid gap-3 sm:grid-cols-3 sm:gap-4">
            {HOW_IT_WORKS.steps.map((s, i) => (
              <li key={s.title} className="step-card">
                <span className="step-num" aria-hidden="true">{i + 1}</span>
                <Icon name={s.icon} size={26} className="text-cta" />
                <h3 className="mt-4 text-[16px] font-bold text-ink">{s.title}</h3>
                <p className="mt-1.5 text-[14px] leading-[1.55] text-ink-2">{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="hidden lg:block" aria-hidden="true"><div className="how-art"><InsightArt /></div></div>
      </div>
    </section>
  );
}
