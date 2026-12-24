// jslib k6-utils stub (Math.random is seeded by the child, so a dry-run repeats itself).
import { randomUUID } from "node:crypto";

export const randomIntBetween = (min, max) => Math.floor(Math.random() * (max - min + 1) + min);
export const randomItem = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const randomString = (n, chars = "abcdefghijklmnopqrstuvwxyz") => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
export const uuidv4 = () => randomUUID();
export function findBetween(content, left, right) { const a = content.indexOf(left); if (a === -1) return ""; const b = content.indexOf(right, a + left.length); return b === -1 ? "" : content.slice(a + left.length, b); }
export default { randomIntBetween, randomItem, randomString, uuidv4, findBetween };
