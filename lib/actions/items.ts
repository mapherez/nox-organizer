"use server";

import { refresh } from "next/cache";
import { getPrisma } from "@/lib/db";
import {
  buildBlockedByMap,
  wouldCreateCycle,
} from "@/lib/domain/dependencies";
import {
  nextPosition,
  renormalizedPositions,
  reorderWithinReadinessGroup,
} from "@/lib/domain/queue";
import {
  canStart,
  CANNOT_START_ERROR,
  canTransition,
  isSatisfied,
} from "@/lib/domain/status";
import { itemFormSchema, type ItemFormValues } from "@/lib/domain/schemas";
import type { ActionResult, ItemOption, Kind } from "@/lib/domain/types";

function firstError(error: { issues: { message: string }[] }): string {
  return error.issues[0]?.message ?? "Invalid input.";
}

class TransactionConflictError extends Error {
  code = "P2034";
}

let mutationTail: Promise<void> = Promise.resolve();

async function withMutationLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = mutationTail;
  let release!: () => void;
  mutationTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

function isTransactionConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code) : "";
  const message = "message" in error ? String(error.message) : "";
  return (
    code === "P2034" ||
    code === "P1008" ||
    /SQLITE_BUSY|database is locked|SocketTimeout|Operation has timed out|transaction.*conflict/i.test(
      message,
    )
  );
}

async function validateLinkedProject(
  prisma: Awaited<ReturnType<typeof getPrisma>>,
  linkedProjectId: string | null | undefined,
  excludeItemId?: string,
): Promise<string | null> {
  if (!linkedProjectId) return null;
  const project = await prisma.item.findFirst({
    where: { id: linkedProjectId, kind: "project" },
    select: { id: true },
  });
  if (!project || project.id === excludeItemId) {
    return "The selected project is not valid.";
  }
  return null;
}

/** Create a project (starts in_progress) or an idea (starts in backlog). */
export async function createItem(
  kind: Kind,
  form: ItemFormValues,
): Promise<ActionResult<{ id: string }>> {
  const parsed = itemFormSchema.safeParse(form);
  if (!parsed.success) {
    return { ok: false, error: firstError(parsed.error) };
  }
  const { title, description, linkedProjectId } = parsed.data;

  const prisma = await getPrisma();

  if (kind === "project") {
    if (linkedProjectId) {
      return { ok: false, error: "Projects cannot be linked to other projects." };
    }
    const item = await prisma.item.create({
      data: {
        kind: "project",
        title,
        description: description || null,
        status: "in_progress",
      },
    });
    refresh();
    return { ok: true, data: { id: item.id } };
  }

  const linkError = await validateLinkedProject(prisma, linkedProjectId);
  if (linkError) return { ok: false, error: linkError };

  const item = await prisma.item.create({
    data: {
      kind: "idea",
      title,
      description: description || null,
      status: "backlog",
      linkedProjectId: linkedProjectId || null,
    },
  });
  refresh();
  return { ok: true, data: { id: item.id } };
}

/** Edit title/description and (for ideas) the linked project. */
export async function updateItem(
  id: string,
  form: ItemFormValues,
): Promise<ActionResult> {
  const parsed = itemFormSchema.safeParse(form);
  if (!parsed.success) {
    return { ok: false, error: firstError(parsed.error) };
  }
  const { title, description, linkedProjectId } = parsed.data;

  const prisma = await getPrisma();
  const item = await prisma.item.findUnique({ where: { id } });
  if (!item) return { ok: false, error: "Item not found." };

  const data: {
    title: string;
    description: string | null;
    linkedProjectId?: string | null;
  } = {
    title,
    description: description || null,
  };

  if (item.kind === "idea") {
    const linkError = await validateLinkedProject(prisma, linkedProjectId, id);
    if (linkError) return { ok: false, error: linkError };
    data.linkedProjectId = linkedProjectId || null;
  }

  await prisma.item.update({ where: { id }, data });
  refresh();
  return { ok: true, data: undefined };
}

/**
 * Change an item's status with the transition rules from spec §7.
 * Moving into in_progress requires all dependencies to be satisfied.
 */
export async function changeStatus(
  id: string,
  to: "backlog" | "queued" | "in_progress" | "done" | "dropped",
): Promise<ActionResult> {
  return withMutationLock(async () => {
    const prisma = await getPrisma();
    let lastError: unknown;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const item = await prisma.item.findUnique({ where: { id } });
        if (!item) return { ok: false, error: "Item not found." };
        if (!canTransition(item.status, to)) {
          return { ok: false, error: "That status change is not allowed." };
        }

        if (to === "in_progress") {
          const deps = await prisma.dependency.findMany({
            where: { itemId: id },
            select: { prerequisite: { select: { status: true } } },
          });
          if (!canStart(deps.map((d) => ({ prerequisiteStatus: d.prerequisite.status })))) {
            return { ok: false, error: CANNOT_START_ERROR };
          }
        }

        const data: { status: typeof to; position?: number } = { status: to };
        // Entering the queue from any other status gets a fresh end position.
        if (to === "queued" && item.status !== "queued") {
          const positions = await prisma.item.findMany({
            where: { status: "queued" },
            select: { position: true },
          });
          data.position = nextPosition(
            positions
              .map((p) => p.position)
              .filter((p): p is number => p !== null),
          );
        }

        const updated = await prisma.item.updateMany({
          where: { id, status: item.status },
          data,
        });
        if (updated.count !== 1) {
          lastError = new TransactionConflictError("Status changed concurrently");
          continue;
        }
        refresh();
        return { ok: true, data: undefined };
      } catch (error) {
        lastError = error;
        if (!isTransactionConflict(error)) throw error;
      }
    }

    throw lastError;
  });
}

