"use client";

import { interpolate } from "@/i18n/config";
import { useI18n } from "@/i18n/I18nProvider";
import type { Service } from "@/types/catalog";
import { CountUpPrice } from "./CountUpPrice";
import { ServiceDetailsDialog } from "./ServiceDetailsDialog";
import { ServiceIcon } from "./ServiceIcon";
import styles from "./ServiceCard.module.css";

export function ServiceCard({ service }: { service: Service }) {
  const { t } = useI18n();

  return (
    <article className={styles.card}>
      <div className={styles.icon}>
        <ServiceIcon name={service.icon} />
      </div>
      <h3 className={styles.name}>{service.name}</h3>
      <p className={styles.tagline}>{service.tagline}</p>

      <div className={styles.meta}>
        <p className={styles.price}>
          <span className={styles.priceLabel}>{t.services.from}</span>
          <CountUpPrice cents={service.startingPriceCents} currency={service.currency} />
        </p>
        <p className={styles.packageCount}>
          {interpolate(t.services.packageCount, { count: service.packages.length })}
        </p>
      </div>

      <ServiceDetailsDialog service={service} />
    </article>
  );
}
