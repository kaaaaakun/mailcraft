/** Whether a reader sees something: spaces and invisible characters, as pasted from web pages, are no text. */
export const hasText = (t: string): boolean => t.replace(/[\p{Cf}\s]/gu, '') !== '';
