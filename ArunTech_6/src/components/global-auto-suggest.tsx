"use client";

// ─── Global smart auto-suggestions (delegated) ───────────────────────────
// ONE client component, mounted once in the root layout, that gives EVERY
// suitable text field in the whole application smart suggestions from
// previously saved report data — no per-form wiring needed.
//
// How it works: document-level focusin/input/keydown listeners watch the
// fields the user is typing in. Eligible fields (single-line text inputs
// and short single-paragraph textareas — table text fields, headings, key
// fields, component/equipment names, descriptions …) query the generic
// `auto` pool of /api/report-suggestions, which reads ONLY real saved
// values from the database (all report modules, all report types), so
// suggestions persist across logout, refresh and reopening the app.
//
// Deliberately NOT eligible (so suggestions can never interfere):
//   - numeric / date / time / e-mail / password / hidden inputs and any
//     field marked inputMode="numeric"|"decimal" (calculation fields)
//   - readOnly, disabled and auto-calculated fields
//   - fixed dropdowns / command palette inputs (cmdk)
//   - rich-text editors (they have their own toolbar)
//   - fields already wrapped in the per-field <SuggestInput>
//     (marked data-suggest-host="1") and anything marked data-no-suggest
//
// Selecting a suggestion fills ONLY that field (via the native value
// setter + a bubbling `input` event, so React controlled state updates
// exactly as if the user had typed it). Typing a completely new value is
// always possible — suggestions merely appear alongside.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "@/lib/api-client";
import { SUGGESTION_FIELDS } from "@/lib/domain/report-suggestion-fields";

const FETCH_DEBOUNCE_MS = 220;
const CACHE_TTL_MS = 15_000;
const MAX_TEXTAREA_LEN = 200;
const MAX_ITEMS = 8;

/** Column-name patterns that indicate numeric/calculation data — never
    suggest for those even when they render as type="text". */
const NUMERIC_FIELD_RE =
  /(^|[-_.])(qty|quantity|reading|thickness|pressure|temperature|count|total|amount|percent|duration|flowrate|flow|speed|rpm|voltage|current|date|time)([-_.0-9]|$)/i;

const SUGGESTABLE_INPUT_TYPES = new Set(["text", "search", ""]);

// ─── FIELD-SCOPED SUGGESTIONS ───────────────────────────────────────────
// The generic `auto` pool mixes previously-saved values from every field,
// which is wrong as soon as the app can tell WHICH field the user is
// typing in. Every eligible input is therefore resolved to a semantic
// suggestion key from the registry (src/lib/domain/report-suggestion-
// fields.ts) BEFORE querying:
//   1. an explicit data-suggest-field="<key>" on the input or an ancestor;
//   2. the field's visible label — <label for=id>, a wrapping <label>, the
//      preceding table cell (the label|value row pattern), aria-label,
//      placeholder, then the input's name/id — matched against
//      FIELD_LABEL_MATCHERS below (compound, more-specific patterns first).
// When a registered key is found, ONLY that field's previously saved values
// are offered — typing "A" in a Test Standard input can never surface
// Surface Finish values, and vice versa. Selecting a suggestion fills only
// the field being typed in (the pre-existing pick logic). Fields that
// cannot be identified keep the text-filtered generic pool so free-text
// entry and existing behaviour are preserved.

