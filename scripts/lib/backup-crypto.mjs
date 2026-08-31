/**
 * Backup encryption (ENF-11).
 *
 * "Sauvegardes quotidiennes **chiffrées**." A database dump is the single most
 * sensitive artefact this platform produces: every customer's name, telephone
 * number and email, every operator's bank details, the whole ledger. It leaves
 * the machine that made it — to object storage, to a colleague's laptop, onto
 * a disk somebody eventually throws away — and at every one of those places it
 * is a plain file.
 *
 * AES-256-GCM, from Node's own `crypto`. No dependency, and deliberately so:
 * a backup that can only be read by a tool that must still be installable in
 * three years is a backup with a second way to fail. `openssl enc` was the
 * obvious alternative and is worse — its default key derivation is weak, its
 * `-pbkdf2` flag is easy to omit, and it authenticates nothing.
 *
 * Authenticated encryption is the point as much as the confidentiality is. A
 * truncated upload, a flipped bit on a failing disk, a file somebody edited:
 * all of them fail the tag check and are refused, rather than restoring
 * silently corrupted data that looks like a successful drill.
 *
 * File layout, all lengths fixed so it can be read without a manifest:
 *
 *   magic    8  "ASLVBAK1"
 *   salt    16  per-file, so two backups of the same database share no key
 *   iv      12  per-file; GCM is catastrophic on IV reuse
 *   tag     16  GCM authentication tag
 *   body     n  ciphertext
 */

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const MAGIC = Buffer.from('ASLVBAK1', 'ascii');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/**
 * scrypt, not a raw passphrase.
 *
 * The key is a string a person chose, which means it has far less entropy than
 * 256 bits. Deriving it slowly is what stops somebody who obtains a dump from
 * simply trying the passphrases people use.
 */
const SCRYPT_COST = 2 ** 15;
const SCRYPT_OPTIONS = { N: SCRYPT_COST, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export const ENCRYPTED_SUFFIX = '.enc';

/**
 * The passphrase, or an explanation.
 *
 * Refuses a short one rather than accepting it. A key that fits on a sticky
 * note is the failure this whole file exists to prevent, and finding out at
 * restore time that the backups were protected by "aslivo2026" is finding out
 * far too late.
 */
export function requireBackupKey(env = process.env) {
  const key = env['BACKUP_ENCRYPTION_KEY'];

  if (!key) {
    throw new Error(
      'BACKUP_ENCRYPTION_KEY est absent. Les sauvegardes sont chiffrées (ENF-11) : ' +
        'définissez une phrase secrète d’au moins 20 caractères, conservée ailleurs que ' +
        'sur la machine qui produit les sauvegardes — une clé stockée à côté du fichier ' +
        'qu’elle protège ne protège rien.',
    );
  }

  if (key.length < 20) {
    throw new Error(
      `BACKUP_ENCRYPTION_KEY fait ${key.length} caractères. Vingt au minimum : ` +
        'une phrase courte se retrouve par force brute sur un fichier que ' +
        'l’attaquant emporte et attaque hors ligne, sans limite de temps.',
    );
  }

  return key;
}

export function encryptBackup(plaintext, passphrase) {
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const key = scryptSync(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS);

  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);

  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function isEncryptedBackup(buffer) {
  return buffer.length > MAGIC.length && buffer.subarray(0, MAGIC.length).equals(MAGIC);
}

export function decryptBackup(file, passphrase) {
  if (!isEncryptedBackup(file)) {
    throw new Error(
      'Ce fichier n’est pas une sauvegarde chiffrée Aslivo (en-tête absent). ' +
        'Restaurez-le tel quel s’il s’agit d’une archive antérieure au chiffrement.',
    );
  }

  let offset = MAGIC.length;
  const salt = file.subarray(offset, (offset += SALT_BYTES));
  const iv = file.subarray(offset, (offset += IV_BYTES));
  const tag = file.subarray(offset, (offset += TAG_BYTES));
  const body = file.subarray(offset);

  const key = scryptSync(passphrase, salt, KEY_BYTES, SCRYPT_OPTIONS);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(body), decipher.final()]);
  } catch {
    // GCM cannot tell a wrong key from a damaged file, and neither can this
    // message pretend to. Both are "do not restore from this", which is the
    // answer that matters.
    throw new Error(
      'Déchiffrement refusé : la clé est incorrecte, ou le fichier a été tronqué ' +
        'ou modifié. Dans les deux cas cette archive ne doit pas être restaurée.',
    );
  }
}
