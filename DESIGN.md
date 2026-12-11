---
name: RoomMate
description: "Paper backgrounds, marigold actions, and labelled status rows for a shared home."
colors:
  primary: "#f4b21b"
  primary-hover: "#f7bf3f"
  marigold-deep: "#c98d00"
  marigold-tint: "#fff1c4"
  marigold-ink: "#5b4100"
  leaf: "#1e6b4f"
  leaf-tint: "#dcefe4"
  leaf-ink: "#144a36"
  chilli: "#b83a25"
  chilli-tint: "#fbe4de"
  chilli-ink: "#7d2415"
  sky: "#2a5b8c"
  sky-tint: "#dfeaf5"
  sky-ink: "#17364f"
  paper: "#eef1ed"
  surface: "#ffffff"
  ink: "#17282b"
  muted: "#53656a"
  line: "#d9ded7"
  line-strong: "#aab5ac"
  soft: "#e5eae3"
  surface-hover: "#f6f8f5"
  segmented-track: "#e0e6de"
typography:
  display:
    fontFamily: "Bricolage Grotesque, Bricolage Grotesque Fallback"
    fontWeight: 800
    lineHeight: 1.02
    letterSpacing: "-0.04em"
  page-title:
    fontFamily: "Bricolage Grotesque, Bricolage Grotesque Fallback, Figtree, Figtree Fallback, Nirmala UI, system-ui, sans-serif"
    fontWeight: 750
    lineHeight: 1.04
    letterSpacing: "-0.035em"
  section-title:
    fontFamily: "Bricolage Grotesque, Bricolage Grotesque Fallback, Figtree, Figtree Fallback, Nirmala UI, system-ui, sans-serif"
    fontSize: "1.2rem"
    fontWeight: 720
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Figtree, Figtree Fallback, Nirmala UI, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  row-meta:
    fontFamily: "Figtree, Figtree Fallback, Nirmala UI, Segoe UI, system-ui, sans-serif"
    fontSize: "0.85rem"
    lineHeight: 1.35
  button-label:
    fontFamily: "Figtree, Figtree Fallback, Nirmala UI, Segoe UI, system-ui, sans-serif"
    fontSize: "0.98rem"
    fontWeight: 700
    lineHeight: 1.1
  status-label:
    fontFamily: "Figtree, Figtree Fallback, Nirmala UI, Segoe UI, system-ui, sans-serif"
    fontSize: "0.78rem"
    fontWeight: 650
    lineHeight: 1.4
rounded:
  field: "0.7rem"
  button: "0.85rem"
  panel: "1.1rem"
  board: "1.25rem"
  pill: "999px"
spacing:
  control-gap: "0.5rem"
  row-gap: "0.75rem"
  stack-gap: "1rem"
  panel-padding-wide: "1.25rem"
  page-gutter-wide: "2.5rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.ink}"
    typography: "{typography.button-label}"
    rounded: "{rounded.button}"
    padding: "0.55rem 1.1rem"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.button-label}"
    rounded: "{rounded.button}"
    padding: "0.55rem 1.1rem"
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
  button-danger:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.chilli}"
    typography: "{typography.button-label}"
    rounded: "{rounded.button}"
    padding: "0.55rem 1.1rem"
  button-danger-hover:
    backgroundColor: "{colors.chilli-tint}"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.field}"
    padding: "0.6rem 0.8rem"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "1rem"
  chip:
    backgroundColor: "{colors.soft}"
    textColor: "{colors.ink}"
    typography: "{typography.status-label}"
    rounded: "{rounded.pill}"
    padding: "0.15rem 0.6rem"
  chip-ok:
    backgroundColor: "{colors.leaf-tint}"
    textColor: "{colors.leaf-ink}"
  chip-bad:
    backgroundColor: "{colors.chilli-tint}"
    textColor: "{colors.chilli-ink}"
  chip-warn:
    backgroundColor: "{colors.marigold-tint}"
    textColor: "{colors.marigold-ink}"
  chip-info:
    backgroundColor: "{colors.sky-tint}"
    textColor: "{colors.sky-ink}"
  tabbar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    height: "4.25rem"
  tab-icon-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    width: "3.1rem"
    height: "1.85rem"
  modal-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.board}"
  board:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.board}"
  board-bar:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    padding: "0.7rem 1rem"