// Ordered most-specific-first — the first match wins.
const FIELD_LABEL_MATCHERS: Array<[RegExp, string]> = [
  [/standard[\s_-]*edition/i, "standardEdition"],
  [/(?:applicable|reference)[\s_-]*standard/i, "referenceStandard"],
  [/(?:test|testing)[\s_-]*standard/i, "testingStandard"],
  [/acceptance[\s_-]*criteria/i, "acceptanceCriteria"],
  [/surface[\s_-]*finish/i, "surfaceFinish"],
  [/surface[\s_-]*preparation/i, "surfacePreparation"],
  [/calibration[\s_-]*block/i, "calibrationBlockMoc"],
  [/white[\s_-]*contrast/i, "whiteContrast"],
  [/equipment[\s_-]*serial[\s_-]*(?:no|number)/i, "equipmentSerialNo"],
  [/serial[\s_-]*(?:no|number)/i, "equipmentSerialNo"],
  [/identification[\s_-]*(?:no|number)|(?:asset|equipment)[\s_-]*id[\s_-]*(?:no|number)?/i, "identificationNo"],
  [/\bprocedure\b/i, "procedure"],
  [/\bequipment\b/i, "equipmentDescription"],
  [/unit[\s_-]*name|\bunit\b/i, "unitName"],
  [/\binspector\b/i, "inspectorName"],
  [/\bpenetrant\b/i, "penetrant"],
  [/\bdeveloper\b/i, "developer"],
  [/solvent|cleaner/i, "solventCleaner"],
  [/\bcouplant\b/i, "couplant"],
  [/\bcable\b/i, "cableType"],
  [/\bink\b/i, "ink"],
  [/\bmaterial\b|\bmoc\b/i, "material"],
  [/inspection[\s_-]*area|\blocation\b/i, "location"],
  [/\bmethod\b/i, "method"],
];

function suggestKeyOfText(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  for (const [re, key] of FIELD_LABEL_MATCHERS) {
    if (re.test(t) && Object.prototype.hasOwnProperty.call(SUGGESTION_FIELDS, key)) return key;
  }
  return null;
}

/** Candidate strings that identify the field, highest priority first. */
function labelTextCandidates(field: ActiveField): string[] {
  const out: string[] = [];
  const push = (s: string | null | undefined) => {
    const v = (s ?? "").replace(/\s+/g, " ").trim();
    if (v && !out.includes(v)) out.push(v);
  };
  const el = field as HTMLElement;
  // 1. explicit marker on the input or any ancestor (value = registry key)
  const marked = el.closest("[data-suggest-field]");
  if (marked) push(marked.getAttribute("data-suggest-field"));
  // 2. <label for=id>
  const id = field.id;
  if (id) {
    try {
      const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (lbl) push(lbl.textContent);
    } catch { /* malformed id — skip */ }
  }
  // 3. wrapping <label> (textContent never includes the input's typed value)
  const wrap = el.closest("label");
  if (wrap) push(wrap.textContent);
  // 4. the immediately preceding table cell — the label|value row pattern
  //    used by every report parameter table (only one step back, so value
  //    cells of multi-column grids are never mistaken for labels).
  const cell = el.closest("td, th");
  const prev = cell?.previousElementSibling;
  if (prev && (prev.tagName === "TD" || prev.tagName === "TH")) push(prev.textContent);
  // 5. aria-label / placeholder / name / id
  push(field.getAttribute("aria-label"));
  push(field.getAttribute("placeholder"));
  push(field.getAttribute("name"));
  push(id);
  return out;
}

/** Registry key of the field the user is typing in — null when unknown. */
function resolveSuggestFieldKey(field: ActiveField): string | null {
  for (const cand of labelTextCandidates(field)) {
    // A pure-identifier candidate from data-suggest-field IS a registry key.
    if (/^[a-z][a-zA-Z0-9]*$/.test(cand) && Object.prototype.hasOwnProperty.call(SUGGESTION_FIELDS, cand)) {
      return cand;
    }
    const k = suggestKeyOfText(cand);
    if (k) return k;
  }
  return null;
}

type ActiveField = HTMLInputElement | HTMLTextAreaElement;

