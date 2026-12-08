'use server';

import { auth } from '@/auth';
import { db } from '@/lib/db';

/** Whether the signed-in account has a provider key connected (Fleet key keeps it in step). */
export async function setByok(value: boolean): Promise<void> {
  const userId = (await auth())?.user?.id;
  if (!userId) throw new Error('Not authenticated');
  await db().query(
    `UPDATE users SET byok = $2, updated_at = now() WHERE id = $1`,
    [userId, value === true],
  );
}
