import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from "react";

interface FieldTextProps {
  name: string;
  label: string;
  /** Shown under the field, e.g. "At least 8 characters". */
  hint?: string | undefined;
  /** Shown instead of the hint, in the error colour; marks the field invalid. */
  error?: string | undefined;
}

const CONTROL_CLASS =
  "w-full rounded-xl border border-line bg-field px-4 text-base text-text transition-colors outline-offset-1 placeholder:text-muted hover:border-[rgb(var(--glow)/0.5)] aria-invalid:border-danger";

/**
 * Label above, hint or error below, wired to the control with aria-describedby. `children`
 * gets the ids and aria props to put on the control.
 */
function FieldShell({
  label,
  hint,
  error,
  className,
  children,
}: FieldTextProps & {
  className: string;
  children: (control: { id: string; "aria-invalid": true | undefined; "aria-describedby": string | undefined }) => ReactNode;
}) {
  const id = useId();
  // The error replaces the hint: "At least 8 characters." + "Minimum password length is 8 characters" says it twice.
  const message = error ?? hint;
  const messageId = message ? `${id}-message` : undefined;

  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <div className="relative mt-2">{children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": messageId })}</div>
      {message && (
        <p id={messageId} className={`mt-1.5 text-sm ${error ? "text-danger" : "text-muted"}`}>
          {message}
        </p>
      )}
    </div>
  );
}

export interface TextFieldProps extends FieldTextProps, Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "name"> {
  /** A control inside the field's right edge, e.g. the show-password button. */
  trailing?: ReactNode;
}

/** A labelled input. The label is always visible; hint and error are read out with the field. */
export function TextField({ name, label, hint, error, trailing, className = "", ...input }: TextFieldProps) {
  return (
    <FieldShell name={name} label={label} hint={hint} error={error} className={className}>
      {(control) => (
        <>
          <input {...control} name={name} className={`${CONTROL_CLASS} h-12 ${trailing ? "pr-14" : ""}`} {...input} />
          {trailing && <div className="absolute inset-y-0 right-0.5 flex items-center">{trailing}</div>}
        </>
      )}
    </FieldShell>
  );
}

export type TextAreaFieldProps = FieldTextProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "name">;

/** A labelled multi-line input, same look and wiring as TextField. */
export function TextAreaField({ name, label, hint, error, className = "", ...textarea }: TextAreaFieldProps) {
  return (
    <FieldShell name={name} label={label} hint={hint} error={error} className={className}>
      {(control) => <textarea {...control} name={name} className={`${CONTROL_CLASS} block resize-y py-3 leading-relaxed`} {...textarea} />}
    </FieldShell>
  );
}
