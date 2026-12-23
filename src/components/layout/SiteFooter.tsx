import Image from "next/image";
import Link from "next/link";
import { Container } from "@/components/layout/Container";
import { HashLink } from "@/components/layout/HashLink";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { SocialLinks } from "@/components/layout/SocialLinks";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/server";
import styles from "./SiteFooter.module.css";

/** Placed one by one in the stylesheet. */
const FLARES = [1, 2, 3, 4, 5, 6];

export async function SiteFooter() {
  const year = new Date().getFullYear();
  const { locale, t } = await getDictionary();

  return (
    <footer className={styles.footer}>
      <div aria-hidden="true">
        {FLARES.map((id) => (
          <i key={id} className={styles.flare} />
        ))}
        <div className={styles.planet}>
          <Image src="/earth-side.webp" alt="" width={1800} height={1300} unoptimized className={styles.earth} />
          <span className={styles.sunrise} />
        </div>
      </div>
      <Container className={styles.inner}>
        <div>
          <p className={styles.brand}>
            <span className={styles.logoMark} aria-hidden="true">
              {"</>"}
            </span>
            Whole<span className={styles.brandAccent}>heartedly</span>
          </p>
          <p className={styles.tagline}>{t.footer.tagline}</p>
        </div>
        <nav aria-label={t.footer.siteNav} className={styles.links}>
          <HashLink href="/#advisor" className={styles.link}>
            {t.header.advisor}
          </HashLink>
          <HashLink href="/#services" className={styles.link}>
            {t.header.packages}
          </HashLink>
          <HashLink href="/#how-it-works" className={styles.link}>
            {t.header.howItWorks}
          </HashLink>
          <HashLink href="/#projects" className={styles.link}>
            {t.footer.projects}
          </HashLink>
        </nav>
        <SocialLinks handle={siteConfig.author} labels={t.social} />
        <nav aria-label={t.footer.legalNav} className={styles.legal}>
          <Link href="/privacy" className={styles.link}>
            {t.footer.privacy}
          </Link>
          <Link href="/terms" className={styles.link}>
            {t.footer.terms}
          </Link>
          <LanguageSwitcher current={locale} label={t.footer.language} />
        </nav>
        <div>
          <p>
            © {year} {siteConfig.name}. {t.footer.rights}
          </p>
          <p className={styles.credits}>
            <span>
              {t.footer.builtBy} {siteConfig.author}
            </span>
            <span>{t.footer.imagery}</span>
          </p>
        </div>
      </Container>
    </footer>
  );
}
