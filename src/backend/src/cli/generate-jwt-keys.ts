import { generateKeyPairSync } from 'node:crypto';

/** Prints a new RS256 key pair as two lines ready to paste into src/backend/.env. */
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const oneLine = (pem: string): string => pem.trim().replace(/\n/g, '\\n');
process.stdout.write(`JWT_PRIVATE_KEY="${oneLine(privateKey)}"\nJWT_PUBLIC_KEY="${oneLine(publicKey)}"\n`);
