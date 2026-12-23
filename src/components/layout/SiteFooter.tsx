import Image from "next/image";
import Link from "next/link";
import { Container } from "@/components/layout/Container";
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
        <Image src="/earth-night.webp" alt="" width={2400} height={620} unoptimized className={styles.earth} />
        <span className={styles.sunrise} />
        {FLARES.map((id) => (
          <i key={id} className={styles.flare} />
        ))}
      </div>
      <Container className={styles.inner}>
        <p>
          © {year} {siteConfig.name}. {t.footer.rights}
        </p>
        <p className={styles.credits}>
          <span>
            {t.footer.builtBy} <span className={styles.author}>{siteConfig.author}</span>
          </span>
          <span>{t.footer.imagery}</span>
        </p>
        <nav aria-label={t.footer.legalNav} className={styles.legal}>
          <Link href="/privacy" className={styles.legalLink}>
            {t.footer.privacy}
          </Link>
          <Link href="/terms" className={styles.legalLink}>
            {t.footer.terms}
          </Link>
          <LanguageSwitcher current={locale} label={t.footer.language} />
        </nav>
        <SocialLinks handle={siteConfig.author} labels={t.social} />
      </Container>
    </footer>
  );
}
