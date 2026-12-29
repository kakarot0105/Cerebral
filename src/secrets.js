// Which files the relay must never commit, judged by name. Case is ignored.
import fs from 'node:fs';
import path from 'node:path';

// .env, .env.production, .env-prod, prod.env and so on.
const ENV = /^\.env([._-].*)?$|\.env$|^\.envrc$/;
// Placeholders meant to be shared: .env.example, .env.production.sample, example.env.
const ENV_TEMPLATE = /^\.env([._-].*)?[._-](example|sample|template|dist)$|^(example|sample|template)\.env$/;

const SECRET = [
  /\.(pem|key|p8|p12|pfx|ppk|jks|keystore|kdbx)$/,         // private keys and key stores
  /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/,                    // SSH keys (.pub files are fine)
  /^(\.netrc|_netrc|\.pgpass|\.git-credentials|\.htpasswd|\.pypirc)$/,
  /^(credentials|secrets|client_secret.*|service[-_]?account.*)\.json$/,
  /^secrets\.toml$/,
  /\.tfvars(\.json)?$|\.tfstate(\..*)?$/,                  // Terraform
];
const SECRET_PATH = /(^|\/)(\.aws\/credentials|\.docker\/config\.json)$/;

const isSecretName = (name) => (ENV.test(name) && !ENV_TEMPLATE.test(name)) || SECRET.some((re) => re.test(name));

// A shared .npmrc is normal; one with a literal token in it is not.
function npmrcHasToken(file) {
  try { return /^[^#;\n]*_(authToken|auth|password)\s*=\s*(?!["']?\$\{)\S/m.test(fs.readFileSync(file, 'utf8')); } catch { return false; }
}

// Returns the part of a repo-relative path that makes it secret (the file, or
// a folder such as ".env/"), or null when the file may be committed.
export function secretPath(repo, file) {
  const parts = file.split('/');
  const hit = parts.findIndex((part) => isSecretName(part.toLowerCase()));
  if (hit >= 0) return parts.slice(0, hit + 1).join('/');
  if (SECRET_PATH.test(file.toLowerCase())) return file;
  if (parts.at(-1).toLowerCase() === '.npmrc' && npmrcHasToken(path.join(repo, file))) return file;
  return null;
}