/** Convert a standalone, unfinished idea into a project (spec §10). */
export async function convertToProject(id: string): Promise<ActionResult> {
  return withMutationLock(async () => {
    const prisma = await getPrisma();
    const item = await prisma.item.findUnique({ where: { id } });
    if (!item) return { ok: false, error: "Item not found." };

    if (item.kind !== "idea") {
      return { ok: false, error: "Only ideas can be converted to projects." };
    }
    if (item.linkedProjectId) {
      return {
        ok: false,
        error: "This idea is linked to a project, so it cannot be converted.",
      };
    }
    if (!["backlog", "queued", "in_progress"].includes(item.status)) {
      return {
        ok: false,
        error: "Only backlog, queued or in-progress ideas can be converted.",
      };
    }

    const updated = await prisma.item.updateMany({
      where: { id, kind: "idea", linkedProjectId: null, status: item.status },
      data: { kind: "project" },
    });
    if (updated.count !== 1) {
      return { ok: false, error: "Item changed concurrently. Please try again." };
    }
    refresh();
    return { ok: true, data: undefined };
  });
}

/**
 * Reorder within the visible Ready or Blocked group. The read, decision and
 * writes happen in one transaction; conflicts are retried against a fresh
 * snapshot so concurrent tabs cannot overwrite each other's move.
 */
export async function reorderQueued(
  id: string,
  direction: "up" | "down",
): Promise<ActionResult<{ moved: boolean }>> {
  return withMutationLock(async () => {
    const prisma = await getPrisma();
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const queued = await tx.item.findMany({
          where: { status: "queued" },
          orderBy: [{ position: "asc" }, { id: "asc" }],
          select: {
            id: true,
            position: true,
            dependsOn: {
              select: { prerequisite: { select: { status: true } } },
            },
          },
        });

        if (!queued.some((item) => item.id === id)) {
          return { ok: false as const, error: "This item is not in the queue." };
        }

        const entries = queued.map((item) => ({
          id: item.id,
          position: item.position,
          blocked: item.dependsOn.some(
            (dependency) => !isSatisfied(dependency.prerequisite.status),
          ),
        }));
        const reordered = reorderWithinReadinessGroup(entries, id, direction);
        if (!reordered) return { ok: true as const, data: { moved: false } };

        const positions = renormalizedPositions(reordered.length);
        for (let index = 0; index < reordered.length; index++) {
          const updated = await tx.item.updateMany({
            where: {
              id: reordered[index].id,
              position: reordered[index].position,
            },
            data: { position: positions[index] },
          });
          if (updated.count !== 1) {
            throw new TransactionConflictError("Queue changed concurrently");
          }
        }
        return { ok: true as const, data: { moved: true } };
      });

      if (result.ok && result.data.moved) refresh();
      return result;
    } catch (error) {
      lastError = error;
      if (!isTransactionConflict(error)) throw error;
    }
  }

  throw lastError;
  });
}

/** Minimal project options for the "link to project" select. */
export async function getProjectOptions(): Promise<ItemOption[]> {
  const prisma = await getPrisma();
  const projects = await prisma.item.findMany({
    where: { kind: "project" },
    select: { id: true, kind: true, title: true, status: true },
    orderBy: { title: "asc" },
  });
  return projects.map((p) => ({
    id: p.id,
    kind: p.kind,
    title: p.title,
    status: p.status,
  }));
}

/**
 * Add a dependency: `itemId` is blocked by `prerequisiteId`.
 * Rejects self-dependencies, duplicates and cycles (spec §8.3).
 */
export async function addDependency(
  itemId: string,
  prerequisiteId: string,
): Promise<ActionResult> {
  if (itemId === prerequisiteId) {
    return { ok: false, error: "An item cannot depend on itself." };
  }

  const prisma = await getPrisma();

  const [item, prerequisite] = await prisma.$transaction([
    prisma.item.findUnique({ where: { id: itemId }, select: { id: true } }),
    prisma.item.findUnique({ where: { id: prerequisiteId }, select: { id: true } }),
  ]);
  if (!item || !prerequisite) {
    return { ok: false, error: "One of the selected items does not exist." };
  }

  const existing = await prisma.dependency.findUnique({
    where: { itemId_prerequisiteId: { itemId, prerequisiteId } },
  });
  if (existing) {
    return { ok: false, error: "This dependency already exists." };
  }

  const deps = await prisma.dependency.findMany({
    select: { itemId: true, prerequisiteId: true },
  });
  if (wouldCreateCycle(itemId, prerequisiteId, buildBlockedByMap(deps))) {
    return { ok: false, error: "This dependency would create a cycle." };
  }

  await prisma.dependency.create({
    data: { itemId, prerequisiteId },
  });
  refresh();
  return { ok: true, data: undefined };
}

/** Remove the dependency where `itemId` is blocked by `prerequisiteId`. */
export async function removeDependency(
  itemId: string,
  prerequisiteId: string,
): Promise<ActionResult> {
  const prisma = await getPrisma();
  const result = await prisma.dependency.deleteMany({
    where: { itemId, prerequisiteId },
  });
  if (result.count === 0) {
    return { ok: false, error: "Dependency not found." };
  }
  refresh();
  return { ok: true, data: undefined };
}
