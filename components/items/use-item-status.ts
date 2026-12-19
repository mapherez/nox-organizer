"use client";

import * as React from "react";
import { toast } from "sonner";
import { changeStatus } from "@/lib/actions/items";
import { nextPosition } from "@/lib/domain/queue";
import { CANNOT_START_ERROR, isSatisfied } from "@/lib/domain/status";
import type { ItemView, Status } from "@/lib/domain/types";

type StatusUpdate = { id: string; status: Status };

/** Shared optimistic status mutation with per-item pending and user feedback. */
export function useItemStatus(items: ItemView[]) {
  const [optimisticItems, applyOptimisticUpdate] = React.useOptimistic(
    items,
    (current: ItemView[], update: StatusUpdate) =>
      current.map((item) => {
        if (item.id !== update.id) return item;
        if (update.status === "queued" && item.status !== "queued") {
          const positions = current
            .filter((entry) => entry.status === "queued")
            .map((entry) => entry.position)
            .filter((position): position is number => position !== null);
          return {
            ...item,
            status: update.status,
            position: nextPosition(positions),
          };
        }
        return { ...item, status: update.status };
      }),
  );
  const [pendingIds, setPendingIds] = React.useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const pendingRef = React.useRef<Set<string>>(new Set());
  const [, startTransition] = React.useTransition();

  function updateStatus(item: ItemView, status: Status) {
    if (pendingRef.current.has(item.id)) return;
    if (
      status === "in_progress" &&
      item.blockedBy.some((dependency) => !isSatisfied(dependency.status))
    ) {
      toast.error(CANNOT_START_ERROR);
      return;
    }

    pendingRef.current.add(item.id);
    setPendingIds((current) => new Set(current).add(item.id));
    startTransition(async () => {
      applyOptimisticUpdate({ id: item.id, status });
      try {
        const result = await changeStatus(item.id, status);
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        toast.success("Status updated");
      } catch {
        toast.error("Could not update the item. Please try again.");
      } finally {
        pendingRef.current.delete(item.id);
        setPendingIds((current) => {
          const next = new Set(current);
          next.delete(item.id);
          return next;
        });
      }
    });
  }

  return { items: optimisticItems, updateStatus, pendingIds };
}
