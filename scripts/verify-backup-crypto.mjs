#!/usr/bin/env node
/**
 * Backup encryption, verified (ENF-11).
 *
 * A script rather than a unit test, in the same family as the other
 * verification scripts here, because what it checks is a property of an
 * artefact rather than of a package: `scripts/` is not a workspace, and
 * `pnpm run test` would never reach it.
 *
 * The properties that matter are not "it encrypts". They are:
 *
 *   - a wrong key, a flipped bit and a truncated upload are all *refused*, so
 *     a damaged archive can never restore as silently corrupted data that
 *     looks exactly like a successful drill;
 *   - two backups of identical bytes are not identical files, because a reused
 *     salt or IV would leak that nothing changed between them — and a reused
 *     GCM nonce is catastrophic, not merely untidy;
 *   - a passphrase somebody could guess is rejected at the moment it is set,
 *     not discovered at the moment it fails to protect anything.
 *
 * Usage:
 *   pnpm run test:backup-crypto
 */

import { backupOptions } from './lib/backup-options.mjs';
import { randomBytes } from 'node:crypto';
import {
  decryptBackup,
  encryptBackup,
  isEncryptedBackup,
  requireBackupKey,
} from './lib/backup-crypto.mjs';

const KEY = 'une phrase secrete assez longue pour passer';
let failures = 0;

function check(label, condition) {
  if (condition) {
    console.warn(`  ok    ${label}`);
  } else {
    console.error(`  ÉCHEC ${label}`);
    failures += 1;
  }
}

function refuses(label, run) {
  try {
    run();
    check(label, false);
  } catch {
    check(label, true);
  }
}

console.warn('Chiffrement des sauvegardes (ENF-11)\n');

// Big enough that it spans many blocks and is not a special case.
check(
  'options de sauvegarde avec séparateur pnpm',
  backupOptions('backup', ['--', '--out', 'archive']).out === 'archive',
);
check(
  'options de restauration directes',
  backupOptions('restore', ['--file', 'test', '--into', 'verification']).into === 'verification',
);
refuses('option inconnue', () => backupOptions('backup', ['--plaintex']));
const plaintext = randomBytes(256 * 1024);
const sealed = encryptBackup(plaintext, KEY);

check('l’archive porte l’en-tête Aslivo', isEncryptedBackup(sealed));
check('un dump en clair n’est pas confondu avec une archive', !isEncryptedBackup(plaintext));
check('aller-retour identique à l’octet près', decryptBackup(sealed, KEY).equals(plaintext));
check(
  'le sel et le nonce changent à chaque archive',
  !encryptBackup(plaintext, KEY).equals(sealed),
);

// The ciphertext must not contain the plaintext. A trivial check, and the one
// that would catch a future "optimisation" that stopped encrypting part of it.
check(
  'aucun fragment du dump ne subsiste en clair',
  !sealed.subarray(52).includes(plaintext.subarray(0, 64)),
);

refuses('une clé incorrecte est refusée', () => decryptBackup(sealed, `${KEY}x`));

const flipped = Buffer.from(sealed);
flipped[flipped.length - 1] ^= 1;
refuses('un bit modifié est refusé', () => decryptBackup(flipped, KEY));

refuses('une archive tronquée est refusée', () =>
  decryptBackup(sealed.subarray(0, sealed.length - 40), KEY),
);

refuses('un fichier sans en-tête est refusé', () => decryptBackup(plaintext, KEY));

refuses('une clé absente est refusée', () => requireBackupKey({}));
refuses('une clé trop courte est refusée', () =>
  requireBackupKey({ BACKUP_ENCRYPTION_KEY: 'aslivo2026' }),
);
check(
  'une phrase secrète suffisante est acceptée',
  requireBackupKey({ BACKUP_ENCRYPTION_KEY: KEY }) === KEY,
);

console.warn(failures === 0 ? '\nTout est vérifié.' : `\n${failures} vérification(s) en échec.`);
process.exit(failures === 0 ? 0 : 1);
