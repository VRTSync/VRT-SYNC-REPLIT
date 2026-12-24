/** Same check for action instructions, posts and edits. */
export function containsPrice(text: string) {
  return /\$\s*\d|\d\s*(?:dollars|bucks|usd)\b/i.test(text);
}
