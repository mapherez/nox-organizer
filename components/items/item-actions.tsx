"use client";

import { ChevronDown, ChevronUp, MoreHorizontal } from "lucide-react";
import type { Status, ItemView } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "cn";

interface ItemActionsProps {
  item: ItemView;
  onStatus: (item: ItemView, to: Status) => void;
  onEdit: (item: ItemView) => void;
  onMove?: (item: ItemView, direction: "up" | "down") => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  className?: string;
  pending?: boolean;
}

type SecondaryAction = {
  label: string;
  onSelect: () => void;
  destructive?: boolean;
};

/** Primary status action, reordering, and a compact secondary-actions menu. */
export function ItemActions({
  item,
  onStatus,
  onEdit,
  onMove,
  canMoveUp,
  canMoveDown,
  className,
  pending = false,
}: ItemActionsProps) {
  const actionProps = { disabled: pending };
  const moveButtons =
    item.status === "queued" && onMove ? (
      <>
        <Button
          {...actionProps}
          variant="ghost"
          size="icon-sm"
          aria-label="Move up"
          disabled={pending || !canMoveUp}
          onClick={() => onMove(item, "up")}
        >
          <ChevronUp className="size-4" />
        </Button>
        <Button
          {...actionProps}
          variant="ghost"
          size="icon-sm"
          aria-label="Move down"
          disabled={pending || !canMoveDown}
          onClick={() => onMove(item, "down")}
        >
          <ChevronDown className="size-4" />
        </Button>
      </>
    ) : null;

  const secondaryActions: SecondaryAction[] = [
    ...(item.status === "queued"
      ? [
          {
            label: "Remove from queue",
            onSelect: () => onStatus(item, "backlog"),
          },
        ]
      : []),
    ...(item.status === "in_progress"
      ? [
          {
            label: "Return to queue",
            onSelect: () => onStatus(item, "queued"),
          },
        ]
      : []),
    { label: "Edit", onSelect: () => onEdit(item) },
    ...(item.status !== "dropped"
      ? [
          {
            label: "Drop",
            onSelect: () => onStatus(item, "dropped"),
            destructive: true,
          },
        ]
      : []),
  ];

  return (
    <div
      aria-busy={pending}
      className={cn("flex flex-wrap items-center gap-1.5", className)}
    >
      {item.status === "backlog" && (
        <Button {...actionProps} onClick={() => onStatus(item, "queued")}>
          Add to queue
        </Button>
      )}

      {item.status === "queued" && (
        <>
          <Button {...actionProps} onClick={() => onStatus(item, "in_progress")}>
            Start
          </Button>
          {moveButtons}
        </>
      )}

      {item.status === "in_progress" && (
        <Button {...actionProps} onClick={() => onStatus(item, "done")}>
          Complete
        </Button>
      )}

      {item.status === "done" && (
        <Button {...actionProps} onClick={() => onStatus(item, "in_progress")}>
          Reopen
        </Button>
      )}

      {item.status === "dropped" && (
        <Button {...actionProps} onClick={() => onStatus(item, "backlog")}>
          Restore
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            {...actionProps}
            variant="ghost"
            size="icon-sm"
            aria-label="More actions"
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {secondaryActions.map((action) => (
            <DropdownMenuItem
              key={action.label}
              variant={action.destructive ? "destructive" : "default"}
              disabled={pending}
              onSelect={action.onSelect}
            >
              {action.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
