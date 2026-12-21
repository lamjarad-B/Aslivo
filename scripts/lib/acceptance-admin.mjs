import { randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { authenticator } from 'otplib';
import { sealTotp } from '../../packages/integrations/dist/totp-storage.js';
import { readDotEnv } from './local-env.mjs';

// Use the same password and TOTP exchange as the back office, then disable the fixture.
export async function withAcceptanceAdmin(sql, api, role, run) {
  if (process.env.NODE_ENV === 'production' || !['CONTENT', 'OPS'].includes(role))
    throw new Error('Compte réservé à la recette.');
  const email = `review-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString('hex');
  const secret = authenticator.generateSecret();
  const key = process.env.TOTP_ENCRYPTION_KEY ?? readDotEnv().TOTP_ENCRYPTION_KEY;
  const post = async (path, body) => {
    const response = await fetch(api + '/admin/auth/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`Authentification de recette ${path} refusée (HTTP ${response.status})`);
    return response.json();
  };
  await sql`INSERT INTO admin_users(email,full_name,role,password_hash,totp_secret,totp_confirmed_at,status) VALUES(${email},'Recette',${role},${await argon2.hash(password)},${sealTotp(secret, email, key)},now(),'ACTIVE')`;
  try {
    const { challengeToken } = await post('login', { email, password });
    const { accessToken } = await post('totp', {
      challengeToken,
      code: authenticator.generate(secret),
    });
    if (!accessToken) throw new Error('Connexion de recette impossible');
    return await run(accessToken);
  } finally {
    await sql`UPDATE admin_users SET status='SUSPENDED',totp_secret=NULL,totp_confirmed_at=NULL WHERE email=${email}`;
  }
}
