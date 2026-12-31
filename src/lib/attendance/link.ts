// Links from the "Did you go?" email. They hold only the event and the answer, and only
// work for someone signed in to dew.
export const wentPath = (eventId: string, answer?: "yes" | "no") => `/went/${encodeURIComponent(eventId)}${answer ? `?answer=${answer}` : ""}`;

export const readAnswer = (value: unknown): boolean | null => (value === "yes" ? true : value === "no" ? false : null);

// Where to go back to after signing in is kept in a cookie. Only one of dew's own event
// pages is ever followed, so nobody can use it to send someone elsewhere.
export const RETURN_COOKIE = "dew-return";
export const returnPath = (value: string | undefined): string | null => (value && /^\/went\/[\w-]+(\?answer=(yes|no))?$/.test(value) ? value : null);