---

# Design System: RoomMate

## Overview

**The household board**

RoomMate puts white panels on a pale paper background. The RoomMate wordmark pairs a marigold house icon with bold Bricolage Grotesque. The landing board uses named chore rows, a dark header, and chalk-style point tallies to show the product in use.

Inside the app, compact lists and plainly labelled actions make it easy to scan what's due and who owns it. Marigold marks the primary action and the active phone tab. Tinted surfaces group status and feedback.

**Key characteristics**

- Paper background, white surfaces, and dark ink.
- Marigold primary controls with a short press motion.
- Labelled status chips, initials, and chore tallies.

Sources `@src/app/globals.css`, `@src/app/layout.tsx`, `@src/app/page.tsx`, and `@src/components/brand.tsx`.

## Colors

- **Marigold.** Use `primary` for primary controls, the house mark, and the active mobile tab icon. Pair it with ink. The action border and lower edge use `marigold-deep`. `marigold-tint` appears in warning feedback and the selected desktop rail link.
- **Leaf.** Use the solid color for completion marks and checkbox accents. Use `leaf-ink` with `leaf-tint` for positive chips and success feedback.
- **Chilli.** Use the solid color in destructive actions and notification badges. Use `chilli-ink` with `chilli-tint` for late, rejected, or overdue states and error feedback.
- **Sky.** Use the solid color for general keyboard focus. Pair `sky-ink` with `sky-tint` for information and review states.
- **Neutrals.** Paper is the page ground and white is the regular surface. Use ink for main text, muted for supporting text, line for separators, and line-strong for controls or boundaries that need more definition. Soft fills quiet chips and stat tiles.

**The Status Label Rule.** Give each status a readable label such as “Awaiting review” or “Overdue.” Use its tint and text color to reinforce the label.

## Typography

- **Display.** Bricolage Grotesque at weight 800 carries the public headline. It is `2.6rem` below 640px and `3.75rem` from 640px.
- **Page title.** Bricolage Grotesque at weight 750 sizes fluidly with `clamp(1.85rem, 7vw, 2.6rem)`.
- **Section title.** A `1.2rem` Bricolage Grotesque heading at weight 720 starts groups within an app page.
- **Body.** Figtree at `1rem` with `1.5` line height carries text and controls. The body stack falls back through Nirmala UI, Segoe UI, and system sans-serif after the generated Figtree fallback.
- **Rows and labels.** Use Figtree at weight 650 for row titles, with muted `0.85rem` metadata below. Field labels use `0.9rem` at weight 650. The input value stays at `1rem`. Status chips use `0.78rem` at weight 650.

## Layout

- The public container caps at `1120px` with at least `1rem` on each side. The landing hero starts in one column and splits at 768px. The sign-in panel is centered and capped at `28rem`.
- Dashboard pages cap at `68rem`. Gutter sizes progress from `1rem` to `1.5rem` at 640px and `2.5rem` at 1024px. Stacks and split layouts use a `1rem` gap. Splits stay stacked until 1024px, then use either a `1.25:1` or an even grid.
- The phone shell uses a sticky header and a bottom bar with equal-width destinations. Today, Chores, and More stay in the bar. Groceries and Expenses appear when enabled. The page reserves the bar's `4.25rem` height, another `2rem`, and the bottom safe area. At 1024px the dashboard with a household shifts to a fixed `16rem` left rail.
- Form grids go from one column to two at 560px. Standard form buttons fill the available width below 640px. Panels use `1rem` padding, rising to `1.25rem` at 640px. Flush panels put the horizontal inset on the rows.

