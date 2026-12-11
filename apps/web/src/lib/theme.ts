export type Theme = "dark" | "light";

/** localStorage key of the person's theme choice. Absent = dark (the default in the HTML). */
export const THEME_STORAGE_KEY = "theme";

/**
 * Runs in <head> before the first paint, so a saved "light" choice never flashes dark first.
 * localStorage can throw (storage blocked by the browser); the page then simply stays dark.
 */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${THEME_STORAGE_KEY}")==="light")document.documentElement.dataset.theme="light"}catch(e){}`;
