import styles from "./PayPalLabel.module.css";

/** "Pay with PayPal", for Button variant="paypal". */
export function PayPalLabel({ children }: { children: string }) {
  return (
    <>
      {children}
      <span className={styles.mark}>
        Pay<span className={styles.pal}>Pal</span>
      </span>
    </>
  );
}
