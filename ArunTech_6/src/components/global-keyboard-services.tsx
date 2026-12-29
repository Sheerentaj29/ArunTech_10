"use client";

// ─── Global keyboard & clipboard UX services (mounted ONCE per app) ───
// Installs the two application-wide interaction layers every report module
// shares; the individual report forms need no changes of their own:
//
//   1. EXCEL-STYLE TABLE NAVIGATION (installGlobalExcelNavigation) —
//      Enter / arrows move between cells inside every report table in every
//      module (including Metro), with automatic scroll-into-view and the
//      amber active-cell highlight from globals.css. Dropdowns, cmdk /
//      autocomplete inputs, date pickers and Tab behaviour are untouched.
//
//   2. PASTE-DIALOG FIXES (installPasteUploadFixes) — Ctrl+V with a clipboard
//      image pastes directly into the focused upload area and never opens
//      the browser file-selection dialog, even after a picker interaction
//      left the hidden file input focused. Normal text pasting is untouched.
//
// Both installers are pure document-level listeners with cleanup — they
// change nothing about the reports' data flow, storage or APIs.
import { useEffect } from "react";
import { installGlobalExcelNavigation } from "@/lib/tank-grid-nav";
import { installPasteUploadFixes } from "@/components/paste-upload";

export function GlobalKeyboardServices() {
  useEffect(() => {
    const cleanupNav = installGlobalExcelNavigation();
    const cleanupPaste = installPasteUploadFixes();
    return () => {
      cleanupNav();
      cleanupPaste();
    };
  }, []);
  return null;
}
