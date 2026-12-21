import postgres from 'postgres';
import { loadLocalEnv } from './lib/local-env.mjs';
import { sealTotp, openTotp } from '../packages/integrations/dist/totp-storage.js';
const { env, databaseUrl } = loadLocalEnv();
const key = process.env.TOTP_ENCRYPTION_KEY ?? env.TOTP_ENCRYPTION_KEY;
if (!databaseUrl || !key) throw new Error('Configuration TOTP ou base manquante');
const sql = postgres(databaseUrl, { max: 1 });
try {
  await sql.begin(async (tx) => {
    for (const user of await tx`SELECT id,email,totp_secret FROM admin_users WHERE totp_secret IS NOT NULL FOR UPDATE`) {
      if (user.totp_secret.startsWith('v1:')) {
        openTotp(user.totp_secret, user.email, key);
        continue;
      }
      const encrypted = sealTotp(user.totp_secret, user.email, key);
      await tx`UPDATE admin_users SET totp_secret=${encrypted} WHERE id=${user.id}`;
    }
  });
} finally {
  await sql.end();
}
