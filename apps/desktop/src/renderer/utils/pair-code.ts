/** "123456" as "123 456", easier to compare across two screens. */
export const splitCode = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`;
