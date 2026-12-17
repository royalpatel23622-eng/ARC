import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiAuth } from '@/lib/auth/session';
import { getRepository } from '@/lib/db';
import { isMissingMigrationTableError, MIGRATION_0008_MESSAGE } from '@/lib/db/migration-status';
import { createDefaultMessagingRegistry } from '@/skills/communication/messaging-registry';
import { MessagingOrchestrator } from '@/skills/communication/messaging-orchestrator';

const messagingPostSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('prepare'),
    rawCommand: z.string().max(2000).optional(),
    platform: z.enum(['whatsapp', 'instagram']).optional(),
    recipientQuery: z.string().max(120).optional(),
    selectedContactId: z.string().max(120).optional(),
    content: z.string().max(4096).optional(),
    idempotencyKey: z.string().max(120).optional(),
  }),
  z.object({
    mode: z.literal('confirm'),
    approvalId: z.string().min(1),
    channel: z.enum(['ui', 'voice', 'orb', 'api']).optional().default('ui'),
  }),
  z.object({
    mode: z.literal('edit'),
    approvalId: z.string().min(1),
    newContent: z.string().min(1).max(4096),
  }),
  z.object({
    mode: z.literal('cancel'),
    approvalId: z.string().min(1),
  }),
  z.object({
    mode: z.literal('upsert_alias'),
    alias_name: z.string().trim().min(1).max(80),
    display_name: z.string().trim().min(1).max(120),
    whatsapp_phone: z.string().max(40).optional().default(''),
    instagram_handle: z.string().max(80).optional().default(''),
    instagram_user_id: z.string().max(80).optional().default(''),
    verified: z.boolean().optional().default(true),
  }),
]);

export async function GET() {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const repo = getRepository();
  const registry = createDefaultMessagingRegistry(repo);
  try {
    const [accounts, aliases, history] = await Promise.all([
      registry.listAccountStatuses(auth.user.id),
      repo.list('contact_aliases', auth.user.id, { orderBy: 'created_at', ascending: false }),
      repo.list('messaging_history', auth.user.id, { orderBy: 'created_at', ascending: false }),
    ]);

    return NextResponse.json({
      accounts,
      aliases,
      history: history.slice(0, 60),
      migrationRequired: false,
    });
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json({
        accounts: [],
        aliases: [],
        history: [],
        migrationRequired: true,
        migrationError: MIGRATION_0008_MESSAGE,
      });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to load messaging hub.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (auth.errorResponse) return auth.errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = messagingPostSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid messaging request.' },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const data = parsed.data;

  if (data.mode === 'upsert_alias') {
    const created = await repo.insert('contact_aliases', auth.user.id, {
      contact_id: null,
      alias_name: data.alias_name,
      display_name: data.display_name,
      whatsapp_phone: data.whatsapp_phone.trim(),
      instagram_handle: data.instagram_handle.replace(/^@+/, '').trim(),
      instagram_user_id: data.instagram_user_id.trim(),
      verified: data.verified,
      notes: '',
    });
    return NextResponse.json({ alias: created }, { status: 201 });
  }

  const orchestrator = new MessagingOrchestrator(repo);

  try {
    if (data.mode === 'prepare') {
      const outcome = await orchestrator.prepareOutgoingMessage({
        userId: auth.user.id,
        rawCommand: data.rawCommand,
        platform: data.platform,
        recipientQuery: data.recipientQuery,
        selectedContactId: data.selectedContactId,
        content: data.content,
        idempotencyKey: data.idempotencyKey,
      });
      return NextResponse.json(outcome);
    }

    if (data.mode === 'edit') {
      const outcome = await orchestrator.editPendingMessage({
        userId: auth.user.id,
        approvalId: data.approvalId,
        newContent: data.newContent,
      });
      return NextResponse.json(outcome);
    }

    if (data.mode === 'cancel') {
      await orchestrator.cancelPendingMessage(auth.user.id, data.approvalId);
      return NextResponse.json({ ok: true, status: 'cancelled' });
    }

    const result = await orchestrator.confirmAndSend({
      userId: auth.user.id,
      approvalId: data.approvalId,
      channel: data.channel,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (isMissingMigrationTableError(err)) {
      return NextResponse.json(
        { error: MIGRATION_0008_MESSAGE, code: 'MIGRATION_0008_REQUIRED' },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Messaging operation failed.' },
      { status: 400 }
    );
  }
}
