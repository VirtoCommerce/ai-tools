// k6/crypto stub: the hashes k6 offers, from node:crypto.
import { createHash, randomBytes as rb } from "node:crypto";

const hash = (alg) => (data, enc = "hex") => createHash(alg).update(typeof data === "string" ? data : Buffer.from(data)).digest(enc === "binary" ? undefined : enc);
export const sha256 = hash("sha256");
export const sha1 = hash("sha1");
export const md5 = hash("md5");
export const sha512 = hash("sha512");
export const randomBytes = (n) => rb(n).buffer;
export default { sha256, sha1, md5, sha512, randomBytes };