## Elevation & Depth

**The Panel Depth Rule.** Separate routine panels with a one-pixel line and a change from paper to white. Use a hard lower edge on buttons and an ambient shadow for raised or overlay surfaces.

- **Button edge.** A `0 3px 0` shadow takes the edge color. The primary and secondary buttons settle to a one-pixel edge while the control moves down two pixels.
- **Selected segments.** A white selected tab or radio pill uses `0 1px 2px #17282b26`.
- **Landing board.** The strong baseline and ambient lift use `0 1px 0 #aab5ac, 0 18px 40px -22px #17282b66`. The grocery note has its own small shadow and appears below the board from 640px.
- **Dialog and feedback.** Bottom sheets use `0 -8px 32px #17282b40`. Centered dialogs use `0 20px 60px #17282b55`. A translucent ink backdrop dims the page with a two-pixel blur.
- Button press transitions last 80ms. Disclosure arrows and tab highlight transitions last 150ms. Sheets enter in 200ms. Tally strokes draw in 450ms with a short stagger where enabled. Reduced-motion preferences compress these timings and clear animation delays.

## Shapes

Use soft rectangles for surfaces and controls. Fields use `0.7rem` corners, standard buttons `0.85rem`, and panels `1.1rem`. The landing board uses `1.25rem` corners and clips its contents to the frame. Mobile dialog sheets round their top corners at `1.25rem`, and desktop dialogs use that radius on all corners. Avatars, status chips, and the selected tab icon use the pill radius.

## Components

- **Buttons.** The primary control is marigold with ink text. Secondary is white with a strong neutral edge. Danger is white with chilli text and a warm red edge, then fills with chilli tint on hover. Standard controls have a `2.9rem` minimum height. Use the sky outline for keyboard focus. Pending action buttons disable with reduced opacity and show “Working…”.
- **Fields and feedback.** Place native controls under their labels. Standard inputs are full width with a `2.9rem` minimum height, a strong neutral border, and a white fill. Focus darkens the border and keyboard focus adds a two-pixel sky outline. Keep errors with the form as labelled alert text. A successful popup save closes the dialog and shows a toast.
- **Panels and rows.** Use white panels for groups of related work. List rows have a divider, a clear title, muted metadata, and optional trailing status or tally. Interactive rows have a quiet hover fill and a slightly stronger pressed fill.
- **Status chips and segments.** Chips are compact, single-line labels. Filter links and radio choices sit in a quiet segmented track with a white selected item. Links expose `aria-current`, and radio groups retain native inputs.
- **Navigation.** Phones use labelled icons with a full marigold pill behind the active icon. The desktop rail uses a marigold-tinted row. Both expose the current destination with `aria-current`.
- **Dialogs.** Use the shared native dialog for focused forms. On phones, it emerges as a sheet and keeps the form scrollable. From 640px, it centers in a frame up to `32rem` wide. Keep the labelled title and close control in the header.
- **Board and tally.** The public board pairs an ink header with divided chore rows. A finished chore has a leaf check and a struck-through title. The shared tally draws four upright strokes and a chilli slash for five. It shows numbers at zero and above fifteen, and supplies an accessible point label for the marks.

Sources `@src/components/action-form.tsx`, `@src/components/app-nav.tsx`, `@src/components/modal.tsx`, `@src/components/status-chip.tsx`, and `@src/components/tally.tsx`.

## Do's and Don'ts

### Do

- **Do** pair ink with marigold on primary actions and retain the hard lower edge.
- **Do** pair semantic tint with a readable state label, including late and review states.
- **Do** preserve labelled navigation, visible keyboard focus, and bottom safe-area spacing.

### Don't

- **Don't** add ambient shadows to every routine list panel.
- **Don't** use full marigold as the fill for every navigation item.
- **Don't** replace accessible chore point labels with decorative tally marks alone.
