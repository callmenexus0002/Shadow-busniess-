import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from './index.ts';
import {
  files,
  lisaMessages,
  semanticEmbeddings,
  userSettings,
  userWorkspaceSnapshots,
  users,
} from './schema.ts';

function wrapDbError(label: string, error: unknown): never {
  console.error(`${label}:`, error);
  throw new Error('Database operation failed. Please try again later.', {
    cause: error,
  });
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  photoUrl?: string | null,
) {
  try {
    const [row] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
        photoUrl: photoUrl ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
          photoUrl: photoUrl ?? null,
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('User upsert failed', error);
  }
}

export async function getSettingsForUser(userId: number) {
  try {
    const [existing] = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    if (existing) return existing;
    const [created] = await db
      .insert(userSettings)
      .values({ userId })
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const [refetched] = await db
      .select()
      .from(userSettings)
      .where(eq(userSettings.userId, userId));
    return refetched;
  } catch (error) {
    wrapDbError('Get settings failed', error);
  }
}

export async function upsertSettingsForUser(
  userId: number,
  patch: {
    theme?: string;
    wallpaperId?: string;
    accentColor?: string;
    fontScale?: string;
    reducedMotion?: boolean;
    lisaLanguage?: string;
    lisaModel?: string;
    installedApps?: string[];
    customWallpaperJson?: string | null;
  },
) {
  try {
    const installedJson =
      patch.installedApps !== undefined
        ? JSON.stringify(patch.installedApps)
        : undefined;
    const [row] = await db
      .insert(userSettings)
      .values({
        userId,
        theme: patch.theme ?? 'dark',
        wallpaperId: patch.wallpaperId ?? 'obsidian_peaks',
        accentColor: patch.accentColor ?? 'sky',
        fontScale: patch.fontScale ?? 'normal',
        reducedMotion: patch.reducedMotion ?? false,
        lisaLanguage: patch.lisaLanguage ?? 'auto',
        lisaModel: patch.lisaModel ?? 'helium',
        installedApps: installedJson ?? '[]',
        customWallpaperJson: patch.customWallpaperJson ?? null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: {
          ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
          ...(patch.wallpaperId !== undefined
            ? { wallpaperId: patch.wallpaperId }
            : {}),
          ...(patch.accentColor !== undefined
            ? { accentColor: patch.accentColor }
            : {}),
          ...(patch.fontScale !== undefined
            ? { fontScale: patch.fontScale }
            : {}),
          ...(patch.reducedMotion !== undefined
            ? { reducedMotion: patch.reducedMotion }
            : {}),
          ...(patch.lisaLanguage !== undefined
            ? { lisaLanguage: patch.lisaLanguage }
            : {}),
          ...(patch.lisaModel !== undefined
            ? { lisaModel: patch.lisaModel }
            : {}),
          ...(installedJson !== undefined ? { installedApps: installedJson } : {}),
          ...(patch.customWallpaperJson !== undefined
            ? { customWallpaperJson: patch.customWallpaperJson }
            : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('Upsert settings failed', error);
  }
}

export async function listFilesForUser(userId: number) {
  try {
    return await db
      .select()
      .from(files)
      .where(eq(files.userId, userId))
      .orderBy(desc(files.isPinned), desc(files.updatedAt));
  } catch (error) {
    wrapDbError('List files failed', error);
  }
}

export async function upsertFileForUser(
  userId: number,
  input: {
    clientKey: string;
    parentKey: string | null;
    name: string;
    nodeType: string;
    mimeType?: string | null;
    content?: string | null;
    sizeBytes?: number;
    isPinned?: boolean;
  },
) {
  try {
    const [row] = await db
      .insert(files)
      .values({
        userId,
        clientKey: input.clientKey,
        parentKey: input.parentKey,
        name: input.name,
        nodeType: input.nodeType,
        mimeType: input.mimeType ?? null,
        content: input.content ?? null,
        sizeBytes: input.sizeBytes ?? 0,
        isPinned: input.isPinned ?? false,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [files.userId, files.clientKey],
        set: {
          parentKey: input.parentKey,
          name: input.name,
          nodeType: input.nodeType,
          mimeType: input.mimeType ?? null,
          content: input.content ?? null,
          sizeBytes: input.sizeBytes ?? 0,
          isPinned: input.isPinned ?? false,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('Upsert file failed', error);
  }
}

export async function deleteFileForUser(userId: number, clientKey: string) {
  try {
    const deleted = await db
      .delete(files)
      .where(and(eq(files.userId, userId), eq(files.clientKey, clientKey)))
      .returning();
    return deleted.length > 0;
  } catch (error) {
    wrapDbError('Delete file failed', error);
  }
}

export async function listLisaMessages(
  userId: number,
  threadId = 'default',
  orgId?: number | null,
) {
  try {
    const conds = [
      eq(lisaMessages.userId, userId),
      eq(lisaMessages.threadId, threadId),
    ];
    if (orgId && Number.isInteger(orgId) && orgId > 0) {
      conds.push(eq(lisaMessages.orgId, orgId));
    } else {
      conds.push(isNull(lisaMessages.orgId));
    }
    const rows = await db
      .select()
      .from(lisaMessages)
      .where(and(...conds))
      .orderBy(desc(lisaMessages.createdAt))
      .limit(80);
    return rows.reverse();
  } catch (error) {
    wrapDbError('List messages failed', error);
  }
}

export async function insertLisaMessage(
  userId: number,
  input: {
    orgId?: number | null;
    threadId?: string;
    role: string;
    content: string;
    thoughtSummary?: string | null;
    modelUsed?: string | null;
    actionsJson?: string | null;
  },
) {
  try {
    const [row] = await db
      .insert(lisaMessages)
      .values({
        userId,
        orgId: input.orgId ?? null,
        threadId: input.threadId ?? 'default',
        role: input.role,
        content: input.content,
        thoughtSummary: input.thoughtSummary ?? null,
        modelUsed: input.modelUsed ?? null,
        actionsJson: input.actionsJson ?? null,
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('Insert message failed', error);
  }
}

export async function clearLisaMessages(
  userId: number,
  threadId = 'default',
  orgId?: number | null,
) {
  try {
    const conds = [
      eq(lisaMessages.userId, userId),
      eq(lisaMessages.threadId, threadId),
    ];
    if (orgId && Number.isInteger(orgId) && orgId > 0) {
      conds.push(eq(lisaMessages.orgId, orgId));
    } else {
      conds.push(isNull(lisaMessages.orgId));
    }
    await db.delete(lisaMessages).where(and(...conds));
    return true;
  } catch (error) {
    wrapDbError('Clear messages failed', error);
  }
}

export async function upsertEmbedding(
  userId: number,
  input: {
    sourceType: string;
    sourceKey: string;
    title: string;
    snippet: string;
    vector: number[];
  },
) {
  try {
    const [row] = await db
      .insert(semanticEmbeddings)
      .values({
        userId,
        sourceType: input.sourceType,
        sourceKey: input.sourceKey,
        title: input.title,
        snippet: input.snippet,
        vectorJson: JSON.stringify(input.vector),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          semanticEmbeddings.userId,
          semanticEmbeddings.sourceType,
          semanticEmbeddings.sourceKey,
        ],
        set: {
          title: input.title,
          snippet: input.snippet,
          vectorJson: JSON.stringify(input.vector),
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('Upsert embedding failed', error);
  }
}

export async function listEmbeddingsForUser(userId: number) {
  try {
    return await db
      .select()
      .from(semanticEmbeddings)
      .where(eq(semanticEmbeddings.userId, userId));
  } catch (error) {
    wrapDbError('List embeddings failed', error);
  }
}

export async function getWorkspaceSnapshotForUser(userId: number) {
  try {
    const [row] = await db
      .select()
      .from(userWorkspaceSnapshots)
      .where(eq(userWorkspaceSnapshots.userId, userId))
      .limit(1);
    return row ?? null;
  } catch (error) {
    wrapDbError('Get workspace snapshot failed', error);
  }
}

export async function saveWorkspaceSnapshotForUser(
  userId: number,
  input: {
    schemaVersion: number;
    expectedVersion: number;
    forceOverwrite?: boolean;
    stateJson: string;
  },
): Promise<
  | { conflict: false; row: typeof userWorkspaceSnapshots.$inferSelect }
  | { conflict: true; serverRow: typeof userWorkspaceSnapshots.$inferSelect }
> {
  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(userWorkspaceSnapshots)
        .where(eq(userWorkspaceSnapshots.userId, userId))
        .limit(1);

      if (!existing) {
        const [inserted] = await tx
          .insert(userWorkspaceSnapshots)
          .values({
            userId,
            schemaVersion: input.schemaVersion,
            version: 1,
            stateJson: input.stateJson,
            updatedAt: new Date(),
          })
          .returning();
        return { conflict: false as const, row: inserted };
      }

      if (
        !input.forceOverwrite &&
        input.expectedVersion > 0 &&
        existing.version > input.expectedVersion
      ) {
        return { conflict: true as const, serverRow: existing };
      }

      const [updated] = await tx
        .update(userWorkspaceSnapshots)
        .set({
          schemaVersion: input.schemaVersion,
          version: existing.version + 1,
          stateJson: input.stateJson,
          updatedAt: new Date(),
        })
        .where(eq(userWorkspaceSnapshots.userId, userId))
        .returning();
      return { conflict: false as const, row: updated };
    });
  } catch (error) {
    wrapDbError('Save workspace snapshot failed', error);
  }
}

