"use client";

// ─── Shared clipboard-paste support for image upload areas ───
// Every image/certificate upload area carries an onPaste handler that calls
// extractUploadableFiles() and hands the result to the SAME onFiles handler
// the file-picker and drag-and-drop use — so existing validation, queueing,
// saving and persistence apply unchanged. Ctrl+V (Windows/Linux) and Cmd+V
// (macOS) both produce the DOM `paste` event; the drag-and-drop flow is
// untouched.
//
// SCOPING (no cross-section leakage): a React onPaste handler fires only
// for paste events targeting the element itself or anything focusable
// inside it — a paste performed while a DIFFERENT section has focus never
// reaches another section's handler.
//
// CLICK ANYWHERE = OPEN THE FILE PICKER: clicking the upload zone opens the
// zone's own hidden file input (input[data-zone-picker]) — the whole box is
// the clickable upload target, no small central button needed. Interactive
// children (Browse button, preview Replace/Remove controls, inputs) keep
// their own click behaviour. Where a zone has no hidden picker input the
// click simply focuses the zone so Ctrl+V still works right away.
//
// PASTE NEVER OPENS THE FILE DIALOG (installPasteUploadFixes): a hidden
// <input type="file"> that keeps focus after a picker interaction makes the
// browser open the file dialog when the user presses Ctrl+V (the reported
// bug). The installer (mounted once, globally) removes that failure mode:
//   • Ctrl/Cmd+V while a file input holds focus → the native picker is
//     suppressed and focus moves to the surrounding upload zone, so the
//     paste lands in the intended area.
//   • After a picker closes (file chosen OR cancelled) focus returns to the
//     upload zone instead of staying on the hidden input.
//   • A paste event that would target a file input is blocked outright —
//     a clipboard image can never pop the file-selection dialog again.
// Normal Ctrl+V TEXT pasting in text fields is untouched (the guards only
// match file inputs).

import type * as React from "react";

/** Files worth uploading from a clipboard event: images plus PDFs (the
 *  certificate sections accept PDF scans). Anything else is ignored so
 *  copying plain text never triggers an upload. */
export function extractUploadableFiles(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const acceptable = (f: File | null): f is File =>
    !!f &&
    (f.type.startsWith("image/") ||
      f.type === "application/pdf" ||
      /\.(png|jpe?g|pdf|webp|gif)$/i.test(f.name));
  const out: File[] = [];
  // Screen captures / copied files arrive on dataTransfer.files.
  for (const f of Array.from(dt.files ?? [])) if (acceptable(f)) out.push(f);
  if (out.length) return out;
  // Copied image content (e.g. right-click → Copy image) arrives as
  // dataTransfer items without a files listing.
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === "file") {
      const f = item.getAsFile();
      if (acceptable(f)) out.push(f);
    }
  }
  return out;
}

/** Paste + click handlers for image/certificate upload areas. Spreads onto
    the zone element (div / label):
      - data-paste-zone="1"   → marker used by the paste fixes and styling
      - onClick               → opens the zone's hidden file picker
                                (input[data-zone-picker]) — the whole box
                                acts as the upload target; interactive
                                children keep their own behaviour
      - onPaste               → clipboard IMAGE/PDF goes straight into THIS
                                section's onFiles (never another section)
    Drag-and-drop handlers stay at the call sites (they already exist and
    reuse the same onFiles). */
export function pasteZoneHandlers(
  onFiles: (files: File[]) => void,
  disabled?: boolean,
) {
  return {
    "data-paste-zone": "1",
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      // Interactive children keep their own click behaviour (the Browse
      // button opens the picker; preview Replace/Remove controls act as
      // labelled; nested inputs/links/labels forward their own clicks).
      if (target && target.closest("button, a, input, select, textarea, label, [data-picker-opener]")) return;
      // The whole box is the upload target: open THIS zone's hidden file
      // input directly. One click → exactly one dialog (the input click is
      // the single picker trigger; the click never also focuses a file
      // input, so a follow-up Ctrl+V cannot re-open the dialog).
      const zone = e.currentTarget;
      // Prefer the zone's marked picker input; any hidden file input inside
      // the zone works too (custom uploader markup across the modules).
      const picker =
        zone.querySelector<HTMLInputElement>('input[data-zone-picker]') ??
        zone.querySelector<HTMLInputElement>('input[type="file"]');
      if (picker && !picker.disabled) {
        e.preventDefault();
        picker.click();
        return;
      }
      // Zones without their own picker input (caption-only areas, label-
      // forwarded patterns) keep the focus behaviour so Ctrl+V works.
      e.preventDefault();
      zone.focus();
    },
    onPaste: (e: React.ClipboardEvent<HTMLElement>) => {
      if (disabled) return;
      const files = extractUploadableFiles(e.clipboardData);
      if (files.length > 0) {
        // A clipboard image/PDF never triggers any other browser action.
        e.preventDefault();
        e.stopPropagation();
        onFiles(files);
      }
    },
  };
}

