"use client";

// ─── Standard bottom action bar for every inspection report form ───
// One shared layout so the final filling/editing step of EVERY report
// (Pipeline / UT-GOV / VBT / RLA / Borescope / RFET / ECT / Hardness /
// Metro / PMI …) ends with the same action-button section, in the same
// order and with the same styling:
//
//   [Update]  [Save as Draft]  [Open Preview & Review]  [Review Report]
//
// - Update / Save: saves the latest changes (label reflects whether an
//   existing report is being edited).
// - Save as Draft: retains the report as a draft (the report's existing
//   draft save path).
// - Open Preview & Review: saves, then opens the correct report preview.
// - Review Report: continues the report's existing review workflow —
//   rendered only when a saved report exists (pass onReview otherwise
//   leave it out).
//
// Navigation buttons that belong to the wizard (Previous Page / Back /
// Cancel) are passed through leftSlot so they stay in the same row,
// before the standard actions. Purely presentational: every handler is
// supplied by the host report form, so each button keeps its existing
// functionality, permissions and workflow.

import type { ReactNode } from "react";
import { FileCheck2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export type ReportBottomActionsProps = {
  /** True while the host report is saving — shows the spinner and disables the actions. */
  saving?: boolean;
  /** Extra permanent disable (e.g. a non-editable report status). */
  disabled?: boolean;
  /** True when editing an existing report → primary button reads "Update", otherwise "Save". */
  isEdit: boolean;
  /** Save the latest changes (Update / Save). */
  onUpdate: () => void;
  /** Retain the report as a draft (Save as Draft). */
  onSaveDraft: () => void;
  /** Save, then open the correct report preview (Open Preview & Review). */
  onOpenPreview: () => void;
  /** Existing review workflow (Review Report). Omit to hide the button. */
  onReview?: () => void;
  /** Wizard navigation buttons rendered before the standard actions (Previous Page / Back / Cancel). */
  leftSlot?: ReactNode;
  /** Extra classes for the row container. */
  className?: string;
};

export function ReportBottomActions({
  saving = false,
  disabled = false,
  isEdit,
  onUpdate,
  onSaveDraft,
  onOpenPreview,
  onReview,
  leftSlot,
  className,
}: ReportBottomActionsProps) {
  const busy = saving || disabled;
  return (
    <div className={className ? `flex flex-wrap items-center gap-2 ${className}` : "flex flex-wrap items-center gap-2"}>
      {leftSlot}
      <Button onClick={onUpdate} disabled={busy}>
        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {isEdit ? "Update" : "Save"}
      </Button>
      <Button variant="outline" onClick={onSaveDraft} disabled={busy}>
        Save as Draft
      </Button>
      <Button onClick={onOpenPreview} disabled={busy}>
        <FileCheck2 className="mr-2 h-4 w-4" /> Open Preview &amp; Review
      </Button>
      {onReview ? (
        <Button variant="ghost" onClick={onReview} disabled={busy}>
          <FileCheck2 className="mr-2 h-4 w-4" /> Review Report
        </Button>
      ) : null}
    </div>
  );
}