function isSuggestable(el: EventTarget | null): el is ActiveField {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === "INPUT") {
    const input = el as HTMLInputElement;
    const type = (input.type || "text").toLowerCase();
    if (!SUGGESTABLE_INPUT_TYPES.has(type)) return false;
  } else if (el.tagName !== "TEXTAREA") {
    return false;
  }
  const field = el as ActiveField;
  if (field.readOnly || field.disabled || field.getAttribute("aria-readonly") === "true") return false;
  if (field.inputMode === "numeric" || field.inputMode === "decimal") return false;
  if (NUMERIC_FIELD_RE.test(`${field.name ?? ""} ${field.id ?? ""}`)) return false;
  // Skip fields that already have their own suggestion dropdown (per-field
  // SuggestInput), the command palette, rich-text editors and opt-outs.
  if (field.closest("[data-suggest-host], [data-no-suggest], [cmdk-input], [contenteditable='true']")) return false;
  return true;
}

/** Multi-line textareas only get suggestions while they hold a short,
    single-paragraph value (typical heading / table-cell / key-field use).
    Long narratives never trigger the dropdown, so it can never clobber
    paragraph content. */
function fieldCurrentlyEligible(field: ActiveField): boolean {
  const value = field.value ?? "";
  if (field.tagName === "TEXTAREA") {
    if (value.includes("\n") || value.length > MAX_TEXTAREA_LEN) return false;
  }
  return true;
}

/** React-safe value assignment: the native setter bypasses React's value
    tracker, and the bubbling `input` event lets React's onChange (and any
    other listeners — autosave, validation) fire exactly as on typing. */
