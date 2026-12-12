// Seller-side licence tool. The PRIVATE key never goes in the repo.
//   node scripts/license-tool.mjs init  [privateKeyPath]            create a keypair, print the public key line to commit
//   node scripts/license-tool.mjs issue <name-or-email> [privateKeyPath] [--days N]   print a licence key for a supporter
import { generateKeyPairSync, createPrivateKey, createPublicKey, sign } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const [cmd, ...rest] = process.argv.slice(2);
const daysAt = rest.indexOf("--days");
const days = daysAt >= 0 ? Number(rest.splice(daysAt, 2)[1]) : 0;
const b64u = (buf) => Buffer.from(buf).toString("base64url");
const defaultKey = path.join(os.homedir(), ".agent-browser", "license-signing-key.pem");

if (cmd === "init") {
  const file = rest[0] ?? defaultKey;
  if (fs.existsSync(file)) { console.error(`Refusing to overwrite ${file}`); process.exit(1); }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  console.log(`Private key written to ${file} (mode 0600). Back it up; losing it means you cannot issue keys.`);
  console.log(`Put this in src/main/licensing.ts as LICENSE_PUBLIC_KEY:\n${publicKey.export({ type: "spki", format: "der" }).toString("base64")}`);
} else if (cmd === "issue") {
  const sub = rest[0];
  if (!sub) { console.error("usage: issue <name-or-email> [privateKeyPath] [--days N]"); process.exit(1); }
  const priv = createPrivateKey(fs.readFileSync(rest[1] ?? defaultKey));
  void createPublicKey(priv);
  const payload = { v: 1, tier: "themepack", sub: String(sub).slice(0, 80), iat: Date.now(), ...(days > 0 ? { exp: Date.now() + days * 864e5 } : {}) };
  const body = b64u(JSON.stringify(payload));
  console.log(`ABTP-1.${body}.${b64u(sign(null, Buffer.from(body), priv))}`);
} else {
  console.error("usage: license-tool.mjs init|issue"); process.exit(1);
}
