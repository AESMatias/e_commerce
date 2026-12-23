import Image from "next/image";
import styles from "./Phone.module.css";

/** An iPhone with a long screenshot scrolling inside. */
export function Phone({ src }: { src: string }) {
  return (
    <div className={styles.phone} aria-hidden="true">
      <div className={styles.screen}>
        <div className={styles.status}>
          <span>9:41</span>
          <svg viewBox="0 0 52 12" fill="currentColor">
            <rect x="0" y="7" width="2.6" height="4.4" rx="0.8" />
            <rect x="4" y="5" width="2.6" height="6.4" rx="0.8" />
            <rect x="8" y="2.8" width="2.6" height="8.6" rx="0.8" />
            <rect x="12" y="0.6" width="2.6" height="10.8" rx="0.8" />
            <rect x="27.6" y="1.1" width="20" height="9.8" rx="3" fill="none" stroke="currentColor" opacity="0.45" />
            <rect x="29.1" y="2.6" width="17" height="6.8" rx="1.7" />
            <rect x="48.8" y="4.2" width="1.5" height="3.6" rx="0.7" opacity="0.5" />
          </svg>
        </div>
        <div className={styles.view}>
          <Image src={src} alt="" width={440} height={4400} unoptimized className={styles.page} />
        </div>
        <span className={styles.home} />
      </div>
    </div>
  );
}
