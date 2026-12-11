import styles from "./Aurora.module.css";

/** The moving background of the landing and login/sign-up pages. Decorative only. */
export function Aurora() {
  return <div aria-hidden="true" data-testid="aurora" className={styles.aurora} />;
}
