---
name: Linear Analytics
colors:
  surface: '#12131a'
  surface-dim: '#12131a'
  surface-bright: '#383941'
  surface-container-lowest: '#0d0e15'
  surface-container-low: '#1a1b22'
  surface-container: '#1e1f26'
  surface-container-high: '#292931'
  surface-container-highest: '#33343c'
  on-surface: '#e3e1ec'
  on-surface-variant: '#c4c7c8'
  inverse-surface: '#e3e1ec'
  inverse-on-surface: '#2f3038'
  outline: '#8e9192'
  outline-variant: '#444748'
  surface-tint: '#c6c6c7'
  primary: '#ffffff'
  on-primary: '#2f3131'
  primary-container: '#e2e2e2'
  on-primary-container: '#636565'
  inverse-primary: '#5d5f5f'
  secondary: '#c8c5ca'
  on-secondary: '#303033'
  secondary-container: '#47464a'
  on-secondary-container: '#b6b4b8'
  tertiary: '#ffffff'
  on-tertiary: '#303033'
  tertiary-container: '#e4e1e5'
  on-tertiary-container: '#656467'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#e2e2e2'
  primary-fixed-dim: '#c6c6c7'
  on-primary-fixed: '#1a1c1c'
  on-primary-fixed-variant: '#454747'
  secondary-fixed: '#e4e1e6'
  secondary-fixed-dim: '#c8c5ca'
  on-secondary-fixed: '#1b1b1e'
  on-secondary-fixed-variant: '#47464a'
  tertiary-fixed: '#e4e1e5'
  tertiary-fixed-dim: '#c8c6c9'
  on-tertiary-fixed: '#1b1b1e'
  on-tertiary-fixed-variant: '#47464a'
  background: '#12131a'
  on-background: '#e3e1ec'
  surface-variant: '#33343c'
typography:
  display-sm:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
    letterSpacing: -0.02em
  headline-sm:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '600'
    lineHeight: 28px
    letterSpacing: -0.01em
  body-md:
    fontFamily: Epilogue
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: 0em
  body-sm:
    fontFamily: Epilogue
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 18px
    letterSpacing: 0em
  label-md:
    fontFamily: Public Sans
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
    letterSpacing: 0.02em
  label-xs:
    fontFamily: Public Sans
    fontSize: 11px
    fontWeight: '600'
    lineHeight: 14px
    letterSpacing: 0.05em
  mono-data:
    fontFamily: monospace
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 20px
    letterSpacing: -0.01em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
  full: 9999px
spacing:
  unit: 4px
  container-padding: 24px
  gutter: 16px
  component-gap-sm: 8px
  component-gap-md: 12px
  section-margin: 32px
---

## Brand & Style

This design system is engineered for high-performance trading environments where clarity, speed, and information density are paramount. The aesthetic follows a "Linear" philosophy: a precision-focused, utilitarian approach that strips away decorative excess in favor of functional elegance. 

The brand personality is authoritative, technical, and unobtrusive. It aims to evoke a sense of "pro-grade" equipment—reliable tools that fade into the background to let the data speak. The style is a hybrid of **Minimalism** and **Modern Corporate**, utilizing a strictly monochromatic UI shell to ensure that color is reserved exclusively for meaning (trends, alerts, and actions). Expect sharp execution, 1px structural lines, and a rhythmic grid that organizes complex datasets into digestible hierarchies.

## Colors

The palette is optimized for a "Pro Dark" environment to reduce eye strain during long trading sessions. The base is built on a neutral scale of deep grays and blacks.

- **Surface Architecture:** Use the secondary color (#151518) for the primary background and the tertiary (#27272A) for card surfaces or nested containers.
- **Data Accents:** Vibrant, high-saturation colors are used sparingly. Green and Red are strictly reserved for market movement and status indicators.
- **Borders:** All structural borders use a low-opacity white (10-15%) or a muted gray to create subtle definition without visual noise.
- **Interaction:** Primary actions utilize pure white or high-contrast silver to stand out against the dark canvas.

## Typography

The typography system uses a strategic multi-font approach to maximize readability and information hierarchy across complex data views.

- **Headlines:** Uses **Inter** for its neutral, geometric glyphs, providing an authoritative and clean structure for major section titles.
- **Body:** Employs **Epilogue** for primary reading and descriptive text. Its slightly more characterful proportions aid in legibility during long periods of data analysis.
- **Labels & Metadata:** Utilizes **Public Sans** for secondary labels, table headers, and UI controls. It is chosen for its clarity at small sizes and strong distinctness from body text.
- **Scale:** The system favors smaller font sizes (13px/14px) to support high information density.
- **Hierarchy:** Use font weight (Medium/SemiBold) rather than size increases to differentiate headers from body text. 
- **Data Display:** For ticker symbols, prices, and numerical values, use a tabular-nums feature or a clean monospace font to ensure vertical alignment in tables and dashboards.

## Layout & Spacing

This design system employs a **Fluid Grid** with fixed-width constraints for sidebars and utility panels. 

- **The 4px Rule:** All spacing increments must be multiples of 4px to maintain a strict rhythmic alignment.
- **Density:** Padding inside components (cards, table cells) is tight (e.g., 8px to 12px) to maximize the amount of visible data on a single screen.
- **Grid Layout:** A 12-column system is used for the main dashboard content. Functional blocks (charts, order books, watchlists) should snap to these columns. 
- **Dividers:** Use 1px solid lines for separation rather than large gaps of whitespace to maintain the "Linear" structural feel.

## Elevation & Depth

Elevation is achieved through **Tonal Layering** and **Low-Contrast Outlines** rather than traditional shadows. 

- **Z-Axis:** The background is the lowest level. Cards and panels are placed on top with a slightly lighter background color (Tertiary). 
- **Borders as Depth:** Instead of drop shadows, use 1px borders. For "active" or "floating" elements (like dropdowns or modals), use a slightly brighter border color and a very subtle, diffused 10% opacity black shadow to provide a hint of separation.
- **Glassmorphism:** Use sparingly for overlays or navigation sidebars (Backdrop Blur: 12px, Opacity: 80%) to maintain a sense of context while focusing on the foreground data.

## Shapes

The shape language is disciplined and geometric. 

- **Corner Radius:** A universal "Soft" radius (4px) is applied to buttons, input fields, and cards. This provides a modern touch without sacrificing the technical, sharp aesthetic of a professional tool.
- **Interactive Elements:** Buttons and tags maintain this 4px radius. 
- **Selection States:** Active tabs or selected list items use a "zero-radius" vertical or horizontal 2px line (accent color) adjacent to the element to indicate focus.

## Components

- **Buttons:** Primary buttons are solid White with Black text. Secondary buttons are ghost-style with a 1px border.
- **Inputs:** Dark backgrounds with 1px borders that brighten on focus. Labels should be small and positioned above the input or as placeholders that transition to labels.
- **Data Tables:** The core of the dashboard. Row heights are minimized (32px-40px). Use subtle zebra striping or 1px horizontal dividers only. No vertical dividers.
- **Status Chips:** Small, condensed pills with a subtle background tint and high-contrast text (e.g., deep green background with vibrant green text).
- **Charts:** Use thin stroke weights (1.5px or 2px) for line graphs. Gradients should be used only for area charts with very low opacity (5-10%).
- **Watchlists:** High-density list items with sparklines integrated directly into the row to provide immediate visual context of trends.