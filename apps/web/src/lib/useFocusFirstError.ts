import { useEffect, useRef } from "react";

/**
 * After each submit, moves focus to the first invalid field, else to the form's error message,
 * so keyboard and screen-reader users land on the problem. Returns the ref for the <form>.
 */
export function useFocusFirstError(state: object) {
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (Object.keys(state).length === 0) return; // Not submitted yet.
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus();
  }, [state]);

  return formRef;
}