/** Explicit file-picker opener. A separate control so an explicit "Browse"
    affordance stays available inside the (already fully clickable) zone.
    Renders a small button; `onPick` receives the BUTTON element so the call
    site can reach its sibling hidden file input. */
export function BrowseFilesButton({
  onPick,
  label = "Browse",
  disabled,
  className,
}: {
  onPick: (btn: HTMLElement) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-picker-opener="1"
      disabled={disabled}
      title="Open the file picker"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onPick(e.currentTarget);
      }}
      className={
        className ??
        "rounded border border-zinc-300 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
      }
    >
      {label}
    </button>
  );
}

/** ─── Global paste-dialog fixes (mount ONCE per app) ───
 *  Removes the root cause of "Ctrl+V opens the file-selection dialog":
 *  a file input that retained focus after a picker interaction. Returns a
 *  cleanup function. Every module's upload zones benefit automatically —
 *  no per-section changes needed. */
export function installPasteUploadFixes(): () => void {
  // 1. Ctrl/Cmd+V while a FILE input holds focus: the browser would open
  //    the file-selection dialog. Suppress it and hand focus to the
  //    surrounding upload zone (a second Ctrl+V — or the paste event that
  //    follows the refocus in supporting browsers — then pastes directly).
  const keydown = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || (e.key !== "v" && e.key !== "V")) return;
    const t = e.target as HTMLElement | null;
    const inp = t instanceof HTMLInputElement && t.type === "file"
      ? t
      : (t?.closest?.('input[type="file"]') as HTMLInputElement | null) ?? null;
    if (!inp) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = inp.closest<HTMLElement>("[data-paste-zone]");
    if (zone) zone.focus();
    else inp.blur();
  };

  // 2. After a picker closes (file chosen or cancelled) the hidden input
  //    keeps focus — exactly the state that turns the NEXT Ctrl+V into a
  //    file dialog. Give focus back to the upload zone instead (or blur
  //    standalone pickers). Covers `change` (file chosen) and `cancel`
  //    (dialog dismissed) for every file input in the app.
  const afterPicker = (e: Event) => {
    const inp = e.target as HTMLInputElement | null;
    if (!(inp instanceof HTMLInputElement) || inp.type !== "file") return;
    setTimeout(() => {
      const zone = inp.closest<HTMLElement>("[data-paste-zone]");
      if (zone && document.activeElement === inp) zone.focus();
      else if (document.activeElement === inp) inp.blur();
    }, 0);
  };

  // 3. A paste event aimed AT a file input is blocked outright — pasting
  //    into a file input has no native meaning and is what pops the dialog
  //    in some browsers. (Text fields are untouched: their paste events
  //    target the text input itself.)
  const paste = (e: ClipboardEvent) => {
    const t = e.target as HTMLElement | null;
    const inp = t instanceof HTMLInputElement && t.type === "file"
      ? t
      : (t?.closest?.('input[type="file"]') as HTMLInputElement | null) ?? null;
    if (!inp) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = inp.closest<HTMLElement>("[data-paste-zone]");
    if (zone) zone.focus();
  };

  document.addEventListener("keydown", keydown, true);
  document.addEventListener("change", afterPicker, true);
  document.addEventListener("cancel", afterPicker, true);
  document.addEventListener("paste", paste, true);
  return () => {
    document.removeEventListener("keydown", keydown, true);
    document.removeEventListener("change", afterPicker, true);
    document.removeEventListener("cancel", afterPicker, true);
    document.removeEventListener("paste", paste, true);
  };
}
