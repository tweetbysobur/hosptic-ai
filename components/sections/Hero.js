import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import SunsetScene from "@/components/landing/SunsetScene";
import MacBook from "@/components/landing/MacBook";
import { HERO } from "@/lib/landing-content";

// Centred headline over the sunset scene. The MacBook with a real Hosptic screen rises into its base.
export default function Hero() {
  return (
    <>
      <section className="hero-scene" aria-labelledby="hero-title">
        <SunsetScene className="hero-art" />
        <div className="hero-veil" aria-hidden="true" />
        <div className="relative mx-auto w-full max-w-[1200px] px-5 pt-28 pb-44 text-center sm:px-8 sm:pt-36 sm:pb-60 lg:pb-72">
          <h1 id="hero-title" className="mx-auto max-w-[860px] text-balance text-[38px] font-extrabold leading-[1.06] tracking-[-0.035em] text-ink sm:text-[56px] lg:text-[68px]">
            {HERO.headline} <span className="text-cta">{HERO.accent}</span>
          </h1>
          <p className="mx-auto mt-5 max-w-[560px] text-pretty text-[16px] font-medium leading-[1.6] text-ink/80 sm:mt-6 sm:text-[18px]">
            {HERO.description}
          </p>
          <div className="mt-8 sm:mt-10">
            <Button href="/register" className="h-13 px-8 text-[16px]">
              Get Started <Icon name="ArrowRight" size={18} />
            </Button>
          </div>
        </div>
      </section>

      <section className="relative z-10 -mt-32 px-4 sm:-mt-48 sm:px-8 lg:-mt-60" aria-label="Hosptic workspace">
        <figure className="mx-auto w-full max-w-[1000px]">
          <MacBook
            src="/landing/dashboard.webp"
            srcSmall="/landing/dashboard-sm.webp"
            alt="Hosptic answering “Does length of stay differ by mode of delivery?” with the finding, a plain-language explanation and a box plot for each delivery mode."
          />
          <figcaption className="mt-5 text-center text-[13px] font-medium text-muted">{HERO.screenshotCaption}</figcaption>
        </figure>
      </section>
    </>
  );
}
