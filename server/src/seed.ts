import { config } from './config.js';
import { prisma } from './db/client.js';
import { hashPassword } from './auth/passwords.js';

/** Create the first account if there is none. */
export async function seed(): Promise<void> {
  const email = config.BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) return;
  await prisma.user.create({
    data: { email, name: 'Shop Owner', passwordHash: await hashPassword(config.BOOTSTRAP_ADMIN_PASSWORD) },
  });
  console.log(`[seed] Created account ${email}`);
}