function setFieldValue(field: ActiveField, value: string) {
  const proto = field.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(field, value);
  else field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

export function GlobalAutoSuggest() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<string[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);

  const activeRef = useRef<ActiveField | null>(null);
  const openRef = useRef(false);
  const itemsRef = useRef<string[]>([]);
  const activeIdxRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seqRef = useRef(0);
  const cacheRef = useRef(new Map<string, { at: number; items: string[] }>());
  const lastPickedRef = useRef<string | null>(null);

  const setDropdown = (o: boolean, nextItems?: string[]) => {
    if (nextItems) {
      itemsRef.current = nextItems;
      setItems(nextItems);
      activeIdxRef.current = 0;
      setActiveIdx(0);
    }
    openRef.current = o;
    setOpen(o);
    if (!o) setPos(null);
  };

  const positionAt = (field: ActiveField) => {
    const rect = field.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setDropdown(false);
      return;
    }
    const width = Math.min(Math.max(rect.width, 240), 480);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    let top = rect.bottom + 4;
    if (top + 190 > vh) top = Math.max(8, rect.top - 190);
    setPos({ left, top, width });
  };

  const fetchFor = (field: ActiveField, rawQ: string) => {
    const q = rawQ.trim();
    // FIELD-SCOPED: query the resolved semantic field when the app can
    // identify it — only that field's previously saved values come back.
    // Unidentified fields keep the generic text-filtered pool.
    const fieldKey = resolveSuggestFieldKey(field) ?? "auto";
    const cache = cacheRef.current;
    const hit = cache.get(`${fieldKey}|${q}`);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      if (hit.items.length > 0) {
        positionAt(field);
        setDropdown(true, hit.items);
      } else {
        setDropdown(false);
      }
      return;
    }
    const seq = ++seqRef.current;
    apiFetch<{ suggestions?: string[] }>(
      `/api/report-suggestions?field=${encodeURIComponent(fieldKey)}&q=${encodeURIComponent(q)}`,
    )
      .then((r) => {
        // Stale response or the field moved on / became ineligible meanwhile.
        if (seq !== seqRef.current || activeRef.current !== field || !field.isConnected) return;
        const list = (r.suggestions ?? []).slice(0, MAX_ITEMS);
        cache.set(`${fieldKey}|${q}`, { at: Date.now(), items: list });
        if (cache.size > 300) cache.clear();
        if (list.length === 0 || !fieldCurrentlyEligible(field)) {
          setDropdown(false);
          return;
        }
        positionAt(field);
        setDropdown(true, list);
      })
      .catch(() => {
        if (seq === seqRef.current) setDropdown(false);
      });
  };

  const scheduleFetch = (field: ActiveField, value: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (activeRef.current === field && field.isConnected && fieldCurrentlyEligible(field)) {
        fetchFor(field, value);
      }
    }, FETCH_DEBOUNCE_MS);
  };

  const pick = (value: string) => {
    const field = activeRef.current;
    if (!field) return;
    lastPickedRef.current = value;
    setFieldValue(field, value);
    setDropdown(false);
    field.focus();
  };

  useEffect(() => {
    const close = () => setDropdown(false);

    const onFocusIn = (e: FocusEvent) => {
      const el = e.target;
      if (isSuggestable(el)) {
        activeRef.current = el;
        // Do not open on plain focus — suggestions appear while typing.
      } else if (activeRef.current && el !== activeRef.current) {
        // Focus moved to another control (buttons, toolbar, dropdown…).
        if (!(el instanceof Node && dropdownContains(el))) {
          activeRef.current = null;
          close();
        }
      }
    };

    // The dropdown list is rendered in a portal — keep track of it so
    // clicks inside it never count as "focus left the field".
    let listEl: HTMLElement | null = null;
    const dropdownContains = (node: Node) => !!listEl && listEl.contains(node);

    const onInput = (e: Event) => {
      const el = e.target;
      if (!isSuggestable(el) || el !== activeRef.current) return;
      const field = el;
      if (!fieldCurrentlyEligible(field)) {
        close();
        return;
      }
      const value = field.value ?? "";
      if (value === lastPickedRef.current) return; // our own pick event
      lastPickedRef.current = null;
      scheduleFetch(field, value);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const field = activeRef.current;
      if (!field || !openRef.current) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.min(activeIdxRef.current + 1, itemsRef.current.length - 1);
        activeIdxRef.current = next;
        setActiveIdx(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.max(activeIdxRef.current - 1, 0);
        activeIdxRef.current = next;
        setActiveIdx(next);
      } else if (e.key === "Enter") {
        const item = itemsRef.current[activeIdxRef.current];
        if (item !== undefined) {
          e.preventDefault();
          e.stopPropagation();
          pick(item);
        }
      } else if (e.key === "Escape") {
        // Close ONLY the suggestion dropdown, not an underlying dialog.
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab") {
        close();
      }
    };

    const reposition = () => {
      const field = activeRef.current;
      if (!openRef.current || !field) return;
      if (!field.isConnected) {
        close();
        return;
      }
      positionAt(field);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (!openRef.current) return;
      if (e.target instanceof Node && dropdownContains(e.target)) return;
      const field = activeRef.current;
      if (e.target === field) return;
      close();
    };

    listEl = document.getElementById("global-suggest-list");
    const listWatcher = new MutationObserver(() => {
      listEl = document.getElementById("global-suggest-list");
    });
    listWatcher.observe(document.body, { childList: true, subtree: true });

    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("input", onInput, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);

    return () => {
      listWatcher.disconnect();
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!open || !pos || items.length === 0) return null;

  return createPortal(
    <ul
      id="global-suggest-list"
      role="listbox"
      aria-label="Smart suggestions from previously saved reports"
      data-global-suggest="1"
      className="max-h-44 overflow-y-auto rounded-md border border-zinc-200 bg-white py-1 shadow-lg"
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.top,
        width: pos.width,
        zIndex: 9999,
      }}
    >
      {items.map((s, i) => (
        <li key={s}>
          <button
            type="button"
            role="option"
            aria-selected={i === activeIdx}
            title={s}
            className={`w-full truncate px-3 py-1.5 text-left text-sm hover:bg-zinc-100 ${
              i === activeIdx ? "bg-zinc-100 font-medium" : ""
            }`}
            onMouseDown={(e) => {
              // Keep the field focused so the picked value lands cleanly.
              e.preventDefault();
              pick(s);
            }}
          >
            {s}
          </button>
        </li>
      ))}
    </ul>,
    document.body,
  );
}
