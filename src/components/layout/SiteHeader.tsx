import Link from "next/link";
import { Container } from "@/components/layout/Container";
import { GitHubLink } from "@/components/layout/GitHubLink";
import { HashLink } from "@/components/layout/HashLink";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { ScrollHeader } from "@/components/layout/ScrollHeader";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/server";
import styles from "./SiteHeader.module.css";

export async function SiteHeader() {
  const { locale, t } = await getDictionary();

  return (
    <ScrollHeader className={styles.header}>
      <span className={styles.beam} aria-hidden="true" />
      <Container className={styles.inner}>
        <div className={styles.lead}>
          <Link href="/" className={styles.brand}>
            <span className={styles.logoTrack} aria-hidden="true">
              <span className={styles.logoMark}>{"</>"}</span>
            </span>
            <span className={styles.brandName}>
              Whole<span className={styles.brandAccent}>heartedly</span>
            </span>
          </Link>

          <GitHubLink username={siteConfig.author} byLabel={t.header.by} />
        </div>

        <nav aria-label={t.header.mainNav} className={styles.nav}>
          <HashLink href="/#advisor" className={styles.navLink}>
            {t.header.advisor}
          </HashLink>
          <HashLink href="/#services" className={styles.navLink}>
            {t.header.packages}
          </HashLink>
          <HashLink href="/#how-it-works" className={styles.navLink}>
            {t.header.howItWorks}
          </HashLink>
        </nav>

        <div className={styles.actions}>
          <span className={styles.language}>
            <LanguageSwitcher current={locale} label={t.footer.language} />
          </span>
          <ThemeToggle className={styles.themeToggle} />
        </div>
      </Container>
    </ScrollHeader>
  );
}
