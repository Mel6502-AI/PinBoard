export const maxWordLength = 60;
export const responseIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function validWord(value) {
  if (typeof value !== "string") return null;
  const word = value.trim();
  return word && word.length <= maxWordLength && !/[\p{Cc}\u2028\u2029]/u.test(word) ? word : null;
}
