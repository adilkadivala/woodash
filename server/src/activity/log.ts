import { prisma } from '../db/client.js';

export interface ActivityEntry {
  userId: string;
  storeSlug?: string;
  toolName: string;
  durationMs: number;
  outcome: 'success' | 'error';
  errorMessage?: string;
}

/** Record one agent action. Never throws: logging must not break the chat. */
export async function logActivity(entry: ActivityEntry): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        userId: entry.userId,
        storeSlug: entry.storeSlug ?? null,
        toolName: entry.toolName,
        durationMs: entry.durationMs,
        outcome: entry.outcome,
        errorMessage: entry.errorMessage?.slice(0, 500) ?? null,
      },
    });
  } catch (err) {
    console.error('[activity] write failed:', err);
  }
}
