/**
 * Classes for anything that looks like a button: <button>, and <Link> for navigation.
 * buttonClass("primary", "lg") → gradient, 48 px tall. Every size is at least 44 px (touch target).
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "toggled";
export type ButtonSize = "md" | "lg";

const BASE =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-medium whitespace-nowrap transition duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent text-on-accent shadow-[0_10px_28px_-12px_rgb(var(--glow)/0.8)] hover:brightness-110",
  secondary: "glass text-text hover:bg-[var(--glass-hover)]",
  ghost: "text-text hover:bg-[rgb(var(--glow)/0.14)]",
  // Deleting and leaving. Text in the page colour on the error colour: ≥ 4.5:1 in both themes.
  danger: "bg-danger text-page hover:brightness-110",
  // A switch that's off and should be noticed (mic muted, camera stopped): tinted, outlined.
  toggled: "border border-[rgb(var(--glow)/0.5)] bg-[rgb(var(--glow)/0.2)] text-text hover:bg-[rgb(var(--glow)/0.3)]",
};

const SIZES: Record<ButtonSize, string> = {
  md: "h-11 px-5 text-[15px]",
  lg: "h-12 px-6 text-base",
};

export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md"): string {
  return `${BASE} ${VARIANTS[variant]} ${SIZES[size]}`;
}
